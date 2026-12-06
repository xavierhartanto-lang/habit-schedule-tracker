import type { CelebrationKind } from "@/lib/celebrate/rules";
import { cn } from "@/lib/utils/cn";
import { CalendarCheck2, Check, CheckCheck, ListChecks, Repeat2, Sparkles, Target, type LucideIcon } from "lucide-react";

const ICON: Record<CelebrationKind, LucideIcon> = {
  task_done: Check,
  task_high: Check,
  checkin_yes: Check,
  session_done: Check,
  ai_done: Check,
  task_repeat: Repeat2,
  steps_done: ListChecks,
  list_clear: CheckCheck,
  habit_week: Repeat2,
  habits_all: CheckCheck,
  goal_done: Target,
  plan_set: CalendarCheck2,
  week_wrapped: Sparkles,
};

const SPARKS = [0, 45, 90, 135, 180, 225, 270, 315];

/**
 * The one visual every celebration shares: an indigo seal whose icon draws
 * itself in, with a thin ripple. Moments add eight short sparks (not
 * confetti): same accent, same stroke weight as the icons.
 */
export function Seal({ kind, size }: { kind: CelebrationKind; size: "toast" | "moment" }) {
  const Icon = ICON[kind];
  const big = size === "moment";
  return (
    <span aria-hidden className={cn("relative grid shrink-0 place-items-center", big ? "size-[76px]" : "size-10")}>
      <span className="seal-ripple absolute inset-0 rounded-full border-2 border-accent" />
      {big && <span className="seal-ripple seal-ripple-2 absolute inset-0 rounded-full border border-accent" />}
      {big &&
        SPARKS.map((a, i) => (
          <span
            key={a}
            className={cn("seal-spark absolute left-1/2 top-1/2 h-[7px] w-[2.5px] rounded-full", i % 2 ? "bg-accent-2" : "bg-accent")}
            style={{ "--a": `${a}deg` } as React.CSSProperties}
          />
        ))}
      <span
        className={cn(
          "seal-pop relative grid size-full place-items-center rounded-full bg-accent text-on-accent",
          big ? "shadow-[0_12px_32px_-10px_var(--accent)]" : "shadow-[0_6px_16px_-8px_var(--accent)]",
        )}
      >
        <Icon className={cn("seal-draw", big ? "size-9" : "size-5")} strokeWidth={big ? 2.6 : 2.8} />
      </span>
    </span>
  );
}
