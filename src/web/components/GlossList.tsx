import { parseGlosses } from "../../core/gloss";

/** The glosses of a card (front then back, deduped): shown with the answer so the words can be reviewed at a glance. */
export function GlossList({ sources, className = "" }: { sources: string[]; className?: string }) {
  const glosses = parseGlosses(sources.join("\n"));
  if (glosses.length === 0) return null;
  return (
    <dl aria-label="Glosses" className={`gloss-list ${className}`}>
      {glosses.map((g) => (
        <div key={g.surface} className="contents">
          <dt lang="ja">
            {g.surface}
            {g.reading && <span className="ml-1.5 text-[0.85em] font-normal text-muted">{g.reading}</span>}
          </dt>
          <dd lang="vi">{g.meaning}</dd>
        </div>
      ))}
    </dl>
  );
}
