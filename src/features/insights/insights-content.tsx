import { Notice } from "@/components/ui";
import { unstable_rethrow } from "next/navigation";
import { loadPlanningContext, type PlanningContext } from "@/features/shared/planning-context";
import { loadWins, type WinsData } from "./server/wins";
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
  return (
    <div className="space-y-5 lg:space-y-6">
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
