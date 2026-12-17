/**
 * Pure helpers for the lesson page (no DOM, no React): the node test project imports them.
 * Sanitising (DOMPurify) and mermaid rendering need a DOM and live in components/Markdown.tsx.
 */
import { Marked, type Tokens } from "marked";
import type { CompleteResult } from "../core/types";
import { type Gloss, parseGlosses, replaceGlosses, stripGlosses } from "../core/gloss";
import { wikilinksToMarkdown } from "../core/wikilinks";
import { isAllowedRemoteImage } from "../core/image-hosts";

/** Prefix of the only image sources a lesson may use (assets copied by `content:build`). */
export const CONTENT_ASSETS_PREFIX = "/content-assets/";

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#39;");
}

const md = new Marked({
  gfm: true,
  async: false,
  renderer: {
    // Mermaid fences become a placeholder holding the raw source; Markdown.tsx swaps in the SVG (and keeps
    // the source visible if rendering fails).
    code({ text, lang }: Tokens.Code): string | false {
      if ((lang ?? "").trim().split(/\s+/)[0] !== "mermaid") return false;
      return `<div class="mermaid-block"><pre><code class="language-mermaid">${escapeHtml(text)}</code></pre></div>\n`;
    },
  },
});

/** The lesson's own leading `# Title` duplicates the page header, so it is dropped before rendering. */
export function stripLeadingH1(markdown: string): string {
  return markdown.replace(/^\s*#[ \t]+[^\n]*(\n|$)/, "");
}

// Glosses are swapped for private-use placeholders before marked runs (so a `|` never splits a table cell and
// the markup never meets markdown escaping), then filled in as buttons. Different code points from cloze.ts.
const GLOSS_OPEN = "\uE002";
const GLOSS_CLOSE = "\uE003";
const GLOSS_PLACEHOLDER = /\uE002(\d+)\uE003/g;

/** A gloss as the tappable term; components/Markdown.tsx opens the popover from its data attributes. */
export function glossButtonHtml(g: Gloss): string {
  const reading = g.reading === null ? "" : ` data-reading="${escapeHtml(g.reading)}"`;
  return `<button type="button" class="gloss" aria-expanded="false"${reading} data-meaning="${escapeHtml(g.meaning)}">${escapeHtml(g.surface)}</button>`;
}

function maskGlosses(markdown: string): { masked: string; glosses: Gloss[] } {
  const glosses: Gloss[] = [];
  const masked = replaceGlosses(markdown, (g) => {
    glosses.push(g);
    return `${GLOSS_OPEN}${glosses.length - 1}${GLOSS_CLOSE}`;
  });
  return { masked, glosses };
}

/**
 * Placeholders in text become buttons. One that landed inside a tag (e.g. image alt text) or inside a link (a
 * button cannot nest in `<a>`; the validator rejects this in content) becomes the surface.
 */
function fillGlosses(html: string, glosses: Gloss[]): string {
  if (glosses.length === 0) return html;
  let inLink = 0;
  return html
    .split(/(<[^>]*>)/)
    .map((part, i) => {
      if (i % 2 === 1) {
        if (/^<a[\s>]/i.test(part)) inLink++;
        else if (/^<\/a\s*>/i.test(part)) inLink = Math.max(0, inLink - 1);
      }
      return part.replace(GLOSS_PLACEHOLDER, (m, n: string) => {
        const g = glosses[Number(n)];
        if (!g) return m;
        return i % 2 === 1 || inLink > 0 ? escapeHtml(g.surface) : glossButtonHtml(g);
      });
    })
    .join("");
}

/** Markdown → unsanitised HTML string (mermaid placeholders and gloss buttons included). Callers must sanitise it. */
export function markdownToHtml(markdown: string): string {
  const { masked, glosses } = maskGlosses(markdown);
  return fillGlosses(md.parse(masked) as string, glosses);
}

/**
 * Inline markdown (no block elements; e.g. an mcq choice) → unsanitised HTML string. Callers must sanitise it.
 * Inline markdown sits inside buttons and labels, so glosses show as their surface only (no nested button).
 */
export function inlineMarkdownToHtml(markdown: string): string {
  return md.parseInline(stripGlosses(markdown)) as string;
}

export const VOCAB_HEADING = "語彙 / Vocabulary";

/** The lesson's vocabulary table (every gloss, deduped), or "" when the lesson has none. */
export function vocabTableHtml(glosses: Gloss[]): string {
  if (glosses.length === 0) return "";
  const rows = glosses
    .map(
      (g) =>
        `<tr><td lang="ja">${escapeHtml(g.surface)}</td><td lang="ja">${g.reading === null ? "" : escapeHtml(g.reading)}</td><td lang="vi">${escapeHtml(g.meaning)}</td></tr>`,
    )
    .join("");
  return (
    `<section class="gloss-vocab"><h2>${VOCAB_HEADING}</h2>` +
    `<table><thead><tr><th>Term</th><th>Reading</th><th>Meaning</th></tr></thead><tbody>${rows}</tbody></table></section>\n`
  );
}

/** Lesson markdown → unsanitised HTML string. Callers must sanitise before inserting it into the DOM. */
export function lessonToHtml(
  markdown: string,
  opts: { resolveTopic?: (id: string) => { title: string } | null } = {},
): string {
  const resolve = opts.resolveTopic ?? (() => null);
  const body = stripLeadingH1(markdown);
  return markdownToHtml(wikilinksToMarkdown(body, resolve)) + vocabTableHtml(parseGlosses(body));
}

/** Same-origin `/content-assets/` path with no traversal tricks. */
export function isContentAssetSrc(src: string): boolean {
  if (!src.startsWith(CONTENT_ASSETS_PREFIX) || /%2e|\\/i.test(src)) return false;
  // Reject path tricks such as /content-assets/../api/... and protocol-relative variants.
  return !src.split(/[?#]/)[0]!.split("/").some((seg) => seg === ".." || seg === ".");
}

/** Images a lesson may show: its own /content-assets/ files, or an official AWS diagram (see core/image-hosts.ts). No trackers, no data: blobs. */
export function isAllowedImageSrc(src: string): boolean {
  return isContentAssetSrc(src) || isAllowedRemoteImage(src);
}

/** True when `href` leaves the app (absolute URL on another origin, or a non-http scheme like mailto:). */
export function isExternalHref(href: string, origin: string): boolean {
  if (href.startsWith("#")) return false;
  try {
    const url = new URL(href, origin);
    return url.origin !== origin;
  } catch {
    return false;
  }
}

// ---------------------------------------------------------------------------
// Pre-answer drafts (localStorage): losing typed answers on a phone is painful.
// ---------------------------------------------------------------------------

export function draftKey(topicId: string): string {
  return `clueless:pre-answers:${topicId}`;
}

/** localStorage key for unsaved answers typed in "Answer again" after reading. */
export function reanswerDraftKey(topicId: string): string {
  return `clueless:re-answers:${topicId}`;
}

/** Parse a stored draft; anything malformed yields empty answers of the right length. */
export function parseDraft(raw: string | null, count: number): string[] {
  const empty = Array.from({ length: count }, () => "");
  if (!raw) return empty;
  try {
    const data: unknown = JSON.parse(raw);
    if (!Array.isArray(data)) return empty;
    return empty.map((_, i) => (typeof data[i] === "string" ? (data[i] as string) : ""));
  } catch {
    return empty;
  }
}

/** Mirrors the server rule: one non-empty (trimmed) answer per pre-question. */
export function preAnswersComplete(answers: string[], count: number): boolean {
  return answers.length === count && answers.every((a) => a.trim() !== "");
}

export function completeMessage({ introduced, queued }: CompleteResult): string {
  return `Added ${introduced} ${introduced === 1 ? "card" : "cards"}${queued > 0 ? ` (${queued} queued)` : ""}`;
}
