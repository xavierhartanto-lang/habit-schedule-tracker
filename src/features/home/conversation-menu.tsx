"use client";

import { deleteConversation } from "@/features/assistant/actions";
import { useNow } from "@/lib/hooks/use-now";
import { cn } from "@/lib/utils/cn";
import { History, MessageSquare, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";

export type ConversationSummary = { id: string; title: string | null; lastMessageAt: string };

function RelativeDay({ iso }: { iso: string }) {
  const now = useNow();
  if (!now) return <span className="invisible">Today</span>;
  const then = new Date(iso);
  const day = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  const diff = Math.round((day(now) - day(then)) / 86_400_000);
  const label =
    diff <= 0
      ? then.toLocaleTimeString(undefined, { hour: "numeric", minute: "2-digit" })
      : diff === 1
        ? "Yesterday"
        : diff < 7
          ? then.toLocaleDateString(undefined, { weekday: "short" })
          : then.toLocaleDateString(undefined, { month: "short", day: "numeric" });
  return <time dateTime={iso}>{label}</time>;
}

/**
 * Past chats, inside the assistant sheet. Replaces the old Assistant page's
 * sidebar: pick one to reopen it on Home (/?c=id), or delete it.
 */
export function ConversationMenu({
  conversations,
  activeId,
  buttonClassName,
}: {
  conversations: ConversationSummary[];
  activeId: string | null;
  buttonClassName: string;
}) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if (!root.current?.contains(e.target as Node)) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      // Close the menu, not the sheet behind it.
      e.stopPropagation();
      setOpen(false);
    };
    document.addEventListener("pointerdown", onDown);
    root.current?.addEventListener("keydown", onKey);
    const el = root.current;
    return () => {
      document.removeEventListener("pointerdown", onDown);
      el?.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const remove = (id: string) => {
    setError(null);
    startTransition(async () => {
      const result = await deleteConversation({ conversationId: id });
      setConfirming(null);
      if (!result.ok) {
        setError(result.error ?? "Couldn't delete that chat.");
        return;
      }
      if (id === activeId) router.replace("/?new=1");
      else router.refresh();
    });
  };

  return (
    <div ref={root} className="relative">
      <button
        type="button"
        onClick={() => setOpen((o) => !o)}
        aria-expanded={open}
        aria-haspopup="true"
        aria-label="Past chats"
        title="Past chats"
        className={cn(buttonClassName, open && "bg-surface-2 text-ink")}
      >
        <History className="size-[18px]" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-10 mt-1.5 w-[min(20rem,calc(100vw-2rem))] overflow-hidden rounded-2xl border border-border bg-surface shadow-pop">
          <p className="px-4 pb-1.5 pt-3 text-[12px] font-semibold uppercase tracking-[0.06em] text-ink-3">Past chats</p>
          <ul className="max-h-[min(22rem,60dvh)] space-y-0.5 overflow-y-auto px-1.5 pb-1.5">
            {conversations.length === 0 && (
              <li className="px-2.5 py-2 text-[13px] leading-relaxed text-ink-3">Your chats are saved here.</li>
            )}
            {conversations.map((c) => {
              const active = c.id === activeId;
              const title = c.title ?? "New conversation";
              return (
                <li key={c.id} className="group relative">
                  {confirming === c.id ? (
                    <div className="flex min-h-11 items-center justify-between gap-2 rounded-xl bg-surface-2 px-3 text-[13px] text-ink-2">
                      Delete this chat?
                      <span className="flex gap-1">
                        <button
                          type="button"
                          onClick={() => setConfirming(null)}
                          disabled={pending}
                          className="rounded-lg px-2 py-1.5 hover:text-ink"
                        >
                          Keep
                        </button>
                        <button
                          type="button"
                          onClick={() => remove(c.id)}
                          disabled={pending}
                          className="rounded-lg px-2 py-1.5 font-medium text-danger"
                        >
                          Delete
                        </button>
                      </span>
                    </div>
                  ) : (
                    <>
                      <Link
                        href={`/?c=${c.id}`}
                        onClick={() => setOpen(false)}
                        aria-current={active ? "true" : undefined}
                        className={cn(
                          "flex min-h-11 items-center gap-2.5 rounded-xl px-3 py-2 pr-11 transition-colors",
                          active ? "bg-accent-soft/70 text-ink" : "text-ink-2 hover:bg-surface-2 hover:text-ink",
                        )}
                      >
                        <MessageSquare className={cn("size-4 shrink-0", active ? "text-accent" : "text-ink-3")} />
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13.5px] font-medium">{title}</span>
                          <span className="block text-[11.5px] text-ink-3">
                            <RelativeDay iso={c.lastMessageAt} />
                          </span>
                        </span>
                      </Link>
                      <button
                        type="button"
                        onClick={() => setConfirming(c.id)}
                        aria-label={`Delete ${title}`}
                        className="absolute right-1.5 top-1/2 grid size-8 -translate-y-1/2 place-items-center rounded-lg text-ink-3 opacity-0 transition-opacity hover:bg-surface hover:text-danger focus-visible:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100"
                      >
                        <Trash2 className="size-3.5" />
                      </button>
                    </>
                  )}
                </li>
              );
            })}
          </ul>
          {error && (
            <p role="alert" className="px-4 pb-3 text-[12px] text-danger">
              {error}
            </p>
          )}
          <p className="border-t border-border px-4 py-2.5 text-[11.5px] leading-relaxed text-ink-3">
            Deleting a chat keeps anything you saved from it.
          </p>
        </div>
      )}
    </div>
  );
}
