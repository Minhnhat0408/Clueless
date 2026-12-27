/**
 * What rendered content may contain. Lessons, cards and questions are written by other users, so these rules hold
 * on their own, whatever the server-side check let through. Pure (no DOM): the node test project imports them.
 * lib/sanitize.ts applies them.
 */

export const HTML_TAGS = [
  "a", "b", "blockquote", "br", "button", "code", "del", "details", "div", "em", "h1", "h2", "h3", "h4", "h5", "h6", "hr",
  "i", "img", "ins", "li", "mark", "ol", "p", "pre", "s", "section", "small", "span", "strong", "sub", "summary", "sup",
  "table", "tbody", "td", "th", "thead", "tr", "u", "ul",
];

/** No id, name or style; no attribute that loads something except `src` on an image (checked separately). */
export const HTML_ATTRS = [
  "align", "alt", "aria-expanded", "class", "data-meaning", "data-reading", "href", "lang", "src", "start", "title", "type",
];

/** The only classes our own renderer emits (lesson.ts, lib/cloze.ts), each on its own tag. */
const CLASSES: Record<string, RegExp> = {
  button: /^gloss$/,
  code: /^language-[^\s]+$/,
  div: /^mermaid-block$/,
  mark: /^cloze-answer$/,
  section: /^gloss-vocab$/,
  span: /^cloze-gap$/,
};

export function isAllowedClass(tag: string, value: string): boolean {
  return CLASSES[tag.toLowerCase()]?.test(value) ?? false;
}

/** A lesson page of this app: what wikilinks resolve to. Nothing else on our own origin may be linked. */
const LESSON_PATH = /^\/(?:library|topic)\/[A-Za-z0-9_-]+\/?(?:[?#].*)?$/;

/** http(s), mailto, an in-page anchor or a lesson page. */
export function isAllowedLinkHref(href: string, origin: string): boolean {
  // Browsers drop tabs/newlines and read `\` as `/`, so either could disguise where a link goes.
  if (/[\u0000-\u0020\u007f\\]/.test(href)) return false;
  if (href.startsWith("#") || /^mailto:/i.test(href) || LESSON_PATH.test(href)) return true;
  if (!/^https?:\/\//i.test(href)) return false;
  try {
    const url = new URL(href);
    return url.origin !== origin || LESSON_PATH.test(url.pathname + url.search + url.hash);
  } catch {
    return false;
  }
}

/**
 * Whether a CSS or SVG attribute value can load anything: only `url(#…)` may appear. Any backslash is refused,
 * because CSS escapes can spell `url`.
 */
export function isSafeCss(value: string): boolean {
  return !/\\|@import|image-set|image\s*\(|cross-fade|\bsrc\s*\(|expression\s*\(|url\((?!\s*["']?#)/i.test(value);
}

/** Split a selector list at its top-level commas. */
function selectors(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let quote = "";
  let from = 0;
  for (let i = 0; i < list.length; i++) {
    const c = list[i]!;
    if (quote) {
      if (c === "\\") i++;
      else if (c === quote) quote = "";
    } else if (c === '"' || c === "'") quote = c;
    else if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      out.push(list.slice(from, i));
      from = i + 1;
    }
  }
  out.push(list.slice(from));
  return out.map((s) => s.trim());
}

/** A diagram's `<style>` applies to the whole page, so every selector must stay inside `#id`. */
export function isScopedSelector(list: string, id: string): boolean {
  return selectors(list).every((s) => {
    if (!s.startsWith(`#${id}`)) return false;
    const rest = s.slice(id.length + 1);
    // `#id-x` is another element; `#id ~ div` and `#id + div` reach outside.
    return !/^[\w-]/.test(rest) && !/^[^\s>+~]*\s*[+~]/.test(rest);
  });
}

const decodeCssEscapes = (text: string) =>
  text.replace(/\\(?:([0-9a-f]{1,6})\s?|([\s\S]))/gi, (_m, hex?: string, char?: string) =>
    hex ? String.fromCodePoint(Math.min(parseInt(hex, 16), 0x10ffff)) : char!,
  );

/**
 * The mermaid source that may be handed to mermaid, or null to keep the text on screen instead. Mermaid draws into
 * the live page before we see its SVG, so anything that would load or configure has to be stopped here.
 */
export function prepareMermaidSource(source: string): string | null {
  let s = source.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  // Configuration from the diagram text (%%{init}%% directives, --- frontmatter) is dropped.
  let before: string;
  do {
    before = s;
    s = s.replace(/%%\s*\{[\s\S]*?\}\s*%%/g, "").replace(/^\s*---[^\S\n]*\n[\s\S]*?\n[^\S\n]*---[^\S\n]*(?=\n|$)/, "");
  } while (s !== before);
  if (/%%\s*\{/.test(s) || /^\s*---/.test(s)) return null;
  // `<<interface>>` and plain formatting tags are the only markup.
  const rest = s.replace(/<<\w+>>/g, "").replace(/<\/?(?:br|b|i|em|strong|sub|sup)\s*\/?>/gi, "");
  if (/<[a-zA-Z!/?]|url\s*\(|@import|image-set|!\[/i.test(rest)) return null;
  // `@{ }` is YAML: `img` loads a picture, and escapes or tags could spell the key.
  if (s.includes("@{") && /\\|!!|\bimg\b/i.test(s)) return null;
  // CSS escapes can spell `url(`. A backslash is refused outright on style lines, and anywhere else (C4 and chart
  // styles reach CSS too) when the text reads as a load once decoded. `\n` in a label stays fine.
  if (/(?:^|;)[^\S\n]*(?:style|classDef|linkStyle)\b[^\n]*\\/m.test(s)) return null;
  if (s.includes("\\") && /url\s*\(|src\s*\(|image-set|image\s*\(|cross-fade|@import/i.test(decodeCssEscapes(s))) return null;
  // Sequence actor properties and details can name an icon to load.
  if (/^\s*sequenceDiagram/m.test(s) && /(?:^|;)\s*(?:properties|details)\b/m.test(s)) return null;
  return s;
}
