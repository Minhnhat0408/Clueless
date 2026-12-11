// Zod schemas for the authored content files + the compiled ContentBundle types.
// Node-free on purpose: imported by the workerd seed test via ./sql.
import { z } from "zod";

/** Slug ids: lowercase ascii, digits, dashes. Used as DB primary keys and FSRS card ids. */
export const Id = z.string().regex(/^[a-z0-9][a-z0-9-]*$/, "id must be a lowercase slug (a-z, 0-9, -)");
/** C0 controls (except \t \n \r) and DEL: invisible in review, usually a copy/paste accident. */
export const CONTROL_CHAR = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const Text = z
  .string()
  .trim()
  .min(1)
  .refine((s) => !CONTROL_CHAR.test(s), { message: "contains a control character (only \\n, \\r, \\t allowed)" });

// ---- content/domains.yaml --------------------------------------------------

export const TrackInput = z.strictObject({
  id: Id,
  name: Text,
  lessonsPerDay: z.int().min(0),
});

export const DomainInput = z.strictObject({
  id: Id,
  track: Id,
  name: Text,
  order: z.int(),
});

export const DomainsFile = z.strictObject({
  tracks: z.array(TrackInput).min(1),
  domains: z.array(DomainInput).min(1),
});

// ---- content/<domain>/<NN-slug>/lesson.md frontmatter ------------------------

export const LessonFrontmatter = z.strictObject({
  id: Id,
  domain: Id,
  title: Text,
  order: z.int(),
  roadmap: z.url().optional(),
  sources: z.array(Text),
  preQuestions: z.array(Text).min(1).max(2),
});

// ---- content/<domain>/<NN-slug>/items.yaml -----------------------------------

export const CardInput = z
  .strictObject({
    id: Id,
    kind: z.enum(["qa", "cloze", "produce"]),
    front: Text,
    back: Text,
    extra: Text.optional(),
  })
  .refine((c) => c.kind !== "cloze" || /\{\{c\d+::(.+?)\}\}/s.test(c.front), {
    message: "cloze card front must contain {{c1::...}}",
    path: ["front"],
  });

export const McqInput = z
  .strictObject({
    id: Id,
    kind: z.literal("mcq"),
    prompt: Text,
    choices: z.array(Text).min(2).max(6),
    answerIndex: z.int().min(0),
    explanation: Text,
    /** Cards made due now when the learner answers wrong (same rule as free questions scoring ≤ 1). */
    relatedCards: z.array(Id).optional(),
  })
  .refine((q) => q.answerIndex < q.choices.length, {
    message: "answerIndex is out of range of choices",
    path: ["answerIndex"],
  });

export const FreeInput = z.strictObject({
  id: Id,
  kind: z.literal("free"),
  prompt: Text,
  modelAnswer: Text,
  rubric: z.array(Text).min(1),
  relatedCards: z.array(Id).optional(),
});

export const QuestionInput = z.discriminatedUnion("kind", [McqInput, FreeInput]);

export const ItemsFile = z.strictObject({
  cards: z.array(CardInput).default([]),
  questions: z.array(QuestionInput).default([]),
});

// ---- compiled bundle -----------------------------------------------------------

/** `order` = position in domains.yaml (tracks have no explicit order field). */
export type Track = z.infer<typeof TrackInput> & { order: number };
export type Domain = z.infer<typeof DomainInput>;
export type Topic = z.infer<typeof LessonFrontmatter> & { lessonMd: string };
export type Card = z.infer<typeof CardInput> & { topic: string };
export type McqQuestion = z.infer<typeof McqInput> & { topic: string };
export type FreeQuestion = z.infer<typeof FreeInput> & { topic: string };
export type Question = McqQuestion | FreeQuestion;

export type ContentBundle = {
  tracks: Track[];
  domains: Domain[];
  topics: Topic[];
  cards: Card[];
  questions: Question[];
};

/** A content problem, always tied to the file that has to change. */
export class ContentError extends Error {
  readonly file: string;
  constructor(file: string, message: string) {
    super(`${file}: ${message}`);
    this.name = "ContentError";
    this.file = file;
  }
}
