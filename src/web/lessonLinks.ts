import { createContext } from "react";

/** The topic id of an in-app lesson link (`/library/<id>`, optionally with ?query/#hash), else null. */
export function libraryTopicId(href: string): string | null {
  const m = /^\/library\/([^/?#]+)\/?(?:[?#].*)?$/.exec(href);
  if (!m) return null;
  try {
    return decodeURIComponent(m[1]!);
  } catch {
    return null;
  }
}

/**
 * Set by a surface that shows lessons in place (the lesson sheet over a study screen): a link to another lesson
 * calls this instead of navigating, so the reader never leaves the screen underneath. Null = links navigate.
 */
export const LessonLinkContext = createContext<((topicId: string) => void) | null>(null);
