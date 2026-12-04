import { loadHomeData } from "../home-data";
import { loadHomeIntel } from "../home-intel";
import { RailNote, RailSection } from "../rail-section";
import { SectionCard } from "./sections";

/**
 * The adaptive part of Home (Layer B, then Layer C), beside "Your today"
 * on desktop and under it on phones. Tasks below it stay put (Layer A).
 * Render inside <Suspense>.
 */
/**
 * Home stays calm: only what needs action today (the adaptive layer), and
 * at most two of those. The context layer (progress, coming up, goals)
 * belongs to Insights and Calendar.
 */
const HOME_MAX_SECTIONS = 2;

/** The adaptive sections Home shows, in order. Shared so the Tasks card can skip what they already list. */
export function shownSections(layout: NonNullable<Awaited<ReturnType<typeof loadHomeIntel>>["layout"]>) {
  return layout.sections.filter((s) => s.layer === "adaptive").slice(0, HOME_MAX_SECTIONS);
}

/** Task ids the shown adaptive sections already list, so Home never repeats a task. */
export function taskIdsShown(layout: Parameters<typeof shownSections>[0]): Set<string> {
  const ids = new Set<string>();
  for (const s of shownSections(layout)) {
    if (s.kind === "focus") {
      ids.add(s.data.taskId);
      for (const t of s.data.then) ids.add(t.taskId);
    } else if (s.kind === "deadlines") {
      for (const i of s.data.items) if (i.kind === "task") ids.add(i.id);
    } else if (s.kind === "check_in") {
      for (const i of s.data.items) ids.add(i.taskId);
    }
  }
  return ids;
}

export async function AdaptiveRail() {
  const [{ ctx, error }, intel] = await Promise.all([loadHomeData(), loadHomeIntel()]);
  if (ctx.state !== "ready") return null;
  if (error || !intel.layout) {
    return (
      <RailSection title="What matters now">
        <RailNote tone={error ? "danger" : "muted"}>
          {error ? "Couldn't load your plan. Refresh to try again." : "Suggestions are unavailable right now. Your calendar and tasks still work."}
        </RailNote>
      </RailSection>
    );
  }
  const view = { timeZone: ctx.timeZone, todayKey: ctx.todayKey, areas: ctx.areas };
  return (
    <>
      {shownSections(intel.layout).map((s) => (
          <SectionCard key={s.id} section={s} ctx={view} />
        ))}
    </>
  );
}
