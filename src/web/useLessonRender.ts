import { useMemo } from "react";
import type { LibraryResponse } from "../core/types";
import { lessonToHtml } from "./lesson";
import { useApiQuery } from "./useApi";

/**
 * Lesson markdown → HTML with `[[id]]` wikilinks resolved against the library (→ `/library/<id>`). Until the
 * library loads (or if it fails) wikilinks show as plain text. Stable identity per library load.
 */
export function useLessonRender(): (source: string) => string {
  const { data: library } = useApiQuery<LibraryResponse>("/api/library");
  return useMemo(() => {
    const titles = new Map<string, string>();
    for (const t of library?.tracks ?? []) for (const d of t.domains) for (const topic of d.topics) titles.set(topic.id, topic.title);
    return (source: string) => lessonToHtml(source, { resolveTopic: (id) => (titles.has(id) ? { title: titles.get(id)! } : null) });
  }, [library]);
}
