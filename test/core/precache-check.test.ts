import { describe, expect, it } from "vitest";
import { precachedJs, staticLazyImports } from "../../scripts/lib/precache";

describe("precachedJs", () => {
  it("reads JS urls from the injected workbox manifest (quoted or bare keys)", () => {
    const sw =
      'precacheAndRoute([{"revision":"1","url":"index.html"},{"revision":null,"url":"assets/index-B2.js"},' +
      '{revision:null,url:"assets/workbox-window.prod.es5-Bd.js"},{"revision":"2","url":"icons/icon.svg"}])';
    expect(precachedJs(sw)).toEqual(["assets/index-B2.js", "assets/workbox-window.prod.es5-Bd.js"]);
  });
});

describe("staticLazyImports", () => {
  it("flags static imports and re-exports of ./lazy/ chunks", () => {
    expect(staticLazyImports('import{a as b}from"./lazy/mermaid-x.js";b()')).toEqual(["./lazy/mermaid-x.js"]);
    expect(staticLazyImports('import "./lazy/side.js";')).toEqual(["./lazy/side.js"]);
    expect(staticLazyImports("import * as m from './lazy/m.js'")).toEqual(["./lazy/m.js"]);
    expect(staticLazyImports('export{x}from"./lazy/x.js"')).toEqual(["./lazy/x.js"]);
    expect(staticLazyImports('export*from"./lazy/y.js"')).toEqual(["./lazy/y.js"]);
  });

  it("allows dynamic import() and preload dependency strings", () => {
    const src =
      'import{r as e}from"./rolldown-runtime.js";let i=(await ee(async()=>{let{default:e}=await import(`./lazy/mermaid.core-C.js`);' +
      'return{default:e}},["assets/lazy/dep.js"])).default;const m=import("./lazy/z.js")';
    expect(staticLazyImports(src)).toEqual([]);
  });
});
