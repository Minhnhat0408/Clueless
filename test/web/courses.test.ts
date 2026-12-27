import { afterEach, describe, expect, it, vi } from "vitest";
import type { AuthoringOverview } from "../../src/core/authoring";
import { api, ApiError } from "../../src/web/api";
import {
  claudeCodeCommand,
  draftsWaiting,
  lessonTitles,
  problemsText,
  publishableIds,
  publishProblems,
  publishRequest,
  safeSourceUrl,
  staleIds,
  starterPrompt,
} from "../../src/web/lib/courses";

const lesson = (id: string, state: "draft" | "live" | "edited", order = 1) => ({
  id,
  title: `T ${id}`,
  order,
  state,
  cards: 2,
  questions: 1,
  draftUpdatedAt: state === "live" ? null : "2026-12-27T00:00:00.000Z",
});
const info = { summary: "", description: "", language: "", visibility: "private" as const, slug: null, learners: 0 };
const overview: AuthoringOverview = {
  courses: [
    { ...info, id: "c1", name: "A", lessons: [lesson("l1", "live"), lesson("l2", "draft"), lesson("l3", "edited")] },
    { ...info, id: "c2", name: "B", lessons: [] },
  ],
};

describe("courses helpers", () => {
  it("counts drafts and pending edits as waiting", () => {
    expect(draftsWaiting(overview)).toBe(2);
    expect(publishableIds(overview.courses[0]!)).toEqual(["l2", "l3"]);
    expect(publishableIds(overview.courses[1]!)).toEqual([]);
  });

  it("names the version on screen for every draft it publishes", () => {
    expect(publishRequest(overview.courses[0]!.lessons)).toEqual([
      { id: "l2", version: "2026-12-27T00:00:00.000Z" },
      { id: "l3", version: "2026-12-27T00:00:00.000Z" },
    ]);
  });

  it("finds the drafts that changed since they were shown", () => {
    const sent = [
      { id: "l2", version: "v1" },
      { id: "l3", version: "v1" },
      { id: "l4", version: "v1" },
    ];
    expect(staleIds(sent, [{ id: "l2", draftUpdatedAt: "v1" }, { id: "l3", draftUpdatedAt: "v2" }])).toEqual(["l3", "l4"]);
    expect(staleIds(sent.slice(0, 1), [{ id: "l2", draftUpdatedAt: "v1" }])).toEqual([]);
  });

  it("maps lesson ids to titles", () => {
    expect(lessonTitles(overview).get("l3")).toBe("T l3");
  });

  it("links only https sources", () => {
    expect(safeSourceUrl("https://example.com/a?b=1")).toBe("https://example.com/a?b=1");
    for (const bad of ["http://example.com", "javascript:alert(1)", "data:text/html,x", "//example.com", "Book, chapter 3", ""]) {
      expect(safeSourceUrl(bad)).toBeNull();
    }
  });

  it("words the problems for an AI, with title and id", () => {
    const text = problemsText([{ lessonId: "l2", problems: ["body is empty", "q01: answerIndex out of range"] }], new Map([["l2", "B-trees"]]));
    expect(text).toContain('Lesson "B-trees" (l2)');
    expect(text).toContain("- body is empty\n- q01: answerIndex out of range");
  });

  it("builds the connect snippets from the address", () => {
    expect(claudeCodeCommand("https://x.dev/mcp")).toBe("claude mcp add --transport http clueless https://x.dev/mcp");
    expect(starterPrompt).toContain("authoring guide");
  });
});

describe("publishProblems", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });
  const respond = (body: unknown, status: number) =>
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } })));
  const publish = () => api("/api/authoring/publish", { method: "POST", json: { lessons: [{ id: "l2", version: "v1" }] } }).catch((e: unknown) => e);

  it("reads the problems from a 422", async () => {
    const problems = [{ lessonId: "l2", problems: ["body is empty"] }];
    respond({ ok: false, problems }, 422);
    expect(publishProblems(await publish())).toEqual(problems);
  });

  it("is null for any other failure", async () => {
    respond({ error: "boom" }, 500);
    const e = await publish();
    expect((e as ApiError).message).toBe("boom");
    expect(publishProblems(e)).toBeNull();
    respond({ error: "bad ids" }, 422);
    expect(publishProblems(await publish())).toBeNull();
    respond({ ok: false, problems: [{ lessonId: 3 }] }, 422);
    expect(publishProblems(await publish())).toBeNull();
    expect(publishProblems(new Error("x"))).toBeNull();
  });
});
