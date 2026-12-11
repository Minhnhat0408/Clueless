// Pure helpers for scripts/check-precache.ts (unit-tested in test/core/precache-check.test.ts).

/** JS files listed in the workbox precache manifest injected into dist/client/sw.js. */
export function precachedJs(swSource: string): string[] {
  const urls = Array.from(swSource.matchAll(/(?:"url"|\burl)\s*:\s*"([^"]+)"/g), (m) => m[1]!);
  return urls.filter((u) => /\.m?js$/.test(u));
}

// `import … from "./lazy/x"`, `import "./lazy/x"`, `export … from "./lazy/x"`. A dynamic `import("./lazy/x")`
// has `(` right after `import`, which the binding list below cannot contain, so it never matches.
const STATIC_LAZY =
  /(?:^|[^\w$.])(?:import\s*(?:[\w$*{}\s,]+?\s*from\s*)?|export\s*(?:\*(?:\s*as\s+[\w$]+)?|\{[^}]*\})\s*from\s*)(["'`])((?:\.\/|\/assets\/)lazy\/[^"'`]+)\1/g;

/** Static imports of a lazy chunk in `jsSource` (each would make the lazy chunk load with this file). */
export function staticLazyImports(jsSource: string): string[] {
  return Array.from(jsSource.matchAll(STATIC_LAZY), (m) => m[2]!);
}
