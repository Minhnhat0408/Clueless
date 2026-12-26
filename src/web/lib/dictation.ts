/** Dictation helpers (pure; the node test project imports them). The mic itself is components/MicButton.tsx. */

export const SPEECH_LANGS = [
  { code: "en-US", short: "EN", name: "English" },
  { code: "vi-VN", short: "VI", name: "Vietnamese" },
  { code: "ja-JP", short: "JA", name: "Japanese" },
] as const;
export type SpeechLang = (typeof SPEECH_LANGS)[number]["code"];

export const SPEECH_LANG_KEY = "clueless:speech-lang";

export function parseSpeechLang(raw: string | null): SpeechLang {
  return SPEECH_LANGS.find((l) => l.code === raw)?.code ?? "en-US";
}

/** `text` with `speech` appended; one space between them unless the language has none or one is already there. */
export function joinSpeech(text: string, speech: string, lang: SpeechLang): string {
  const s = speech.trim();
  if (!s) return text;
  if (!text || lang === "ja-JP" || /\s$/.test(text)) return text + s;
  return `${text} ${s}`;
}

/** The part of a SpeechRecognitionResult used here. */
export interface SpeechResultLike {
  isFinal: boolean;
  0: { transcript: string };
}

/**
 * Everything heard in this session. Rebuilt from ALL results on every event: interim results are replaced by later
 * ones, so appending event by event would repeat words.
 */
export function transcriptOf(results: ArrayLike<SpeechResultLike>, lang: SpeechLang): string {
  return Array.from(results).reduce((text, r) => joinSpeech(text, r[0].transcript, lang), "");
}
