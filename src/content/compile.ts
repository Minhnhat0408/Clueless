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
import { findGlossesInLinkLabels, findMalformedGlosses, hasGlossMarkup } from "../core/gloss";
import { extractWikilinks } from "../core/wikilinks";
import { ALLOWED_IMAGE_HOSTS } from "../core/image-hosts";
import { isAllowedImageSrc } from "../web/lesson";
import { findImages, isRemoteSrc } from "./images";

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
export function splitFrontmatter(file: string, text: string): { data: unknown; body: string } {
  const m = /^﻿?---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)([\s\S]*)$/.exec(text);
  if (!m) throw new ContentError(file, "lesson.md must start with YAML frontmatter between --- lines");
  return { data: parseYamlText(file, m[1]!), body: m[2]!.replace(/^\s*\n/, "") };
}

function lineAt(text: string, index: number): number {
  return text.slice(0, Math.max(0, index)).split("\n").length;
}

const GLOSS_HINT = "expected {surface|reading|meaning} or {surface||meaning}, no nesting";

const LINK_GLOSS = "glosses are not allowed in link labels (a link cannot hold a tappable term)";

/** Malformed gloss markup, or a gloss in a link label, in the lesson body → error at its line in lesson.md (`raw` = the whole file). */
function checkLessonGlosses(file: string, raw: string, body: string): void {
  const at = (index: number) => lineAt(raw, raw.length - body.length + index);
  const bad = findMalformedGlosses(body)[0];
  if (bad) throw new ContentError(file, `malformed gloss "${bad.snippet}" (${GLOSS_HINT})`, at(bad.index));
  const link = findGlossesInLinkLabels(body)[0];
  if (link) throw new ContentError(file, `${LINK_GLOSS}: "${link.snippet}"`, at(link.index));
}

/** Every image in a lesson body must be an own /content-assets/ file or an official AWS diagram → error at its line in lesson.md. */
function checkLessonImages(file: string, raw: string, body: string): void {
  for (const img of findImages(body)) {
    if (isAllowedImageSrc(img.src)) continue;
    const at = lineAt(raw, raw.length - body.length + img.index);
    throw new ContentError(
      file,
      `image "${img.src}" is not allowed (use /content-assets/<domain>/<file>, or https from ${ALLOWED_IMAGE_HOSTS.join(", ")}; no port, no userinfo)`,
      at,
    );
  }
}

/** Cards and questions show no images at all (they render inline); a remote one is an error → line where it appears in items.yaml. */
function checkYamlImages(file: string, raw: string, value: unknown, where: string, anchor: RegExp): void {
  const strings: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  for (const text of strings) {
    const img = findImages(text).find((i) => isRemoteSrc(i.src));
    if (!img) continue;
    let at = raw.indexOf(img.src);
    if (at < 0) at = anchor.exec(raw)?.index ?? -1;
    throw new ContentError(file, `${where}: remote image "${img.src}" (images are allowed in lesson bodies only)`, at < 0 ? undefined : lineAt(raw, at));
  }
}

/** Titles and names render as plain text everywhere: no gloss markup at all, well-formed or not. */
function checkNoGlosses(file: string, raw: string, value: string | undefined, where: string): void {
  if (value === undefined || !hasGlossMarkup(value)) return;
  const at = raw.indexOf(value);
  throw new ContentError(file, `${where}: glosses are not allowed in titles`, at < 0 ? undefined : lineAt(raw, at));
}

/**
 * Malformed gloss markup in any string of a parsed YAML value (an item, or the frontmatter). YAML drops
 * positions, so the line is where the offending text first appears in `raw`, else the line of `anchor`.
 */
function checkYamlGlosses(file: string, raw: string, value: unknown, where: string, anchor: RegExp | null): void {
  const strings: string[] = [];
  const walk = (v: unknown) => {
    if (typeof v === "string") strings.push(v);
    else if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") Object.values(v).forEach(walk);
  };
  walk(value);
  for (const text of strings) {
    const bad = findMalformedGlosses(text)[0];
    const link = bad ? undefined : findGlossesInLinkLabels(text)[0];
    if (!bad && !link) continue;
    const snippet = bad ? bad.snippet : link!.snippet;
    let at = raw.indexOf(snippet);
    if (at < 0 && anchor) at = anchor.exec(raw)?.index ?? -1;
    const msg = bad ? `malformed gloss "${snippet}" (${GLOSS_HINT})` : `${LINK_GLOSS}: "${snippet}"`;
    throw new ContentError(file, `${where}: ${msg}`, at < 0 ? undefined : lineAt(raw, at));
  }
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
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
  const domainsRaw = await readText(domainsPath);
  const df = check(domainsPath, DomainsFile, parseYamlText(domainsPath, domainsRaw));
  for (const t of df.tracks) checkNoGlosses(domainsPath, domainsRaw, t.name, `track "${t.id}" name`);
  for (const d of df.domains) checkNoGlosses(domainsPath, domainsRaw, d.name, `domain "${d.id}" name`);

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

  const ownerOnlyIds = new Set(df.domains.filter((d) => d.ownerOnly).map((d) => d.id));

  const topics: Topic[] = [];
  const cards: Card[] = [];
  const questions: Question[] = [];
  const related: { file: string; qid: string; ids: string[] }[] = [];
  const lessonFiles = new Map<string, string>(); // topic id → lesson.md path

  for (const domainDir of await subdirs(rootDir)) {
    for (const topicDir of await subdirs(join(rootDir, domainDir))) {
      if (topicDir === "assets") {
        // Static assets are served without the worker, so they could not be hidden from other users.
        if (ownerOnlyIds.has(domainDir)) {
          throw new ContentError(join(rootDir, domainDir, "assets"), `owner-only domain "${domainDir}" may not have assets/`);
        }
        continue;
      }
      const dir = join(rootDir, domainDir, topicDir);
      const lessonPath = join(dir, "lesson.md");
      const itemsPath = join(dir, "items.yaml");

      const lessonRaw = await readText(lessonPath);
      const { data, body } = splitFrontmatter(lessonPath, lessonRaw);
      const fm = check(lessonPath, LessonFrontmatter, data);
      if (!domainIds.has(fm.domain)) {
        throw new ContentError(lessonPath, `topic "${fm.id}" references domain "${fm.domain}" which is not in domains.yaml`);
      }
      if (fm.domain !== domainDir) {
        throw new ContentError(lessonPath, `topic domain "${fm.domain}" does not match its folder "${domainDir}"`);
      }
      checkNoGlosses(lessonPath, lessonRaw, fm.title, "title");
      checkNoGlosses(lessonPath, lessonRaw, fm.section, "section");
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
      checkLessonGlosses(lessonPath, lessonRaw, body);
      checkLessonImages(lessonPath, lessonRaw, body);
      checkYamlGlosses(lessonPath, lessonRaw, fm.preQuestions, "preQuestions", null);
      claim(fm.id, lessonPath);
      topics.push({ ...fm, preQuestions: fm.preQuestions!, lessonMd: body, links: extractWikilinks(body) });
      lessonFiles.set(fm.id, lessonPath);

      const itemsRaw = await readText(itemsPath);
      const items = check(itemsPath, ItemsFile, parseYamlText(itemsPath, itemsRaw) ?? {});
      const idLine = (id: string) => new RegExp(`id:\\s*["']?${escapeRegExp(id)}(?![\\w-])`);
      for (const c of items.cards) {
        checkYamlGlosses(itemsPath, itemsRaw, c, `card "${c.id}"`, idLine(c.id));
        checkYamlImages(itemsPath, itemsRaw, c, `card "${c.id}"`, idLine(c.id));
        claim(c.id, itemsPath);
        cards.push({ ...c, topic: fm.id });
      }
      for (const q of items.questions) {
        checkYamlGlosses(itemsPath, itemsRaw, q, `question "${q.id}"`, idLine(q.id));
        checkYamlImages(itemsPath, itemsRaw, q, `question "${q.id}"`, idLine(q.id));
        claim(q.id, itemsPath);
        questions.push({ ...q, topic: fm.id });
        if (q.relatedCards) related.push({ file: itemsPath, qid: q.id, ids: q.relatedCards });
      }
    }
  }

  const topicIds = new Set(topics.map((t) => t.id));
  const ownerOnlyTopics = new Set(topics.filter((t) => ownerOnlyIds.has(t.domain)).map((t) => t.id));
  for (const t of topics) {
    for (const id of t.links) {
      if (id === t.id) throw new ContentError(lessonFiles.get(t.id)!, `${t.id}: links to itself: ${id}`);
      if (!topicIds.has(id)) throw new ContentError(lessonFiles.get(t.id)!, `${t.id}: links to a topic that doesn't exist: ${id}`);
      // The link's id and label sit in this lesson's markdown, which every user may read.
      if (ownerOnlyTopics.has(id) && !ownerOnlyTopics.has(t.id)) {
        throw new ContentError(lessonFiles.get(t.id)!, `${t.id}: links to an owner-only topic: ${id}`);
      }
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
