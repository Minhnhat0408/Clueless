import type { LibraryTopicDetail } from "../../core/types";
import { Backlinks } from "./Backlinks";
import { InlineMarkdown } from "./Markdown";

/** Only http(s) sources become links; anything else (a typo, a javascript: URL) is dropped. */
export function sourceLinks(sources: string[]): { href: string; label: string }[] {
  const out: { href: string; label: string }[] = [];
  for (const s of sources) {
    let u: URL;
    try {
      u = new URL(s);
    } catch {
      continue;
    }
    if (u.protocol !== "https:" && u.protocol !== "http:") continue;
    const path = decodeURIComponentSafe(u.pathname.replace(/\/$/, ""));
    out.push({ href: u.href, label: `${u.hostname.replace(/^www\./, "")}${path}` });
  }
  return out;
}

function decodeURIComponentSafe(s: string) {
  try {
    return decodeURIComponent(s);
  } catch {
    return s;
  }
}

/**
 * The library page of a planned roadmap entry: no lesson yet, so the roadmap.sh description (quoted, attributed)
 * and its reference links. Read-only on purpose: no study or start control, nothing here writes.
 */
export function PlannedSummary({ detail }: { detail: LibraryTopicDetail }) {
  const paragraphs = (detail.roadmapSummary ?? "")
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
  const links = sourceLinks(detail.topic.sources);
  return (
    <>
      <p className="text-[15px] leading-relaxed text-ink">This lesson is not written yet. No reading, cards or test questions so far.</p>

      {paragraphs.length > 0 && (
        <figure className="mt-7">
          <blockquote lang="en" className="border-l-2 border-line pl-4 text-[15px] leading-relaxed text-muted">
            {paragraphs.map((p, i) => (
              <p key={i} className={i > 0 ? "mt-3" : undefined}>
                <InlineMarkdown source={p} />
              </p>
            ))}
          </blockquote>
          <figcaption className="mt-2 pl-4 text-[13px] text-muted">
            From the description on{" "}
            {detail.topic.roadmapUrl ? (
              <a href={detail.topic.roadmapUrl} target="_blank" rel="noopener noreferrer" className="text-info underline underline-offset-[0.2em]">
                roadmap.sh
              </a>
            ) : (
              "roadmap.sh"
            )}
          </figcaption>
        </figure>
      )}

      {links.length > 0 && (
        <section aria-labelledby="sources-title" className="mt-9 border-t border-line pt-5">
          <h2 id="sources-title" className="text-base font-bold tracking-[-0.01em]">
            References
          </h2>
          <ul className="mt-2 flex flex-col">
            {links.map((l) => (
              <li key={l.href}>
                <a
                  href={l.href}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex min-h-11 items-center text-sm text-info underline underline-offset-[0.2em] [overflow-wrap:anywhere]"
                >
                  {l.label}
                </a>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Backlinks links={detail.backlinks} />
    </>
  );
}
