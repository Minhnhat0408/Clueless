import { describe, expect, it } from "vitest";
import { checkLesson } from "../../src/content/lesson-check";

const IMG = "https://docs.aws.amazon.com/images/vpc/a.png";
const card = { ref: "c01", kind: "qa", front: "Q?", back: "A" };
const mcq = { ref: "q01", kind: "mcq", prompt: "Pick", choices: ["x", "y"], answerIndex: 1, explanation: "y" };
const free = { ref: "q02", kind: "free", prompt: "Why?", modelAnswer: "Because", rubric: ["p1"], relatedCards: ["c01"] };
const lesson = (over: Record<string, unknown> = {}) => ({
  title: "VPC basics",
  sources: ["https://example.com/vpc", "Book: chapter 3"],
  preQuestions: ["What is `a VPC`?"],
  body: "Text.",
  cards: [card],
  questions: [mcq, free],
  ...over,
});

function problems(input: unknown): string[] {
  const r = checkLesson(input);
  return r.ok ? [] : r.problems;
}

const BODY = `# VPC

A {仮想|かそう|virtual} network, see [[u1-l-abc|subnets]] and [docs](https://aws.amazon.com) or <https://example.com>.
Line<br/>break, H<sub>2</sub>O, a < b, \`List<String>; a()\`.

| Part | Use |
|---|---|
| IGW | out |

![VPC](${IMG})

\`\`\`java
int a = 1; // <img src=x> (ok)
\`\`\`

\`\`\`mermaid
flowchart LR
  A["Client (web)"] --> B[Server<br/>app]
  style A fill:#f9f,stroke:#333
  link --> B
\`\`\`

\`\`\`mermaid
sequenceDiagram
  rect rgb(200, 220, 255)
  A-)B: async
  end
  B--)A: done
\`\`\``;

describe("checkLesson: accepts", () => {
  it("returns the trimmed payload of a realistic lesson", () => {
    const cloze = { ref: "c02", kind: "cloze", front: "A {{c1::subnet}}", back: "subnet" };
    const r = checkLesson(lesson({ title: "  VPC basics ", section: " ", body: `${BODY}\n`, cards: [{ ...card, extra: "" }, cloze] }));
    expect(r).toEqual({ ok: true, lesson: lesson({ body: BODY, cards: [card, cloze] }) });
  });
});

describe("checkLesson: rejects", () => {
  it("a non-object", () => {
    for (const x of [null, "x", [], 1]) expect(problems(x)).toHaveLength(1);
  });

  it("reports every problem at once, naming fields", () => {
    const p = problems(
      lesson({
        title: "{a||b}",
        extra: 1,
        preQuestions: [],
        cards: [card, { ref: "c01", kind: "cloze", front: "no cloze", back: 5, id: "x" }, { ref: "q09", kind: "no", front: "a\u0001", back: "b" }],
        questions: [
          { ...mcq, choices: ["x", " x "], answerIndex: 2 },
          { ...free, ref: "q01", rubric: [], relatedCards: ["c07"] },
        ],
      }),
    );
    for (const start of [
      'lesson: unknown key "extra"',
      "title: glosses",
      "preQuestions: needs at least 1",
      "cards[1] (c01).ref:",
      'cards[1] (c01): unknown key "id"',
      "cards[1] (c01).front: cloze card front",
      "cards[1] (c01).back: must be a string",
      "cards[2] (q09).ref:",
      "cards[2] (q09).kind:",
      "cards[2] (q09).front: contains a control character",
      "questions[0] (q01).choices[1]: repeats",
      "questions[0] (q01).answerIndex: answerIndex is out of range",
      "questions[1] (q01).ref:",
      "questions[1] (q01).rubric: needs at least 1",
      "questions[1] (q01).relatedCards[0]:",
    ]) {
      expect(p.some((x) => x.startsWith(start)), `${start}\n${p.join("\n")}`).toBe(true);
    }
  });

  it("reports every bad gloss and says which mermaid block", () => {
    const fence = (b: string) => `\`\`\`mermaid\nflowchart LR\n  ${b}\n\`\`\``;
    const p = problems(lesson({ body: `{a|b} {c|d}\n\n${fence("A;")}\n\n${fence("B;")}` }));
    expect(p).toHaveLength(4);
    expect(p[3]).toMatch(/mermaid block 2/);
  });

  it("limits, empty lists, and caps the list", () => {
    expect(problems(lesson({ cards: [], questions: [] }))).toHaveLength(2);
    expect(problems(lesson({ body: "x".repeat(30_001) }))[0]).toMatch(/^body: is 30001 characters/);
    expect(problems(lesson({ sources: Array(11).fill("s") }))[0]).toMatch(/^sources: has 11/);
    const p = problems(lesson({ cards: Array(12).fill({}) }));
    expect(p).toHaveLength(31);
    expect(p[30]).toMatch(/more problems/);
  });

  it.each([
    ["remote host", "![a](https://evil.com/x.png)", /image/],
    ["content asset", "![a](/content-assets/be/x.png)", /image/],
    ["raw img", `<img src="${IMG}">`, /raw HTML/],
    ["class overlay", '<div class="fixed inset-0">x</div>', /raw HTML/],
    ["inline id", 'a <span id="root">x</span>', /raw HTML/],
    ["table background", '<table background="https://evil.com/t.gif"><tr><td>x</td></tr></table>', /raw HTML/],
    ["unclosed tag", "<div class=x", /raw HTML/],
    ["fake gloss button", '<button class="gloss" type="button" data-meaning="x">x</button>', /raw HTML/],
    ["javascript link", "[x](javascript:alert(1))", /link/],
    ["reference link", "[x]\n\n[x]: data:text/html,hi", /link/],
    ["app path", "[x](/api/authoring)", /link/],
    ["code broken by a cloze", "{{c1::`}} <img src=x> `", /raw HTML/],
    ["malformed gloss", "{a|b}", /gloss "\{a\|b\}" \(expected .*no nesting\): fix/],
    ["gloss in a link label", "[{a||b}](https://a.com)", /link labels .*"\{a\|\|b\}"/],
    ["HTML freed by a wikilink", '[[x|<div class="fixed inset-0"]]>overlay', /raw HTML/],
    ["click with non-ASCII id", '```mermaid\nflowchart LR\n  A\n  click ノード "/x"\n```', /links/],
    ["class link", '```mermaid\nclassDiagram\n  link Shape "/api/x"\n```', /links/],
    ["C4 link", '```mermaid\nC4Context\n  Person(a, "A", $link="/x")\n```', /links/],
    ["protocol-relative", '```mermaid\nflowchart LR\n  A["//evil.com/x"]\n```', /load/],
    ["escaped image shape", '```mermaid\nflowchart LR\n  A@{ label: "}", "\\x69mg": "\\x2f\\x2fevil.com" }\n```', /load/],
    ["mermaid ;", "```mermaid\nflowchart LR\n  A-->B;\n```", /`;`/],
    ["mermaid ; in a quoted tilde fence", "> ~~~~mermaid\n> flowchart LR; A-->B\n> ~~~~", /`;`/],
    ["sequence parens", "```mermaid\n%% c\nsequenceDiagram\n  A->>B: get()\n```", /sequenceDiagram/],
    ["init directive", '```mermaid\n%%{init: {"themeCSS": ""}}%%\nflowchart LR\n  A\n```', /configure/],
    ["frontmatter", "```mermaid\n---\nconfig: {}\n---\nflowchart LR\n  A\n```", /configure/],
    ["click", '```mermaid\nflowchart LR\n  A\n  click A "/x"\n```', /links/],
    ["sequence link", "```mermaid\nsequenceDiagram\n  link A: D @ /x\n```", /links/],
    ["image shape", '```mermaid\nflowchart LR\n  A@{ img: "//evil.com/x.png" }\n```', /load/],
    ["css url", "```mermaid\nflowchart LR\n  A\n  style A fill:url(//e.com/x)\n```", /load/],
    ["mermaid html", '```mermaid\nflowchart LR\n  A["<img src=x>"]\n```', /load/],
  ])("body: %s", (_name, body, message) => {
    const p = problems(lesson({ body }));
    expect(p.join("\n")).toMatch(message);
    expect(p.every((x) => x.startsWith("body: "))).toBe(true);
  });

  it("images in cards and pre-questions; HTML in inline fields", () => {
    expect(problems(lesson({ cards: [{ ...card, back: `![a](${IMG})` }] }))[0]).toMatch(/^cards\[0\] \(c01\)\.back: images/);
    expect(problems(lesson({ preQuestions: [`![a](${IMG})`] }))[0]).toMatch(/^preQuestions\[0\]: images/);
    expect(problems(lesson({ questions: [{ ...mcq, choices: ["~~~\n<select>\n~~~", "y"] }] }))[0]).toMatch(/choices\[0\]: raw HTML/);
  });

  it("dangerous or non-https sources", () => {
    for (const s of ["javascript:alert(1)", "javascript: alert(1)", "data:text/html,x", "http://example.com", "https://"]) {
      expect(problems(lesson({ sources: [s] }))[0], s).toMatch(/^sources\[0\]:/);
    }
  });
});
