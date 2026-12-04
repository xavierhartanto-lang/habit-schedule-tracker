import { Card, CardBody, CardHeader } from "@/components/ui";
import { formatDateKey } from "@/lib/scheduling/zoned";
import type { AreaWin, DoneTask, GoalWin, HabitWeek, Highlight, WeekWins, WinDay } from "@/lib/insights/wins";
import { duration } from "@/lib/proactive/text";
import { shortDuration } from "@/features/assistant/plan-visual";
import { cn } from "@/lib/utils/cn";
import { ArrowUpRight, Check, CheckCircle2, Clock3, Repeat2, Sparkles, Star, Target } from "lucide-react";
import Link from "next/link";

/**
 * Insights as a weekly celebration: what got done, drawn more than
 * written. Only real check-offs count (lib/insights/wins.ts). Nothing here
 * counts misses, shows a streak or says behind: a day without a check-in is
 * just a quiet dot.
 */

const TONE = {
  task: { color: "var(--accent)", soft: "var(--accent-soft)", ink: "text-accent-ink", label: "Tasks" },
  habit: { color: "var(--success)", soft: "var(--success-soft)", ink: "text-success", label: "Habits" },
  focus: { color: "var(--area-amber)", soft: "var(--area-amber-soft)", ink: "text-[var(--area-amber)]", label: "Focus" },
} as const;

const HERO =
  "relative isolate min-w-0 overflow-hidden rounded-[28px] border border-border/70 bg-surface p-5 shadow-card dark:border-border sm:p-7 lg:p-8";

const weekday = (key: string, style: "narrow" | "short" | "long" = "short") => formatDateKey(key, { weekday: style }, "en-US");
const monthDay = (key: string) => formatDateKey(key, { month: "short", day: "numeric" }, "en-US");

function Glow() {
  return (
    <>
      <span
        aria-hidden
        className="pointer-events-none absolute -right-24 -top-32 -z-10 size-[420px] rounded-full bg-[radial-gradient(closest-side,var(--accent),transparent)] opacity-[0.12] dark:opacity-[0.18]"
      />
      <span
        aria-hidden
        className="pointer-events-none absolute -bottom-40 -left-24 -z-10 size-[360px] rounded-full bg-[radial-gradient(closest-side,var(--success),transparent)] opacity-[0.07] dark:opacity-[0.10]"
      />
    </>
  );
}

function WeekSwitch({ current }: { current: boolean }) {
  const item = (active: boolean) =>
    cn(
      "inline-flex h-8 items-center rounded-[10px] px-3 text-[13px] font-medium transition-[background-color,color,box-shadow] duration-150 pointer-coarse:h-9",
      active ? "bg-surface text-ink shadow-card ring-1 ring-inset ring-border" : "text-ink-3 hover:text-ink-2",
    );
  return (
    <nav aria-label="Which week" className="flex shrink-0 rounded-xl border border-border bg-surface-2 p-0.5">
      <Link href="/insights" className={item(current)} aria-current={current ? "page" : undefined} scroll={false}>
        This week
      </Link>
      <Link href="/insights?week=last" className={item(!current)} aria-current={!current ? "page" : undefined} scroll={false}>
        Last week
      </Link>
    </nav>
  );
}

function StatPill({ kind, value, label }: { kind: keyof typeof TONE; value: string; label: string }) {
  const Icon = kind === "task" ? CheckCircle2 : kind === "habit" ? Repeat2 : Clock3;
  const t = TONE[kind];
  return (
    <div className="min-w-0 rounded-2xl border border-border/70 bg-surface/70 px-3 py-2.5 backdrop-blur-sm dark:border-border sm:px-3.5">
      <div className="flex items-center gap-2">
        <span className="grid size-7 shrink-0 place-items-center rounded-lg" style={{ background: t.soft, color: t.color }}>
          <Icon aria-hidden className="size-4" strokeWidth={2.2} />
        </span>
        <p className="whitespace-nowrap text-[17px] font-semibold leading-none tracking-[-0.02em] tabular-nums text-ink">{value}</p>
      </div>
      <p className="mt-1.5 text-[11.5px] leading-none text-ink-3">{label}</p>
    </div>
  );
}

const MAX_TILES = 9;

/** One day: a little stack of tiles, one per win, colored by kind. */
function DayColumn({ day }: { day: WinDay }) {
  const tiles = [
    ...Array.from({ length: day.tasks }, () => "task" as const),
    ...Array.from({ length: day.sessions }, () => "focus" as const),
    ...Array.from({ length: day.habits }, () => "habit" as const),
  ];
  const shown = tiles.slice(0, MAX_TILES);
  const more = tiles.length - shown.length;
  const label = `${weekday(day.date, "long")}: ${day.tasks} task${day.tasks === 1 ? "" : "s"}, ${day.habits} habit check-in${day.habits === 1 ? "" : "s"}, ${day.sessions} session${day.sessions === 1 ? "" : "s"}`;
  return (
    <li className="flex min-w-0 flex-1 flex-col items-center gap-2" aria-label={day.future ? `${weekday(day.date, "long")}: still ahead` : label}>
      <div className="flex h-[132px] w-full max-w-[52px] flex-col-reverse items-stretch gap-[3px] sm:h-[148px]">
        {day.future ? (
          <span className="h-full rounded-xl border border-dashed border-border" />
        ) : shown.length ? (
          <>
            {shown.map((k, i) => (
              <span
                key={i}
                className="h-[11px] shrink-0 rounded-[4px] animate-pop-in motion-reduce:animate-none sm:h-[13px]"
                style={{ background: TONE[k].color, animationDelay: `${i * 35}ms` }}
              />
            ))}
            {more > 0 && <span className="text-center text-[10.5px] font-semibold tabular-nums text-ink-3">+{more}</span>}
          </>
        ) : (
          <span className="mx-auto mb-0.5 size-1.5 rounded-full bg-border-strong" />
        )}
      </div>
      <span
        className={cn(
          "grid size-7 place-items-center rounded-full text-[11.5px] font-semibold",
          day.isToday ? "bg-accent text-on-accent" : day.future ? "text-ink-3/70" : "text-ink-2",
        )}
      >
        {weekday(day.date, "narrow")}
      </span>
    </li>
  );
}

export function WinsHero({ wins }: { wins: WeekWins }) {
  const habitDone = wins.habitCheckIns;
  return (
    <section className={cn(HERO, "animate-fade-up")} aria-labelledby="wins-headline">
      <Glow />
      <div className="flex items-start justify-between gap-3">
        <p className="pt-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">
          {monthDay(wins.weekStart)} – {monthDay(wins.weekEnd)}
        </p>
        <WeekSwitch current={wins.current} />
      </div>

      <div className="mt-4 flex flex-col gap-6 lg:flex-row lg:items-end lg:justify-between lg:gap-10">
        <div className="min-w-0 lg:max-w-[25rem]">
          <div className="flex items-end gap-3">
            <span className="text-[56px] font-bold leading-[0.9] tracking-[-0.04em] tabular-nums text-ink sm:text-[64px]">{wins.total}</span>
            <span className="pb-1.5 text-[15px] font-semibold text-ink-2">{wins.total === 1 ? "win" : "wins"}</span>
          </div>
          <h2 id="wins-headline" className="mt-3 text-[22px] font-bold leading-tight tracking-[-0.025em] text-ink sm:text-[26px]">
            {wins.headline}
          </h2>
          {wins.subline && <p className="mt-1.5 text-[14px] leading-relaxed text-ink-3">{wins.subline}</p>}
          <div className="mt-5 grid grid-cols-3 gap-2">
            <StatPill kind="task" value={String(wins.tasks.length)} label={wins.tasks.length === 1 ? "task" : "tasks"} />
            <StatPill kind="habit" value={String(habitDone)} label={habitDone === 1 ? "check-in" : "check-ins"} />
            <StatPill kind="focus" value={wins.sessions.minutes ? shortDuration(wins.sessions.minutes) : "0"} label="focused" />
          </div>
        </div>

        <div className="min-w-0 flex-1 lg:max-w-[460px]">
          <ol className="flex items-end gap-1.5 sm:gap-2.5" aria-label="Wins by day">
            {wins.days.map((d) => (
              <DayColumn key={d.date} day={d} />
            ))}
          </ol>
          <div className="mt-3 flex flex-wrap justify-center gap-x-4 gap-y-1 text-[11.5px] text-ink-3 lg:justify-end">
            {(["task", "habit", "focus"] as const).map((k) => (
              <span key={k} className="inline-flex items-center gap-1.5">
                <span className="size-2.5 rounded-[3px]" style={{ background: TONE[k].color }} />
                {TONE[k].label}
              </span>
            ))}
          </div>
        </div>
      </div>
    </section>
  );
}

export function HighlightCard({ highlight, current }: { highlight: Highlight | null; current: boolean }) {
  if (!highlight) {
    return (
      <Card className="relative overflow-hidden">
        <CardBody className="flex items-center gap-4 py-6">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent-soft text-accent">
            <Sparkles aria-hidden className="size-5" />
          </span>
          <div className="min-w-0">
            <p className="text-[15px] font-semibold tracking-[-0.015em] text-ink">{current ? "Your first win is close" : "A calm week"}</p>
            <p className="mt-0.5 text-[13px] leading-relaxed text-ink-3">
              {current ? "Check off a task or a habit and it lands here." : "Rest weeks are part of the plan too."}
            </p>
          </div>
        </CardBody>
      </Card>
    );
  }
  const Icon = highlight.kind === "habit" ? Repeat2 : highlight.kind === "focus" ? Clock3 : highlight.kind === "area" ? Target : Star;
  return (
    <Card className="relative isolate overflow-hidden">
      <span aria-hidden className="pointer-events-none absolute inset-0 -z-10 bg-[linear-gradient(135deg,var(--accent-soft),transparent_65%)] opacity-80 dark:opacity-60" />
      <CardBody className="py-6">
        <p className="flex items-center gap-1.5 text-[11.5px] font-semibold uppercase tracking-[0.08em] text-accent-ink">
          <Sparkles aria-hidden className="size-3.5" /> Biggest win
        </p>
        <div className="mt-3 flex items-start gap-3.5">
          <span className="grid size-12 shrink-0 place-items-center rounded-2xl bg-accent text-on-accent shadow-[0_10px_24px_-12px_var(--accent)]">
            <Icon aria-hidden className="size-[22px]" strokeWidth={2.2} />
          </span>
          <div className="min-w-0">
            <p className="text-[18px] font-semibold leading-snug tracking-[-0.02em] text-ink">{highlight.title}</p>
            <p className="mt-1 text-[13px] text-ink-3">{highlight.detail}</p>
          </div>
        </div>
      </CardBody>
    </Card>
  );
}

function Ring({ done, target, met }: { done: number; target: number; met: boolean }) {
  const r = 22;
  const c = 2 * Math.PI * r;
  const share = target ? Math.min(1, done / target) : 0;
  return (
    <div className="relative size-14 shrink-0">
      <svg viewBox="0 0 56 56" className="size-14 -rotate-90" aria-hidden>
        <circle cx="28" cy="28" r={r} fill="none" stroke="var(--surface-2)" strokeWidth="6" />
        {share > 0 && (
          <circle
            cx="28"
            cy="28"
            r={r}
            fill="none"
            stroke="var(--success)"
            strokeWidth="6"
            strokeLinecap="round"
            strokeDasharray={`${share * c} ${c}`}
          />
        )}
      </svg>
      <span className="absolute inset-0 grid place-items-center">
        {met ? (
          <Check aria-hidden className="size-5 text-success" strokeWidth={3} />
        ) : (
          <span className="text-[12px] font-semibold tabular-nums text-ink-2">
            {done}/{target}
          </span>
        )}
      </span>
    </div>
  );
}

function HabitTile({ habit }: { habit: HabitWeek }) {
  return (
    <li className="flex items-center gap-3.5 rounded-2xl border border-border/70 bg-surface-2/50 p-3 dark:border-border">
      <Ring done={habit.done} target={habit.target} met={habit.met} />
      <div className="min-w-0 flex-1">
        <p className="truncate text-[14px] font-semibold tracking-[-0.01em] text-ink">{habit.title}</p>
        <p className="mt-0.5 truncate text-[12px] text-ink-3">
          {habit.met ? "Kept every planned day" : `${habit.done} of ${habit.target}`} · {habit.cadence}
        </p>
        <ol className="mt-2 flex gap-1" aria-label={`${habit.title} this week`}>
          {habit.days.map((d) => (
            <li
              key={d.date}
              title={`${weekday(d.date, "long")}${d.done ? ": done" : ""}`}
              className={cn(
                "grid size-[18px] place-items-center rounded-[6px] text-[9px] font-semibold",
                d.done ? "bg-success text-white" : d.future ? "border border-dashed border-border text-ink-3/60" : d.planned ? "bg-surface-2 text-ink-3 ring-1 ring-inset ring-border" : "text-ink-3/50",
              )}
            >
              <span className="sr-only">
                {weekday(d.date, "long")}
                {d.done ? " done" : ""}
              </span>
              <span aria-hidden>{weekday(d.date, "narrow")}</span>
            </li>
          ))}
        </ol>
      </div>
    </li>
  );
}

export function HabitsCard({ habits }: { habits: HabitWeek[] }) {
  const kept = habits.filter((h) => h.met).length;
  return (
    <Card>
      <CardHeader
        title="Habits"
        description={habits.length ? (kept ? `${kept} kept every planned day` : "Every check-in counts") : undefined}
        action={
          <Link href="/habits" className="-my-1 inline-flex items-center gap-1 rounded px-1 py-1 text-[12.5px] font-medium text-ink-3 transition-colors hover:text-accent-ink">
            Open <ArrowUpRight className="size-3.5" />
          </Link>
        }
      />
      <CardBody>
        {habits.length ? (
          <ul className="grid gap-2.5 sm:grid-cols-2">
            {habits.map((h) => (
              <HabitTile key={h.id} habit={h} />
            ))}
          </ul>
        ) : (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[13px] leading-relaxed text-ink-3">
            No habits yet. Tell Whitespace something like “read 20 minutes a day” and it tracks it here.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

const MAX_DONE = 8;

function DoneRow({ task }: { task: DoneTask }) {
  return (
    <li className="flex items-center gap-3 py-2.5">
      <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent text-on-accent">
        <Check aria-hidden className="size-3.5" strokeWidth={3} />
      </span>
      <span className="min-w-0 flex-1 truncate text-[14px] text-ink">{task.title}</span>
      {task.priority === "high" && (
        <span className="shrink-0 rounded-full bg-accent-soft px-2 py-0.5 text-[11px] font-semibold text-accent-ink">High</span>
      )}
      <span className="flex shrink-0 items-center gap-1.5 text-[12px] tabular-nums text-ink-3">
        <span className="size-2 rounded-full" style={{ background: task.color }} aria-hidden />
        {weekday(task.date)}
      </span>
    </li>
  );
}

export function DoneCard({ tasks, current }: { tasks: DoneTask[]; current: boolean }) {
  const recent = [...tasks].reverse();
  return (
    <Card>
      <CardHeader title="Checked off" description={tasks.length ? `${tasks.length} task${tasks.length === 1 ? "" : "s"} ${current ? "so far" : "last week"}` : undefined} />
      <CardBody className="pt-2">
        {tasks.length ? (
          <>
            <ul className="divide-y divide-border">
              {recent.slice(0, MAX_DONE).map((t) => (
                <DoneRow key={`${t.id}:${t.date}`} task={t} />
              ))}
            </ul>
            {recent.length > MAX_DONE && (
              <details className="group">
                <summary className="cursor-pointer list-none py-2 text-[12.5px] font-medium text-ink-3 hover:text-accent-ink [&::-webkit-details-marker]:hidden">
                  <span className="group-open:hidden">Show {recent.length - MAX_DONE} more</span>
                  <span className="hidden group-open:inline">Show less</span>
                </summary>
                <ul className="divide-y divide-border border-t border-border">
                  {recent.slice(MAX_DONE).map((t) => (
                    <DoneRow key={`${t.id}:${t.date}`} task={t} />
                  ))}
                </ul>
              </details>
            )}
          </>
        ) : (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[13px] leading-relaxed text-ink-3">
            {current ? "Nothing checked off yet. Say “I finished the lab report” and it shows up here." : "No tasks checked off that week."}
          </p>
        )}
      </CardBody>
    </Card>
  );
}

export function TimeCard({ areas, total, current }: { areas: AreaWin[]; total: number; current: boolean }) {
  return (
    <Card>
      <CardHeader title="Where your time went" description={total ? `${duration(total)} ${current ? "so far" : ""}`.trim() : undefined} />
      <CardBody>
        {areas.length ? (
          <>
            <div className="flex h-4 w-full gap-[3px] overflow-hidden rounded-full" role="img" aria-label="Time by life area">
              {areas.map((a) => (
                <span key={a.areaId ?? "none"} className="h-full first:rounded-l-full last:rounded-r-full" style={{ width: `${(a.minutes / total) * 100}%`, background: a.color }} />
              ))}
            </div>
            <ul className="mt-4 grid grid-cols-2 gap-x-4 gap-y-2.5">
              {areas.slice(0, 8).map((a) => (
                <li key={a.areaId ?? "none"} className="flex min-w-0 items-center gap-2">
                  <span className="size-2.5 shrink-0 rounded-full" style={{ background: a.color }} aria-hidden />
                  <span className="min-w-0 flex-1 truncate text-[13px] text-ink-2">{a.name}</span>
                  <span className="shrink-0 text-[12.5px] font-medium tabular-nums text-ink">{shortDuration(a.minutes)}</span>
                </li>
              ))}
            </ul>
            <p className="mt-4 text-[11.5px] text-ink-3">Past events and finished sessions.</p>
          </>
        ) : (
          <p className="rounded-xl border border-dashed border-border px-4 py-6 text-center text-[13px] leading-relaxed text-ink-3">
            Nothing timed has happened yet {current ? "this week" : "that week"}.
          </p>
        )}
      </CardBody>
    </Card>
  );
}

export function GoalsCard({ goals }: { goals: GoalWin[] }) {
  if (!goals.length) return null;
  return (
    <Card>
      <CardHeader title="Goals moved forward" />
      <CardBody className="space-y-4">
        {goals.map((g) => (
          <div key={g.id}>
            <div className="flex items-baseline justify-between gap-3">
              <p className="min-w-0 truncate text-[14px] font-medium text-ink">{g.title}</p>
              <p className="shrink-0 text-[12px] text-success">
                +{g.tasks} task{g.tasks === 1 ? "" : "s"}
              </p>
            </div>
            {g.progress !== null && (
              <div className="mt-2 h-2 overflow-hidden rounded-full bg-surface-2" role="img" aria-label={`${g.progress}% of the way`}>
                <span className="block h-full rounded-full" style={{ width: `${Math.max(4, g.progress)}%`, background: g.color }} />
              </div>
            )}
          </div>
        ))}
      </CardBody>
    </Card>
  );
}

export function AskAboutWeek() {
  return (
    <Link
      href="/assistant?ask=week"
      className="group flex items-center gap-3 rounded-[20px] border border-border/70 bg-surface px-5 py-4 shadow-card transition-[box-shadow,transform] duration-200 hover:shadow-[var(--shadow-md)] active:scale-[0.99] dark:border-border"
    >
      <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
        <Sparkles aria-hidden className="size-[18px]" />
      </span>
      <span className="min-w-0 flex-1">
        <span className="block text-[14px] font-semibold tracking-[-0.01em] text-ink">Ask about your week</span>
        <span className="block truncate text-[12.5px] text-ink-3">A quick debrief from Whitespace</span>
      </span>
      <ArrowUpRight aria-hidden className="size-4 text-ink-3 transition-colors group-hover:text-accent" />
    </Link>
  );
}
