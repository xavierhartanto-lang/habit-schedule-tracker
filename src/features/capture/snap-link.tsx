import { cn } from "@/lib/utils/cn";
import { Camera } from "lucide-react";
import Link from "next/link";

/** Home's way into Snap to plan, beside the Ask AI button. */
export function SnapLink({ shape, className }: { shape: "round" | "tile"; className?: string }) {
  return (
    <Link
      href="/capture"
      aria-label="Snap to plan: photo of a syllabus or flyer"
      title="Snap to plan"
      className={cn(
        "grid shrink-0 place-items-center bg-surface text-accent shadow-card transition-transform duration-150 active:scale-95",
        shape === "round" ? "size-12 rounded-full" : "size-14 rounded-2xl border border-accent/25 dark:border-accent/35",
        className,
      )}
    >
      <Camera className="size-[22px]" strokeWidth={2} />
    </Link>
  );
}
