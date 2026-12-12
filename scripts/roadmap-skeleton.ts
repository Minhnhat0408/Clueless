// npm run roadmap:skeleton [-- --fetch] [-- --fresh-ids] [-- --groups]
//
// Builds the tech-track roadmap skeleton from roadmap.sh (Backend + System Design):
//   1. reads the official roadmap JSON (node positions → section grouping + top-to-bottom order) and each node's
//      content markdown (description + curated links) from the cache in
//      .superpowers/sdd/2026-12-12-roadmap-curriculum/roadmap-cache/ (`--fetch` downloads it again);
//   2. applies content/roadmap/curation.yaml (keep / merge / drop per node id, section names, SD insertion points);
//   3. writes planned topics content/{be,sd}/<NNN>-<slug>/lesson.md, renumbers the real lessons listed under
//      `existing:` (folder rename + `order:`/`section:` lines only, body untouched) and writes
//      docs/roadmap-curriculum.md (the table the user approves).
//
// Re-runnable: planned folders are rewritten, planned folders no longer in the plan are deleted, a planned topic
// keeps the id it already has (matched by domain + slug), real lessons are never rewritten beyond those two lines.
// `--fresh-ids` re-derives every planned id from its current order (only safe BEFORE the planned topics are seeded:
// a seeded id must never change). `--groups` only prints the derived grouping (for checking the geometry heuristics) and writes nothing.
import { existsSync } from "node:fs";
import { mkdir, readdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { parse as parseYaml, stringify as stringifyYaml } from "yaml";

const ROOT = resolve(import.meta.dirname, "..");
const CACHE = join(ROOT, ".superpowers/sdd/2026-12-12-roadmap-curriculum/roadmap-cache");
const CONTENT = join(ROOT, "content");
const CURATION = join(CONTENT, "roadmap", "curation.yaml");
const DOC = join(ROOT, "docs", "roadmap-curriculum.md");
const GH_OWNER = "nilbuild"; // kamranahmedse/developer-roadmap moved here; the old raw URLs 404
const PAD = 3;

type RoadmapKey = "backend" | "system-design";
const ROADMAPS: { key: RoadmapKey; domain: "be" | "sd"; short: "BE" | "SD"; url: string }[] = [
  { key: "backend", domain: "be", short: "BE", url: "https://roadmap.sh/backend" },
  { key: "system-design", domain: "sd", short: "SD", url: "https://roadmap.sh/system-design" },
];

// ---- roadmap data -------------------------------------------------------------------------------------------------

type RawNode = {
  id: string;
  type: string;
  position: { x: number; y: number };
  width?: number;
  height?: number;
  measured?: { width?: number; height?: number };
  data?: { label?: string };
};
type RawEdge = { source: string; target: string; data?: { edgeStyle?: string } };

type Rect = { x: number; y: number; w: number; h: number };
type RNode = {
  id: string;
  roadmap: RoadmapKey;
  type: "topic" | "subtopic";
  label: string;
  rect: Rect;
  slug: string;
  description: string;
  links: string[];
};

const rectOf = (n: RawNode): Rect => ({
  x: n.position.x,
  y: n.position.y,
  w: n.width ?? n.measured?.width ?? 0,
  h: n.height ?? n.measured?.height ?? 0,
});
const inside = (a: Rect, box: Rect) => {
  const cx = a.x + a.w / 2;
  const cy = a.y + a.h / 2;
  return cx >= box.x && cx <= box.x + box.w && cy >= box.y && cy <= box.y + box.h;
};
const rectDist = (a: Rect, b: Rect) => {
  const dx = Math.max(0, a.x - (b.x + b.w), b.x - (a.x + a.w));
  const dy = Math.max(0, a.y - (b.y + b.h), b.y - (a.y + a.h));
  return Math.hypot(dx, dy);
};

async function fetchCache() {
  for (const r of ROADMAPS) {
    const res = await fetch(`https://roadmap.sh/api/v1-official-roadmap/${r.key}`);
    if (!res.ok) throw new Error(`roadmap ${r.key}: HTTP ${res.status}`);
    await mkdir(join(CACHE, "content", r.key), { recursive: true });
    await writeFile(join(CACHE, `${r.key}.json`), await res.text());
    const list = await fetch(`https://api.github.com/repos/${GH_OWNER}/developer-roadmap/contents/roadmaps/${r.key}/content`);
    if (!list.ok) throw new Error(`content list ${r.key}: HTTP ${list.status}`);
    const files = ((await list.json()) as { name: string }[]).map((f) => f.name).filter((n) => /^[^@]+@[^.]+\.md$/.test(n));
    for (const name of files) {
      const raw = `https://raw.githubusercontent.com/${GH_OWNER}/developer-roadmap/master/roadmaps/${r.key}/content/${encodeURIComponent(name)}`;
      const f = await fetch(raw);
      if (!f.ok) throw new Error(`${raw}: HTTP ${f.status}`);
      await writeFile(join(CACHE, "content", r.key, name), await f.text());
    }
    console.log(`fetched ${r.key}: ${files.length} content files`);
  }
}

/** Content file → description (text before "Visit the following resources", trimmed) + link URLs. */
function parseContent(md: string): { description: string; links: string[] } {
  const lines = md.replace(/ /g, " ").split(/\r?\n/);
  const body = lines.slice(lines.findIndex((l) => l.startsWith("# ")) + 1);
  // the description ends at the resources header or, if a file has none, at the first link-list line
  const cut = body.findIndex((l) => /^Visit the following resources/i.test(l.trim()) || /^\s*-\s*\[/.test(l));
  const description = (cut === -1 ? body : body.slice(0, cut))
    .map((l) => l.trimEnd())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
  const links = [...md.matchAll(/^\s*-\s*\[[^\]]*\]\((https?:\/\/[^)\s]+)\)/gm)].map((m) => m[1]!);
  return { description, links: [...new Set(links)] };
}

type Roadmap = { key: RoadmapKey; nodes: RNode[]; byId: Map<string, RNode>; raw: RawNode[]; edges: RawEdge[] };

async function loadRoadmap(key: RoadmapKey): Promise<Roadmap> {
  const json = JSON.parse(await readFile(join(CACHE, `${key}.json`), "utf8")) as { nodes: RawNode[]; edges: RawEdge[] };
  const files = new Map<string, string>(); // node id → content filename (skips stray `*.md.md` duplicates)
  for (const f of await readdir(join(CACHE, "content", key))) {
    const m = /^([^@]+)@([^.]+)\.md$/.exec(f);
    if (m) files.set(m[2]!, f);
  }
  const nodes: RNode[] = [];
  for (const n of json.nodes) {
    if (n.type !== "topic" && n.type !== "subtopic") continue;
    const file = files.get(n.id);
    if (!file) throw new Error(`${key}: node ${n.id} (${n.data?.label}) has no content file`);
    const { description, links } = parseContent(await readFile(join(CACHE, "content", key, file), "utf8"));
    nodes.push({
      id: n.id,
      roadmap: key,
      type: n.type,
      label: (n.data?.label ?? "").trim(),
      rect: rectOf(n),
      slug: file.split("@")[0]!.replace(/-{2,}/g, "-"),
      description,
      links,
    });
  }
  return { key, nodes, byId: new Map(nodes.map((n) => [n.id, n])), raw: json.nodes, edges: json.edges };
}

// ---- curation -----------------------------------------------------------------------------------------------------

type Decision =
  | { kind: "keep"; title?: string; slug?: string }
  | { kind: "merge"; into: string }
  | { kind: "drop"; reason: string };

type Curation = {
  /** Subtopics that act as a section header (their own group), e.g. "Web Security". */
  promote: string[];
  /** Leaf → header node id, where the geometry heuristic picks the wrong group. */
  groupOverrides: Record<string, string>;
  /** Header node id → section name shown in the app (default: the header's label). */
  sections: Record<string, string>;
  /** SD header node id → BE section name it is inserted after. */
  sdInsertAfter: Record<string, string>;
  /** Node id → real lesson ids (in order) that occupy that slot instead of a planned topic. */
  existing: Record<string, string[]>;
  decisions: Map<string, Decision>;
};

function parseDecision(id: string, v: unknown): Decision {
  if (v === "keep") return { kind: "keep" };
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.merge === "string") return { kind: "merge", into: o.merge };
    if (typeof o.drop === "string") return { kind: "drop", reason: o.drop };
    if (o.keep === true) {
      return {
        kind: "keep",
        ...(typeof o.title === "string" ? { title: o.title } : {}),
        ...(typeof o.slug === "string" ? { slug: o.slug } : {}),
      };
    }
  }
  throw new Error(`curation: bad decision for ${id}: ${JSON.stringify(v)}`);
}

async function loadCuration(): Promise<Curation> {
  const y = parseYaml(await readFile(CURATION, "utf8")) as Record<string, unknown>;
  const decisions = new Map<string, Decision>();
  for (const key of ["backend", "system-design"] as const) {
    for (const [id, v] of Object.entries((y[key] ?? {}) as Record<string, unknown>)) {
      if (decisions.has(id)) throw new Error(`curation: node ${id} listed twice`);
      decisions.set(id, parseDecision(id, v));
    }
  }
  return {
    promote: (y.promote as string[]) ?? [],
    groupOverrides: (y.groupOverrides as Record<string, string>) ?? {},
    sections: (y.sections as Record<string, string>) ?? {},
    sdInsertAfter: (y.sdInsertAfter as Record<string, string>) ?? {},
    existing: (y.existing as Record<string, string[]>) ?? {},
    decisions,
  };
}

// ---- grouping + order ---------------------------------------------------------------------------------------------

type Group = { header: RNode; members: RNode[]; name: string };

/**
 * Each leaf joins one header (topic, or promoted subtopic). Leaves are first clustered: leaves in the same section box,
 * or touching each other (gap <= 8px), form one cluster, and a cluster joins one header:
 *   1. a header inside the cluster's box;
 *   2. the header most cluster members have a dashed edge to;
 *   3. a header sitting right above the cluster (horizontal overlap, gap <= 40px);
 *   4. the nearest header (horizontal gaps count double: the map is laid out in columns).
 * `groupOverrides` (leaf → header) wins over all of this. Groups are ordered by header (y, x); members by (y, x).
 */
function groupRoadmap(rm: Roadmap, cur: Curation): Group[] {
  const promoted = new Set(cur.promote);
  const isHeader = (n: RNode) => n.type === "topic" || promoted.has(n.id);
  const headers = rm.nodes.filter(isHeader);
  const leaves = rm.nodes.filter((n) => !isHeader(n));
  const boxes = rm.raw.filter((n) => n.type === "section").map(rectOf);
  const dashed = new Map<string, string>(); // leaf id → header id
  for (const e of rm.edges) {
    const s = rm.byId.get(e.source);
    const t = rm.byId.get(e.target);
    if (!s || !t || e.data?.edgeStyle !== "dashed") continue;
    if (isHeader(s) && !isHeader(t)) dashed.set(t.id, s.id);
    if (isHeader(t) && !isHeader(s)) dashed.set(s.id, t.id);
  }
  // clusters (union-find over leaves)
  const parent = leaves.map((_, i) => i);
  const find = (i: number): number => (parent[i] === i ? i : (parent[i] = find(parent[i]!)));
  const boxOf = (r: Rect) => boxes.findIndex((b) => inside(r, b));
  leaves.forEach((a, i) =>
    leaves.forEach((b, j) => {
      if (j <= i) return;
      const ba = boxOf(a.rect);
      const sameBox = ba !== -1 && ba === boxOf(b.rect);
      if (sameBox || (ba === boxOf(b.rect) && rectDist(a.rect, b.rect) <= 8)) parent[find(i)] = find(j);
    }),
  );
  const clusters = new Map<number, RNode[]>();
  leaves.forEach((l, i) => clusters.set(find(i), [...(clusters.get(find(i)) ?? []), l]));
  const weighted = (h: Rect, r: Rect) => {
    const dx = Math.max(0, h.x - (r.x + r.w), r.x - (h.x + h.w));
    const dy = Math.max(0, h.y - (r.y + r.h), r.y - (h.y + h.h));
    return Math.hypot(2 * dx, dy);
  };
  const owner = new Map<string, string>();
  for (const members of clusters.values()) {
    const xs = members.map((m) => m.rect);
    const r: Rect = {
      x: Math.min(...xs.map((q) => q.x)),
      y: Math.min(...xs.map((q) => q.y)),
      w: Math.max(...xs.map((q) => q.x + q.w)) - Math.min(...xs.map((q) => q.x)),
      h: Math.max(...xs.map((q) => q.y + q.h)) - Math.min(...xs.map((q) => q.y)),
    };
    const box = boxes[boxOf(members[0]!.rect)];
    const votes = new Map<string, number>();
    for (const m of members) if (dashed.has(m.id)) votes.set(dashed.get(m.id)!, (votes.get(dashed.get(m.id)!) ?? 0) + 1);
    const voted = [...votes.entries()].sort((a, b) => b[1] - a[1])[0]?.[0];
    const area = box ?? r;
    const above = headers.find(
      (h) => h.rect.x < area.x + area.w && h.rect.x + h.rect.w > area.x && area.y - (h.rect.y + h.rect.h) >= -30 && area.y - (h.rect.y + h.rect.h) <= 40,
    );
    const pick =
      (box && headers.find((h) => inside(h.rect, box))) ||
      (voted && rm.byId.get(voted)) ||
      above ||
      headers.reduce((best, h) => (weighted(h.rect, area) < weighted(best.rect, area) ? h : best), headers[0]!);
    for (const m of members) owner.set(m.id, dashed.get(m.id) ?? pick.id);
  }
  for (const [leaf, h] of Object.entries(cur.groupOverrides)) {
    if (!rm.byId.has(leaf)) continue; // other roadmap
    if (!rm.byId.has(h) || !isHeader(rm.byId.get(h)!)) throw new Error(`groupOverrides: ${leaf} → ${h} is not a header`);
    owner.set(leaf, h);
  }
  const byYX = (a: RNode, b: RNode) => a.rect.y - b.rect.y || a.rect.x - b.rect.x;
  return headers.sort(byYX).map((h) => ({
    header: h,
    name: cur.sections[h.id] ?? h.label,
    members: leaves.filter((l) => owner.get(l.id) === h.id).sort(byYX),
  }));
}

/** BE groups in order; each SD group goes right after the last BE group carrying the section name it targets. */
function sequence(be: Group[], sd: Group[], cur: Curation): Group[] {
  const out = [...be];
  for (const g of sd) {
    const after = cur.sdInsertAfter[g.header.id];
    if (!after) throw new Error(`sdInsertAfter: no insertion point for SD group "${g.header.label}" (${g.header.id})`);
    let at = -1;
    out.forEach((x, i) => {
      if (x.header.roadmap === "backend" && x.name === after) at = i;
    });
    if (at === -1) throw new Error(`sdInsertAfter: BE section "${after}" not found (for "${g.header.label}")`);
    while (at + 1 < out.length && out[at + 1]!.header.roadmap === "system-design") at++; // keep SD order
    out.splice(at + 1, 0, g);
  }
  return out;
}

// ---- lessons ------------------------------------------------------------------------------------------------------

type Lesson = {
  anchor: RNode;
  merged: RNode[];
  pos: number; // sequence index of the anchor (the kept node): a merged lesson sits where its anchor sits
  section: string;
  title: string;
  slug: string;
  domain: "be" | "sd";
  existing?: string[];
  order: number; // first order (real lessons take consecutive orders)
  id?: string;
};

const roadmapOf = (k: RoadmapKey) => ROADMAPS.find((r) => r.key === k)!;

function buildLessons(seq: Group[], all: Map<string, RNode>, cur: Curation) {
  for (const id of all.keys()) if (!cur.decisions.has(id)) throw new Error(`curation: no decision for ${id} (${all.get(id)!.label})`);
  for (const id of cur.decisions.keys()) if (!all.has(id)) throw new Error(`curation: unknown node id ${id}`);

  const flat: { node: RNode; section: string }[] = seq.flatMap((g) =>
    [g.header, ...g.members].map((node) => ({ node, section: g.name })),
  );
  const lessons = new Map<string, Lesson>();
  const dropped: { node: RNode; reason: string }[] = [];
  flat.forEach(({ node, section }, pos) => {
    const d = cur.decisions.get(node.id)!;
    if (d.kind === "drop") return void dropped.push({ node, reason: d.reason });
    if (d.kind === "keep") {
      const prev = lessons.get(node.id);
      lessons.set(node.id, {
        anchor: node,
        merged: prev?.merged ?? [],
        pos,
        section,
        title: d.title ?? node.label,
        slug: d.slug ?? node.slug,
        domain: roadmapOf(node.roadmap).domain,
        existing: cur.existing[node.id],
        order: 0,
      });
      return;
    }
    const target = cur.decisions.get(d.into);
    if (!all.has(d.into) || target?.kind !== "keep") {
      throw new Error(`curation: ${node.id} (${node.label}) merges into ${d.into}, which is not a kept node`);
    }
    const l = lessons.get(d.into);
    if (l) {
      l.merged.push(node);
    } else {
      // target appears later in the sequence: placeholder, completed when the target is visited
      lessons.set(d.into, { merged: [node] } as unknown as Lesson);
    }
  });
  for (const id of Object.keys(cur.existing)) {
    if (cur.decisions.get(id)?.kind !== "keep") throw new Error(`existing: ${id} must be a kept node`);
  }
  const list = [...lessons.values()].sort((a, b) => a.pos - b.pos);
  let order = 1;
  for (const l of list) {
    l.order = order;
    order += l.existing?.length ?? 1;
  }
  const slugs = new Set<string>();
  for (const l of list) {
    if (l.existing) continue;
    const k = `${l.domain}/${l.slug}`;
    if (slugs.has(k)) throw new Error(`slug collision ${k}: set a \`slug:\` on one of the keep decisions`);
    slugs.add(k);
  }
  return { list, dropped, flat };
}

// ---- filesystem ---------------------------------------------------------------------------------------------------

type Folder = { domain: string; name: string; slug: string; planned: boolean; id: string; text: string };

async function readFolders(domain: string): Promise<Folder[]> {
  const dir = join(CONTENT, domain);
  if (!existsSync(dir)) return [];
  const out: Folder[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (!e.isDirectory() || e.name === "assets" || e.name.startsWith(".")) continue;
    const text = await readFile(join(dir, e.name, "lesson.md"), "utf8");
    const fm = parseYaml(/^---\r?\n([\s\S]*?)\r?\n---/.exec(text)?.[1] ?? "") as { id: string; planned?: boolean };
    out.push({ domain, name: e.name, slug: e.name.replace(/^\d+-/, ""), planned: fm.planned === true, id: fm.id, text });
  }
  return out;
}

const pad = (n: number) => String(n).padStart(PAD, "0");

function plannedLessonMd(l: Lesson): string {
  const sources = [...new Set([l.anchor, ...l.merged].flatMap((n) => n.links))];
  const fm: Record<string, unknown> = {
    id: l.id,
    domain: l.domain,
    title: l.title,
    order: l.order,
    section: l.section,
    planned: true,
    roadmap: roadmapOf(l.anchor.roadmap).url,
    sources,
  };
  if (l.anchor.description) fm.roadmapSummary = l.anchor.description;
  return `---\n${stringifyYaml(fm, { lineWidth: 0 })}---\n`;
}

/** Real lesson: only the `order:` line changes and a `section:` line is set right after it; the body stays as is. */
function patchRealLesson(text: string, order: number, section: string): string {
  const m = /^(---\r?\n)([\s\S]*?)(\r?\n---)/.exec(text)!;
  let fm = m[2]!.replace(/^section:.*\r?\n?/m, "");
  if (!/^order: .*$/m.test(fm)) throw new Error("real lesson without an order: line");
  fm = fm.replace(/^order: .*$/m, `order: ${order}\nsection: ${JSON.stringify(section)}`);
  return m[1] + fm + text.slice(m[1]!.length + m[2]!.length);
}

async function writeContent(list: Lesson[], freshIds: boolean) {
  const folders = [...(await readFolders("be")), ...(await readFolders("sd"))];
  const realById = new Map(folders.filter((f) => !f.planned).map((f) => [f.id, f]));
  // A planned topic that has since been written (planned: true removed, same folder slug) keeps its slot.
  const realBySlug = new Map(folders.filter((f) => !f.planned).map((f) => [`${f.domain}/${f.slug}`, f]));
  for (const l of list) {
    const written = l.existing ? undefined : realBySlug.get(`${l.domain}/${l.slug}`);
    if (written) l.existing = [written.id];
  }
  const mappedReal = new Set(list.flatMap((l) => l.existing ?? []));
  for (const f of realById.values()) {
    if (!mappedReal.has(f.id)) throw new Error(`real lesson ${f.domain}/${f.name} (${f.id}) is not mapped under existing: in curation.yaml`);
  }
  const plannedBySlug = new Map(folders.filter((f) => f.planned).map((f) => [`${f.domain}/${f.slug}`, f]));

  type Target = { domain: string; from?: string; to: string; text: string };
  const targets: Target[] = [];
  for (const l of list) {
    if (l.existing) {
      l.existing.forEach((id, i) => {
        const f = realById.get(id);
        if (!f) throw new Error(`existing: real lesson ${id} not found in content/be or content/sd`);
        const order = l.order + i;
        targets.push({ domain: f.domain, from: f.name, to: `${pad(order)}-${f.slug}`, text: patchRealLesson(f.text, order, l.section) });
      });
      continue;
    }
    const prev = plannedBySlug.get(`${l.domain}/${l.slug}`);
    const name = `${pad(l.order)}-${l.slug}`;
    l.id = (!freshIds && prev?.id) || `${l.domain}-${name}`;
    if (realById.has(l.id)) throw new Error(`planned id ${l.id} collides with a real lesson`);
    targets.push({ domain: l.domain, from: prev?.name, to: name, text: plannedLessonMd(l) });
    plannedBySlug.delete(`${l.domain}/${l.slug}`);
  }
  // planned topics no longer in the plan
  for (const f of plannedBySlug.values()) await rm(join(CONTENT, f.domain, f.name), { recursive: true });
  // two-phase rename so a reorder never collides with another folder's old name
  const moving = targets.filter((t) => t.from && t.from !== t.to);
  for (const t of moving) await rename(join(CONTENT, t.domain, t.from!), join(CONTENT, t.domain, `.tmp-${t.from}`));
  for (const t of moving) await rename(join(CONTENT, t.domain, `.tmp-${t.from}`), join(CONTENT, t.domain, t.to));
  let written = 0;
  for (const t of targets) {
    const file = join(CONTENT, t.domain, t.to, "lesson.md");
    await mkdir(join(CONTENT, t.domain, t.to), { recursive: true });
    const old = existsSync(file) ? await readFile(file, "utf8") : undefined;
    if (old !== t.text) {
      await writeFile(file, t.text);
      written++;
    }
  }
  console.log(`content: ${targets.length} topics, ${written} files written, ${moving.length} folders renamed`);
}

// ---- docs/roadmap-curriculum.md -----------------------------------------------------------------------------------

const cell = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

function writeDoc(list: Lesson[], dropped: { node: RNode; reason: string }[], all: RNode[]) {
  const be = all.filter((n) => n.roadmap === "backend").length;
  const sd = all.filter((n) => n.roadmap === "system-design").length;
  const merged = list.reduce((s, l) => s + l.merged.length, 0);
  const realCount = list.reduce((s, l) => s + (l.existing?.length ?? 0), 0);
  const plannedCount = list.filter((l) => !l.existing).length;
  const short = (n: RNode) => roadmapOf(n.roadmap).short;
  const rows = list.map((l) => {
    const srcs = [...new Set([l.anchor, ...l.merged].map(short))].join("+");
    const mergedFrom = l.merged.map((n) => `${n.label} (${short(n)})`).join(", ");
    const decision = mergedFrom ? `keep + gộp: ${mergedFrom}` : "keep";
    const orders = l.existing && l.existing.length > 1 ? `${l.order}–${l.order + l.existing.length - 1}` : String(l.order);
    const title = l.title === l.anchor.label ? l.title : `${l.title} ← "${l.anchor.label}"`;
    const real = l.existing ? `đã có: ${l.existing.join(", ")}` : "";
    return `| ${orders} | ${cell(title)} | ${cell(l.section)} | ${srcs} | ${cell(decision)} | ${real} |`;
  });
  const sections: string[] = [];
  for (const l of list) if (sections.at(-1) !== l.section) sections.push(l.section);
  const doc = `# Lộ trình kỹ thuật (roadmap.sh Backend + System Design)

> File này do \`npm run roadmap:skeleton\` sinh ra từ \`content/roadmap/curation.yaml\`. Muốn đổi: sửa curation.yaml rồi chạy lại, đừng sửa tay file này.
> Nguồn: dữ liệu chính thức roadmap.sh (thứ tự theo vị trí node) + nội dung node trong \`github.com/${GH_OWNER}/developer-roadmap\`.

## Tóm tắt

| | Số lượng |
|---|---|
| Node roadmap Backend (topic + subtopic) | ${be} |
| Node roadmap System Design (topic + subtopic) | ${sd} |
| Tổng node | ${be + sd} |
| Giữ (thành một mục trong lộ trình) | ${list.length} |
| Gộp vào mục khác | ${merged} |
| Bỏ | ${dropped.length} |
| Mục trong lộ trình | ${list.length} (${plannedCount} planned + ${list.length - plannedCount} mục đã có bài, gồm ${realCount} bài) |
| Số \`order\` dùng trong track tech | ${plannedCount + realCount} |

Thứ tự section: ${sections.join(" → ")}

## Thứ tự

| Order | Tiêu đề | Section | Nguồn | Quyết định | Bài có sẵn |
|---|---|---|---|---|---|
${rows.join("\n")}

## Bỏ

| Node | Roadmap | Lý do |
|---|---|---|
${dropped.map((d) => `| ${cell(d.node.label)} | ${short(d.node)} | ${cell(d.reason)} |`).join("\n")}
`;
  return writeFile(DOC, doc);
}

// ---- main ---------------------------------------------------------------------------------------------------------

async function main() {
  const args = new Set(process.argv.slice(2));
  if (args.has("--fetch") || !existsSync(join(CACHE, "backend.json"))) await fetchCache();
  const be = await loadRoadmap("backend");
  const sd = await loadRoadmap("system-design");
  const cur = await loadCuration();
  const beGroups = groupRoadmap(be, cur);
  const sdGroups = groupRoadmap(sd, cur);
  if (args.has("--groups")) {
    for (const g of [...beGroups, ...sdGroups]) {
      console.log(`\n[${roadmapOf(g.header.roadmap).short}] ${g.name}  (${g.header.label} ${g.header.id})`);
      for (const m of g.members) console.log(`    ${m.id}  ${m.label}`);
    }
    return;
  }
  const all = new Map([...be.byId, ...sd.byId]);
  const { list, dropped } = buildLessons(sequence(beGroups, sdGroups, cur), all, cur);
  await writeContent(list, args.has("--fresh-ids"));
  await writeDoc(list, dropped, [...all.values()]);
  const merged = list.reduce((s, l) => s + l.merged.length, 0);
  console.log(
    `roadmap: ${be.nodes.length} BE + ${sd.nodes.length} SD nodes → ${list.length} topics (${merged} merged, ${dropped.length} dropped); wrote ${DOC}`,
  );
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
