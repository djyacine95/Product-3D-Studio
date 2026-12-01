import { redirect } from "next/navigation";
import { requireUser } from "@/lib/current-user";
import { getUsage } from "@/lib/usage";
import { isAiConfigured } from "@/lib/ai3d";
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
        Extra angles are optional and make it more accurate.
      </p>
      <NewProductForm
        aiAvailable={isAiConfigured() && usage.canUseAi}
        aiReason={
          !isAiConfigured()
            ? "Not set up yet: add TRIPO_API_KEY to .env.local (see the README)."
            : `You've used all ${usage.plan.aiPerMonth} AI 3D models in your plan this month.`
        }
      />
    </div>
  );
}
