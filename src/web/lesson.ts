/**
 * Pure helpers for the lesson page (no DOM, no React): the node test project imports them.
 * Sanitising (DOMPurify) and mermaid rendering need a DOM and live in components/Markdown.tsx.
 */
import { Marked, type Tokens } from "marked";
import type { CompleteResult } from "../core/types";
import { wikilinksToMarkdown } from "../core/wikilinks";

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

/** Markdown → unsanitised HTML string (mermaid placeholders included). Callers must sanitise it. */
export function markdownToHtml(markdown: string): string {
  return md.parse(markdown) as string;
}

/** Inline markdown (no block elements; e.g. an mcq choice) → unsanitised HTML string. Callers must sanitise it. */
export function inlineMarkdownToHtml(markdown: string): string {
  return md.parseInline(markdown) as string;
}

/** Lesson markdown → unsanitised HTML string. Callers must sanitise before inserting it into the DOM. */
export function lessonToHtml(
  markdown: string,
  opts: { resolveTopic?: (id: string) => { title: string } | null } = {},
): string {
  const resolve = opts.resolveTopic ?? (() => null);
  return markdownToHtml(wikilinksToMarkdown(stripLeadingH1(markdown), resolve));
}

/** Only same-origin images under /content-assets/ are allowed (no remote trackers, no data: blobs). */
export function isAllowedImageSrc(src: string): boolean {
  if (!src.startsWith(CONTENT_ASSETS_PREFIX) || /%2e|\\/i.test(src)) return false;
  // Reject path tricks such as /content-assets/../api/... and protocol-relative variants.
  return !src.split(/[?#]/)[0]!.split("/").some((seg) => seg === ".." || seg === ".");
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
