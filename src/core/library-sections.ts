// Library list helpers (no d3: the list view is in the precached bundle).
import type { LibraryTopic } from "./types";

export interface SectionGroup {
  /** Roadmap section name; null for topics without one. */
  section: string | null;
  topics: LibraryTopic[];
}

/** Topics grouped by roadmap section, groups in first-appearance order, topics keep their order inside a group. */
export function groupBySection(topics: LibraryTopic[]): SectionGroup[] {
  const groups = new Map<string | null, SectionGroup>();
  for (const t of topics) {
    let g = groups.get(t.section);
    if (!g) groups.set(t.section, (g = { section: t.section, topics: [] }));
    g.topics.push(t);
  }
  return [...groups.values()];
}

/** Done over written (not planned) topics, as on Progress; planned counted apart. */
export function domainCounts(topics: LibraryTopic[]) {
  let done = 0;
  let planned = 0;
  for (const t of topics) {
    if (t.status === "planned") planned++;
    else if (t.status === "done") done++;
  }
  return { done, written: topics.length - planned, planned };
}
