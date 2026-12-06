import { Notice } from "@/components/ui";
import { unstable_rethrow } from "next/navigation";
import { loadPlanningContext, type PlanningContext } from "@/features/shared/planning-context";
import { loadWins, type WinsData } from "./server/wins";
import { CelebrateOnMount } from "@/features/celebrate/celebrate-on-mount";
import type { WeekWins } from "@/lib/insights/wins";
import { AskAboutWeek, DoneCard, GoalsCard, HabitsCard, HighlightCard, TimeCard, WinsHero } from "./wins-view";

/**
 * Insights: the week's wins, drawn. Real check-offs only. The assistant
 * reads the same numbers for "how did my week go?". Render inside <Suspense>.
 */
export async function InsightsContent({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const week = (await searchParams).week === "last" ? "last" : "this";
  let ctx: PlanningContext;
  let data: WinsData | null = null;
  try {
    ctx = await loadPlanningContext();
    if (ctx.state === "ready") {
      data = await loadWins({ userId: ctx.userId, timeZone: ctx.timeZone, weekStartsOn: ctx.weekStartsOn, todayKey: ctx.todayKey, areas: ctx.areas });
    }
  } catch (error) {
    unstable_rethrow(error); // Let Next handle its own prerender signals.
    console.error("[insights] load failed", error);
    return <Notice tone="danger">Couldn&apos;t load your week. Refresh to try again.</Notice>;
  }
  if (ctx.state === "preview") return <Notice>Preview mode: connect Supabase to see your own week.</Notice>;
  if (ctx.state !== "ready" || !data) return <Notice>Sign in to see your week.</Notice>;

  const w = week === "last" ? data.lastWeek : data.thisWeek;
  const wrap = weekWrapped(data.lastWeek);
  return (
    <div className="space-y-5 lg:space-y-6">
      {wrap && <CelebrateOnMount request={wrap} />}
      <WinsHero wins={w} />
      <div className="grid gap-5 lg:grid-cols-5 lg:gap-6">
        <div className="space-y-5 lg:col-span-2 lg:space-y-6">
          <HighlightCard highlight={w.highlight} current={w.current} />
          <TimeCard areas={w.areas} total={w.areaMinutes} current={w.current} />
          <GoalsCard goals={w.goals} />
          <div className="hidden lg:block">
            <AskAboutWeek />
          </div>
        </div>
        <div className="space-y-5 lg:col-span-3 lg:space-y-6">
          <HabitsCard habits={w.habits} />
          <DoneCard tasks={w.tasks} current={w.current} />
        </div>
      </div>
      <div className="lg:hidden">
        <AskAboutWeek />
      </div>
    </div>
  );
}

/** The first Insights visit of a new week wraps the last one, once, if there's something to wrap. */
function weekWrapped(w: WeekWins) {
  if (w.total < 3) return null;
  const n = (count: number, one: string, many = `${one}s`) => (count ? `${count} ${count === 1 ? one : many}` : null);
  const detail = [n(w.tasks.length, "task"), n(w.habitCheckIns, "habit check-in"), n(w.sessions.count, "session")].filter(Boolean).join(" · ");
  return { kind: "week_wrapped" as const, title: `${w.total} things done`, detail, key: `week_wrapped:${w.weekStart}` };
}
