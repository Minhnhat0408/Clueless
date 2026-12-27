// Validation of one lesson written over MCP. Node-free: runs in the Worker.
import type { LessonPayload } from "../core/authoring";

export type LessonCheck = { ok: true; lesson: LessonPayload } | { ok: false; problems: string[] };

/** Every problem at once, each worded so an AI can fix it without seeing the code. Wikilink targets are checked by the service. */
export function checkLesson(_input: unknown): LessonCheck {
  throw new Error("not implemented");
}
