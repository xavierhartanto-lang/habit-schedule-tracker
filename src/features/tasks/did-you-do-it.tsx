"use client";

import { CHIP } from "@/features/assistant/proactive-nudges";
import type { TaskAnswerSnapshot } from "@/lib/db/tasks";
import { cn } from "@/lib/utils/cn";
import { useState, useTransition } from "react";
import { answerDidYouDoIt, undoDidYouDoIt } from "./actions";
import { celebrate, dismissCelebration } from "@/features/celebrate/celebrate";
import { taskFinishRequests } from "@/lib/celebrate/finish";

/**
 * A task whose due date passed is a question, not a failure: "Did you do it?"
 * Yes checks it off. No means it didn't happen, and that's it: the date is let
 * go (a repeating task moves to its next time). Both have Undo. Never "overdue".
 */
export type CheckInTask = { id: string; title: string; dueLabel: string; repeating: boolean };

type Answered = { did: boolean; undo: TaskAnswerSnapshot };

export function DidYouDoIt({ tasks, className }: { tasks: CheckInTask[]; className?: string }) {
  const [answered, setAnswered] = useState<Record<string, Answered>>({});
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const answer = (t: CheckInTask, did: boolean) =>
    start(async () => {
      setError(null);
      const r = await answerDidYouDoIt(t.id, did);
      if (!r.ok) return setError(r.error);
      if (did && r.finish) celebrate(taskFinishRequests(r.finish, "checkin"));
      setAnswered((a) => ({ ...a, [t.id]: { did, undo: r.undo } }));
    });

  const undo = (t: CheckInTask) =>
    start(async () => {
      const a = answered[t.id];
      if (!a) return;
      setError(null);
      dismissCelebration();
      const r = await undoDidYouDoIt(a.undo);
      if (!r.ok) return setError(r.error);
      setAnswered((prev) => {
        const next = { ...prev };
        delete next[t.id];
        return next;
      });
    });

  return (
    <div className={className}>
      <ul className="space-y-2">
        {tasks.map((t) => {
          const a = answered[t.id];
          return (
            <li key={t.id} className="rounded-xl bg-surface-2 px-3 py-2.5">
              {a ? (
                <p className="flex items-center justify-between gap-3 text-[13px] text-ink-2">
                  <span className="min-w-0 truncate">
                    {a.did
                      ? t.repeating
                        ? `Nice. ${t.title} is set for next time.`
                        : `Nice. ${t.title} is done.`
                      : t.repeating
                        ? `No problem. ${t.title} moves to next time.`
                        : `No problem. ${t.title} stays on your list, no date.`}
                  </span>
                  <button type="button" disabled={pending} onClick={() => undo(t)} className="shrink-0 font-medium text-ink-3 hover:text-ink">
                    Undo
                  </button>
                </p>
              ) : (
                <>
                  <p className="text-[13.5px] leading-snug text-ink text-pretty">
                    Did you do <span className="font-semibold">{t.title}</span>?
                  </p>
                  <p className="mt-0.5 text-[12px] tabular-nums text-ink-3">{t.dueLabel}</p>
                  <div className="mt-2 flex gap-1.5">
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => answer(t, true)}
                      className={cn(CHIP, "border-transparent bg-accent text-on-accent hover:bg-accent-hover")}
                    >
                      Yes
                    </button>
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => answer(t, false)}
                      className={cn(CHIP, "border-transparent bg-surface text-ink hover:bg-accent-soft hover:text-accent-ink")}
                    >
                      No
                    </button>
                  </div>
                </>
              )}
            </li>
          );
        })}
      </ul>
      {error && <p className="mt-2 text-[12.5px] text-danger">{error}</p>}
    </div>
  );
}
