// [[topic-id]] / [[topic-id|text]] links between lessons. Pure and Node-free: used by the content compiler
// (extract + validate) and by the web app (render to a markdown link). Fenced blocks and code spans are
// never scanned or rewritten, so code like `a[[0]]` stays code.

const WIKILINK = /\[\[([a-z0-9][a-z0-9-]*)(?:\|([^\]\n]+))?\]\]/g;
/** Fenced blocks and inline code spans, captured so `split` keeps them at odd indexes. */
const CODE = /(```[\s\S]*?```|`[^`\n]*`)/;

/** Unique topic ids linked from `md`, in order of first appearance. */
export function extractWikilinks(md: string): string[] {
  const ids = new Set<string>();
  md.split(CODE).forEach((part, i) => {
    if (i % 2 === 1) return; // code
    for (const m of part.matchAll(WIKILINK)) ids.add(m[1]!);
  });
  return [...ids];
}

/**
 * `[[id|text]]` → `[text](/library/id)`, `[[id]]` → `[title](/library/id)`. An id that `resolve` cannot find
 * becomes plain text (`text`, or the id). Code is left as is.
 */
export function wikilinksToMarkdown(md: string, resolve: (id: string) => { title: string } | null): string {
  return md
    .split(CODE)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(WIKILINK, (_all, id: string, text: string | undefined) => {
            const topic = resolve(id);
            if (!topic) return text ?? id;
            return `[${text ?? topic.title}](/library/${id})`;
          }),
    )
    .join("");
}
