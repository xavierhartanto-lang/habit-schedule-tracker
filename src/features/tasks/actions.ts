"use server";

import { DataValidationError } from "@/lib/db/client";
import { markPastSessionsDone } from "@/lib/db/events";
import { createSteps, createTask, deleteTask, getTask, letTaskPass, listOpenTasks, listTasks, restoreTaskSnapshot, setTaskStatus, snapshotTask, updateTask, type TaskAnswerSnapshot } from "@/lib/db/tasks";
import { getSessionUser } from "@/lib/auth/session";
import { AiError } from "@/lib/ai/errors";
import { suggestBreakdown } from "@/lib/ai/service";
import { buildBreakdownPrompt, finishBreakdown, MAX_STEPS, MIN_STEPS, type ProposedStep } from "@/lib/assistant/breakdown";
import { shortDate } from "@/lib/assistant/dates";
import { dateKeyInZone } from "@/lib/scheduling/zoned";
import { dueBucket, validateTaskForm } from "@/lib/domain/tasks";
import type { TaskFinish } from "@/lib/celebrate/finish";
import type { Task, TaskStatus } from "@/lib/domain/types";
import type { ActionResult } from "@/features/shared/action-result";
import { profileTimeZone } from "@/features/shared/profile-tz";
import { PLANNING_PATHS, runAction } from "@/features/shared/run-action";

/** Task writes. Tasks are never placed on the calendar automatically. */

const PATHS = ["/", "/tasks"];

export async function saveTask(id: string | null, form: unknown): Promise<ActionResult> {
  return runAction(PATHS, async (userId) => {
    // Dates are read in the user's profile time zone, whatever the browser says.
    const timezone = await profileTimeZone(userId);
    const result = validateTaskForm({ ...(form as object), timezone });
    if (!result.ok) throw new DataValidationError(result.error);
    if (id === null) return createTask(userId, result.value);
    return updateTask(userId, id, result.value);
  });
}

export async function setTaskDone(id: string, done: boolean): Promise<ActionResult & { finish?: TaskFinish }> {
  const status: TaskStatus = done ? "done" : "todo";
  let finish: TaskFinish | undefined;
  const r = await runAction(PATHS, async (userId) => {
    const timeZone = await profileTimeZone(userId);
    const before = done ? await getTask(userId, id).catch(() => null) : null;
    await setTaskStatus(userId, id, status, timeZone);
    // Plan vs reality: finishing the task means its past sessions happened. Never blocks the check-off.
    if (done) await markPastSessionsDone(userId, id).catch((e) => console.error("[tasks] session outcomes not recorded", e));
    if (before && before.status !== "done") finish = await finishInfo(userId, before, timeZone).catch(() => undefined);
  });
  return r.ok ? { ...r, finish } : r;
}

/**
 * What the celebration needs to know right after a check-off: was it the last
 * step of a bigger task, or the last thing due today? Best effort: a failed
 * read just means a smaller celebration, never a failed check-off.
 */
async function finishInfo(userId: string, task: Task, timeZone: string): Promise<TaskFinish> {
  const day = dateKeyInZone(new Date(), timeZone);
  const repeats = !!task.repeat && !task.parentTaskId;
  const all = await listTasks(userId);
  const doneToday = (t: Task) => t.status === "done" && !!t.completedAt && dateKeyInZone(new Date(t.completedAt), timeZone) === day;
  const isThis = (t: Task) => t.id === task.id;
  // "Today's list": one-time tasks due today, open or finished today. Steps count too.
  const today = all.filter((t) => !t.repeat && dueBucket(t, day, timeZone) === "today" && (t.status !== "done" || doneToday(t) || isThis(t)));
  const parentId = task.parentTaskId ?? null;
  const parent = parentId ? await getTask(userId, parentId).catch(() => null) : null;
  const steps = parentId ? all.filter((t) => t.parentTaskId === parentId) : [];
  return {
    id: task.id,
    title: task.title,
    priority: task.priority,
    repeats,
    parent: parent ? { id: parent.id, title: parent.title, steps: steps.length, stepsLeft: steps.filter((t) => t.status !== "done" && !isThis(t)).length } : null,
    dueToday: !repeats && today.some(isThis),
    dueTodayLeft: today.filter((t) => t.status !== "done" && !isThis(t)).length,
    dueTodayTotal: today.length,
    day,
  };
}

/**
 * "Did you do it?" for a task whose due date passed. Yes: checked off (a
 * repeating task moves to its next time). No: it simply didn't happen; the
 * date is let go (or moves to the next repeat). Nothing is ever "overdue".
 * Returns what Undo needs to put the task back exactly.
 */
export async function answerDidYouDoIt(
  id: string,
  did: boolean,
): Promise<{ ok: true; undo: TaskAnswerSnapshot; finish?: TaskFinish } | { ok: false; error: string }> {
  let undo: TaskAnswerSnapshot | null = null;
  let finish: TaskFinish | undefined;
  const r = await runAction(PATHS, async (userId) => {
    const timeZone = await profileTimeZone(userId);
    undo = await snapshotTask(userId, id);
    if (did) {
      const before = await getTask(userId, id).catch(() => null);
      await setTaskStatus(userId, id, "done", timeZone);
      if (before) finish = await finishInfo(userId, before, timeZone).catch(() => undefined);
      await markPastSessionsDone(userId, id).catch((e) => console.error("[tasks] session outcomes not recorded", e));
    } else {
      await letTaskPass(userId, id, timeZone);
    }
  });
  return r.ok && undo ? { ok: true, undo, finish } : { ok: false, error: r.ok ? "Could not save. Try again in a moment." : r.error };
}

export async function undoDidYouDoIt(snapshot: TaskAnswerSnapshot): Promise<ActionResult> {
  return runAction(PATHS, (userId) => restoreTaskSnapshot(userId, snapshot));
}

export async function removeTask(id: string): Promise<ActionResult> {
  return runAction(PATHS, (userId) => deleteTask(userId, id));
}

// ---------------------------------------------------------------------------
// Phase 7.3: break a task into steps. Proposed by the AI, saved only on Save.
// ---------------------------------------------------------------------------

export type StepsProposal = { ok: true; steps: ProposedStep[] } | { ok: false; error: string };

export async function proposeSteps(taskId: string): Promise<StepsProposal> {
  const user = await getSessionUser();
  if (!user) return { ok: false, error: "Sign in to break tasks down." };
  try {
    const [task, open, timeZone] = await Promise.all([getTask(user.id, taskId), listOpenTasks(user.id, { limit: 200 }), profileTimeZone(user.id)]);
    if (task.status === "done") return { ok: false, error: "That task is already done." };
    if (task.parentTaskId) return { ok: false, error: "This is already a step." };
    if (open.some((t) => t.parentTaskId === task.id)) return { ok: false, error: "It already has steps." };
    const now = new Date();
    const due = task.dueAt ? `${shortDate(dateKeyInZone(new Date(task.dueAt), timeZone))}` : null;
    const wire = await suggestBreakdown({ prompt: buildBreakdownPrompt(task, due) });
    return { ok: true, steps: finishBreakdown(wire, task, { now, timeZone }) };
  } catch (e) {
    if (e instanceof AiError) return { ok: false, error: e.code === "not_configured" ? "Breaking tasks down needs the AI to be set up." : e.userMessage };
    if (e instanceof DataValidationError) return { ok: false, error: e.message };
    console.error("[tasks] breakdown failed", e);
    return { ok: false, error: "Couldn't suggest steps right now. Try again in a moment." };
  }
}

/** Saves the steps the user kept (possibly renamed). Dates and minutes are re-checked here. */
export async function saveSteps(taskId: string, steps: unknown): Promise<ActionResult> {
  return runAction(PLANNING_PATHS, async (userId) => {
    const list = Array.isArray(steps) ? steps : [];
    if (list.length < MIN_STEPS - 1 || list.length > MAX_STEPS) throw new DataValidationError(`Keep between 1 and ${MAX_STEPS} steps.`);
    const parent = await getTask(userId, taskId);
    if (parent.parentTaskId) throw new DataValidationError("A step can't have its own steps.");
    const dueLimit = parent.dueAt ? Date.parse(parent.dueAt) : null;
    const clean = list.map((raw) => {
      const s = (raw ?? {}) as { title?: unknown; minutes?: unknown; dueAt?: unknown };
      const title = typeof s.title === "string" ? s.title.replace(/\s+/g, " ").trim() : "";
      const minutes = typeof s.minutes === "number" ? Math.round(s.minutes) : NaN;
      const dueAt = typeof s.dueAt === "string" && Number.isFinite(Date.parse(s.dueAt)) ? new Date(s.dueAt).toISOString() : null;
      if (title.length < 1 || title.length > 120) throw new DataValidationError("Each step needs a short name.");
      if (!(minutes >= 5 && minutes <= 240)) throw new DataValidationError("Each step needs between 5 minutes and 4 hours.");
      // A step is never due after its task.
      const due = dueAt && dueLimit !== null && Date.parse(dueAt) > dueLimit ? parent.dueAt : dueAt;
      return { title, estimatedMinutes: minutes, dueAt: due };
    });
    await createSteps(userId, parent, clean);
  });
}
