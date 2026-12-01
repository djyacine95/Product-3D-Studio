import { redirect } from "next/navigation";
import { requireUser } from "@/lib/current-user";
import { getUsage } from "@/lib/usage";
import { aiEngine } from "@/lib/ai3d";
import { NewProductForm } from "@/components/studio/new-product-form";

export const metadata = { title: "New product — Turnable" };

export default async function NewProductPage() {
  const user = await requireUser("/studio/new");
  const usage = await getUsage(user);
  if (!usage.canCreateProject) redirect("/pricing");

  return (
    <div className="mx-auto max-w-5xl px-5 py-12">
      <h1 className="text-3xl font-bold">New product</h1>
      <p className="mt-2 max-w-2xl">
        One clear photo is enough: AI creates the full 3D model, including the sides you didn&apos;t photograph.
      </p>
      <NewProductForm
        engine={aiEngine()}
        aiAvailable={aiEngine() === "free" || usage.canUseAi}
        aiReason={`You've used all ${usage.plan.aiPerMonth} AI 3D models in your plan this month.`}
      />
    </div>
  );
}
