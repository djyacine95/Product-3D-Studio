/**
 * POST /api/projects/:id/generate
 * Builds the model with the FREE engine (TRELLIS on Hugging Face).
 * The editor calls this once when it opens a project that's waiting.
 * The request stays open for 1–3 minutes while the AI works, then saves the
 * 3D file. Body { retry: true } starts a failed project again.
 */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { auth } from "@/auth";
import { generateFreeModel } from "@/lib/free3d";
import { saveFile } from "@/lib/storage";

// Allow this request to run for up to 5 minutes (the Vercel maximum on the free plan)
export const maxDuration = 300;

type Context = { params: Promise<{ id: string }> };

export async function POST(request: Request, { params }: Context) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  const { id } = await params;
  const { retry } = (await request.json().catch(() => ({}))) as { retry?: boolean };
  const mine = and(eq(projects.id, id), eq(projects.userId, session.user.id));

  if (retry) {
    await db
      .update(projects)
      .set({ status: "processing", progress: 0, errorMessage: null, aiTaskId: "free:pending", updatedAt: new Date() })
      .where(and(mine, eq(projects.status, "failed"), eq(projects.mode, "ai")));
  }

  // "Claim" the job: only one request can switch it from pending to running,
  // so opening the editor twice never starts two generations.
  const [claimed] = await db
    .update(projects)
    .set({ aiTaskId: "free:running", progress: 2, updatedAt: new Date() })
    .where(and(mine, eq(projects.aiTaskId, "free:pending")))
    .returning();

  if (!claimed) {
    const [current] = await db.select().from(projects).where(mine);
    if (!current) return NextResponse.json({ error: "Project not found." }, { status: 404 });
    return NextResponse.json({ project: current });
  }

  let lastProgress = 0;
  const saveProgress = async (progress: number) => {
    if (progress <= lastProgress) return;
    lastProgress = progress;
    await db.update(projects).set({ progress, updatedAt: new Date() }).where(eq(projects.id, id));
  };

  try {
    if (!claimed.images.front) throw new Error("This product has no main photo.");
    const glb = await generateFreeModel(claimed.images.front, (p) => void saveProgress(p));
    const modelUrl = await saveFile(`models/${id}.glb`, glb, "model/gltf-binary");
    const [project] = await db
      .update(projects)
      .set({ status: "ready", progress: 100, modelUrl, aiTaskId: "free:done", updatedAt: new Date() })
      .where(eq(projects.id, id))
      .returning();
    return NextResponse.json({ project });
  } catch (error) {
    console.error(error);
    const [project] = await db
      .update(projects)
      .set({
        status: "failed",
        aiTaskId: "free:failed",
        errorMessage: error instanceof Error ? error.message : "The free 3D AI could not build this model.",
        updatedAt: new Date(),
      })
      .where(eq(projects.id, id))
      .returning();
    return NextResponse.json({ project });
  }
}
