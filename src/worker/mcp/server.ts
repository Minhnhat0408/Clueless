// The MCP tools: a user's AI writes lesson DRAFTS. Every call is scoped to `userId` by services/authoring.ts.
// There is deliberately no publish or delete tool: those are browser actions under /api.
import { McpServer, type CallToolResult } from "@modelcontextprotocol/server";
import { z } from "zod";
import { AUTHORING_LIMITS as L } from "../../core/authoring";
import {
  createCourse,
  getAuthoredLesson,
  getAuthoring,
  getWeakCards,
  saveDraft,
  updateCourseInfo,
} from "../services/authoring";
import { COURSE_INFO_LIMITS as INFO } from "../../core/catalog";
import { ApiError } from "../services/errors";
import { AUTHORING_GUIDE } from "./guide";

const INSTRUCTIONS = [
  "Clueless is a spaced-repetition study app. You write lessons for the signed-in user; they are saved as private drafts.",
  "Call get_authoring_guide before writing anything.",
  "Agree the lesson list with the user before writing many lessons.",
  "You cannot publish, delete or share. The user reads each draft in the app and publishes it there.",
].join(" ");

const WEAK_DEFAULT = 20;
const WEAK_MAX = 50;

const text = (value: string): CallToolResult => ({ content: [{ type: "text", text: value }] });
const json = (value: unknown): CallToolResult => text(JSON.stringify(value));
const failure = (value: string): CallToolResult => ({ ...text(value), isError: true });

/** The SDK would copy any thrown message (SQL included) into the result, so nothing may escape a tool. */
async function guard(tool: string, run: () => Promise<CallToolResult>): Promise<CallToolResult> {
  try {
    return await run();
  } catch (err) {
    if (err instanceof ApiError) return failure(err.message);
    console.error(`mcp: ${tool} failed:`, err);
    return failure("Internal error. If you were saving, call list_courses to see whether it was saved before trying again.");
  }
}

const str = (description: string) => ({ type: "string", description });
const list = (items: object, description: string) => ({ type: "array", items, description });

// Tool arguments are strict: a stripped, misspelled lessonId would silently create a duplicate lesson.
// The lesson is advertised in full but accepted as any object: checkLesson (inside saveDraft) reports every
// problem at once, unknown fields included, where a strict schema here would stop at the first layer.
const Lesson = z.looseObject({}).meta({
  description: "The whole lesson. It replaces the previous draft, so always send every field.",
  properties: {
    title: str(`At most ${L.title} characters.`),
    section: str(`Optional group heading inside the course, at most ${L.section} characters.`),
    sources: list(str(`At most ${L.source} characters.`), `Up to ${L.sources} real sources; may be empty.`),
    preQuestions: list(str(`At most ${L.preQuestion} characters.`), "1-2 questions to answer before reading."),
    body: str(`Markdown, at most ${L.body} characters.`),
    cards: list(
      {
        type: "object",
        properties: {
          ref: str("c01, c02 ... Keep a ref only for wording fixes; a rewritten card gets a new ref."),
          kind: { type: "string", enum: ["qa", "cloze", "produce"] },
          front: str("For cloze, contains {{c1::hidden text}}."),
          back: str("The answer."),
          extra: str("Optional nuance."),
        },
        required: ["ref", "kind", "front", "back"],
      },
      `Up to ${L.cards} cards.`,
    ),
    questions: list(
      {
        type: "object",
        description: "mcq needs choices, answerIndex, explanation. free needs modelAnswer, rubric.",
        properties: {
          ref: str("q01, q02 ..."),
          kind: { type: "string", enum: ["mcq", "free"] },
          prompt: str("The question."),
          choices: list({ type: "string" }, "mcq only."),
          answerIndex: { type: "integer", description: "mcq only, 0-based." },
          explanation: str("mcq only."),
          modelAnswer: str("free only."),
          rubric: list({ type: "string" }, "free only."),
          relatedCards: list({ type: "string" }, "Optional card refs of this lesson, such as c01."),
        },
        required: ["ref", "kind", "prompt"],
      },
      `Up to ${L.questions} questions.`,
    ),
  },
  required: ["title", "sources", "preQuestions", "body", "cards", "questions"],
});

const READ = { readOnlyHint: true, openWorldHint: false } as const;
const WRITE = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false } as const;

export function buildMcpServer(db: D1Database, userId: number): McpServer {
  const server = new McpServer(
    { name: "clueless", title: "Clueless", version: "1.0.0" },
    { instructions: INSTRUCTIONS, capabilities: { tools: { listChanged: false } } },
  );

  server.registerTool(
    "get_authoring_guide",
    {
      title: "Get the authoring guide",
      description: "Read this first: how to write a good lesson, the exact payload shape, an example and the limits.",
      annotations: READ,
    },
    async () => text(AUTHORING_GUIDE),
  );

  server.registerTool(
    "list_courses",
    {
      title: "List my courses",
      description:
        "The user's own courses (with summary, description, language and visibility) and their lessons with ids, order, card and question counts and state: draft (never published), live, or edited (live with a newer unpublished draft).",
      annotations: READ,
    },
    () => guard("list_courses", async () => json(await getAuthoring(db, userId))),
  );

  server.registerTool(
    "create_course",
    {
      title: "Create a course",
      description:
        "Create an empty course to put lessons in. Check list_courses first to avoid a duplicate. It appears in the app once its first lesson is published.",
      inputSchema: z.strictObject({ name: z.string().trim().min(1).max(L.courseName).describe("Course name.") }),
      annotations: WRITE,
    },
    ({ name }) => guard("create_course", async () => json(await createCourse(db, userId, name))),
  );

  server.registerTool(
    "update_course_info",
    {
      title: "Describe a course",
      description:
        "Set the summary, description and language of one of the user's PRIVATE courses (and rename it, if asked). The three fields are replaced together: list_courses shows the current ones. A shared course is edited by the user in the app. You cannot share a course.",
      inputSchema: z.strictObject({
        courseId: z.string().min(1).max(200).describe("Course id from list_courses or create_course."),
        summary: z.string().max(INFO.summary).describe(`One line for lists, at most ${INFO.summary} characters.`),
        description: z
          .string()
          .max(INFO.description)
          .describe(`Plain text, blank line between paragraphs, at most ${INFO.description} characters.`),
        language: z.string().max(INFO.language).describe('Language the lessons are written in, such as "English".'),
        name: z.string().trim().min(1).max(L.courseName).optional().describe("Only to rename the course."),
      }),
      annotations: { ...WRITE, destructiveHint: true, idempotentHint: true },
    },
    ({ courseId, ...info }) =>
      guard("update_course_info", async () => {
        await updateCourseInfo(db, userId, courseId, info);
        return text("Course info saved. Tell the user to check it in Clueless > Settings > Your courses.");
      }),
  );

  server.registerTool(
    "get_lesson",
    {
      title: "Read one of my lessons",
      description:
        "The full payload of one of the user's lessons (the draft when there is one, else the live version). Read it before editing, and keep the refs of the cards and questions you keep.",
      inputSchema: z.strictObject({ lessonId: z.string().min(1).max(200).describe("Lesson id from list_courses.") }),
      annotations: READ,
    },
    ({ lessonId }) => guard("get_lesson", async () => json(await getAuthoredLesson(db, userId, lessonId))),
  );

  server.registerTool(
    "save_lesson_draft",
    {
      title: "Save a lesson draft",
      description:
        "Save a new lesson, or a new version of an existing one, as a private draft. Nothing is studied until the user publishes it in the app. Without lessonId this creates a new lesson; with lessonId it replaces that lesson's draft. Keep a ref only for wording fixes: a card the user keeps failing (always when suspended) or one whose meaning changes gets a NEW ref, and the old one is left out. If it returns problems, fix all of them and call again.",
      inputSchema: z.strictObject({
        courseId: z.string().min(1).max(200).describe("Course id from list_courses or create_course."),
        lessonId: z.string().min(1).max(200).optional().describe("Only to edit an existing lesson."),
        order: z.int().min(0).max(10_000).optional().describe("Position in the course; omit to append or keep."),
        lesson: Lesson,
      }),
      annotations: WRITE,
    },
    (input) =>
      guard("save_lesson_draft", async () => {
        const result = await saveDraft(db, userId, input, new Date());
        if (!result.ok) {
          return failure(
            `Not saved. Fix every problem, then call save_lesson_draft again:\n- ${result.problems.join("\n- ")}`,
          );
        }
        return text(
          `Draft saved. lessonId: ${result.lessonId} (state: ${result.state}).\n` +
            "It is not published yet. Tell the user: open Clueless > Settings > Your courses, read it, then press Publish.",
        );
      }),
  );

  server.registerTool(
    "list_weak_cards",
    {
      title: "List my weakest cards",
      description:
        "The cards of the user's own lessons that they forget most often, worst first. Use it to decide what to explain better or add. When you rewrite one, give it a NEW ref and drop the old one (always when suspended is true): a kept ref keeps its history, and a suspended card stays out of review. Keep a ref only for wording fixes.",
      inputSchema: z.strictObject({
        limit: z.int().min(1).max(WEAK_MAX).optional().describe(`How many, default ${WEAK_DEFAULT}.`),
      }),
      annotations: READ,
    },
    ({ limit }) => guard("list_weak_cards", async () => json(await getWeakCards(db, userId, limit ?? WEAK_DEFAULT))),
  );

  return server;
}
