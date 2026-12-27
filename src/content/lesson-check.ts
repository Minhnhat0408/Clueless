// Validation of one lesson written over MCP. Node-free: runs in the Worker.
import { Lexer, type Token, type Tokens } from "marked";
import { AUTHORING_LIMITS as L, type LessonCard, type LessonPayload, type LessonQuestion } from "../core/authoring";
import { hasGlossMarkup, replaceGlosses } from "../core/gloss";
import { ALLOWED_IMAGE_HOSTS, isAllowedRemoteImage } from "../core/image-hosts";
import { wikilinksToMarkdown } from "../core/wikilinks";
import { stripLeadingH1 } from "../web/lesson";
import { maskClozes } from "../web/lib/cloze";
import { findImages, walk } from "./images";
import {
  ANSWER_RANGE_MESSAGE,
  answerIndexInRange,
  CLOZE_IN_ATTRIBUTE_MESSAGE,
  CLOZE_MISSING_MESSAGE,
  clozeInAttribute,
  CONTROL_CHAR,
  CONTROL_CHAR_MESSAGE,
  glossProblems,
  hasCloze,
} from "./schema";

export type LessonCheck = { ok: true; lesson: LessonPayload } | { ok: false; problems: string[] };

const MAX_PROBLEMS = 30;
const MAX_CHOICES = 6;
const MAX_RUBRIC = 6;

/** Raw HTML an authored lesson may use: no attributes, so it cannot borrow the app's CSS classes or ids. */
const ALLOWED_TAG = /<\/?(?:br|sub|sup|mark|b|i|u|em|strong|s|del|ins|small|details|summary)\s*\/?>/iy;
const LINK_HREF = /^(?:https?:\/\/|mailto:|#)/i;

type Report = (field: string, message: string) => void;
type Obj = Record<string, unknown>;
/** block: rendered as a markdown document; inline: rendered with parseInline (choices, rubric, pre-questions). */
type Mode = "block" | "inline" | "plain";

const isObject = (v: unknown): v is Obj => typeof v === "object" && v !== null && !Array.isArray(v);
const short = (s: string) => (s.length > 60 ? `${s.slice(0, 60)}…` : s);

/** Why a mermaid block would not render, or would reach outside the app (its SVG bypasses the lesson sanitiser). */
function mermaidProblems(source: string): string[] {
  const out: string[] = [];
  const lines = source.split("\n");
  if (source.includes(";")) out.push("has a `;`, which breaks rendering here: put each statement on its own line and reword labels without it");
  const first = lines.find((l) => l.trim() !== "" && !l.trim().startsWith("%%"))?.trim() ?? "";
  if (first.startsWith("sequenceDiagram")) {
    // `-)` and `--)` are arrows, not text.
    // Nor is the colour of a `rect` or `box`.
    const text = lines
      .map((l) => l.replace(/^([^:]*?)--?\)/, "$1").replace(/^(\s*(?:rect|box)\s+)rgba?\([\d\s,.%]*\)/, "$1"))
      .join("\n");
    if (/[()]/.test(text)) out.push("is a sequenceDiagram with ( or ) in its text, which breaks rendering here: use commas or dashes instead");
  }
  if (/%%\s*\{/.test(source) || first === "---") out.push("may not configure mermaid: remove the %%{...}%% directive or --- frontmatter");
  // `link --> B` is an edge from a node called link, not a link statement.
  if (/^\s*(?:click|callback|links?)[ \t]+(?![-=.<~& \t])/m.test(source) || source.includes("$link")) {
    out.push("may not add links: remove the click / link / links lines and $link values");
  }
  const escapedStyle = lines.some((l) => /^\s*(?:style|classDef|linkStyle)\b/.test(l) && l.includes("\\"));
  // In `@{ }` the keys and values are YAML, whose escapes could spell out `img` or `//`.
  const shape = source.includes("@{") && (source.includes("\\") || /\bimg\b/i.test(source));
  const rest = source.replace(/<br\s*\/?>/gi, "");
  if (escapedStyle || shape || /\/\/\S|url\s*\(|@import|!\[|<[a-zA-Z!/]/i.test(rest)) {
    out.push("may not load or embed anything: remove URLs, url(), images and HTML tags other than <br/>");
  }
  return out;
}

/** Raw HTML, link targets and mermaid blocks of one markdown string. True when it holds disallowed HTML. */
function scanMarkdown(markdown: string, inline: boolean, add: (message: string) => void): boolean {
  let badHtml = false;
  let diagrams = 0;
  const visit = (t: Token) => {
    if (t.type === "html") {
      for (const m of t.raw.matchAll(/<(?=[a-zA-Z/!?])/g)) {
        ALLOWED_TAG.lastIndex = m.index;
        if (ALLOWED_TAG.test(t.raw)) continue;
        badHtml = true;
        const tag = short(t.raw.slice(m.index).split("\n")[0]!);
        add(`raw HTML "${tag}" is not allowed (use markdown, e.g. ![alt](url) for images; put tags or generics you mean as text in \`backticks\`)`);
        break;
      }
    } else if (t.type === "link") {
      const { href } = t as Tokens.Link;
      if (!LINK_HREF.test(href)) add(`link "${short(href)}" is not allowed (use an https:// URL, or [[lesson-id|label]] for your own lessons)`);
    } else if (t.type === "code" && ((t as Tokens.Code).lang ?? "").trim().split(/\s+/)[0] === "mermaid") {
      diagrams++;
      for (const p of mermaidProblems((t as Tokens.Code).text)) add(`mermaid block ${diagrams} ${p}`);
    }
  };
  for (const t of inline ? Lexer.lexInline(markdown) : Lexer.lex(markdown)) walk(t, visit);
  return badHtml;
}

/**
 * The text as written and as the page may hand it to marked: wikilinks become their label, and clozes and glosses
 * are swapped for placeholders, any of which can turn what looked like code or a link into live markup.
 */
function renderedForms(text: string): Set<string> {
  const gloss = (s: string) => replaceGlosses(s, () => "\uE002");
  return new Set(
    [text, wikilinksToMarkdown(stripLeadingH1(text), () => null)].flatMap((t) => [t, gloss(t), gloss(maskClozes(t).masked)]),
  );
}

function checkMarkdown(field: string, text: string, inline: boolean, images: boolean, report: Report): void {
  for (const g of glossProblems(text, short)) report(field, `${g.message}: fix or remove it`);
  const found = new Set<string>();
  try {
    for (const form of renderedForms(text)) {
      // Images are not searched after bad HTML: already reported, and many unclosed <img tags are slow to search.
      if (scanMarkdown(form, inline, (m) => found.add(m))) continue;
      for (const img of findImages(form)) {
        if (!images) found.add("images are allowed in the lesson body only: remove it");
        else if (!isAllowedRemoteImage(img.src)) {
          found.add(`image "${short(img.src)}" is not allowed (only https URLs on ${ALLOWED_IMAGE_HOSTS.join(", ")}; otherwise draw a mermaid diagram)`);
        }
      }
    }
  } catch {
    found.add("this markdown could not be parsed: simplify it (less deeply nested lists and quotes)");
  }
  for (const m of found) report(field, m);
}

/** A required string, trimmed; "" when it is not usable at all. */
function str(value: unknown, field: string, max: number, mode: Mode, report: Report, images = false): string {
  if (typeof value !== "string") {
    report(field, value === undefined ? "is missing: add it as a non-empty string" : "must be a string");
    return "";
  }
  const s = value.trim();
  if (s === "") report(field, "is empty: write some text");
  else if (s.length > max) report(field, `is ${s.length} characters, the limit is ${max}: shorten or split it`);
  else {
    if (CONTROL_CHAR.test(s)) report(field, `${CONTROL_CHAR_MESSAGE}: remove it`);
    if (mode !== "plain") checkMarkdown(field, s, mode === "inline", images, report);
    return s;
  }
  return "";
}

/** An absent, null or blank optional string is left out. */
function optional(value: unknown, field: string, max: number, mode: Mode, report: Report): string | undefined {
  if (value === undefined || value === null || (typeof value === "string" && value.trim() === "")) return undefined;
  return str(value, field, max, mode, report);
}

/** The first `max` entries; [] for a non-array. */
function list(value: unknown, field: string, min: number, max: number, report: Report): unknown[] {
  if (!Array.isArray(value)) {
    report(field, value === undefined ? "is missing: add it as an array" : "must be an array");
    return [];
  }
  if (value.length < min) report(field, `needs at least ${min} ${min === 1 ? "entry" : "entries"}, got ${value.length}`);
  if (value.length > max) report(field, `has ${value.length} entries, the limit is ${max}: remove some`);
  return value.slice(0, max);
}

function knownKeys(o: Obj, keys: string[], field: string, report: Report): void {
  for (const key of Object.keys(o)) {
    if (!keys.includes(key)) report(field, `unknown key "${short(key)}": remove it (allowed: ${keys.join(", ")})`);
  }
}

function source(value: unknown, field: string, report: Report): string {
  const s = str(value, field, L.source, "plain", report);
  // "Book: chapter 3" is plain text; "scheme:something" must be an https URL.
  if (/^(?:javascript|data|vbscript|file|blob)\s*:/i.test(s)) report(field, "this URL scheme is not allowed: use plain text or an https:// URL");
  else if (/^[a-z][a-z0-9+.-]*:(?!\s)/i.test(s) && !(/^https:\/\//i.test(s) && URL.canParse(s))) {
    report(field, "a URL here must be a valid https:// URL (for a plain-text source, put a space after the colon)");
  }
  return s;
}

/** The ref of a card or question and the field name that shows it. */
function item(value: Obj, at: string, prefix: "c" | "q", seen: Set<string>, report: Report): { ref: string; at: string } {
  const ref = typeof value.ref === "string" ? value.ref.trim() : "";
  if (ref) at = `${at} (${short(ref)})`;
  if (!new RegExp(`^${prefix}\\d{2}$`).test(ref)) report(`${at}.ref`, `must be "${prefix}" and two digits, e.g. ${prefix}01`);
  else if (seen.has(ref)) report(`${at}.ref`, `"${ref}" is used twice: give each one its own ref`);
  else seen.add(ref);
  return { ref, at };
}

function card(value: unknown, at: string, refs: Set<string>, report: Report): LessonCard | null {
  if (!isObject(value)) {
    report(at, "must be an object {ref, kind, front, back, extra?}");
    return null;
  }
  const { ref, at: f } = item(value, at, "c", refs, report);
  knownKeys(value, ["ref", "kind", "front", "back", "extra"], f, report);
  const kind = value.kind;
  if (kind !== "qa" && kind !== "cloze" && kind !== "produce") report(`${f}.kind`, 'must be "qa", "cloze" or "produce"');
  const front = str(value.front, `${f}.front`, L.text, "block", report);
  if (kind === "cloze" && front) {
    if (!hasCloze(front)) report(`${f}.front`, `${CLOZE_MISSING_MESSAGE} around the hidden words`);
    else if (clozeInAttribute(front)) report(`${f}.front`, CLOZE_IN_ATTRIBUTE_MESSAGE);
  }
  const back = str(value.back, `${f}.back`, L.text, "block", report);
  const extra = optional(value.extra, `${f}.extra`, L.text, "block", report);
  return { ref, kind: kind as LessonCard["kind"], front, back, ...(extra !== undefined && { extra }) };
}

function question(value: unknown, at: string, refs: Set<string>, cardRefs: Set<string>, report: Report): LessonQuestion | null {
  if (!isObject(value)) {
    report(at, "must be an object with ref, kind, prompt and the fields of its kind");
    return null;
  }
  const { ref, at: f } = item(value, at, "q", refs, report);
  const kind = value.kind;
  if (kind !== "mcq" && kind !== "free") {
    report(`${f}.kind`, 'must be "mcq" or "free"');
    return null;
  }
  const kindKeys = kind === "mcq" ? ["choices", "answerIndex", "explanation"] : ["modelAnswer", "rubric"];
  knownKeys(value, ["ref", "kind", "prompt", "relatedCards", ...kindKeys], f, report);
  const prompt = str(value.prompt, `${f}.prompt`, L.text, "block", report);
  let relatedCards: string[] | undefined;
  if (value.relatedCards !== undefined && value.relatedCards !== null) {
    relatedCards = list(value.relatedCards, `${f}.relatedCards`, 0, L.cards, report).map((r, i) => {
      const id = str(r, `${f}.relatedCards[${i}]`, L.text, "plain", report);
      if (id && !cardRefs.has(id)) {
        report(`${f}.relatedCards[${i}]`, `"${short(id)}" is not a card ref of this lesson: use one of its card refs or remove it`);
      }
      return id;
    });
  }
  const related = relatedCards !== undefined && { relatedCards };

  if (kind === "free") {
    const modelAnswer = str(value.modelAnswer, `${f}.modelAnswer`, L.text, "block", report);
    const rubric = list(value.rubric, `${f}.rubric`, 1, MAX_RUBRIC, report).map((r, i) => str(r, `${f}.rubric[${i}]`, L.text, "inline", report));
    return { ref, kind, prompt, modelAnswer, rubric, ...related };
  }
  const choices = list(value.choices, `${f}.choices`, 2, MAX_CHOICES, report).map((c, i) => str(c, `${f}.choices[${i}]`, L.text, "inline", report));
  choices.forEach((c, i) => {
    if (c && choices.indexOf(c) < i) report(`${f}.choices[${i}]`, `repeats choices[${choices.indexOf(c)}]: make every choice different`);
  });
  const answerIndex = value.answerIndex;
  if (!Number.isInteger(answerIndex)) report(`${f}.answerIndex`, "must be a whole number: the position of the right choice, counting from 0");
  else if (choices.length > 0 && !answerIndexInRange(answerIndex as number, choices.length)) {
    report(`${f}.answerIndex`, `${ANSWER_RANGE_MESSAGE}: use 0 to ${choices.length - 1} (counting from 0)`);
  }
  const explanation = str(value.explanation, `${f}.explanation`, L.text, "block", report);
  return { ref, kind, prompt, choices, answerIndex: answerIndex as number, explanation, ...related };
}

/** Every problem at once, each worded so an AI can fix it without seeing the code. Wikilink targets are checked by the service. */
export function checkLesson(input: unknown): LessonCheck {
  if (!isObject(input)) {
    return { ok: false, problems: ["lesson: must be an object {title, section?, sources, preQuestions, body, cards, questions}"] };
  }
  const problems: string[] = [];
  const report: Report = (field, message) => problems.push(`${field}: ${message}`);
  knownKeys(input, ["title", "section", "sources", "preQuestions", "body", "cards", "questions"], "lesson", report);

  const title = str(input.title, "title", L.title, "plain", report);
  const section = optional(input.section, "section", L.section, "plain", report);
  for (const [field, value] of [["title", title], ["section", section]] as const) {
    if (value && hasGlossMarkup(value)) report(field, "glosses are not allowed in titles: write plain text");
  }
  const sources = list(input.sources, "sources", 0, L.sources, report).map((s, i) => source(s, `sources[${i}]`, report));
  const preQuestions = list(input.preQuestions, "preQuestions", 1, 2, report).map((q, i) =>
    str(q, `preQuestions[${i}]`, L.preQuestion, "inline", report),
  );
  const body = str(input.body, "body", L.body, "block", report, true);

  const cardRefs = new Set<string>();
  const cards = list(input.cards, "cards", 1, L.cards, report).map((c, i) => card(c, `cards[${i}]`, cardRefs, report));
  const questionRefs = new Set<string>();
  const questions = list(input.questions, "questions", 1, L.questions, report).map((q, i) =>
    question(q, `questions[${i}]`, questionRefs, cardRefs, report),
  );

  if (problems.length > 0) {
    const more = problems.length - MAX_PROBLEMS;
    if (more <= 0) return { ok: false, problems };
    return { ok: false, problems: [...problems.slice(0, MAX_PROBLEMS), `…and ${more} more problems: fix these and send it again`] };
  }
  return {
    ok: true,
    lesson: {
      title,
      ...(section !== undefined && { section }),
      sources,
      preQuestions,
      body,
      cards: cards as LessonCard[],
      questions: questions as LessonQuestion[],
    },
  };
}
