import { describe, expect, it } from "vitest";
import { isAllowedClass, isAllowedLinkHref, isSafeCss, isScopedSelector, prepareMermaidSource } from "../../src/web/lib/renderPolicy";
import { HOSTILE, HOSTILE_SVG } from "./hostile";

const ORIGIN = "http://app.test";
// test/web is typed for the DOM only; this file also runs in node.
declare const process: { env: Record<string, string | undefined>; cwd(): string };
const FLOW = "flowchart TD\n  A --> B";

describe("isAllowedClass", () => {
  it("keeps only what our renderer emits, on its own tag, as the whole value", () => {
    for (const [tag, value] of [["BUTTON", "gloss"], ["div", "mermaid-block"], ["section", "gloss-vocab"], ["code", "language-sql"], ["span", "cloze-gap"], ["mark", "cloze-answer"]]) {
      expect(isAllowedClass(tag!, value!), `${tag}.${value}`).toBe(true);
    }
    for (const [tag, value] of [["div", "gloss"], ["div", "fixed"], ["code", "language-x fixed"], ["span", "gloss-pop"], ["div", "mermaid-svg"], ["p", ""]]) {
      expect(isAllowedClass(tag!, value!), `${tag}.${value}`).toBe(false);
    }
  });
});

describe("isAllowedLinkHref", () => {
  it("allows http(s), mailto, anchors and lesson pages", () => {
    for (const href of ["https://example.com/a?b#c", "http://example.com", "mailto:a@b.co", "#x", "/library/be-01", "/topic/be-01?x=1", `${ORIGIN}/library/be-01`]) {
      expect(isAllowedLinkHref(href, ORIGIN), href).toBe(true);
    }
  });
  it("refuses everything else", () => {
    for (const href of [
      "javascript:alert(1)", "JAVASCRIPT:alert(1)", "data:text/html,x", "vbscript:x", "//evil.example", "/\\evil.example", "/api/backup",
      "/library/../api/x", "/library/a/b", "relative", "?q=1", "", "https:evil.example", "java\tscript:x", " https://a.b", `${ORIGIN}/api/login`,
    ]) {
      expect(isAllowedLinkHref(href, ORIGIN), JSON.stringify(href)).toBe(false);
    }
  });
});

describe("isSafeCss", () => {
  it("allows url(#…) only", () => {
    for (const v of ["fill: #fff", "url(#arrow)", 'url("#arrow")', "translate(1, 2)"]) expect(isSafeCss(v), v).toBe(true);
    for (const v of ["url(https://x)", "URL( '//x')", "url(data:,)", "\\75rl(x)", '@import "x"', 'image-set("x" 1x)', 'image("x")', "src(x)"]) {
      expect(isSafeCss(v), v).toBe(false);
    }
  });
});

describe("isScopedSelector", () => {
  it("requires every selector to stay inside the diagram", () => {
    for (const s of ["#m-1", "#m-1 .node rect", "#m-1>g", "#m-1.cls .a + .b", "#m-1 .a, #m-1 :is(.b, .c)"]) expect(isScopedSelector(s, "m-1"), s).toBe(true);
    for (const s of ["body", "#m-10 rect", "#m-1-x", "#m-1 .a, body", "#m-1 ~ div", "#m-1 + p", "#m-1.x~*", ":root"]) {
      expect(isScopedSelector(s, "m-1"), s).toBe(false);
    }
  });
});

describe("prepareMermaidSource", () => {
  it("leaves ordinary diagrams alone", () => {
    for (const s of [FLOW, 'flowchart LR\n  a["x<br/>y"] -->|"s3://b"| b["Lambda@Edge $ref"]', "classDiagram\n  class A {\n    <<interface>>\n  }\n  A <|-- B", "sequenceDiagram\n  A-->>B: GET https://x/y", 'flowchart TD\n  A["Client\\nBrowser (mobile)"] --> B["set style (C:\\\\new)"]']) {
      expect(prepareMermaidSource(s)).toBe(s);
    }
  });
  it("drops directives and frontmatter", () => {
    for (const s of [
      `%%{init: {"securityLevel":"loose"}}%%\n${FLOW}`,
      `---\nconfig:\n  theme: forest\n---\n${FLOW}`,
      `\n  ---\ntitle: t\n  ---\n%%{wrap}%%\n${FLOW}`,
    ]) {
      expect(prepareMermaidSource(s)?.trim()).toBe(FLOW);
    }
  });
  it("refuses what would load or cannot be stripped", () => {
    for (const s of [
      `%%{init: {"securityLevel":"loose"}\n${FLOW}`,
      `---\nno end\n${FLOW}`,
      'flowchart TD\n  A["<img src=x>"]',
      "flowchart TD\n  A@{ img: 'x' }",
      'flowchart TD\n  A@{ "\\x69mg": x }',
      `${FLOW}\n  style A fill:url(#x)`,
      `${FLOW}\n  style A fill:\\75rl(x)`,
      'C4Context\n  UpdateElementStyle(b, $bgColor="u\\72 l(x)")',
      'flowchart TD\n  A["`![i](x)`"]',
      'sequenceDiagram\n  properties A: {"icon": "x"}',
    ]) {
      expect(prepareMermaidSource(s), s).toBeNull();
    }
  });
});

// The sanitiser and mermaid need a real browser. Run with a directory whose node_modules holds playwright-core
// (it is not a dependency of this project) and Google Chrome installed: PLAYWRIGHT_DIR=/path npx vitest run render-safety
const playwrightDir = process.env.PLAYWRIGHT_DIR;

describe.skipIf(!playwrightDir)("hostile input in Chrome, through <Markdown>", () => {
  it(`runs nothing, loads nothing foreign and leaves the page alone (${HOSTILE.length} inputs, ${HOSTILE_SVG.length} SVGs)`, { timeout: 240_000 }, async () => {
    const root = process.cwd();
    const { build } = await import("esbuild");
    const bundle = await build({
      stdin: {
        resolveDir: root,
        loader: "tsx",
        contents: `
          import { createRoot } from "react-dom/client";
          import { flushSync } from "react-dom";
          import { MemoryRouter } from "react-router";
          import { Markdown, InlineMarkdown } from "./src/web/components/Markdown";
          import * as lesson from "./src/web/lesson";
          import * as cloze from "./src/web/lib/cloze";
          import { sanitizeSvg } from "./src/web/lib/sanitize";
          window.mountSvg = (svg) => {
            app?.unmount();
            app = undefined;
            document.getElementById("app").innerHTML = '<div class="mermaid-svg" style="contain: paint">' + sanitizeSvg(svg, "m1") + "</div>";
          };
          const renders = {
            block: lesson.markdownToHtml, raw: (s) => s, clozeFront: cloze.clozeFrontHtml, clozeBack: cloze.clozeRevealedHtml,
            lesson: (s) => lesson.lessonToHtml(s, { resolveTopic: (id) => ({ title: id }) }),
          };
          let app;
          window.mount = (kind, source) => {
            app?.unmount();
            app = createRoot(document.getElementById("app"));
            flushSync(() => app.render(<MemoryRouter>{kind === "inline" ? <InlineMarkdown source={source} /> : <Markdown source={source} render={renders[kind]} />}</MemoryRouter>));
          };`,
      },
      bundle: true,
      write: false,
      format: "iife",
      jsx: "automatic",
      logLevel: "silent",
    });
    const fs = await import("node:fs" as string);
    const { createRequire } = await import("node:module" as string);
    const { chromium } = createRequire(`${playwrightDir}/package.json`)("playwright-core");
    const browser = await chromium.launch({ channel: "chrome", headless: true });
    try {
      const context = await browser.newContext();
      // The built app CSS, when there is one, so a borrowed class would really take effect.
      const assets = `${root}/dist/client/assets`;
      const css: string = !fs.existsSync(assets) ? "" : fs.readdirSync(assets).filter((f: string) => f.endsWith(".css")).map((f: string) => fs.readFileSync(`${assets}/${f}`, "utf8")).join("\n");
      const page = await context.newPage();
      const bad: string[] = [];
      let current = "";
      page.on("dialog", (d: any) => (bad.push(`${current}: dialog`), void d.dismiss()));
      page.on("popup", () => bad.push(`${current}: popup`));
      await context.route("**/*", (route: any) => {
        const url = new URL(route.request().url());
        if (url.href === `${ORIGIN}/`) return route.fulfill({ contentType: "text/html", body: '<!doctype html><meta charset="utf-8"><style>' + css + '</style><body><p id="sentinel">sentinel</p><div id="app"></div><script src="/b.js"></script>' });
        if (url.href === `${ORIGIN}/b.js`) return route.fulfill({ contentType: "text/javascript", body: bundle.outputFiles[0]!.text });
        // Our own lesson images and fonts are expected; anything else is a load the content caused.
        if (url.protocol !== "data:" && !(url.origin === ORIGIN && /^\/(content-assets|assets)\//.test(url.pathname))) bad.push(`${current}: request ${url.href}`);
        return route.abort();
      });
      await page.goto(`${ORIGIN}/`);
      await page.waitForFunction("!!window.mount");
      const look = `JSON.stringify([getComputedStyle(document.body).cssText, getComputedStyle(document.getElementById("sentinel")).cssText])`;
      const before = await page.evaluate(look);

      const inspect = (): Promise<string[]> => page.evaluate(() => {
        const out: string[] = [];
        for (const el of document.querySelectorAll("#app *")) {
          const tag = el.localName;
          const svg = el.closest(".mermaid-svg svg") !== null;
          const attr = (n: string) => el.getAttribute(n);
          const flag = (why: string) => out.push(`${why} ${el.outerHTML.slice(0, 160)}`);
          if (["script", "iframe", "object", "embed", "form", "input", "textarea", "select", "math", "base", "meta", "link", "video", "audio"].includes(tag)) flag("tag");
          if (!svg && ["style", "svg"].includes(tag) && !el.closest(".mermaid-svg")) flag("tag");
          if (svg && ["a", "image", "img", "set", "animate", "animateTransform", "animateMotion", "feImage", "button"].includes(tag)) flag("svg tag");
          for (const a of el.attributes) {
            if (a.name.startsWith("on") || ["srcset", "background", "poster", "ping", "formaction", "action"].includes(a.name)) flag("attribute");
            if (svg && a.localName === "href" && !a.value.startsWith("#")) flag("svg href");
            if (svg && /url\((?!\s*["']?#)/i.test(a.value) && !a.name.startsWith("aria-")) flag("svg url");
          }
          if (svg || el.className === "mermaid-svg") continue;
          if (el.id || attr("name") || attr("style")) flag("id/name/style");
          const cls = attr("class");
          // The wrapper classes are the component's own, outside the authored HTML.
          if (cls && !el.matches("#app > .lesson-prose, #app > .inline-md") && !/^(gloss|gloss-vocab|mermaid-block|language-\S+|cloze-gap|cloze-answer)$/.test(cls)) flag("class");
          if (tag === "button" && cls !== "gloss") flag("button");
          const href = attr("href");
          if (href !== null && !/^(https?:\/\/(?!app\.test)|mailto:|#|\/(library|topic)\/[\w-]+$)/.test(href)) flag("href");
          if (attr("target") && attr("rel") !== "noopener noreferrer") flag("rel");
          if (href && /^https?:/.test(href) && attr("target") !== "_blank") flag("target");
          if (tag === "img" && !/^\/content-assets\//.test(attr("src") ?? "")) flag("img");
        }
        // Nothing may cover or move the page around the content.
        const s = document.getElementById("sentinel")!.getBoundingClientRect();
        if (document.elementFromPoint(s.x + 2, s.y + 2)?.id !== "sentinel") out.push("sentinel covered");
        if ((window as any).__pwned) out.push("script ran");
        return out;
      });
      const report = async (name: string) => {
        await page.waitForTimeout(60);
        bad.push(...(await inspect()).map((f) => `${name}: ${f}`));
        if ((await page.evaluate(look)) !== before) bad.push(`${name}: page styles changed`);
        if (page.url() !== `${ORIGIN}/`) bad.push(`${name}: navigated`);
        await page.evaluate("delete window.__pwned");
      };

      for (const h of HOSTILE) {
        current = h.name;
        await page.evaluate(([k, s]: [string, string]) => (window as any).mount(k, s), [h.kind ?? "block", h.source]);
        // Every diagram settles: drawn, or refused with its source left visible.
        await page
          .waitForFunction(
            () => [...document.querySelectorAll(".lesson-prose .mermaid-block")].every((b) => (b as HTMLElement).dataset.state || !b.querySelector("pre")?.textContent?.trim()),
            undefined,
            { timeout: 15_000 },
          )
          .catch(() => bad.push(`${h.name}: diagram never settled`));
        await report(h.name);
      }
      for (const [i, svg] of HOSTILE_SVG.entries()) {
        current = `svg ${i}`;
        await page.evaluate((s: string) => (window as any).mountSvg(s), svg);
        await report(current);
      }
      expect(bad).toEqual([]);
    } finally {
      await browser.close();
    }
  });
});
