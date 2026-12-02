"use client";
/**
 * Step 1 of the studio: add photos, name the product, pick how to build it.
 * Only ONE photo is required. Extra angles are optional.
 */
import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ImagePlus, Loader2, X, Sparkles, Shapes } from "lucide-react";
import { uploadProductPhoto } from "@/lib/image";
import { VIEW_LABELS, VIEW_SLOTS, VIEW_TIPS, type ProductImages, type ViewSlot } from "@/lib/settings";

const EXTRA_SLOTS = VIEW_SLOTS.filter((s) => s !== "front");

export function NewProductForm({
  engine,
  aiAvailable,
  aiReason,
}: {
  engine: "tripo" | "free";
  aiAvailable: boolean;
  aiReason: string;
}) {
  const router = useRouter();
  const [name, setName] = useState("");
  const [images, setImages] = useState<ProductImages>({});
  const [color, setColor] = useState<string | undefined>(); // main color of the product
  const [uploading, setUploading] = useState<Partial<Record<ViewSlot, boolean>>>({});
  const [mode, setMode] = useState<"photo" | "ai">(aiAvailable ? "ai" : "photo");
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  // Start downloading the background-removal model as soon as the page opens
  useEffect(() => {
    import("@/lib/cutout").then((m) => m.preloadBackgroundRemover());
  }, []);

  async function handleFile(slot: ViewSlot, file?: File) {
    if (!file) return;
    setError("");
    setUploading((u) => ({ ...u, [slot]: true }));
    try {
      const { url, color } = await uploadProductPhoto(file);
      setImages((imgs) => ({ ...imgs, [slot]: url }));
      if (slot === "front") setColor(color);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setUploading((u) => ({ ...u, [slot]: false }));
    }
  }

  function removeImage(slot: ViewSlot) {
    setImages((imgs) => {
      const copy = { ...imgs };
      delete copy[slot];
      return copy;
    });
  }

  async function create() {
    setSaving(true);
    setError("");
    const res = await fetch("/api/projects", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ name: name || "Untitled product", mode, images, color }),
    });
    const json = await res.json();
    if (!res.ok) {
      setError(json.error ?? "Could not create the product.");
      setSaving(false);
      return;
    }
    router.push(`/studio/${json.project.id}`);
  }

  const busy = Object.values(uploading).some(Boolean);
  const slotProps = (slot: ViewSlot) => ({
    label: VIEW_LABELS[slot],
    tip: VIEW_TIPS[slot],
    url: images[slot],
    loading: uploading[slot],
    onFile: (f?: File) => handleFile(slot, f),
    onRemove: () => removeImage(slot),
  });

  return (
    <div className="mt-8 space-y-10">
      {/* ---------- Photos ---------- */}
      <section className="grid gap-6 md:grid-cols-[minmax(0,1fr)_minmax(0,1.3fr)]">
        <div>
          <h2 className="text-lg font-bold">Main photo</h2>
          <p className="text-sm text-muted">
            The whole product, well lit, on a plain surface. Shoot it straight from the front if you add the other
            angles. If this is your only photo, a 3/4 angle (front and one side visible) works best.
          </p>
          <div className="mt-3">
            <PhotoSlot {...slotProps("front")} large />
          </div>
        </div>
        <div>
          <h2 className="text-lg font-bold">More angles (optional)</h2>
          <p className="text-sm text-muted">
            {engine === "free"
              ? "Recommended: add the back, left and right. The AI then sees every side and builds the real shape, in your product's main color."
              : "They don't need to be perfect. Back, left and right help the AI get the shape exactly right."}
          </p>
          <div className="mt-3 grid grid-cols-3 gap-3">
            {EXTRA_SLOTS.map((slot) => (
              <PhotoSlot key={slot} {...slotProps(slot)} />
            ))}
          </div>
        </div>
      </section>

      {/* ---------- Name ---------- */}
      <section className="max-w-md">
        <label htmlFor="name" className="field-label">
          Product name
        </label>
        <input
          id="name"
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. Purple phone stand"
          maxLength={80}
          className="w-full rounded-xl border border-line bg-card px-4 py-2.5 outline-none focus:border-primary"
        />
      </section>

      {/* ---------- Build mode ---------- */}
      <section>
        <h2 className="text-lg font-bold">How should we build it?</h2>
        <div className="mt-3 grid gap-4 sm:grid-cols-2" role="radiogroup">
          <ModeOption
            selected={mode === "ai"}
            onSelect={() => aiAvailable && setMode("ai")}
            disabled={!aiAvailable}
            icon={<Sparkles className="size-5" />}
            title="AI 3D model (recommended)"
            text={
              !aiAvailable
                ? aiReason
                : engine === "free"
                  ? "Free: a complete 3D model in 1–3 minutes. Add the back, left and right photos for the most accurate shape."
                  : "A complete, realistic 3D model from your photos, ready in 1–3 minutes."
            }
          />
          <ModeOption
            selected={mode === "photo"}
            onSelect={() => setMode("photo")}
            icon={<Shapes className="size-5" />}
            title="Quick outline shape"
            text="Free and instant, but rough. Needs photos from the side and top, taken straight on."
          />
        </div>
      </section>

      {error && <p className="text-sm font-medium text-danger">{error}</p>}

      <div className="flex flex-wrap items-center gap-4">
        <button onClick={create} disabled={!images.front || busy || saving} className="btn-primary px-6 py-3">
          {saving && <Loader2 className="size-4 animate-spin" />}
          {mode === "ai" ? "Create 3D model" : "Build quick shape"}
        </button>
        {!images.front && <p className="text-sm text-muted">Add the main photo to continue.</p>}
      </div>
    </div>
  );
}

function PhotoSlot(props: {
  label: string;
  tip: string;
  url?: string;
  loading?: boolean;
  large?: boolean;
  onFile: (f?: File) => void;
  onRemove: () => void;
}) {
  const { label, tip, url, loading, large, onFile, onRemove } = props;
  return (
    <div className="relative">
      <label
        className={`flex aspect-square cursor-pointer flex-col items-center justify-center overflow-hidden rounded-2xl border-2 border-dashed text-sm transition-colors ${
          url ? "checkerboard border-line" : "border-line bg-card hover:border-primary hover:bg-lilac/50"
        }`}
        onDragOver={(e) => e.preventDefault()}
        onDrop={(e) => {
          e.preventDefault();
          onFile(e.dataTransfer.files[0]);
        }}
      >
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={`${label}, background removed`} className="h-full w-full object-contain p-3" />
        ) : loading ? (
          <>
            <Loader2 className="size-6 animate-spin text-primary" />
            <span className="mt-2 text-xs text-muted">Removing background…</span>
          </>
        ) : (
          <>
            <ImagePlus className={large ? "size-10 text-primary" : "size-6 text-primary"} />
            <span className={`mt-2 font-semibold text-ink ${large ? "text-base" : "text-xs"}`}>{label}</span>
            {large && <span className="mt-1 px-4 text-center text-xs text-muted">Click or drop a photo. {tip}</span>}
          </>
        )}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
      </label>
      {url && (
        <>
          <span className="absolute bottom-2 left-2 rounded-full bg-ink/80 px-2.5 py-1 text-xs font-semibold text-white">
            {label}
          </span>
          <button
            onClick={onRemove}
            aria-label={`Remove ${label} photo`}
            className="absolute top-2 right-2 grid size-7 place-items-center rounded-full bg-white/90 text-ink hover:text-danger"
          >
            <X className="size-4" />
          </button>
        </>
      )}
    </div>
  );
}

function ModeOption(props: {
  selected: boolean;
  onSelect: () => void;
  disabled?: boolean;
  icon: React.ReactNode;
  title: string;
  text: string;
}) {
  return (
    <button
      role="radio"
      aria-checked={props.selected}
      aria-disabled={props.disabled}
      onClick={props.onSelect}
      className={`rounded-2xl border-2 p-5 text-left transition-colors ${
        props.selected ? "border-primary bg-lilac/60" : "border-line bg-card"
      } ${props.disabled ? "cursor-not-allowed opacity-60" : "hover:border-primary"}`}
    >
      <span className="flex items-center gap-2 font-bold text-ink">
        <span className="text-primary">{props.icon}</span>
        {props.title}
      </span>
      <span className="mt-1.5 block text-sm">{props.text}</span>
    </button>
  );
}
