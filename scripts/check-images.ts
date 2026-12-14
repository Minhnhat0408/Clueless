// npm run content:check-images
//
// Pre-deploy check (not part of test or build): fetches every remote image URL used in content/**/lesson.md
// (de-duplicated; HEAD first, GET when HEAD fails) and requires a final 200 with a `content-type: image/*`.
// Prints each failure with the lesson file(s) using it; exit 1 if any failed.
import { readdir, readFile } from "node:fs/promises";
import { join, relative, resolve } from "node:path";
import { splitFrontmatter } from "../src/content/compile";
import { findImages, isRemoteSrc } from "../src/content/images";

const ROOT = resolve(import.meta.dirname, "..");
const CONTENT_DIR = join(ROOT, "content");
const CONCURRENCY = 6;
const TIMEOUT_MS = 15_000;

async function lessonFiles(dir: string): Promise<string[]> {
  const out: string[] = [];
  for (const e of await readdir(dir, { withFileTypes: true })) {
    if (e.name.startsWith(".") || e.name === "assets") continue;
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...(await lessonFiles(p)));
    else if (e.name === "lesson.md") out.push(p);
  }
  return out.sort();
}

/** url → lesson files (repo-relative, with line) that use it. */
async function collect(): Promise<Map<string, string[]>> {
  const urls = new Map<string, string[]>();
  for (const file of await lessonFiles(CONTENT_DIR)) {
    const raw = await readFile(file, "utf8");
    let body: string;
    try {
      body = splitFrontmatter(file, raw).body;
    } catch {
      continue; // content:validate reports malformed lessons
    }
    for (const img of findImages(body)) {
      if (!isRemoteSrc(img.src)) continue;
      const line = raw.slice(0, raw.length - body.length + img.index).split("\n").length;
      const where = `${relative(ROOT, file)}:${line}`;
      urls.set(img.src, [...(urls.get(img.src) ?? []), where]);
    }
  }
  return urls;
}

async function request(url: string, method: "HEAD" | "GET"): Promise<Response> {
  const res = await fetch(url, { method, redirect: "follow", signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (method === "GET") await res.body?.cancel(); // headers are enough
  return res;
}

function verdict(res: Response): string | null {
  if (res.status !== 200) return `HTTP ${res.status}`;
  const type = res.headers.get("content-type") ?? "";
  return type.toLowerCase().startsWith("image/") ? null : `content-type "${type}" is not image/*`;
}

/** null = fine, else the reason. HEAD first; any HEAD failure (error, non-200, non-image) is retried with GET. */
async function check(url: string): Promise<string | null> {
  try {
    if (verdict(await request(url, "HEAD")) === null) return null;
  } catch {
    // fall through to GET
  }
  try {
    return verdict(await request(url, "GET"));
  } catch (e) {
    return `request failed: ${(e as Error).message}`;
  }
}

async function main() {
  const urls = await collect();
  const list = [...urls.keys()];
  const failures: { url: string; reason: string }[] = [];
  let next = 0;
  const worker = async () => {
    while (next < list.length) {
      const url = list[next++]!;
      const reason = await check(url);
      if (reason) failures.push({ url, reason });
    }
  };
  await Promise.all(Array.from({ length: Math.min(CONCURRENCY, list.length) }, worker));

  console.log(`checked ${list.length} remote image URL(s) in lesson.md files`);
  for (const f of failures.sort((a, b) => a.url.localeCompare(b.url))) {
    console.error(`FAIL ${f.url}\n  ${f.reason}\n  used in: ${urls.get(f.url)!.join(", ")}`);
  }
  if (failures.length) {
    console.error(`${failures.length} image URL(s) failed`);
    process.exit(1);
  }
}

main().catch((e: unknown) => {
  console.error(e);
  process.exit(1);
});
