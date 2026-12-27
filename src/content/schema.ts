// Zod schemas for the authored content files + the compiled ContentBundle types.
// Node-free on purpose: imported by the workerd seed test via ./sql.
import { z } from "zod";
import { AUTHORED_ID } from "../core/authoring";
import { COURSE_INFO_LIMITS } from "../core/catalog";
import { findGlossesInLinkLabels, findMalformedGlosses } from "../core/gloss";

/** Slug ids: lowercase ascii, digits, dashes. Used as DB primary keys and FSRS card ids. */
export const Id = z
  .string()
  .regex(/^[a-z0-9][a-z0-9-]*$/, "id must be a lowercase slug (a-z, 0-9, -)")
  .refine((id) => !AUTHORED_ID.test(id), { message: "ids starting with u<number>- are reserved for authored lessons" });
// Rules below are shared with lesson-check.ts (lessons written over MCP).

export const CONTROL_CHAR_MESSAGE = "contains a control character (only \\n, \\r, \\t allowed)";
export const CLOZE_MISSING_MESSAGE = "cloze card front must contain {{c1::...}}";
export const CLOZE_IN_ATTRIBUTE_MESSAGE = "cloze must be in plain text, not in image alt text, a link URL/title or an HTML attribute";
export const ANSWER_RANGE_MESSAGE = "answerIndex is out of range of choices";

export function hasCloze(text: string): boolean {
  return /\{\{c\d+::(.+?)\}\}/s.test(text);
}

export function answerIndexInRange(answerIndex: number, choices: number): boolean {
  return answerIndex >= 0 && answerIndex < choices;
}

const GLOSS_HINT = "expected {surface|reading|meaning} or {surface||meaning}, no nesting";
const LINK_GLOSS = "glosses are not allowed in link labels (a link cannot hold a tappable term)";

/** Every malformed gloss of `text`, then every gloss in a link label. `clip` shortens the text quoted in a message. */
export function glossProblems(text: string, clip = (s: string) => s): { index: number; snippet: string; message: string }[] {
  return [
    ...findMalformedGlosses(text).map((g) => ({ ...g, message: `malformed gloss "${clip(g.snippet)}" (${GLOSS_HINT})` })),
    ...findGlossesInLinkLabels(text).map((g) => ({ ...g, message: `${LINK_GLOSS}: "${clip(g.snippet)}"` })),
  ];
}

/** C0 controls (except \t \n \r) and DEL: invisible in review, usually a copy/paste accident. */
export const CONTROL_CHAR = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/;
const Text = z
  .string()
  .trim()
  .min(1)
  .refine((s) => !CONTROL_CHAR.test(s), { message: CONTROL_CHAR_MESSAGE });

// ---- content/domains.yaml --------------------------------------------------

export const TrackInput = z.strictObject({
  id: Id,
  name: Text,
});

export const DomainInput = z.strictObject({
  id: Id,
  track: Id,
  name: Text,
  order: z.int(),
  /** Default new lessons per day for this domain (the user can override it per domain). */
  lessonsPerDay: z.int().min(0),
  /**
   * Only the app owner (users.is_owner) may see this domain: every API query hides it from other users.
   * For content built from the owner's private material (e.g. the JP domains). Such a domain may not ship
   * assets/ (static files are served without the worker, so they could not be hidden).
   */
  ownerOnly: z.boolean().optional(),
  /**
   * Who can find and join it (core/catalog.ts); absent = private. `link` and `public` need the course page's info
   * below, and an owner-only domain can be neither.
   */
  visibility: z.enum(["private", "link", "public"]).optional(),
  summary: Text.max(COURSE_INFO_LIMITS.summary).optional(),
  /** Plain text, blank line = paragraph. */
  description: Text.max(COURSE_INFO_LIMITS.description).optional(),
  language: Text.max(COURSE_INFO_LIMITS.language).optional(),
}).superRefine((d, ctx) => {
  if (d.visibility === undefined || d.visibility === "private") return;
  if (d.ownerOnly) {
    ctx.addIssue({ code: "custom", path: ["visibility"], message: "an ownerOnly domain is always private" });
  }
  for (const key of ["summary", "description", "language"] as const) {
    if (d[key] === undefined) ctx.addIssue({ code: "custom", path: [key], message: `${key} is required for a ${d.visibility} domain` });
  }
});

export const DomainsFile = z.strictObject({
  tracks: z.array(TrackInput).min(1),
  domains: z.array(DomainInput).min(1),
});

// ---- content/<domain>/<NN-slug>/lesson.md frontmatter ------------------------

/**
 * A planned topic (`planned: true`) is a roadmap entry not written yet: frontmatter only, no body, no items.yaml,
 * preQuestions optional. `roadmapSummary` (the quoted roadmap.sh description) is allowed on planned topics only:
 * a written lesson quotes roadmap.sh in its final `## Roadmap.sh` section instead. `section` = roadmap group name.
 */
export const LessonFrontmatter = z
  .strictObject({
    id: Id,
    domain: Id,
    title: Text,
    order: z.int(),
    section: Text.optional(),
    planned: z.literal(true).optional(),
    roadmap: z.url().optional(),
    roadmapSummary: Text.optional(),
    sources: z.array(Text),
    preQuestions: z.array(Text).min(1).max(2).optional(),
  })
  .refine((fm) => fm.planned === true || fm.preQuestions !== undefined, {
    message: "preQuestions is required (only a planned topic may omit it)",
    path: ["preQuestions"],
  })
  .refine((fm) => fm.planned === true || fm.roadmapSummary === undefined, {
    message: "roadmapSummary is only allowed on a planned topic (a lesson quotes roadmap.sh in its ## Roadmap.sh section)",
    path: ["roadmapSummary"],
  });

// ---- content/<domain>/<NN-slug>/items.yaml -----------------------------------

/**
 * True when a cloze sits where the review page cannot hide it: image alt text (`![… {{c1::x}} …](…)`), a link
 * URL or title (`[t](… {{c1::x}} …)`) or a raw HTML tag's attributes (`<span title="{{c1::x}}">`). The page
 * swaps clozes for placeholders after rendering, so these would leak the answer or break the markup. Code spans
 * and fenced blocks are ignored (a `<` or `](` there is just text).
 */
export function clozeInAttribute(markdown: string): boolean {
  const text = markdown.replace(/```[\s\S]*?```/g, "").replace(/`[^`\n]*`/g, "");
  const CLOZE = String.raw`\{\{c\d+::`;
  return [
    new RegExp(String.raw`!\[[^\]]*${CLOZE}`), // image alt
    new RegExp(String.raw`\]\([^)]*${CLOZE}`), // link / image URL or title
    new RegExp(String.raw`<[a-zA-Z][\w-]*\s[^<>]*${CLOZE}[^<>]*>`), // raw HTML tag attributes
  ].some((re) => re.test(text));
}

export const CardInput = z
  .strictObject({
    id: Id,
    kind: z.enum(["qa", "cloze", "produce"]),
    front: Text,
    back: Text,
    extra: Text.optional(),
  })
  .refine((c) => c.kind !== "cloze" || hasCloze(c.front), {
    message: CLOZE_MISSING_MESSAGE,
    path: ["front"],
  })
  .refine((c) => c.kind !== "cloze" || !clozeInAttribute(c.front), {
    message: CLOZE_IN_ATTRIBUTE_MESSAGE,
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
  .refine((q) => answerIndexInRange(q.answerIndex, q.choices.length), {
    message: ANSWER_RANGE_MESSAGE,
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
/** `links` = unique topic ids from `[[id]]` / `[[id|text]]` wikilinks in the lesson body (see core/wikilinks). */
/** Planned topics have `lessonMd: ""`, `links: []` and `preQuestions: []` when the frontmatter omits them. */
export type Topic = Omit<z.infer<typeof LessonFrontmatter>, "preQuestions"> & {
  preQuestions: string[];
  lessonMd: string;
  links: string[];
};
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
  /** 1-based line in `file`, when known (shown as `file:line`). */
  readonly line: number | undefined;
  constructor(file: string, message: string, line?: number) {
    super(`${file}${line === undefined ? "" : `:${line}`}: ${message}`);
    this.name = "ContentError";
    this.file = file;
    this.line = line;
  }
}
