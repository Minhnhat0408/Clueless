/**
 * Cloze cards (FR4): `{{cN::text}}` in a card front. Pure (no DOM): the node test project imports it.
 *
 * Every cloze is swapped for a private-use placeholder before the markdown is rendered, then the placeholder
 * is replaced in the HTML: a gap ("[…]") on the front, the highlighted answer (<mark>) after reveal. Doing it
 * after rendering keeps brackets from turning into links and works inside code spans and code blocks.
 */
import { stripGlosses } from "../../core/gloss";
import { markdownToHtml } from "../lesson";

/**
 * Lazy like the content validator (`{{c\d+::(.+?)}}`), but a closing `}}` followed by another `}` is not
 * the end, so answers may contain or end with `}` (`{{c1::f(){}}}` → `f(){}`).
 */
const CLOZE_RE = /\{\{c(\d+)::([\s\S]+?)\}\}(?!\})/g;

const OPEN = "";
const CLOSE = "";
const PLACEHOLDER_RE = /(\d+)/g;

export interface Cloze {
  /** N of `cN`. */
  index: number;
  text: string;
}

export function findClozes(source: string): Cloze[] {
  return Array.from(source.matchAll(CLOZE_RE), (m) => ({ index: Number(m[1]), text: m[2]! }));
}

/** Replace each cloze with a numbered placeholder; `answers[i]` is the text of placeholder i. */
export function maskClozes(source: string): { masked: string; answers: string[] } {
  const answers: string[] = [];
  const masked = source.replace(CLOZE_RE, (_m, _n: string, text: string) => {
    answers.push(text);
    return `${OPEN}${answers.length - 1}${CLOSE}`;
  });
  return { masked, answers };
}

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

/** Answer text as inline HTML: plain text, except a fully back-ticked answer renders as code. */
function answerHtml(raw: string): string {
  const text = stripGlosses(raw);
  const code = /^`([^`]+)`$/.exec(text.trim());
  return code ? `<code>${escapeHtml(code[1]!)}</code>` : escapeHtml(text);
}

export const CLOZE_GAP_HTML = '<span class="cloze-gap">[…]</span>';

export function fillClozes(html: string, answers: string[], mode: "gap" | "answer"): string {
  return html.replace(PLACEHOLDER_RE, (m, i: string) => {
    const text = answers[Number(i)];
    if (text === undefined) return m;
    return mode === "gap" ? CLOZE_GAP_HTML : `<mark class="cloze-answer">${answerHtml(text)}</mark>`;
  });
}

/** Front of a cloze card with every cloze hidden. Unsanitised HTML (Markdown.tsx sanitises). */
export function clozeFrontHtml(source: string): string {
  const { masked, answers } = maskClozes(source);
  return fillClozes(markdownToHtml(masked), answers, "gap");
}

/** Front of a cloze card with every cloze filled in and highlighted. Unsanitised HTML. */
export function clozeRevealedHtml(source: string): string {
  const { masked, answers } = maskClozes(source);
  return fillClozes(markdownToHtml(masked), answers, "answer");
}
