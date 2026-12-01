/**
 * GET /api/projects/:id/status
 * The editor calls this every few seconds while the AI builds a model.
 * When the AI is done, we immediately copy the 3D file and its preview
 * image to our own storage, because the AI service's links expire quickly.
 */
import { NextResponse } from "next/server";
import { and, eq } from "drizzle-orm";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { auth } from "@/auth";
import { getModelTask } from "@/lib/ai3d";
import { saveFile } from "@/lib/storage";

type Context = { params: Promise<{ id: string }> };

async function copyToStorage(url: string, name: string, contentType: string) {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Download failed (${res.status})`);
  return saveFile(name, await res.arrayBuffer(), contentType);
}

export async function GET(_request: Request, { params }: Context) {
  const session = await auth();
  if (!session?.user?.id) return NextResponse.json({ error: "Please sign in first." }, { status: 401 });
  const { id } = await params;

  const [project] = await db
    .select()
    .from(projects)
    .where(and(eq(projects.id, id), eq(projects.userId, session.user.id)));
  if (!project) return NextResponse.json({ error: "Project not found." }, { status: 404 });

  // Nothing to check for photo projects or finished AI projects.
  if (project.status !== "processing" || !project.aiTaskId) {
    return NextResponse.json({ project });
  }

  // Free engine: the /generate request updates the project itself.
  if (project.aiTaskId.startsWith("free:")) {
    const stuckFor = Date.now() - project.updatedAt.getTime();
    if (project.aiTaskId === "free:running" && stuckFor > 8 * 60 * 1000) {
      const [updated] = await db
        .update(projects)
        .set({ status: "failed", errorMessage: "The free 3D AI took too long. Please try again.", updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();
      return NextResponse.json({ project: updated });
    }
    return NextResponse.json({ project });
  }

  const update = async (values: Partial<typeof projects.$inferInsert>) => {
    const [updated] = await db
      .update(projects)
      .set({ ...values, updatedAt: new Date() })
      .where(eq(projects.id, id))
      .returning();
    return NextResponse.json({ project: updated });
  };

  try {
    const task = await getModelTask(project.aiTaskId);

    if (task.status === "success" && task.modelUrl) {
      const modelUrl = await copyToStorage(task.modelUrl, `models/${project.id}.glb`, "model/gltf-binary");
      const thumbnailUrl = task.previewUrl
        ? await copyToStorage(task.previewUrl, `previews/${project.id}.png`, "image/png").catch(() => null)
        : null;
      return update({ status: "ready", progress: 100, modelUrl, thumbnailUrl });
    }

    if (["failed", "cancelled", "banned", "expired"].includes(task.status)) {
      return update({
        status: "failed",
        errorMessage: task.error || "The AI could not build this model. Try a clearer photo.",
      });
    }

    // Still working: save the progress so the dashboard can show it.
    return update({ progress: task.progress });
  } catch (error) {
    console.error(error);
    return NextResponse.json({ project }); // try again on the next check
  }
}
