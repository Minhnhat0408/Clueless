// content/ tree → validated ContentBundle (Node only: reads the filesystem).
//
// Layout:
//   <root>/domains.yaml
//   <root>/<domain>/<NN-slug>/lesson.md     (frontmatter between --- lines + markdown body)
//   <root>/<domain>/<NN-slug>/items.yaml    (cards + questions)
//   <root>/<domain>/assets/**               (optional images; ignored here, copied by scripts/content.ts)
import { readdir, readFile, stat } from "node:fs/promises";
import { join } from "node:path";
import { parse as parseYaml } from "yaml";
import type { z } from "zod";
import {
  type Card,
  type ContentBundle,
  CONTROL_CHAR,
  ContentError,
  DomainsFile,
  ItemsFile,
  LessonFrontmatter,
  type Question,
  type Topic,
} from "./schema";
import { extractWikilinks } from "../core/wikilinks";

export { ContentError } from "./schema";
export type { ContentBundle } from "./schema";
export { toSeedSql } from "./sql";

async function readText(file: string): Promise<string> {
  try {
    return await readFile(file, "utf8");
  } catch {
    throw new ContentError(file, "file is missing or unreadable");
  }
}

function parseYamlText(file: string, text: string): unknown {
  try {
    return parseYaml(text);
  } catch (e) {
    throw new ContentError(file, `invalid YAML: ${(e as Error).message}`);
  }
}

function check<S extends z.ZodType>(file: string, schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (!r.success) {
    const issues = r.error.issues.map((i) => `${i.path.join(".") || "(root)"}: ${i.message}`).join("; ");
    throw new ContentError(file, issues);
  }
  return r.data;
}

/** Splits `---\n<yaml>\n---\n<body>`; body is returned without the frontmatter. */
function splitFrontmatter(file: string, text: string): { data: unknown; body: string } {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!m) throw new ContentError(file, "lesson.md must start with YAML frontmatter between --- lines");
  return { data: parseYamlText(file, m[1]!), body: m[2]!.replace(/^\s*\n/, "") };
}

async function exists(file: string): Promise<boolean> {
  try {
    await stat(file);
    return true;
  } catch {
    return false;
  }
}

async function subdirs(dir: string): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true });
  return entries
    .filter((e) => e.isDirectory() && !e.name.startsWith("."))
    .map((e) => e.name)
    .sort();
}

export async function loadContent(rootDir: string): Promise<ContentBundle> {
  const domainsPath = join(rootDir, "domains.yaml");
  const df = check(domainsPath, DomainsFile, parseYamlText(domainsPath, await readText(domainsPath)));

  // Ids are one namespace per bundle (topics, cards, questions, plus tracks/domains among themselves).
  const seen = new Map<string, string>();
  const claim = (id: string, file: string) => {
    const prev = seen.get(id);
    if (prev !== undefined) throw new ContentError(file, `duplicate id "${id}" (already used in ${prev})`);
    seen.set(id, file);
  };

  const trackIds = new Set<string>();
  for (const t of df.tracks) {
    claim(`track:${t.id}`, domainsPath);
    trackIds.add(t.id);
  }
  const domainIds = new Set<string>();
  for (const d of df.domains) {
    claim(`domain:${d.id}`, domainsPath);
    if (!trackIds.has(d.track)) throw new ContentError(domainsPath, `domain "${d.id}" references unknown track "${d.track}"`);
    domainIds.add(d.id);
  }

  const topics: Topic[] = [];
  const cards: Card[] = [];
  const questions: Question[] = [];
  const related: { file: string; qid: string; ids: string[] }[] = [];
  const lessonFiles = new Map<string, string>(); // topic id → lesson.md path

  for (const domainDir of await subdirs(rootDir)) {
    for (const topicDir of await subdirs(join(rootDir, domainDir))) {
      if (topicDir === "assets") continue;
      const dir = join(rootDir, domainDir, topicDir);
      const lessonPath = join(dir, "lesson.md");
      const itemsPath = join(dir, "items.yaml");

      const { data, body } = splitFrontmatter(lessonPath, await readText(lessonPath));
      const fm = check(lessonPath, LessonFrontmatter, data);
      if (!domainIds.has(fm.domain)) {
        throw new ContentError(lessonPath, `topic "${fm.id}" references domain "${fm.domain}" which is not in domains.yaml`);
      }
      if (fm.domain !== domainDir) {
        throw new ContentError(lessonPath, `topic domain "${fm.domain}" does not match its folder "${domainDir}"`);
      }
      if (fm.planned) {
        // Planned: frontmatter only. Turning it into a lesson = drop `planned`, write the body, add items.yaml.
        if (body.trim() !== "") throw new ContentError(lessonPath, "planned topic must not have a lesson body");
        if (await exists(itemsPath)) throw new ContentError(itemsPath, "planned topic must not have items.yaml (no cards or questions yet)");
        claim(fm.id, lessonPath);
        topics.push({ ...fm, preQuestions: fm.preQuestions ?? [], lessonMd: "", links: [] });
        lessonFiles.set(fm.id, lessonPath);
        continue;
      }
      if (body.trim() === "") throw new ContentError(lessonPath, "lesson body is empty");
      if (CONTROL_CHAR.test(body)) throw new ContentError(lessonPath, "lesson body contains a control character (only \\n, \\r, \\t allowed)");
      claim(fm.id, lessonPath);
      topics.push({ ...fm, preQuestions: fm.preQuestions!, lessonMd: body, links: extractWikilinks(body) });
      lessonFiles.set(fm.id, lessonPath);

      const items = check(itemsPath, ItemsFile, parseYamlText(itemsPath, await readText(itemsPath)) ?? {});
      for (const c of items.cards) {
        claim(c.id, itemsPath);
        cards.push({ ...c, topic: fm.id });
      }
      for (const q of items.questions) {
        claim(q.id, itemsPath);
        questions.push({ ...q, topic: fm.id });
        if (q.relatedCards) related.push({ file: itemsPath, qid: q.id, ids: q.relatedCards });
      }
    }
  }

  const topicIds = new Set(topics.map((t) => t.id));
  for (const t of topics) {
    for (const id of t.links) {
      if (id === t.id) throw new ContentError(lessonFiles.get(t.id)!, `${t.id}: links to itself: ${id}`);
      if (!topicIds.has(id)) throw new ContentError(lessonFiles.get(t.id)!, `${t.id}: links to a topic that doesn't exist: ${id}`);
    }
  }

  const cardIds = new Set(cards.map((c) => c.id));
  for (const r of related) {
    for (const id of r.ids) {
      if (!cardIds.has(id)) throw new ContentError(r.file, `question "${r.qid}" relatedCards references unknown card "${id}"`);
    }
  }

  return {
    tracks: df.tracks.map((t, i) => ({ ...t, order: i })),
    domains: df.domains,
    topics,
    cards,
    questions,
  };
}
