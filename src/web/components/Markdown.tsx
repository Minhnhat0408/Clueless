import DOMPurify from "dompurify";
import { useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { useNavigate } from "react-router";
import { inlineMarkdownToHtml, isAllowedImageSrc, isExternalHref, lessonToHtml } from "../lesson";

// Lesson markdown is authored content from git, but it is still sanitised (defence in depth).
// A private DOMPurify instance: the hook below must not leak into the global singleton that mermaid uses.
let instance: ReturnType<typeof DOMPurify> | null = null;
function purifier(): ReturnType<typeof DOMPurify> {
  if (instance) return instance;
  const p = DOMPurify(window);
  p.addHook("afterSanitizeAttributes", (node) => {
    if (node.tagName === "A") {
      const href = node.getAttribute("href");
      if (href && isExternalHref(href, window.location.origin)) {
        node.setAttribute("target", "_blank");
        node.setAttribute("rel", "noopener noreferrer");
      } else {
        node.removeAttribute("target");
      }
    } else if (node.tagName === "IMG") {
      const src = node.getAttribute("src") ?? "";
      if (!isAllowedImageSrc(src)) {
        node.remove();
        return;
      }
      node.setAttribute("loading", "lazy");
      node.setAttribute("decoding", "async");
    }
  });
  instance = p;
  return p;
}

const FORBID_TAGS = ["style", "form", "input", "button", "audio", "video", "source", "iframe"];

/** `extraForbid`: more tags to drop; a dropped element keeps its text (DOMPurify KEEP_CONTENT), so `a` unwraps. */
function sanitize(html: string, extraForbid: string[] = []): string {
  return purifier().sanitize(html, {
    USE_PROFILES: { html: true },
    ADD_ATTR: ["target"],
    FORBID_ATTR: ["style"],
    FORBID_TAGS: [...FORBID_TAGS, ...extraForbid],
  });
}

/** Diagrams follow the sky's tone (<html data-tone>, set by ambient.ts), not the OS colour scheme. */
function useDarkMode(): boolean {
  const read = () => document.documentElement.dataset.tone !== "light";
  const [dark, setDark] = useState(read);
  useEffect(() => {
    const mo = new MutationObserver(() => setDark(read()));
    mo.observe(document.documentElement, { attributes: true, attributeFilter: ["data-tone"] });
    return () => mo.disconnect();
  }, []);
  return dark;
}

let renderSeq = 0;

/**
 * Render every `.mermaid-block` placeholder inside `root`. mermaid is imported lazily (its own chunks), only
 * when a diagram exists. On failure the raw source stays visible instead of crashing the page.
 */
async function renderMermaid(root: HTMLElement, dark: boolean, cancelled: () => boolean): Promise<void> {
  const blocks = Array.from(root.querySelectorAll<HTMLElement>(".mermaid-block"));
  if (blocks.length === 0) return;
  let mermaid: (typeof import("mermaid"))["default"];
  try {
    mermaid = (await import("mermaid")).default;
  } catch {
    return; // chunk failed to load (offline): source stays visible
  }
  if (cancelled()) return;
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    theme: dark ? "dark" : "default",
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Hiragino Sans', 'Noto Sans JP', sans-serif",
  });
  for (const block of blocks) {
    const pre = block.querySelector("pre");
    const source = pre?.textContent ?? "";
    if (!pre || !source.trim()) continue;
    const id = `mmd-${++renderSeq}`;
    try {
      const { svg } = await mermaid.render(id, source);
      if (cancelled()) return;
      let out = block.querySelector<HTMLElement>(".mermaid-svg");
      if (!out) {
        out = document.createElement("div");
        out.className = "mermaid-svg";
        out.setAttribute("role", "img");
        out.setAttribute("aria-label", "Diagram");
        block.append(out);
      }
      out.innerHTML = svg;
      pre.hidden = true;
      block.dataset.state = "ok";
    } catch {
      document.getElementById(`d${id}`)?.remove(); // mermaid's temporary render container
      block.querySelector(".mermaid-svg")?.remove();
      pre.hidden = false;
      block.dataset.state = "error";
    }
  }
}

interface MarkdownProps {
  source: string;
  className?: string;
  /** Markdown → unsanitised HTML (default: lesson rendering). Pass a module-level function (stable identity). */
  render?: (source: string) => string;
  lang?: string;
}

/** Sanitised lesson markdown with mermaid diagrams, scrollable code blocks/tables, external links in new tabs. */
export function Markdown({ source, className = "", render = lessonToHtml, lang }: MarkdownProps) {
  const html = useMemo(() => sanitize(render(source)), [source, render]);
  const ref = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const navigate = useNavigate();

  useEffect(() => {
    const root = ref.current;
    if (!root) return;
    let stop = false;
    void renderMermaid(root, dark, () => stop);
    return () => {
      stop = true;
    };
  }, [html, dark]);

  // In-app links (e.g. /topic/…) use the router instead of a full page load.
  function onClick(e: MouseEvent<HTMLDivElement>) {
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!a || !href || a.target === "_blank" || !href.startsWith("/") || href.startsWith("//")) return;
    if (href.startsWith("/api/") || href.startsWith("/content-assets/")) return;
    e.preventDefault();
    void navigate(href);
  }

  return (
    <div ref={ref} lang={lang} className={`lesson-prose ${className}`} onClick={onClick} dangerouslySetInnerHTML={{ __html: html }} />
  );
}

/**
 * Sanitised inline markdown (code spans, emphasis) inside a `<span>`: safe within buttons and labels, so links are
 * unwrapped to their text and images dropped (no nested interactive content, no stray loads).
 */
export function InlineMarkdown({ source, className = "", lang }: { source: string; className?: string; lang?: string }) {
  const html = useMemo(() => sanitize(inlineMarkdownToHtml(source), ["a", "img"]), [source]);
  return <span lang={lang} className={`inline-md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
