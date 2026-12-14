// Glosses: `{surface|reading|meaning}` (or `{surface||meaning}` when no reading is needed) mark a hard word in
// Japanese text with its reading and a translation the learner can tap to see. Pure and Node-free: used by the
// content compiler (validate), the worker (search, grading prompts) and the web app (render). Like wikilinks,
// fenced blocks and code spans are never scanned or rewritten. No nesting and no `{` inside a gloss: anything
// that does not match the grammar exactly is plain text to the parser and an error to the validator.

export interface Gloss {
  surface: string;
  reading: string | null;
  meaning: string;
}

const GLOSS = /\{([^{}|\n]+)\|([^{}|\n]*)\|([^{}|\n]+)\}/g;
/** Fenced blocks and inline code spans, captured so `split` keeps them at odd indexes (same as wikilinks). */
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/;
/** After well-formed glosses are blanked out: a `{` (not part of `{{`) with a `|` before the end of the brace or line. */
const MALFORMED = /(?<!\{)\{[^{}\n]*\|[^{}\n]*\}?/g;
/** A doubled-brace mistake (`{{word|reading|meaning}}`, `{{a|b}}`): `{{` then a `|` before `}}`, unless it is a cloze. */
const DOUBLED = /\{\{(?!c\d+::)[^}\n]*\|[^\n]*?\}\}/g;
/** Link labels: `[[id|label]]` wikilinks and markdown `[text](…)` / `![alt](…)`. */
const LINK_LABEL = /\[\[[^\]\n|]+\|([^\]\n]+)\]\]|\[((?:[^\[\]\n]|\[[^\]\n]*\])*)\]\(/g;

function toGloss(surface: string, reading: string, meaning: string): Gloss | null {
  const s = surface.trim();
  const m = meaning.trim();
  if (s === "" || m === "") return null;
  const r = reading.trim();
  return { surface: s, reading: r === "" ? null : r, meaning: m };
}

/**
 * Rewrite every well-formed gloss outside code with `replace(gloss)`; everything else (code, malformed markup)
 * is kept as is.
 */
export function replaceGlosses(text: string, replace: (g: Gloss) => string): string {
  return text
    .split(CODE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(GLOSS, (all, s: string, r: string, m: string) => {
            const g = toGloss(s, r, m);
            return g ? replace(g) : all;
          }),
    )
    .join("");
}

/** Glosses outside code, in order of first appearance, deduped by surface (the first one wins). */
export function parseGlosses(text: string): Gloss[] {
  const out = new Map<string, Gloss>();
  replaceGlosses(text, (g) => {
    if (!out.has(g.surface)) out.set(g.surface, g);
    return "";
  });
  return [...out.values()];
}

/** Every gloss → its surface (for search, grading prompts and other plain-text uses). */
export function stripGlosses(text: string): string {
  return replaceGlosses(text, (g) => g.surface);
}

/**
 * Malformed gloss markup outside code: `index` is the offset in `text`, `snippet` the offending text. Code is
 * skipped; well-formed glosses are blanked first so a gloss nested in braces is reported as the outer markup.
 */
export function findMalformedGlosses(text: string): { index: number; snippet: string }[] {
  const out: { index: number; snippet: string }[] = [];
  let offset = 0;
  text.split(CODE).forEach((part, i) => {
    if (i % 2 === 0) {
      const blanked = part.replace(GLOSS, (all, s: string, r: string, m: string) =>
        toGloss(s, r, m) ? " ".repeat(all.length) : all,
      );
      for (const m of blanked.matchAll(MALFORMED)) {
        out.push({ index: offset + m.index, snippet: part.slice(m.index, m.index + m[0].length) });
      }
      for (const m of part.matchAll(DOUBLED)) out.push({ index: offset + m.index, snippet: m[0] });
    }
    offset += part.length;
  });
  return out.sort((a, b) => a.index - b.index);
}

/** Any gloss markup at all, well-formed or not (for plain-text fields such as titles, which never render glosses). */
export function hasGlossMarkup(text: string): boolean {
  return parseGlosses(text).length > 0 || findMalformedGlosses(text).length > 0;
}

/**
 * Glosses inside link labels outside code (a gloss button inside a link would be nested interactive content):
 * `index` is the offset of the link in `text`, `snippet` the label.
 */
export function findGlossesInLinkLabels(text: string): { index: number; snippet: string }[] {
  const out: { index: number; snippet: string }[] = [];
  let offset = 0;
  text.split(CODE).forEach((part, i) => {
    if (i % 2 === 0) {
      for (const m of part.matchAll(LINK_LABEL)) {
        const label = m[1] ?? m[2] ?? "";
        if (hasGlossMarkup(label)) out.push({ index: offset + m.index, snippet: label });
      }
    }
    offset += part.length;
  });
  return out;
}
