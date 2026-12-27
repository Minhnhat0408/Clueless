import { useCallback, useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import {
  joinSpeech,
  parseSpeechLang,
  SPEECH_LANG_KEY,
  SPEECH_LANGS,
  transcriptOf,
  type SpeechLang,
  type SpeechResultLike,
} from "../lib/dictation";

/** Web Speech API: not in TypeScript's DOM lib, and Safari only has the prefixed constructor. */
interface Recognition {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((e: { results: ArrayLike<SpeechResultLike> }) => void) | null;
  onerror: ((e: { error: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}
type RecognitionCtor = new () => Recognition;

function recognitionCtor(): RecognitionCtor | undefined {
  const w = window as unknown as { SpeechRecognition?: RecognitionCtor; webkitSpeechRecognition?: RecognitionCtor };
  return w.SpeechRecognition ?? w.webkitSpeechRecognition;
}

const ERRORS: Record<string, string> = {
  "not-allowed": "Microphone access is blocked. Allow it in your browser settings",
  "service-not-allowed": "Speech recognition is turned off on this device",
  "audio-capture": "No microphone found",
  network: "Speech recognition needs a connection",
  "language-not-supported": "This device can't recognize that language",
};

/** The browser ends a session after a pause. It is restarted, unless this many in a row heard nothing. */
const MAX_SILENT_SESSIONS = 2;

export interface Dictation {
  supported: boolean;
  listening: boolean;
  lang: SpeechLang;
  setLang: (lang: SpeechLang) => void;
  /** Start, or finish: words still being recognised are kept. */
  toggle: () => void;
  /** Cut off now: nothing more is written to the field. */
  stop: () => void;
}

/** Dictates into a text field: the transcript is appended to whatever `value` held when each session started. */
export function useDictation(value: string, onText: (text: string) => void): Dictation {
  const [lang, setLangState] = useState<SpeechLang>(() => {
    try {
      return parseSpeechLang(localStorage.getItem(SPEECH_LANG_KEY));
    } catch {
      return "en-US";
    }
  });
  const [listening, setListening] = useState(false);
  const active = useRef<Recognition | null>(null);
  /** Stop was pressed: accept the last results, then end instead of restarting. */
  const finishing = useRef(false);
  const latest = useRef({ value, onText });
  useEffect(() => {
    latest.current = { value, onText };
  });

  const stop = useCallback(() => {
    const rec = active.current;
    active.current = null;
    setListening(false);
    // abort, not rec.stop(): a late final result must not overwrite what the learner types next.
    rec?.abort();
  }, []);
  useEffect(() => stop, [stop]);

  const finish = useCallback(() => {
    finishing.current = true;
    setListening(false);
    active.current?.stop();
  }, []);

  const start = useCallback(() => {
    stop(); // a session that is still finishing
    finishing.current = false;
    const Ctor = recognitionCtor();
    if (!Ctor) return;
    const rec = new Ctor();
    let silent = 0;
    let base = latest.current.value;
    let text = base;
    let heard = false;
    rec.lang = lang;
    rec.continuous = true;
    rec.interimResults = true;
    rec.onresult = (e) => {
      if (active.current !== rec) return;
      heard = true;
      text = joinSpeech(base, transcriptOf(e.results, lang), lang);
      latest.current.onText(text);
    };
    rec.onerror = (e) => {
      if (active.current !== rec || e.error === "no-speech" || e.error === "aborted") return;
      toast.error(ERRORS[e.error] ?? "Speech recognition stopped");
      stop();
    };
    rec.onend = () => {
      if (active.current !== rec) return;
      if (finishing.current) return stop();
      silent = heard ? 0 : silent + 1;
      if (silent >= MAX_SILENT_SESSIONS) return stop();
      base = text;
      heard = false;
      try {
        rec.start();
      } catch {
        stop();
      }
    };
    try {
      rec.start();
    } catch {
      toast.error("Speech recognition couldn't start");
      return;
    }
    active.current = rec;
    setListening(true);
  }, [lang, stop]);

  const setLang = useCallback(
    (next: SpeechLang) => {
      stop();
      setLangState(next);
      try {
        localStorage.setItem(SPEECH_LANG_KEY, next);
      } catch {
        // storage unavailable: the choice lasts for this page only
      }
    },
    [stop],
  );

  return {
    supported: recognitionCtor() !== undefined,
    listening,
    lang,
    setLang,
    toggle: listening ? finish : start,
    stop,
  };
}

/** Ends the dictation running in another field: one microphone, one text. */
let stopOther: (() => void) | null = null;

/**
 * Mic for a field whose text lives elsewhere. Any change it did not write itself (typing, a new card) ends the
 * dictation, because the next transcript would overwrite it; so does unmounting.
 */
export function DictateField({ value, onText, disabled }: { value: string; onText: (text: string) => void; disabled?: boolean }) {
  const written = useRef(value);
  const dictation = useDictation(value, (text) => {
    written.current = text;
    onText(text);
  });
  const { listening, stop, toggle } = dictation;
  useEffect(() => {
    if (value !== written.current || disabled) stop();
    written.current = value;
  }, [value, disabled, stop]);
  const start = () => {
    if (!listening) {
      stopOther?.();
      stopOther = stop;
    }
    toggle();
  };
  return <MicControls dictation={{ ...dictation, toggle: start }} disabled={disabled} />;
}

/** Language picker + mic. Renders nothing where the browser has no speech recognition. */
export function MicControls({ dictation, disabled }: { dictation: Dictation; disabled?: boolean }) {
  const { supported, listening, lang, setLang, toggle } = dictation;
  if (!supported) return null;
  return (
    <div className="flex items-center gap-2">
      <select
        aria-label="Speech language"
        value={lang}
        disabled={disabled}
        onChange={(e) => setLang(parseSpeechLang(e.target.value))}
        className="field min-h-9 w-auto! px-2 py-1 text-base md:text-sm"
      >
        {SPEECH_LANGS.map((l) => (
          <option key={l.code} value={l.code} aria-label={l.name}>
            {l.short}
          </option>
        ))}
      </select>
      <button
        type="button"
        aria-pressed={listening}
        disabled={disabled}
        onClick={toggle}
        className="mic btn-quiet min-h-9! gap-1.5 px-3! text-sm"
      >
        <svg viewBox="0 0 24 24" width={18} height={18} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">
          <rect x="9" y="3" width="6" height="11" rx="3" fill={listening ? "currentColor" : "none"} />
          <path d="M5.5 11.5a6.5 6.5 0 0 0 13 0M12 18v3" />
        </svg>
        {listening ? "Stop" : "Speak"}
      </button>
    </div>
  );
}
