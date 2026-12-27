import { toast } from "sonner";
import { api } from "../api";
import { notifyError } from "../errors";
import { publishProblems, type LessonProblems, type PublishItem } from "../lib/courses";

/**
 * Publishes drafts. There is no client cache to invalidate: Today, Review and the Library fetch when they mount,
 * so the caller only reloads what it is showing. Returns the problems of a refused publish.
 */
export async function publishLessons(lessons: PublishItem[]): Promise<{ ok: boolean; problems: LessonProblems[] | null }> {
  try {
    await api("/api/authoring/publish", { method: "POST", json: { lessons } });
    toast.success(`Published ${lessons.length === 1 ? "1 lesson" : `${lessons.length} lessons`}`, {
      description: "In Settings you can switch the course off or set its new lessons per day.",
      duration: 6000,
    });
    return { ok: true, problems: null };
  } catch (e) {
    const problems = publishProblems(e);
    if (!problems) notifyError(e);
    return { ok: false, problems };
  }
}
