import { mkdtemp, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { ContentError, loadContent, toSeedSql } from "../../src/content/compile";
import type { ContentBundle } from "../../src/content/schema";
import { COURSE_INFO_LIMITS } from "../../src/core/catalog";

const REPO_CONTENT = resolve(__dirname, "../../content");

const DOMAINS_YAML = `
tracks:
  - { id: tech, name: "Kỹ thuật" }
domains:
  - { id: be, track: tech, name: Backend, order: 1, lessonsPerDay: 1 }
`;

const lesson = (id: string, domain = "be", order = 1) => `---
id: ${id}
domain: ${domain}
title: "Bài ${id}"
order: ${order}
sources:
  - https://example.com/${id}
preQuestions:
  - "Câu hỏi trước bài?"
---
# ${id}

It's a lesson body.
`;

const ITEMS_A = `
cards:
  - { id: a-c1, kind: qa, front: "Q1?", back: "A1" }
  - { id: a-c2, kind: cloze, front: "B-tree {{c1::cân bằng}}", back: "cân bằng" }
questions:
  - id: a-q1
    kind: mcq
    prompt: "Pick one"
    choices: ["x", "y", "z"]
    answerIndex: 2
    explanation: "z is right"
  - id: a-q2
    kind: free
    prompt: "Explain"
    modelAnswer: "Because"
    rubric: ["p1", "p2", "p3"]
    relatedCards: [a-c1]
`;

const ITEMS_B = `
cards:
  - { id: b-c1, kind: produce, front: "Nói: tôi lo", back: "懸念があります", extra: "note" }
questions: []
`;

const BASE: Record<string, string> = {
  "domains.yaml": DOMAINS_YAML,
  "be/01-a/lesson.md": lesson("a"),
  "be/01-a/items.yaml": ITEMS_A,
  "be/02-b/lesson.md": lesson("b", "be", 2),
  "be/02-b/items.yaml": ITEMS_B,
};

const tmpRoots: string[] = [];

async function tree(overrides: Record<string, string | null> = {}): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "clueless-content-"));
  tmpRoots.push(root);
  const files = { ...BASE, ...overrides };
  for (const [rel, body] of Object.entries(files)) {
    if (body === null) continue;
    const p = join(root, rel);
    await mkdir(dirname(p), { recursive: true });
    await writeFile(p, body);
  }
  return root;
}

async function expectContentError(root: string, fileSuffix: string, msg: RegExp) {
  const err = await loadContent(root).then(
    () => null,
    (e: unknown) => e,
  );
  expect(err).toBeInstanceOf(ContentError);
  const ce = err as ContentError;
  expect(ce.file.endsWith(fileSuffix)).toBe(true);
  expect(ce.message).toContain(ce.file);
  expect(ce.message).toMatch(msg);
}

afterEach(async () => {
  while (tmpRoots.length) await rm(tmpRoots.pop()!, { recursive: true, force: true });
});

describe("loadContent", () => {
  it("loads a valid tree; counts and shapes match", async () => {
    const b = await loadContent(await tree());
    expect(b.tracks).toEqual([{ id: "tech", name: "Kỹ thuật", order: 0 }]);
    expect(b.domains).toEqual([{ id: "be", track: "tech", name: "Backend", order: 1, lessonsPerDay: 1 }]);
    expect(b.topics.map((t) => t.id)).toEqual(["a", "b"]);
    expect(b.cards).toHaveLength(3);
    expect(b.questions).toHaveLength(2);
    const a = b.topics[0]!;
    expect(a.lessonMd.startsWith("# a")).toBe(true);
    expect(a.lessonMd).not.toContain("---");
    expect(a.preQuestions).toEqual(["Câu hỏi trước bài?"]);
    expect(b.cards.find((c) => c.id === "b-c1")).toMatchObject({ topic: "b", kind: "produce", extra: "note" });
    expect(b.questions.find((q) => q.id === "a-q2")).toMatchObject({ topic: "a", kind: "free" });
  });

  it("loads the repo's real content/ tree (refs consistent)", async () => {
    const b = await loadContent(REPO_CONTENT);
    expect(b.tracks.map((t) => t.id)).toEqual(expect.arrayContaining(["tech", "jp"]));
    expect(b.topics.length).toBeGreaterThan(0);
    const topicIds = new Set(b.topics.map((t) => t.id));
    for (const c of b.cards) expect(topicIds.has(c.topic)).toBe(true);
    for (const q of b.questions) expect(topicIds.has(q.topic)).toBe(true);
    expect(() => toSeedSql(b, 1)).not.toThrow();
  });

  it("rejects a duplicate id across items of different topics", async () => {
    const root = await tree({
      "be/02-b/items.yaml": `cards:\n  - { id: a-q1, kind: qa, front: f, back: b }\n`,
    });
    await expectContentError(root, join("be", "02-b", "items.yaml"), /duplicate id "a-q1"/);
  });

  it("rejects a duplicate card id inside one file", async () => {
    const root = await tree({
      "be/02-b/items.yaml": `cards:\n  - { id: x, kind: qa, front: f, back: b }\n  - { id: x, kind: qa, front: g, back: c }\n`,
    });
    await expectContentError(root, join("be", "02-b", "items.yaml"), /duplicate id "x"/);
  });

  it("rejects a duplicate topic id", async () => {
    const root = await tree({ "be/02-b/lesson.md": lesson("a", "be", 2) });
    await expectContentError(root, join("be", "02-b", "lesson.md"), /duplicate id "a"/);
  });

  it("rejects answerIndex out of range", async () => {
    const root = await tree({ "be/01-a/items.yaml": ITEMS_A.replace("answerIndex: 2", "answerIndex: 3") });
    await expectContentError(root, join("be", "01-a", "items.yaml"), /answerIndex/);
  });

  it("rejects relatedCards pointing at an unknown card", async () => {
    const root = await tree({ "be/01-a/items.yaml": ITEMS_A.replace("relatedCards: [a-c1]", "relatedCards: [nope]") });
    await expectContentError(root, join("be", "01-a", "items.yaml"), /relatedCards.*"nope"/);
  });

  it("accepts relatedCards pointing at a card of another topic", async () => {
    const root = await tree({ "be/01-a/items.yaml": ITEMS_A.replace("relatedCards: [a-c1]", "relatedCards: [b-c1]") });
    await expect(loadContent(root)).resolves.toBeTruthy();
  });

  it("accepts optional relatedCards on an mcq and keeps them in the bundle", async () => {
    const root = await tree({
      "be/01-a/items.yaml": ITEMS_A.replace('explanation: "z is right"', 'explanation: "z is right"\n    relatedCards: [a-c2, b-c1]'),
    });
    const bundle = await loadContent(root);
    expect(bundle.questions.find((q) => q.id === "a-q1")).toMatchObject({ kind: "mcq", relatedCards: ["a-c2", "b-c1"] });
  });

  it("rejects mcq relatedCards pointing at an unknown card", async () => {
    const root = await tree({
      "be/01-a/items.yaml": ITEMS_A.replace('explanation: "z is right"', 'explanation: "z is right"\n    relatedCards: [ghost]'),
    });
    await expectContentError(root, join("be", "01-a", "items.yaml"), /question "a-q1" relatedCards.*"ghost"/);
  });

  it("rejects a topic whose domain is not in domains.yaml", async () => {
    const root = await tree({
      "zz/01-z/lesson.md": lesson("z", "zz"),
      "zz/01-z/items.yaml": "cards: []\nquestions: []\n",
    });
    await expectContentError(root, join("zz", "01-z", "lesson.md"), /domain "zz"/);
  });

  it("rejects a domain with an unknown track", async () => {
    const root = await tree({ "domains.yaml": DOMAINS_YAML.replace("track: tech", "track: music") });
    await expectContentError(root, "domains.yaml", /track "music"/);
  });

  it("rejects schema violations with the file path (preQuestions > 2, bad card kind)", async () => {
    const tooMany = lesson("a").replace(
      '  - "Câu hỏi trước bài?"',
      '  - "1?"\n  - "2?"\n  - "3?"',
    );
    await expectContentError(await tree({ "be/01-a/lesson.md": tooMany }), join("be", "01-a", "lesson.md"), /preQuestions/);
    await expectContentError(
      await tree({ "be/02-b/items.yaml": "cards:\n  - { id: k, kind: essay, front: f, back: b }\n" }),
      join("be", "02-b", "items.yaml"),
      /kind/,
    );
  });

  it("rejects a lesson.md without frontmatter and a topic without items.yaml", async () => {
    await expectContentError(await tree({ "be/01-a/lesson.md": "# no frontmatter\n" }), join("be", "01-a", "lesson.md"), /frontmatter/);
    await expectContentError(await tree({ "be/02-b/items.yaml": null }), join("be", "02-b", "items.yaml"), /missing/);
  });

  it("rejects control characters (other than \\n \\r \\t) in text with the file path", async () => {
    const root = await tree({
      "be/02-b/items.yaml": `cards:\n  - { id: k, kind: qa, front: "bad\\0char", back: b }\n`,
    });
    await expectContentError(root, join("be", "02-b", "items.yaml"), /control character/);
    // newline + tab are fine
    const ok = await tree({
      "be/02-b/items.yaml": `cards:\n  - { id: k, kind: qa, front: "line1\\n\\tline2", back: b }\n`,
    });
    await expect(loadContent(ok)).resolves.toBeTruthy();
  });

  it("accepts a cloze answer containing a single } (JS destructuring)", async () => {
    // `{{c1::const { a } = obj}}`: the answer has a `}` that is not part of the closing `}}`.
    const root = await tree({
      "be/02-b/items.yaml": `cards:\n  - { id: k, kind: cloze, front: "JS: {{c1::const { a } = obj}}", back: "const { a } = obj" }\n`,
    });
    const b = await loadContent(root);
    expect(b.cards.find((c) => c.id === "k")?.front).toBe("JS: {{c1::const { a } = obj}}");
  });

  it("rejects a cloze inside image alt text, a link URL/title or an HTML attribute", async () => {
    const fronts = [
      "![B-tree {{c1::cân bằng}}](/content-assets/be/btree.png)",
      "[docs](https://example.com/{{c1::path}})",
      '[docs](https://example.com "{{c1::title}}")',
      '<abbr title="{{c1::Write-Ahead Log}}">WAL</abbr>',
    ];
    for (const front of fronts) {
      const root = await tree({
        "be/02-b/items.yaml": `cards:\n  - { id: k, kind: cloze, front: ${JSON.stringify(front)}, back: x }\n`,
      });
      await expectContentError(root, join("be", "02-b", "items.yaml"), /cloze must be in plain text/);
    }
  });

  it("accepts clozes in link text, code spans and next to images", async () => {
    const fronts = [
      "[{{c1::B-tree}}](https://example.com) cân bằng",
      "`SELECT {{c1::COUNT(*)}} FROM t` và `a <b {{c2::x}}`",
      "![sơ đồ](/content-assets/be/btree.png) tốn {{c1::log(n)}} lần đọc",
      "Nếu n<m thì {{c1::quét}}, ngược lại <b>{{c2::seek}}</b>",
    ];
    for (const front of fronts) {
      const root = await tree({
        "be/02-b/items.yaml": `cards:\n  - { id: k, kind: cloze, front: ${JSON.stringify(front)}, back: x }\n`,
      });
      await expect(loadContent(root)).resolves.toBeTruthy();
    }
  });

  it("collects wikilinks into topic.links (unique, in order, code ignored)", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace(
        "It's a lesson body.",
        "Xem [[b|bài b]] và [[b]]. `[[nope]]`\n\n```\n[[nope2]]\n```\n",
      ),
    });
    const b = await loadContent(root);
    expect(b.topics.find((t) => t.id === "a")!.links).toEqual(["b"]);
    expect(b.topics.find((t) => t.id === "b")!.links).toEqual([]);
  });

  it("accepts well-formed glosses (and ignores gloss-like text in code)", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "{冗長化|じょうちょうか|dự phòng} と {VPC||mạng riêng ảo}\n\n`{a|b}`"),
      "be/02-b/items.yaml": `cards:\n  - { id: k, kind: qa, front: "{語|ご|từ}?", back: "x" }\n`,
    });
    await expect(loadContent(root)).resolves.toBeTruthy();
  });

  it("rejects malformed gloss markup in a lesson body with file:line", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "ok {a|b|c}\n\nbad {冗長化|dự phòng} here"),
    });
    const err = await loadContent(root).then(
      () => null,
      (e: unknown) => e as ContentError,
    );
    expect(err).toBeInstanceOf(ContentError);
    // frontmatter (10 lines) + "# a" + blank + "ok …" + blank → line 15
    expect(err!.line).toBe(15);
    expect(err!.message).toMatch(/01-a\/lesson\.md:15: malformed gloss "\{冗長化\|dự phòng\}"/);
  });

  it("rejects malformed gloss markup in a card or question with file:line", async () => {
    const root = await tree({
      "be/02-b/items.yaml": `cards:\n  - id: k\n    kind: qa\n    front: "ok"\n    back: "{語|ご|từ|x}"\nquestions: []\n`,
    });
    await expectContentError(root, join("be", "02-b", "items.yaml"), /items\.yaml:5: card "k": malformed gloss/);
    const root2 = await tree({
      "be/01-a/items.yaml": ITEMS_A.replace('choices: ["x", "y", "z"]', 'choices: ["x", "{y|z", "z"]'),
    });
    await expectContentError(root2, join("be", "01-a", "items.yaml"), /items\.yaml:\d+: question "a-q1": malformed gloss "\{y\|z"/);
  });

  it("accepts local and official AWS images in a lesson body (and ignores image syntax in code)", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace(
        "It's a lesson body.",
        "![local](/content-assets/be/x.png)\n\n![vpc](https://docs.aws.amazon.com/vpc/a.png)\n\n*Source: AWS docs*\n\n`![x](https://evil.example/x.png)`\n\n```\n![x](https://evil.example/x.png)\n```\n",
      ),
    });
    await expect(loadContent(root)).resolves.toBeTruthy();
  });

  it("rejects an image from another host in a lesson body with file:line", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "ok\n\n![x](https://evil.example/x.png)\n"),
    });
    const err = await loadContent(root).then(
      () => null,
      (e: unknown) => e as ContentError,
    );
    expect(err).toBeInstanceOf(ContentError);
    // frontmatter (10 lines) + "# a" + blank + "ok" + blank → line 15
    expect(err!.line).toBe(15);
    expect(err!.message).toMatch(/01-a\/lesson\.md:15: image "https:\/\/evil\.example\/x\.png" is not allowed/);
    for (const bad of [
      "![x](http://docs.aws.amazon.com/a.png)",
      "![x](https://docs.aws.amazon.com.evil.com/a.png)",
      "![x](data:image/png;base64,AAAA)",
      '<img src="https://evil.example/x.png">',
    ]) {
      const r = await tree({ "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", bad) });
      await expectContentError(r, join("be", "01-a", "lesson.md"), /is not allowed/);
    }
  });

  it("rejects a remote image in a card or question (items.yaml), even on an AWS host", async () => {
    const root = await tree({
      "be/02-b/items.yaml": `cards:\n  - id: k\n    kind: qa\n    front: "ok"\n    back: "![d](https://docs.aws.amazon.com/a.png)"\nquestions: []\n`,
    });
    await expectContentError(root, join("be", "02-b", "items.yaml"), /items\.yaml:5: card "k": remote image "https:\/\/docs\.aws\.amazon\.com\/a\.png"/);
    const root2 = await tree({
      "be/01-a/items.yaml": ITEMS_A.replace('explanation: "z is right"', 'explanation: "see ![d](https://evil.example/a.png)"'),
    });
    await expectContentError(root2, join("be", "01-a", "items.yaml"), /question "a-q1": remote image/);
  });

  it("rejects any gloss markup in a lesson title or section, with file:line", async () => {
    const root = await tree({ "be/01-a/lesson.md": lesson("a").replace('title: "Bài a"', 'title: "{冗長化|じょうちょうか|dự phòng}"') });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /lesson\.md:4: title: glosses are not allowed in titles/);
    const root2 = await tree({ "be/01-a/lesson.md": lesson("a").replace('title: "Bài a"', 'title: "{a|b}"') });
    await expectContentError(root2, join("be", "01-a", "lesson.md"), /title: glosses are not allowed in titles/);
    const root3 = await tree({ "be/01-a/lesson.md": lesson("a").replace("order: 1", 'order: 1\nsection: "{語||từ}"') });
    await expectContentError(root3, join("be", "01-a", "lesson.md"), /section: glosses are not allowed in titles/);
  });

  it("rejects gloss markup in a track or domain name", async () => {
    const root = await tree({ "domains.yaml": DOMAINS_YAML.replace("name: Backend", 'name: "{裏側||backend}"') });
    await expectContentError(root, "domains.yaml", /domains\.yaml:5: domain "be" name: glosses are not allowed in titles/);
    const root2 = await tree({ "domains.yaml": DOMAINS_YAML.replace('name: "Kỹ thuật"', 'name: "{技術|ぎじゅつ|kỹ thuật}"') });
    await expectContentError(root2, "domains.yaml", /track "tech" name: glosses are not allowed in titles/);
  });

  it("rejects a gloss inside a wikilink label or markdown link text", async () => {
    const root = await tree({ "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "ok\n\nxem [[b|{語|ご|từ}]]") });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /lesson\.md:15: glosses are not allowed in link labels/);
    const root2 = await tree({
      "be/02-b/items.yaml": `cards:\n  - id: k\n    kind: qa\n    front: "[{語|ご|từ}](https://example.com)"\n    back: x\nquestions: []\n`,
    });
    await expectContentError(root2, join("be", "02-b", "items.yaml"), /items\.yaml:4: card "k": glosses are not allowed in link labels/);
  });

  it("rejects a doubled-brace gloss ({{…|…}}) but not a cloze", async () => {
    const root = await tree({ "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "x {{語|ご|từ}} y") });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /lesson\.md:13: malformed gloss "\{\{語\|ご\|từ\}\}"/);
    const root2 = await tree({ "be/02-b/items.yaml": `cards:\n  - { id: k, kind: qa, front: "{{a|b}}", back: x }\n` });
    await expectContentError(root2, join("be", "02-b", "items.yaml"), /items\.yaml:2: card "k": malformed gloss "\{\{a\|b\}\}"/);
    const ok = await tree({ "be/02-b/items.yaml": `cards:\n  - { id: k, kind: cloze, front: "{{c1::a || b}}", back: x }\n` });
    await expect(loadContent(ok)).resolves.toBeTruthy();
  });

  it("rejects a wikilink to a topic that does not exist", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "Xem [[ghost|bài ma]]."),
    });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /^.*a: links to a topic that doesn't exist: ghost$/);
  });

  it("rejects a wikilink to a card id (only topic ids are linkable)", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "Xem [[b-c1]]."),
    });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /a: links to a topic that doesn't exist: b-c1/);
  });

  it("rejects a wikilink to itself", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "Xem [[a]]."),
    });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /a: links to itself: a/);
  });

  it("ignores <domain>/assets", async () => {
    const root = await tree({ "be/assets/diagram.svg": "<svg/>" });
    const b = await loadContent(root);
    expect(b.topics).toHaveLength(2);
  });

  it("rejects assets/ in an owner-only domain (static files cannot be hidden from other users)", async () => {
    const ownerOnly = DOMAINS_YAML.replace("lessonsPerDay: 1 }", "lessonsPerDay: 1, ownerOnly: true }");
    const ok = await loadContent(await tree({ "domains.yaml": ownerOnly }));
    expect(ok.domains[0]?.ownerOnly).toBe(true);
    const root = await tree({ "domains.yaml": ownerOnly, "be/assets/diagram.svg": "<svg/>" });
    await expectContentError(root, join("be", "assets"), /owner-only domain "be" may not have assets\//);
  });

  it("rejects a link from a shared topic to an owner-only one", async () => {
    const twoDomains = `${DOMAINS_YAML}  - { id: jp, track: tech, name: JP, order: 2, lessonsPerDay: 1, ownerOnly: true }\n`;
    const root = await tree({
      "domains.yaml": twoDomains,
      "jp/01-j/lesson.md": lesson("j", "jp"),
      "jp/01-j/items.yaml": "cards: []\nquestions: []\n",
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "Xem [[j]]."),
    });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /a: links to an owner-only topic: j/);
  });
});

describe("loadContent: who can find and join a domain", () => {
  const INFO = 'summary: "One line", description: "Para one.\\n\\nPara two.", language: English';
  const withFields = (fields: string) => ({ "domains.yaml": DOMAINS_YAML.replace("lessonsPerDay: 1 }", `lessonsPerDay: 1, ${fields} }`) });

  it("accepts a public or link domain with its course info, and a private one without", async () => {
    for (const visibility of ["public", "link"]) {
      const b = await loadContent(await tree(withFields(`visibility: ${visibility}, ${INFO}`)));
      expect(b.domains[0]).toMatchObject({ visibility, summary: "One line", description: "Para one.\n\nPara two.", language: "English" });
    }
    await expect(loadContent(await tree(withFields("visibility: private")))).resolves.toBeDefined();
  });

  it.each(["summary", "description", "language"])("requires %s on a shared domain", async (key) => {
    const info = INFO.split(/, (?=summary|description|language)/).filter((f) => !f.startsWith(key)).join(", ");
    const root = await tree(withFields(`visibility: public, ${info}`));
    await expectContentError(root, "domains.yaml", new RegExp(`${key} is required for a public domain`));
  });

  it("rejects an owner-only domain that is shared", async () => {
    const root = await tree(withFields(`ownerOnly: true, visibility: public, ${INFO}`));
    await expectContentError(root, "domains.yaml", /an ownerOnly domain is always private/);
  });

  it.each([
    ["summary", COURSE_INFO_LIMITS.summary],
    ["description", COURSE_INFO_LIMITS.description],
    ["language", COURSE_INFO_LIMITS.language],
  ])("limits %s to %i characters", async (key, max) => {
    await expect(loadContent(await tree(withFields(`${key}: ${"x".repeat(max)}`)))).resolves.toBeDefined();
    await expectContentError(await tree(withFields(`${key}: ${"x".repeat(max + 1)}`)), "domains.yaml", new RegExp(key));
  });

  it("seeds Backend as the only public course and every other domain as the app owner's", async () => {
    const b = await loadContent(REPO_CONTENT);
    expect(b.domains.filter((d) => d.visibility === "public").map((d) => d.id)).toEqual(["be"]);
    expect(b.domains.filter((d) => !d.ownerOnly).map((d) => d.id)).toEqual(["be"]);
  });
});

describe("toSeedSql: course columns", () => {
  const row = async (fields: string) => {
    const yaml = DOMAINS_YAML.replace("lessonsPerDay: 1 }", `lessonsPerDay: 1${fields} }`);
    const stmts = toSeedSql(await loadContent(await tree({ "domains.yaml": yaml })), 7);
    return stmts.find((s) => s.startsWith("INSERT INTO domains"))!;
  };

  it("writes visibility, the domain id as share_slug and the course info", async () => {
    const sql = await row(", visibility: link, summary: S, description: D, language: L");
    expect(sql).toContain("'link', 'be', 'S', 'D', 'L'");
    expect(sql).toContain("share_slug = excluded.share_slug");
  });

  it("resets them for a private domain and never touches a takedown", async () => {
    const sql = await row("");
    expect(sql).toContain("'private', NULL, '', '', ''");
    expect(sql).not.toContain("taken_down_at");
  });
});

// ---------------------------------------------------------------------------

const plannedLesson = (id: string, order = 3, extra = "") => `---
id: ${id}
domain: be
title: "Planned ${id}"
order: ${order}
section: Internet
roadmap: https://roadmap.sh/backend
sources:
  - https://roadmap.sh/backend
planned: true
${extra}---
`;

describe("loadContent: planned topics and section", () => {
  it("loads a planned topic: frontmatter only, no items.yaml, empty body/links/preQuestions", async () => {
    const root = await tree({ "be/03-p/lesson.md": plannedLesson("p", 3, 'roadmapSummary: "> HTTP is…"\n') });
    const b = await loadContent(root);
    const p = b.topics.find((t) => t.id === "p")!;
    expect(p).toMatchObject({
      planned: true,
      section: "Internet",
      roadmapSummary: "> HTTP is…",
      lessonMd: "",
      links: [],
      preQuestions: [],
    });
    expect(b.cards.filter((c) => c.topic === "p")).toEqual([]);
    // a real topic carries no planned flag
    expect(b.topics.find((t) => t.id === "a")!.planned).toBeUndefined();
  });

  it("keeps section on a real topic", async () => {
    const root = await tree({ "be/01-a/lesson.md": lesson("a").replace("order: 1\n", "order: 1\nsection: Databases\n") });
    const b = await loadContent(root);
    expect(b.topics.find((t) => t.id === "a")!.section).toBe("Databases");
  });

  it("accepts preQuestions on a planned topic", async () => {
    const root = await tree({ "be/03-p/lesson.md": plannedLesson("p", 3, 'preQuestions:\n  - "Đoán?"\n') });
    const b = await loadContent(root);
    expect(b.topics.find((t) => t.id === "p")!.preQuestions).toEqual(["Đoán?"]);
  });

  it("rejects a planned topic with a body", async () => {
    const root = await tree({ "be/03-p/lesson.md": `${plannedLesson("p")}# Body\n\ntext\n` });
    await expectContentError(root, join("be", "03-p", "lesson.md"), /planned topic must not have a lesson body/);
  });

  it("rejects a planned topic with an items.yaml (even an empty one)", async () => {
    const withItems = await tree({ "be/03-p/lesson.md": plannedLesson("p"), "be/03-p/items.yaml": ITEMS_B.replace("b-c1", "p-c1") });
    await expectContentError(withItems, join("be", "03-p", "items.yaml"), /planned topic must not have items.yaml/);
    const empty = await tree({ "be/03-p/lesson.md": plannedLesson("p"), "be/03-p/items.yaml": "" });
    await expectContentError(empty, join("be", "03-p", "items.yaml"), /planned topic must not have items.yaml/);
  });

  it("still requires preQuestions on a real topic", async () => {
    const root = await tree({ "be/01-a/lesson.md": lesson("a").replace(/preQuestions:\n.*\n/, "") });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /preQuestions/);
  });

  it("rejects roadmap.sh text in a shared domain, on planned and written topics", async () => {
    const shared = BASE["domains.yaml"]!.replace(
      /\{ id: be,([^}]*)\}/,
      '{ id: be,$1, visibility: public, summary: "S", description: "D", language: "English" }',
    );
    expect(shared).not.toBe(BASE["domains.yaml"]);
    await loadContent(await tree({ "domains.yaml": shared }));
    const planned = await tree({ "domains.yaml": shared, "be/03-p/lesson.md": plannedLesson("p", 3, 'roadmapSummary: "x"\n') });
    await expectContentError(planned, join("be", "03-p", "lesson.md"), /shared/);
    const written = await tree({ "domains.yaml": shared, "be/01-a/lesson.md": `${lesson("a")}\n## Roadmap.sh\n\n> quote\n` });
    await expectContentError(written, join("be", "01-a", "lesson.md"), /shared/);
  });

  it("rejects roadmapSummary on a real topic (roadmap.sh text only on planned pages)", async () => {
    const root = await tree({ "be/01-a/lesson.md": lesson("a").replace("order: 1\n", 'order: 1\nroadmapSummary: "x"\n') });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /roadmapSummary/);
  });

  it("rejects `planned: false` (omit the field instead)", async () => {
    const root = await tree({ "be/03-p/lesson.md": plannedLesson("p").replace("planned: true", "planned: false") });
    await expectContentError(root, join("be", "03-p", "lesson.md"), /planned/);
  });

  it("allows a wikilink to a planned topic", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "Sau này: [[p]]."),
      "be/03-p/lesson.md": plannedLesson("p"),
    });
    const b = await loadContent(root);
    expect(b.topics.find((t) => t.id === "a")!.links).toEqual(["p"]);
  });

  it("rejects a wikilink to a planned topic that was merged away (id gone)", async () => {
    const root = await tree({
      "be/01-a/lesson.md": lesson("a").replace("It's a lesson body.", "Sau này: [[p]]."),
    });
    await expectContentError(root, join("be", "01-a", "lesson.md"), /a: links to a topic that doesn't exist: p/);
  });
});

// ---------------------------------------------------------------------------

const PROGRESS_TABLES = [
  "users",
  "topic_progress",
  "card_state",
  "review_log",
  "question_state",
  "test_attempts",
  "settings",
  "card_flags",
  "day_flags",
  "push_subscriptions",
  "notification_log",
  "user_domains",
];
const CONTENT_TABLES = ["tracks", "domains", "topics", "cards", "questions"];

describe("toSeedSql", () => {
  const N = 1765400000000;

  async function bundle(): Promise<ContentBundle> {
    return loadContent(await tree());
  }

  it("emits only upserts (tracks→domains→topics→cards→questions) then one null-safe retire per content table", async () => {
    const b = await bundle();
    const stmts = toSeedSql(b, N);
    const upsertRe = new RegExp(
      `^INSERT INTO (\\w+) \\([^)]*\\) VALUES \\([\\s\\S]*\\) ON CONFLICT\\(id\\) DO UPDATE SET [\\s\\S]*, retired = 0, seed_rev = ${N}(?: WHERE (?:domains|topics|cards|questions)\\.author_id IS NULL)?$`,
    );
    const retireRe = new RegExp(`^UPDATE (\\w+) SET retired = 1 WHERE seed_rev IS NOT ${N}(?: AND author_id IS NULL)?$`);

    const upserts = stmts.filter((s) => upsertRe.test(s));
    const retires = stmts.filter((s) => retireRe.test(s));
    expect(upserts.length + retires.length).toBe(stmts.length);
    expect(upserts).toHaveLength(
      b.tracks.length + b.domains.length + b.topics.length + b.cards.length + b.questions.length,
    );
    expect(retires.map((s) => retireRe.exec(s)![1])).toEqual(CONTENT_TABLES);
    // retires come last
    expect(stmts.slice(-5)).toEqual(retires);

    // table order of upserts
    const tableSeq = upserts.map((s) => upsertRe.exec(s)![1]);
    const firstIdx = CONTENT_TABLES.map((t) => tableSeq.indexOf(t));
    const lastIdx = CONTENT_TABLES.map((t) => tableSeq.lastIndexOf(t));
    for (let i = 1; i < CONTENT_TABLES.length; i++) expect(firstIdx[i]).toBeGreaterThan(lastIdx[i - 1]!);

    // no upsert ever sets retired/seed_rev to anything but 0 / N
    for (const s of upserts) {
      expect(s).toContain(`, 0, ${N})`);
    }
  });

  it("never mentions a progress table", async () => {
    const stmts = toSeedSql(await bundle(), N);
    for (const s of stmts) {
      const head = s.slice(0, s.indexOf("(") === -1 ? s.length : s.indexOf("("));
      for (const t of PROGRESS_TABLES) expect(head).not.toMatch(new RegExp(`\\b${t}\\b`));
      expect(s).not.toMatch(/\b(DELETE|DROP|ALTER|BEGIN|COMMIT)\b/);
    }
  });

  it("escapes quotes by doubling, stores JSON as text, NULL for absent optionals", async () => {
    const stmts = toSeedSql(await bundle(), N);
    const topicA = stmts.find((s) => s.startsWith("INSERT INTO topics") && s.includes("'a'"))!;
    expect(topicA).toContain("It''s a lesson body.");
    expect(topicA).toContain(`'["Câu hỏi trước bài?"]'`);
    expect(topicA).toContain(`'["https://example.com/a"]'`);
    expect(topicA).toMatch(/'Bài a', 1, NULL,/); // roadmap absent → NULL
    const cardA1 = stmts.find((s) => s.startsWith("INSERT INTO cards") && s.includes("'a-c1'"))!;
    expect(cardA1).toContain("'Q1?', 'A1', NULL, 0,");
    const mcq = stmts.find((s) => s.includes("'a-q1'"))!;
    expect(mcq).toContain(`'["x","y","z"]', 2, 'z is right', NULL, NULL, NULL`);
    const free = stmts.find((s) => s.includes("'a-q2'"))!;
    expect(free).toContain(`NULL, NULL, NULL, 'Because', '["p1","p2","p3"]', '["a-c1"]'`);
  });

  it("writes topic links as links_json (JSON array text)", async () => {
    const b = await bundle();
    const withLinks: ContentBundle = { ...b, topics: b.topics.map((t) => (t.id === "a" ? { ...t, links: ["b"] } : t)) };
    const stmts = toSeedSql(withLinks, N);
    const topicA = stmts.find((s) => s.startsWith("INSERT INTO topics") && s.includes("'a'"))!;
    expect(topicA).toMatch(/INSERT INTO topics \([^)]*\blinks_json\b[^)]*\)/);
    expect(topicA).toContain(`'["b"]'`);
    expect(topicA).toContain("links_json = excluded.links_json");
    const topicB = stmts.find((s) => s.startsWith("INSERT INTO topics") && s.includes("'b'"))!;
    expect(topicB).toContain(`'[]'`);
  });

  it("writes planned, section and roadmap_summary (0/NULL for a real topic, so planned→real clears them)", async () => {
    const b = await loadContent(await tree({ "be/03-p/lesson.md": plannedLesson("p", 3, 'roadmapSummary: "sum"\n') }));
    const stmts = toSeedSql(b, N);
    const topicP = stmts.find((s) => s.startsWith("INSERT INTO topics") && s.includes("'p'"))!;
    expect(topicP).toMatch(/INSERT INTO topics \([^)]*\bplanned, section, roadmap_summary\b[^)]*\)/);
    expect(topicP).toContain("1, 'Internet', 'sum'");
    expect(topicP).toContain("lesson_md = excluded.lesson_md");
    expect(topicP).toContain("planned = excluded.planned");
    expect(topicP).toContain("'[]'"); // pre_questions_json stays NOT NULL
    const topicA = stmts.find((s) => s.startsWith("INSERT INTO topics") && s.includes("'a'"))!;
    expect(topicA).toContain("0, NULL, NULL");
    expect(topicA).toContain("roadmap_summary = excluded.roadmap_summary");
  });

  it("throws when a statement would be >= 90,000 bytes", async () => {
    const b = await bundle();
    const big: ContentBundle = {
      ...b,
      cards: [...b.cards, { id: "huge", topic: "a", kind: "qa", front: "é".repeat(45_000), back: "x" }],
    };
    expect(() => toSeedSql(big, N)).toThrow(/90000|90,000/);
    // ~89 KB of ASCII still fits
    const ok: ContentBundle = {
      ...b,
      cards: [...b.cards, { id: "big", topic: "a", kind: "qa", front: "a".repeat(89_000), back: "x" }],
    };
    expect(() => toSeedSql(ok, N)).not.toThrow();
  });
});
