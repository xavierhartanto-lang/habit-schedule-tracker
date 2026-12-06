/**
 * Celebrations: when finishing something earns a moment, and when it doesn't.
 *
 * Pure and clock-free (callers pass `now`), so it's easy to test. The layer in
 * features/celebrate keeps the state in localStorage, one copy per device.
 *
 * Three sizes, one look:
 *  - tick:   the checkbox draws its check. Every time; not decided here.
 *  - toast:  a small card with a big drawn check and the thing's name.
 *  - moment: a centered card for real milestones. Rare by design.
 *
 * The rules exist so it never gets old: rapid check-offs fall back to ticks,
 * toasts need breathing room, moments are capped per day, and "once" moments
 * fire once per day or week. No points, no streak counters.
 */

export type CelebrationKind =
  | "task_done"
  | "task_repeat"
  | "task_high"
  | "steps_done"
  | "list_clear"
  | "checkin_yes"
  | "session_done"
  | "ai_done"
  | "habit_week"
  | "habits_all"
  | "goal_done"
  | "plan_set"
  | "week_wrapped";

export type CelebrationTier = "toast" | "moment";
export type CelebrationMode = "full" | "subtle" | "off";

export type CelebrationRequest = {
  kind: CelebrationKind;
  /** The thing that got finished, e.g. the task name. */
  title: string;
  /** Small line under the title. Falls back to the kind's label. */
  detail?: string;
  /** Show at most once per key (e.g. "habit_week:<id>:<weekStart>"). */
  key?: string;
};

type KindRule = {
  tier: CelebrationTier;
  /** Milestones are rarer by nature, so they skip toast spacing and burst rules. */
  milestone: boolean;
  /** When several fire at once (last task of the day), the highest rank wins. */
  rank: number;
  /** Fires once per day without a caller key. */
  oncePerDay?: boolean;
  label: string;
};

export const KIND_RULES: Record<CelebrationKind, KindRule> = {
  task_done: { tier: "toast", milestone: false, rank: 1, label: "Done" },
  task_repeat: { tier: "toast", milestone: false, rank: 1, label: "Done for now" },
  checkin_yes: { tier: "toast", milestone: false, rank: 1, label: "Done" },
  session_done: { tier: "toast", milestone: false, rank: 1, label: "Session done" },
  ai_done: { tier: "toast", milestone: false, rank: 1, label: "Checked off" },
  task_high: { tier: "moment", milestone: false, rank: 3, label: "High priority, done" },
  plan_set: { tier: "toast", milestone: true, rank: 2, label: "Plan set" },
  habit_week: { tier: "toast", milestone: true, rank: 2, label: "Weekly target hit" },
  steps_done: { tier: "moment", milestone: true, rank: 4, label: "Every step done" },
  list_clear: { tier: "moment", milestone: true, rank: 5, oncePerDay: true, label: "Today's list" },
  habits_all: { tier: "moment", milestone: true, rank: 5, oncePerDay: true, label: "Habits" },
  goal_done: { tier: "moment", milestone: true, rank: 6, label: "Goal reached" },
  week_wrapped: { tier: "moment", milestone: true, rank: 6, label: "Week wrapped" },
};

export const LIMITS = {
  /** Plain toasts need this much room between them. */
  toastGapMs: 10_000,
  /** This many finishes inside burstWindowMs = a check-off spree: ticks only. */
  burstCount: 3,
  burstWindowMs: 60_000,
  toastsPerDay: 12,
  momentsPerDay: 3,
  momentGapMs: 15 * 60_000,
  /** A high-priority task gets the big card at most this often. */
  highMomentGapMs: 2 * 60 * 60_000,
} as const;

export type CelebrationState = {
  day: string;
  recent: number[];
  lastToast: number;
  toastsToday: number;
  moments: number[];
  lastHighMoment: number;
  /** key -> time shown. Pruned after 8 days. */
  seen: Record<string, number>;
};

export const emptyState = (day = ""): CelebrationState => ({
  day,
  recent: [],
  lastToast: 0,
  toastsToday: 0,
  moments: [],
  lastHighMoment: 0,
  seen: {},
});

export function onceKey(req: CelebrationRequest, day: string): string | null {
  if (req.key) return req.key;
  return KIND_RULES[req.kind].oncePerDay ? `${req.kind}:${day}` : null;
}

/** Highest rank first; the order the layer tries a batch of simultaneous requests. */
export function byRank(reqs: CelebrationRequest[]): CelebrationRequest[] {
  return [...reqs].sort((a, b) => KIND_RULES[b.kind].rank - KIND_RULES[a.kind].rank);
}

export type Decision = { tier: CelebrationTier | null; state: CelebrationState };

/**
 * Decide how big a celebration gets, or none (tier null: the tick is enough).
 * `day` is the user's local YYYY-MM-DD. Returns the next state either way,
 * because every finish counts toward the burst rule.
 */
export function decide(
  req: CelebrationRequest,
  prev: CelebrationState,
  opts: { now: number; day: string; mode: CelebrationMode },
): Decision {
  const { now, day, mode } = opts;
  const rule = KIND_RULES[req.kind];
  const fresh = prev.day === day ? prev : { ...prev, day, toastsToday: 0, moments: [] };
  const recent = [...fresh.recent.filter((t) => now - t < LIMITS.burstWindowMs), now];
  let state: CelebrationState = { ...fresh, recent };
  if (mode === "off") return { tier: null, state };

  const key = onceKey(req, day);
  if (key && state.seen[key]) return { tier: null, state };

  let tier: CelebrationTier | null = rule.tier;
  if (mode === "subtle") tier = rule.milestone ? "toast" : null;

  if (tier === "moment") {
    const lastMoment = state.moments.at(-1) ?? 0;
    const capped = state.moments.length >= LIMITS.momentsPerDay || now - lastMoment < LIMITS.momentGapMs;
    const highTooSoon = req.kind === "task_high" && now - state.lastHighMoment < LIMITS.highMomentGapMs;
    if (capped || highTooSoon) tier = "toast";
  }

  if (tier === "toast" && !rule.milestone) {
    const burst = recent.length >= LIMITS.burstCount;
    const tooSoon = now - state.lastToast < LIMITS.toastGapMs;
    if (burst || tooSoon || state.toastsToday >= LIMITS.toastsPerDay) tier = null;
  }

  if (!tier) return { tier, state };

  const seen = key ? prune({ ...state.seen, [key]: now }, now) : state.seen;
  state =
    tier === "moment"
      ? { ...state, seen, moments: [...state.moments, now], lastHighMoment: req.kind === "task_high" ? now : state.lastHighMoment }
      : { ...state, seen, lastToast: now, toastsToday: state.toastsToday + 1 };
  return { tier, state };
}

function prune(seen: Record<string, number>, now: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [k, t] of Object.entries(seen)) if (now - t < 8 * 86_400_000) out[k] = t;
  return out;
}

/**
 * Pick one celebration from requests that fired together (e.g. the last task
 * of the day is also a high-priority one). Tries the biggest first; every
 * request still counts once toward the burst rule.
 */
export function decideBatch(
  reqs: CelebrationRequest[],
  prev: CelebrationState,
  opts: { now: number; day: string; mode: CelebrationMode },
): { shown: { req: CelebrationRequest; tier: CelebrationTier } | null; state: CelebrationState } {
  let state = prev;
  const ordered = byRank(reqs);
  for (let i = 0; i < ordered.length; i++) {
    // Only the first request in a batch adds to the burst count: one finish, one count.
    const base = i === 0 ? state : { ...state, recent: state.recent.slice(0, -1) };
    const d = decide(ordered[i], base, opts);
    state = d.state;
    if (d.tier) return { shown: { req: ordered[i], tier: d.tier }, state };
  }
  return { shown: null, state };
}
