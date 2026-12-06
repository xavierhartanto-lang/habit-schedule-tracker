import { normalizeText } from "@/lib/ai/extraction";
import { ABBREVIATIONS } from "./naming";

/**
 * Account-wide lookup: "have I set a reminder for Science Bowl?" must check
 * automations, email templates, tasks, the calendar, habits, goals, what
 * Whitespace knows and past chats before anyone says "you haven't".
 *
 * Pure and deterministic. The server loads the records (see
 * features/assistant/server/lookup.ts); this file only matches them.
 * Matching is forgiving on purpose: prefixes ("sci" -> Science), typos
 * ("scince"), shorthand ("chem"), acronyms ("SB" -> Science Bowl) and joined
 * words ("scibowl") all count, and words in an email body or event notes
 * count too, a little less than words in the name.
 */

export const LOOKUP_KINDS = [
  "automation",
  "email_template",
  "task",
  "event",
  "habit",
  "goal",
  "saved_fact",
  "notification",
  "chat",
] as const;
export type LookupKind = (typeof LOOKUP_KINDS)[number];

export const KIND_LABEL: Record<LookupKind, string> = {
  automation: "Automation",
  email_template: "Email template",
  task: "Task",
  event: "Calendar",
  habit: "Habit",
  goal: "Goal",
  saved_fact: "What Whitespace knows",
  notification: "Phone notification",
  chat: "Past chat",
};

export type LookupRecord = {
  kind: LookupKind;
  title: string;
  /** One short line: when, status, who it goes to. Shown to the model as is. */
  detail: string;
  /** More searchable text (email subject and body, event notes, descriptions). Never shown in full. */
  text?: string | null;
};

export type LookupHit = LookupRecord & { score: number };

export type LookupResult = {
  /** The words that were searched for, after dropping filler. */
  terms: string[];
  /** Kinds the question pointed at ("reminder" -> automations, notifications...). */
  kinds: LookupKind[];
  hits: LookupHit[];
  /** How many records of each kind were checked. */
  checked: Partial<Record<LookupKind, number>>;
};

/** Question and filler words: never what the user is looking for. */
const NOISE = new Set([
  "a", "an", "the", "my", "our", "your", "me", "i", "im", "ive", "id", "you", "we", "it", "its", "this", "that", "these", "those",
  "have", "has", "had", "did", "do", "does", "done", "is", "are", "was", "were", "am", "be", "been", "will", "would", "can", "could", "should",
  "any", "anything", "some", "something", "already", "yet", "ever", "still", "there", "here", "set", "setup", "up", "made", "make", "got", "get",
  "for", "to", "of", "on", "in", "at", "by", "with", "about", "from", "and", "or", "if", "whether", "what", "whats", "when", "where", "which", "who",
  "how", "many", "much", "often", "show", "list", "find", "check", "tell", "know", "see", "look", "anywhere", "all", "every", "everything",
  "saved", "save", "created", "create", "added", "add", "scheduled", "schedule", "planned", "plan", "put", "please", "pls", "again",
  "today", "tomorrow", "week", "weekly", "remember", "whitespace", "app", "thing", "things", "one", "ones", "s",
]);

/** Words that say what kind of record, not which one. */
const KIND_WORDS: Record<string, LookupKind[]> = {
  reminder: ["automation", "notification", "email_template", "event", "task"],
  remind: ["automation", "notification", "email_template", "event", "task"],
  alert: ["notification", "automation"],
  notification: ["notification", "automation"],
  notify: ["notification", "automation"],
  automation: ["automation"],
  automate: ["automation"],
  automatic: ["automation"],
  email: ["automation", "email_template"],
  mail: ["automation", "email_template"],
  template: ["email_template", "automation"],
  draft: ["email_template"],
  task: ["task"],
  todo: ["task"],
  assignment: ["task"],
  homework: ["task"],
  habit: ["habit"],
  routine: ["habit", "saved_fact"],
  goal: ["goal"],
  event: ["event"],
  calendar: ["event"],
  meeting: ["event"],
  appointment: ["event"],
  class: ["event", "saved_fact"],
  practice: ["event", "saved_fact"],
  chat: ["chat"],
  conversation: ["chat"],
};

/** Kind words that are also often part of a name ("Science Bowl Practice"). They still count as search words. */
const KIND_AND_NAME = new Set(["practice", "meeting", "class", "homework", "assignment", "appointment", "routine", "reminder", "email"]);

/** Weak words: a match on these alone is no match when the user named something specific. */
const GENERIC = new Set([
  "practice", "session", "meeting", "homework", "study", "review", "prep", "work", "lesson", "class", "appointment", "club", "time",
  "game", "assignment", "test", "exam", "quiz", "reminder", "email", "weekly", "daily", "team", "new",
]);

const ABBREV = new Map(Object.entries(ABBREVIATIONS).map(([k, v]) => [k, v.toLowerCase()]));

function stem(word: string): string {
  if (word.length > 5 && word.endsWith("ing")) {
    const base = word.slice(0, -3);
    return /([bdgmnprt])\1$/.test(base) ? base.slice(0, -1) : base;
  }
  if (word.length > 5 && word.endsWith("ers")) return word.slice(0, -1);
  if (word.length > 4 && word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (word.length > 3 && word.endsWith("s") && !word.endsWith("ss") && !word.endsWith("us") && !word.endsWith("is")) return word.slice(0, -1);
  return word;
}

/** Lowercase words, shorthand expanded and lightly stemmed. Keeps order (acronyms need it). */
export function words(text: string | null | undefined): string[] {
  if (!text) return [];
  const out: string[] = [];
  for (const raw of normalizeText(text).replace(/[^a-z0-9 ]+/g, " ").split(" ")) {
    if (!raw) continue;
    const expanded = ABBREV.get(raw) ?? raw;
    for (const w of expanded.split(" ")) if (w) out.push(stem(w));
  }
  return out;
}

/** Optimal string alignment distance (typos and swapped letters), stopping early past `max`. */
function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowBest = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
      rowBest = Math.min(rowBest, d[i][j]);
    }
    if (rowBest > max) return max + 1;
  }
  return d[a.length][b.length];
}

/** How well one searched word matches one word of a record, 0..1. */
function wordMatch(q: string, t: string): number {
  if (q === t) return 1;
  if (q.length >= 3 && t.startsWith(q)) return 0.9; // "sci" -> science
  if (t.length >= 4 && q.startsWith(t)) return 0.8; // "sciencey" -> science
  const allowed = q.length >= 8 ? 2 : q.length >= 4 ? 1 : 0;
  if (allowed && editDistance(q, t, allowed) <= allowed) return 0.8;
  return 0;
}

/** "sb" or "nhs" against the initials of consecutive words. */
function acronymMatch(q: string, ws: string[]): number {
  if (q.length < 2 || q.length > 5 || !/^[a-z]+$/.test(q)) return 0;
  for (let i = 0; i + q.length <= ws.length; i++) {
    if (ws.slice(i, i + q.length).every((w, k) => w[0] === q[k])) return 0.85;
  }
  return 0;
}

/** "scibowl" / "sciencebowl" against two neighbouring words. */
function joinedMatch(q: string, ws: string[]): number {
  if (q.length < 5) return 0;
  for (let i = 0; i + 1 < ws.length; i++) {
    const a = ws[i];
    const b = ws[i + 1];
    if (q === a + b) return 0.95;
    for (let k = 3; k <= a.length; k++) if (q === a.slice(0, k) + b) return 0.85;
  }
  return 0;
}

function bestIn(q: string, ws: string[]): number {
  let best = 0;
  for (const t of ws) {
    best = Math.max(best, wordMatch(q, t));
    if (best === 1) return 1;
  }
  return Math.max(best, acronymMatch(q, ws), joinedMatch(q, ws));
}

/** What to search for in the user's words: the specific words, and the kinds they point at. */
export function searchTerms(query: string): { terms: string[]; kinds: LookupKind[] } {
  const kinds: LookupKind[] = [];
  const terms: string[] = [];
  for (const w of words(query)) {
    const k = KIND_WORDS[w];
    if (k) for (const kind of k) if (!kinds.includes(kind)) kinds.push(kind);
    if (k && !KIND_AND_NAME.has(w)) continue;
    if (NOISE.has(w) || /^\d+$/.test(w)) continue;
    if (!terms.includes(w)) terms.push(w);
  }
  return { terms, kinds };
}

/** 0..1: how well the searched words name this record. */
export function scoreRecord(terms: string[], record: LookupRecord): number {
  if (!terms.length) return 0;
  const titleWords = words(record.title);
  const textWords = words(`${record.detail} ${record.text ?? ""}`);
  let total = 0;
  let weight = 0;
  let specificHit = false;
  const specific = terms.filter((t) => !GENERIC.has(t));
  for (const q of terms) {
    const w = GENERIC.has(q) && specific.length ? 0.35 : 1;
    const m = Math.max(bestIn(q, titleWords), 0.7 * bestIn(q, textWords));
    total += w * m;
    weight += w;
    if (m > 0 && !GENERIC.has(q)) specificHit = true;
  }
  // "Guitar practice" never finds "Piano Practice".
  if (specific.length && !specificHit) return 0;
  return weight ? total / weight : 0;
}

export const MATCH = 0.5;

/**
 * Searches every record. With no specific words ("what automations do I
 * have?"), lists the records of the kinds asked about.
 */
export function searchAccount(
  records: LookupRecord[],
  query: string,
  options: { kinds?: LookupKind[]; limit?: number } = {},
): LookupResult {
  const parsed = searchTerms(query);
  const kinds = options.kinds?.length ? options.kinds : parsed.kinds;
  const limit = options.limit ?? 12;
  const checked: Partial<Record<LookupKind, number>> = {};
  for (const r of records) checked[r.kind] = (checked[r.kind] ?? 0) + 1;

  if (!parsed.terms.length) {
    const only = options.kinds?.length ? options.kinds : parsed.kinds;
    const hits = only.length ? records.filter((r) => only.includes(r.kind)).slice(0, limit).map((r) => ({ ...r, score: 1 })) : [];
    return { terms: [], kinds, hits, checked };
  }

  const hits = records
    .filter((r) => !options.kinds?.length || options.kinds.includes(r.kind))
    .map((r) => {
      const base = scoreRecord(parsed.terms, r);
      // A kind the user named ("reminder") breaks ties toward it.
      return { ...r, score: base > 0 && kinds.includes(r.kind) ? Math.min(1, base + 0.05) : base };
    })
    .filter((h) => h.score >= MATCH)
    .sort((a, b) => b.score - a.score || LOOKUP_KINDS.indexOf(a.kind) - LOOKUP_KINDS.indexOf(b.kind));
  return { terms: parsed.terms, kinds, hits: hits.slice(0, limit), checked };
}

/** Plain text for the reply model. Always says what was checked, so "nothing found" is honest. */
export function formatLookup(result: LookupResult, query: string): string {
  const checked = LOOKUP_KINDS.filter((k) => result.checked[k] !== undefined)
    .map((k) => `${KIND_LABEL[k].toLowerCase()} (${result.checked[k]})`)
    .join(", ");
  const lines = [`Searched for "${query.trim().slice(0, 120)}"${result.terms.length ? ` (words: ${result.terms.join(", ")})` : ""}.`];
  lines.push(`Checked: ${checked || "nothing could be loaded"}.`);
  if (!result.hits.length) {
    lines.push("No matches anywhere in the account.");
  } else {
    lines.push("Matches, best first:");
    for (const h of result.hits) lines.push(`- [${KIND_LABEL[h.kind]}] ${h.title}${h.detail ? ` — ${h.detail}` : ""}`);
  }
  return lines.join("\n");
}

// ---------------------------------------------------------------------------
// Which messages are only questions
// ---------------------------------------------------------------------------

const QUESTION_START =
  /^(?:hey |so |ok |okay |um |wait |quick question,? )?(?:have|has|had|did|do|does|is|are|was|were|am|what|what's|whats|when|where|which|who|how (?:many|much|often|long)|any|show me|list|tell me|remind me what|check (?:if|whether))\b/i;

/** Words that ask Whitespace to change something, or answer a question it asked. */
const ACTION_WORDS =
  /\b(?:add|schedule|reschedule|move|remove|delete|cancel|create|book|plan|put|change|rename|turn (?:on|off)|switch|check (?:it |them )?off|mark|log|uncheck|undo|send|email (?:him|her|them)|set (?:it|one|that) up|set up|clear|skip|push|shift|swap|fit|free up|block|start|stop|pause|resume|update|edit|finish(?:ed)?|done|complete(?:d)?|make room|yes|yeah|yep|yup|sure|ok|okay|go ahead|do it|sounds good|time for|room for|free time|available)\b/i;

/**
 * True for a pure question about what's saved ("have I set a reminder for
 * Science Bowl?", "what automations do I have?"). These skip the planner:
 * nothing will change, so the reply can start right away. Anything that
 * might be a request, a yes, or a scheduling question goes to the planner.
 */
export function isLookupQuestion(text: string): boolean {
  const t = text.trim();
  if (!t || t.length > 300) return false;
  if (!QUESTION_START.test(t)) return false;
  if (ACTION_WORDS.test(t.replace(QUESTION_START, ""))) return false;
  // Two sentences ("Do I have tennis? Add it if not.") may hide a request.
  if (t.split(/[.!?]+\s+\S/).length > 1) return false;
  return true;
}
