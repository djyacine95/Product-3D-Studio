import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { Plus, Box } from "lucide-react";
import { ProjectCard } from "@/components/project-card";
import { db } from "@/db";
import { projects } from "@/db/schema";
import { requireUser } from "@/lib/current-user";
import { getUsage } from "@/lib/usage";
import { aiEngine } from "@/lib/ai3d";

export const metadata = { title: "My products — Turnable" };

export default async function DashboardPage() {
  const user = await requireUser("/dashboard");
  const usage = await getUsage(user);
  const list = await db
    .select()
    .from(projects)
    .where(eq(projects.userId, user.id))
    .orderBy(desc(projects.updatedAt));

  const limit = usage.plan.maxProjects === Infinity ? "unlimited" : usage.plan.maxProjects;

  return (
    <div className="mx-auto max-w-6xl px-5 py-12">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-bold">My products</h1>
          <p className="mt-1 text-sm text-muted">
            {usage.plan.name} plan, {usage.projectCount} of {limit} products
            {aiEngine() === "tripo" && `, ${usage.aiThisMonth} of ${usage.plan.aiPerMonth} AI 3D models this month`}
          </p>
        </div>
        {usage.canCreateProject ? (
          <Link href="/studio/new" className="btn-primary">
            <Plus className="size-4" /> New product
          </Link>
        ) : (
          <Link href="/pricing" className="btn-primary">
            Upgrade to add more products
          </Link>
        )}
      </div>

      {list.length === 0 ? (
        <div className="panel mt-10 flex flex-col items-center px-6 py-16 text-center">
          <Box className="size-10 text-primary" />
          <h2 className="mt-4 text-xl font-bold">No products yet</h2>
          <p className="mt-1 max-w-sm">Upload four photos of something you sell and see it in 3D in a few seconds.</p>
          <Link href="/studio/new" className="btn-primary mt-6">
            Create your first product
          </Link>
        </div>
      ) : (
        <ul className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((p) => (
            <ProjectCard
              key={p.id}
              project={{
                id: p.id,
                name: p.name,
                mode: p.mode,
                status: p.status,
                progress: p.progress,
                preview: p.thumbnailUrl ?? p.images.front ?? null,
                updatedAt: p.updatedAt.toLocaleDateString(),
              }}
            />
          ))}
        </ul>
      )}
    </div>
  );
}
