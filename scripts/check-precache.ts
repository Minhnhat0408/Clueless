// postbuild guard (`npm run build`): no JS file the service worker precaches may STATICALLY import a
// chunk from assets/lazy/ (mermaid & co., several MB). Lazy chunks are excluded from the precache on
// purpose (vite.config.ts); a static import would pull them into every app start and break offline use.
import { readFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { precachedJs, staticLazyImports } from "./lib/precache";

const CLIENT = resolve(import.meta.dirname, "..", "dist", "client");

async function main() {
  const sw = await readFile(join(CLIENT, "sw.js"), "utf8");
  const files = precachedJs(sw);
  // Zero entries means the manifest format changed under us: fail rather than pass vacuously.
  if (files.length === 0) throw new Error("no JS entries found in the dist/client/sw.js precache manifest");

  const problems: string[] = [];
  for (const file of files) {
    if (file.split("/").includes("lazy")) problems.push(`${file} is precached but lives under lazy/`);
    const src = await readFile(join(CLIENT, file), "utf8");
    for (const spec of staticLazyImports(src)) {
      problems.push(`${file} statically imports ${spec} (resolved: ${join(dirname(file), spec)})`);
    }
  }
  if (problems.length > 0) {
    console.error(`precache check FAILED:\n  ${problems.join("\n  ")}\nUse a dynamic import() for lazy code.`);
    process.exit(1);
  }
  console.log(`precache check ok: ${files.length} precached JS files, none statically imports ./lazy/`);
}

main().catch((e: unknown) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
