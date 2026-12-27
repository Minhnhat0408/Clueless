// Markdown image sources, for the content validator, the authored-lesson check and scripts/check-images.ts. Node-free.
import { Lexer, type Token, type Tokens } from "marked";

export interface ImageRef {
  src: string;
  /** Character offset of the image in the markdown passed in (approximate to its block when it cannot be located exactly). */
  index: number;
}

const HTML_IMG_SRC = /<img\b[^>]*?\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'>]+))/gi;

/** Every image in `markdown`: `![alt](src)` (also reference style) and raw `<img src>`. Fenced and inline code are ignored. */
export function findImages(markdown: string): ImageRef[] {
  const out: ImageRef[] = [];
  let offset = 0;
  for (const top of Lexer.lex(markdown)) {
    let from = 0;
    const found: { src: string; raw: string }[] = [];
    walk(top, (t) => {
      if (t.type === "image") found.push({ src: (t as Tokens.Image).href, raw: t.raw });
      else if (t.type === "html") {
        for (const m of t.raw.matchAll(HTML_IMG_SRC)) found.push({ src: (m[1] ?? m[2] ?? m[3])!, raw: m[0] });
      }
    });
    for (const f of found) {
      const at = top.raw.indexOf(f.raw, from);
      if (at >= 0) from = at + f.raw.length;
      out.push({ src: f.src, index: offset + Math.max(at, 0) });
    }
    offset += top.raw.length;
  }
  return out;
}

/** `fn` on `t` and every token nested in it (lists and tables included). */
export function walk(t: Token, fn: (t: Token) => void): void {
  fn(t);
  const any = t as Token & { tokens?: Token[]; items?: Token[]; header?: { tokens: Token[] }[]; rows?: { tokens: Token[] }[][] };
  for (const c of any.tokens ?? []) walk(c, fn);
  for (const c of any.items ?? []) walk(c, fn);
  for (const h of any.header ?? []) for (const c of h.tokens) walk(c, fn);
  for (const row of any.rows ?? []) for (const cell of row) for (const c of cell.tokens) walk(c, fn);
}

/** True for a source that is not a same-site path: any scheme (`https:`, `data:`, …) or protocol-relative `//host`. */
export function isRemoteSrc(src: string): boolean {
  return /^[a-z][a-z0-9+.-]*:/i.test(src.trim()) || src.trim().startsWith("//");
}
