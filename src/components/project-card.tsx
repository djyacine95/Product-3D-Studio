"use client";
/** One product on the dashboard: opens the editor, with a delete button. */
import { useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Loader2, Sparkles, Trash2 } from "lucide-react";

type Props = {
  project: {
    id: string;
    name: string;
    mode: string;
    status: string;
    progress: number;
    preview: string | null;
    updatedAt: string;
  };
};

export function ProjectCard({ project: p }: Props) {
  const router = useRouter();
  const [deleting, setDeleting] = useState(false);

  async function remove() {
    if (!window.confirm(`Delete "${p.name}"? This can't be undone.`)) return;
    setDeleting(true);
    await fetch(`/api/projects/${p.id}`, { method: "DELETE" });
    router.refresh(); // reload the list from the server
  }

  return (
    <li className={`panel group relative overflow-hidden hover:border-primary ${deleting ? "opacity-50" : ""}`}>
      <Link href={`/studio/${p.id}`} className="block">
        <div className="checkerboard aspect-[4/3]">
          {p.preview && (
            // eslint-disable-next-line @next/next/no-img-element
            <img src={p.preview} alt="" className="h-full w-full object-contain p-4" />
          )}
        </div>
        <div className="flex items-center justify-between gap-2 p-4 pr-14">
          <div className="min-w-0">
            <p className="truncate font-semibold text-ink group-hover:text-primary">{p.name}</p>
            <p className="text-xs text-muted">Edited {p.updatedAt}</p>
          </div>
          {p.mode === "ai" && (
            <span className="flex shrink-0 items-center gap-1 rounded-full bg-lilac px-2.5 py-1 text-xs font-semibold text-primary">
              <Sparkles className="size-3" />
              {p.status === "processing" ? `Building ${p.progress}%` : p.status === "failed" ? "Failed" : "AI"}
            </span>
          )}
        </div>
      </Link>
      <button
        onClick={remove}
        disabled={deleting}
        aria-label={`Delete ${p.name}`}
        title="Delete"
        className="absolute right-3 bottom-3.5 grid size-9 place-items-center rounded-full text-muted hover:bg-danger/10 hover:text-danger"
      >
        {deleting ? <Loader2 className="size-4 animate-spin" /> : <Trash2 className="size-4" />}
      </button>
    </li>
  );
}
