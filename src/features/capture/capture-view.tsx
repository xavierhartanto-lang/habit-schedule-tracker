"use client";

import { Button, TextArea } from "@/components/ui";
import { Chat } from "@/features/assistant/chat";
import { captureMessage, describeWhen, type CaptureItem, type CaptureResult } from "@/lib/assistant/capture";
import { cn } from "@/lib/utils/cn";
import { Camera, CalendarDays, Check, FileText, ImageUp, ListTodo, MapPin, RotateCcw, Sparkles } from "lucide-react";
import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import { shrinkForUpload } from "./shrink";

type Stage =
  | { kind: "pick"; error?: string }
  | { kind: "reading"; preview: string | null; label: string }
  | { kind: "review"; result: CaptureResult; preview: string | null }
  | { kind: "chat"; message: string };

const SHARE_CACHE = "ws-share";

/** What the service worker kept from Android's share menu. Read once, then cleared. */
async function takeShared(): Promise<{ file: Blob | null; text: string }> {
  if (typeof caches === "undefined") return { file: null, text: "" };
  const cache = await caches.open(SHARE_CACHE);
  const [fileRes, textRes] = await Promise.all([cache.match("/shared/file"), cache.match("/shared/text")]);
  const file = fileRes ? await fileRes.blob() : null;
  const text = textRes ? await textRes.text() : "";
  await Promise.all([cache.delete("/shared/file"), cache.delete("/shared/text")]);
  return { file: file && file.size > 0 ? file : null, text };
}

export function CaptureView() {
  const params = useSearchParams();
  const shared = params.get("shared");
  const sharedText = params.get("text") ?? "";
  const [stage, setStage] = useState<Stage>(() =>
    shared === "missed"
      ? { kind: "pick", error: "The shared photo didn't come through. Pick it here instead." }
      : shared === "1" || sharedText
        ? { kind: "reading", preview: null, label: "Opening what you shared…" }
        : { kind: "pick" },
  );
  const [text, setText] = useState(sharedText);
  const cameraRef = useRef<HTMLInputElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const started = useRef(false);

  const read = useCallback(async (input: { file?: Blob | null; text?: string }) => {
    const file = input.file ?? null;
    const note = (input.text ?? "").trim();
    if (!file && !note) return;
    const isImage = Boolean(file?.type.startsWith("image/"));
    const preview = file && isImage ? URL.createObjectURL(file) : null;
    setStage({ kind: "reading", preview, label: file ? (isImage ? "Reading your photo…" : "Reading your PDF…") : "Reading that…" });
    try {
      const form = new FormData();
      if (file) form.set("file", await shrinkForUpload(file), file.type === "application/pdf" ? "upload.pdf" : "upload.jpg");
      if (note) form.set("text", note);
      const res = await fetch("/api/capture", { method: "POST", body: form });
      const json = (await res.json().catch(() => null)) as (CaptureResult & { error?: string }) | null;
      if (!res.ok || !json || json.error) {
        setStage({ kind: "pick", error: json?.error ?? "Couldn't read that. Try again." });
        return;
      }
      setStage({ kind: "review", result: json, preview });
    } catch {
      setStage({ kind: "pick", error: "No connection. Try again when you're back online." });
    }
  }, []);

  // Arrived from the share menu (?shared=1) or with text (?text=…): read it right away.
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    if (shared === "1") {
      void takeShared()
        .catch(() => ({ file: null, text: "" }))
        .then(({ file, text: t }) => {
          if (file || t) void read({ file, text: t });
          else setStage({ kind: "pick", error: "Nothing came through from the share. Pick it here instead." });
        });
    } else if (shared !== "missed" && sharedText) {
      // The first render already shows "reading"; start the request after it.
      void Promise.resolve().then(() => read({ text: sharedText }));
    }
  }, [shared, sharedText, read]);

  const onFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = "";
    if (file) void read({ file, text });
  };

  if (stage.kind === "chat") {
    return (
      <div className="flex h-[calc(100dvh-var(--topbar-h)-var(--tabbar-h)-7rem)] min-h-[440px] flex-col overflow-hidden rounded-[22px] bg-surface shadow-card lg:h-[calc(100dvh-11rem)]">
        <Chat
          mode="assistant"
          conversationId={null}
          initialMessages={[]}
          aiConfigured
          initialPrompt={stage.message}
          placeholder="Change anything before you approve…"
        />
      </div>
    );
  }

  if (stage.kind === "reading") {
    return (
      <div className="overflow-hidden rounded-[22px] bg-surface shadow-card">
        {stage.preview && (
          // eslint-disable-next-line @next/next/no-img-element -- a local blob preview, not a remote image
          <img src={stage.preview} alt="" className="max-h-72 w-full object-cover opacity-70" />
        )}
        <div className="flex items-center gap-3 px-5 py-5">
          <span className="grid size-9 place-items-center rounded-xl bg-accent-soft text-accent">
            <Sparkles className="size-4 animate-pulse" />
          </span>
          <p className="text-[15px] font-medium text-ink">{stage.label}</p>
        </div>
      </div>
    );
  }

  if (stage.kind === "review") {
    return (
      <Review
        result={stage.result}
        preview={stage.preview}
        onAdd={(items) => setStage({ kind: "chat", message: captureMessage(stage.result.source, items) })}
        onRestart={() => setStage({ kind: "pick" })}
      />
    );
  }

  return (
    <div className="space-y-4">
      {stage.error && (
        <p role="alert" className="rounded-xl bg-danger/10 px-4 py-3 text-[13.5px] text-danger">
          {stage.error}
        </p>
      )}
      <div className="grid grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => cameraRef.current?.click()}
          className="flex aspect-[4/3] flex-col items-center justify-center gap-3 rounded-[22px] bg-accent text-on-accent shadow-[0_12px_28px_-14px_var(--accent)] transition-transform duration-150 active:scale-[0.98]"
        >
          <Camera className="size-8" strokeWidth={1.75} />
          <span className="text-[15px] font-semibold">Take a photo</span>
        </button>
        <button
          type="button"
          onClick={() => fileRef.current?.click()}
          className="flex aspect-[4/3] flex-col items-center justify-center gap-3 rounded-[22px] bg-surface text-ink shadow-card transition-transform duration-150 active:scale-[0.98]"
        >
          <ImageUp className="size-8 text-accent" strokeWidth={1.75} />
          <span className="text-[15px] font-semibold">Photo or PDF</span>
        </button>
      </div>
      <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="hidden" onChange={onFile} />
      <input ref={fileRef} type="file" accept="image/*,application/pdf" className="hidden" onChange={onFile} />

      <div className="rounded-[22px] bg-surface p-4 shadow-card">
        <label htmlFor="capture-text" className="flex items-center gap-1.5 text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">
          <FileText className="size-3.5" /> Or paste anything
        </label>
        <TextArea
          id="capture-text"
          rows={4}
          className="mt-2"
          value={text}
          maxLength={6000}
          onChange={(e) => setText(e.target.value)}
          placeholder="A coach's email, a group chat message, assignment dates…"
        />
        <div className="mt-3 flex justify-end">
          <Button disabled={!text.trim()} onClick={() => void read({ text })}>
            <Sparkles className="size-4" /> Find the plans
          </Button>
        </div>
      </div>
    </div>
  );
}

function Review({
  result,
  preview,
  onAdd,
  onRestart,
}: {
  result: CaptureResult;
  preview: string | null;
  onAdd: (items: CaptureItem[]) => void;
  onRestart: () => void;
}) {
  const [kept, setKept] = useState(() => new Set(result.items.map((i) => i.id)));
  const chosen = result.items.filter((i) => kept.has(i.id));
  const toggle = (id: string) =>
    setKept((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  return (
    <div className="overflow-hidden rounded-[22px] bg-surface shadow-card">
      <div className="flex items-center gap-3 border-b border-border px-5 py-4">
        {preview ? (
          // eslint-disable-next-line @next/next/no-img-element -- a local blob preview, not a remote image
          <img src={preview} alt="" className="size-11 shrink-0 rounded-xl object-cover" />
        ) : (
          <span className="grid size-11 shrink-0 place-items-center rounded-xl bg-accent-soft text-accent">
            <FileText className="size-5" />
          </span>
        )}
        <div className="min-w-0">
          <p className="truncate text-[15px] font-semibold text-ink">{result.source}</p>
          <p className="text-[13px] text-ink-3">
            {result.items.length === 0 ? "Nothing to plan here" : `Found ${result.items.length} · untick what you don't need`}
          </p>
        </div>
      </div>

      {result.items.length === 0 ? (
        <p className="px-5 py-6 text-[14px] text-ink-2">No dates or to-dos in this one. Try a closer photo of the part with dates.</p>
      ) : (
        <ul className="divide-y divide-border">
          {result.items.map((item) => {
            const on = kept.has(item.id);
            const Icon = item.kind === "event" ? CalendarDays : ListTodo;
            return (
              <li key={item.id}>
                <button
                  type="button"
                  onClick={() => toggle(item.id)}
                  aria-pressed={on}
                  className="flex w-full items-center gap-3 px-5 py-3.5 text-left transition-colors hover:bg-surface-2"
                >
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-lg border transition-colors",
                      on ? "border-accent bg-accent text-on-accent" : "border-border-strong text-transparent",
                    )}
                  >
                    <Check className="size-3.5" strokeWidth={3} />
                  </span>
                  <span className={cn("min-w-0 flex-1", !on && "opacity-50")}>
                    <span className="flex items-center gap-1.5 text-[14.5px] font-medium text-ink">
                      <Icon className="size-3.5 shrink-0 text-ink-3" />
                      <span className="truncate">{item.title}</span>
                    </span>
                    <span className="mt-0.5 flex flex-wrap items-center gap-x-2 text-[12.5px] text-ink-3">
                      <span>{item.kind === "task" && item.date ? `Due ${describeWhen(item)}` : describeWhen(item)}</span>
                      {item.location && (
                        <span className="inline-flex items-center gap-0.5">
                          <MapPin className="size-3" /> {item.location}
                        </span>
                      )}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-border px-5 py-4">
        <Button variant="ghost" size="sm" onClick={onRestart}>
          <RotateCcw className="size-3.5" /> Start over
        </Button>
        {result.items.length > 0 && (
          <Button disabled={chosen.length === 0} onClick={() => onAdd(chosen)}>
            <Sparkles className="size-4" /> Add {chosen.length} to my plans
          </Button>
        )}
      </div>
    </div>
  );
}
