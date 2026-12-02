/**
 * /api/projects
 *   GET  -> list my projects
 *   POST -> create a project from uploaded photos
 */
import { NextResponse } from "next/server";
import { desc, eq } from "drizzle-orm";
import { z } from "zod";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { getCurrentUser } from "@/lib/current-user";
import { getUsage } from "@/lib/usage";
import { DEFAULT_SETTINGS, VIEW_SLOTS } from "@/lib/settings";
import { aiEngine, createModelTask } from "@/lib/ai3d";

export async function GET() {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });

  const list = await db
    .select()
    .from(projects)
    .where(eq(projects.userId, user.id))
    .orderBy(desc(projects.updatedAt));
  return NextResponse.json({ projects: list });
}

// zod checks that the request body has the shape we expect.
const CreateProject = z.object({
  name: z.string().trim().min(1).max(80),
  mode: z.enum(["photo", "ai"]),
  images: z.partialRecord(z.enum(VIEW_SLOTS), z.string().min(1)),
  // The product's main color, measured from the main photo in the browser
  color: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
});

export async function POST(request: Request) {
  const user = await getCurrentUser();
  if (!user) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });

  const parsed = CreateProject.safeParse(await request.json());
  if (!parsed.success) {
    return NextResponse.json({ error: "Some project details are missing." }, { status: 400 });
  }
  const { name, mode, images, color } = parsed.data;
  const settings = { ...DEFAULT_SETTINGS, ...(color ? { color } : {}) };

  if (!images.front) {
    return NextResponse.json({ error: "Add at least a front photo." }, { status: 400 });
  }

  // ---- Check plan limits ----
  const usage = await getUsage(user);
  if (!usage.canCreateProject) {
    return NextResponse.json(
      { error: `Your ${usage.plan.name} plan allows ${usage.plan.maxProjects} products. Upgrade to add more.` },
      { status: 403 }
    );
  }

  if (mode === "photo") {
    const [project] = await db
      .insert(projects)
      .values({ userId: user.id, name, mode, images, settings: DEFAULT_SETTINGS })
      .returning();
    return NextResponse.json({ project });
  }

  // ---- AI mode ----
  const engine = aiEngine();

  // Free engine: nothing to pay, so no monthly limit. The model is built
  // when the editor calls /api/projects/:id/generate (it takes 1–3 minutes).
  if (engine === "free") {
    const [project] = await db
      .insert(projects)
      .values({ userId: user.id, name, mode, images, settings, status: "processing", progress: 0, aiTaskId: "free:pending" })
      .returning();
    return NextResponse.json({ project });
  }

  // Paid engine (Tripo): check the plan's monthly limit first.
  if (!usage.canUseAi) {
    return NextResponse.json(
      { error: `You have used all AI 3D models in your ${usage.plan.name} plan this month.` },
      { status: 403 }
    );
  }

  try {
    const taskId = await createModelTask(images);
    const [project] = await db
      .insert(projects)
      .values({
        userId: user.id,
        name,
        mode,
        images,
        settings: DEFAULT_SETTINGS,
        status: "processing",
        progress: 0,
        aiTaskId: taskId,
      })
      .returning();
    return NextResponse.json({ project });
  } catch (error) {
    console.error(error);
    const message = error instanceof Error ? error.message : "";
    return NextResponse.json(
      { error: `The AI service could not start. ${message || "Try again in a minute."}` },
      { status: 502 }
    );
  }
}
