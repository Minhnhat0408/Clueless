// npm run content:validate | content:build
//   validate → load + validate content/, print a summary, exit 1 on ContentError
//   build    → validate, write dist-content/seed.sql (seed_rev = Date.now()),
//              copy content/<domain>/assets/** → public/content-assets/<domain>/
import { cp, mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { ContentError, loadContent, toSeedSql } from "../src/content/compile";

const ROOT = resolve(import.meta.dirname, "..");
const CONTENT_DIR = join(ROOT, "content");
const OUT_DIR = join(ROOT, "dist-content");
const ASSETS_OUT = join(ROOT, "public", "content-assets");

async function isDir(p: string): Promise<boolean> {
  return stat(p).then((s) => s.isDirectory(), () => false);
}

async function copyAssets(): Promise<string[]> {
  await rm(ASSETS_OUT, { recursive: true, force: true });
  const copied: string[] = [];
  for (const e of await readdir(CONTENT_DIR, { withFileTypes: true })) {
    if (!e.isDirectory()) continue;
    const src = join(CONTENT_DIR, e.name, "assets");
    if (!(await isDir(src))) continue;
    await mkdir(ASSETS_OUT, { recursive: true });
    await cp(src, join(ASSETS_OUT, e.name), { recursive: true });
    copied.push(e.name);
  }
  return copied;
}

async function main(cmd: string | undefined) {
  if (cmd !== "validate" && cmd !== "build") {
    console.error("usage: tsx scripts/content.ts <validate|build>");
    process.exit(2);
  }
  const bundle = await loadContent(CONTENT_DIR);
  console.log(
    `content OK: ${bundle.tracks.length} tracks, ${bundle.domains.length} domains, ` +
      `${bundle.topics.length} topics, ${bundle.cards.length} cards, ${bundle.questions.length} questions`,
  );
  if (cmd === "validate") return;

  const seedRev = Date.now();
  const stmts = toSeedSql(bundle, seedRev);
  await mkdir(OUT_DIR, { recursive: true });
  const file = join(OUT_DIR, "seed.sql");
  await writeFile(file, stmts.map((s) => `${s};\n`).join(""));
  console.log(`wrote ${file} (${stmts.length} statements, seed_rev ${seedRev})`);

  const copied = await copyAssets();
  if (copied.length) console.log(`copied assets for: ${copied.join(", ")} → public/content-assets/`);
}

main(process.argv[2]).catch((e: unknown) => {
  if (e instanceof ContentError) {
    console.error(`content error: ${e.message}`);
  } else {
    console.error(e);
  }
  process.exit(1);
});
