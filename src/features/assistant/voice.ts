"use client";

import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

/**
 * Voice messages: the phone's own speech recognition (Chrome on Android,
 * Safari, Edge) turns speech into text as you talk. Nothing is recorded or
 * uploaded by Whitespace. Where the browser has no speech recognition the
 * mic button is hidden.
 */

type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  start: () => void;
  stop: () => void;
  abort: () => void;
  onresult: ((e: { resultIndex: number; results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal: boolean }> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
};

function recognitionClass(): (new () => Recognition) | null {
  if (typeof window === "undefined") return null;
  const w = window as unknown as { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition ?? null;
}

const noSubscribe = () => () => undefined;

export type VoiceState = "idle" | "listening" | "unsupported";

export function useVoiceInput({
  onText,
  onDone,
  onError,
}: {
  /** The words so far (final + still being heard), every time they change. */
  onText: (text: string) => void;
  /** Listening ended. `text` is everything heard, or "" if nothing was. */
  onDone: (text: string) => void;
  onError?: (message: string) => void;
}) {
  const [listening, setListening] = useState(false);
  // Read after hydration; the server assumes the mic is available.
  const supported = useSyncExternalStore(
    noSubscribe,
    () => recognitionClass() !== null,
    () => true,
  );
  const state: VoiceState = !supported ? "unsupported" : listening ? "listening" : "idle";
  const rec = useRef<Recognition | null>(null);
  const heard = useRef("");
  const cancelled = useRef(false);
  const handlers = useRef({ onText, onDone, onError });
  useEffect(() => {
    handlers.current = { onText, onDone, onError };
  });

  useEffect(() => () => rec.current?.abort(), []);

  const start = useCallback(() => {
    const Klass = recognitionClass();
    if (!Klass || rec.current) return;
    const r = new Klass();
    r.lang = navigator.language || "en-US";
    r.continuous = false; // stops by itself after a pause
    r.interimResults = true;
    heard.current = "";
    cancelled.current = false;
    r.onresult = (e) => {
      let finalText = "";
      let interim = "";
      for (let i = 0; i < e.results.length; i++) {
        const piece = e.results[i][0]?.transcript ?? "";
        if (e.results[i].isFinal) finalText += piece;
        else interim += piece;
      }
      heard.current = `${finalText}${interim}`.replace(/\s+/g, " ").trim();
      handlers.current.onText(heard.current);
    };
    r.onerror = (e) => {
      if (e.error === "aborted" || e.error === "no-speech") return;
      handlers.current.onError?.(
        e.error === "not-allowed" || e.error === "service-not-allowed"
          ? "Microphone access is off. Allow it in your browser settings to send voice messages."
          : "Couldn't hear that. Try again.",
      );
    };
    r.onend = () => {
      rec.current = null;
      setListening(false);
      handlers.current.onDone(cancelled.current ? "" : heard.current);
    };
    rec.current = r;
    try {
      r.start();
      setListening(true);
    } catch {
      rec.current = null;
      setListening(false);
    }
  }, []);

  /** Stop listening and send what was heard. */
  const stop = useCallback(() => rec.current?.stop(), []);
  /** Stop listening and drop it. */
  const cancel = useCallback(() => {
    cancelled.current = true;
    rec.current?.abort();
  }, []);

  return { state, start, stop, cancel };
}
