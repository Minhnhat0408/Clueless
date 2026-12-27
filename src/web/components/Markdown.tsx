import {
  useContext,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FocusEvent,
  type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router";
import { inlineMarkdownToHtml, lessonToHtml } from "../lesson";
import { LessonLinkContext, libraryTopicId } from "../lessonLinks";
import { prepareMermaidSource } from "../lib/renderPolicy";
import { sanitizeHtml, sanitizeSvg } from "../lib/sanitize";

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
    // Diagram text can change no setting (its directives are also stripped before rendering).
    secure: [...Object.keys(mermaid.mermaidAPI.defaultConfig), "secure", "themeCSS", "themeVariables", "dompurifyConfig", "altFontFamily"],
    theme: dark ? "dark" : "default",
    fontFamily: "system-ui, -apple-system, 'Segoe UI', Roboto, 'Hiragino Sans', 'Noto Sans JP', sans-serif",
  });
  for (const block of blocks) {
    const pre = block.querySelector("pre");
    const text = pre?.textContent ?? "";
    if (!pre || !text.trim()) continue;
    // Also covers a .mermaid-block an author wrote as raw HTML: whatever sits in it goes through the same check.
    const source = prepareMermaidSource(text);
    if (source === null) {
      block.dataset.state = "error";
      continue;
    }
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
        // Nothing a diagram styles (position: fixed included) may paint outside its box.
        out.style.contain = "paint";
        block.append(out);
      }
      out.innerHTML = sanitizeSvg(svg, id);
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

/** Sanitised lesson markdown with mermaid diagrams, scrollable code blocks/tables, external links in new tabs, gloss popovers. */
export function Markdown({ source, className = "", render = lessonToHtml, lang }: MarkdownProps) {
  const html = useMemo(() => sanitizeHtml(render(source)), [source, render]);
  const ref = useRef<HTMLDivElement>(null);
  const dark = useDarkMode();
  const navigate = useNavigate();
  const openLessonInPlace = useContext(LessonLinkContext);
  const gloss = useGlossPopover(html);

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
    if (gloss.onClick(e)) return;
    if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
    const a = (e.target as HTMLElement).closest("a");
    const href = a?.getAttribute("href");
    if (!a || !href || a.target === "_blank" || !href.startsWith("/") || href.startsWith("//")) return;
    if (href.startsWith("/api/") || href.startsWith("/content-assets/")) return;
    e.preventDefault();
    const topicId = openLessonInPlace ? libraryTopicId(href) : null;
    if (openLessonInPlace && topicId) openLessonInPlace(topicId);
    else void navigate(href);
  }

  return (
    <>
      <div
        ref={ref}
        lang={lang}
        className={`lesson-prose ${className}`}
        onClick={onClick}
        onFocus={gloss.onFocus}
        onBlur={gloss.onBlur}
        dangerouslySetInnerHTML={{ __html: html }}
      />
      {gloss.popover}
    </>
  );
}

// ---------------------------------------------------------------------------
// Gloss popover: tap (or keyboard focus) a `button.gloss` to see its reading and meaning. One popover per
// Markdown block, portalled to <body> (or to the enclosing modal <dialog>: the top layer makes the rest of the
// page inert and paints over it) with fixed positioning so a transformed card or a scrolling table cannot
// clip it; clamped to the viewport. Esc, a tap outside, or focus leaving closes it.
// ---------------------------------------------------------------------------

interface OpenGloss {
  btn: HTMLButtonElement;
  surface: string;
  reading: string | null;
  meaning: string;
}

const EDGE = 8;
const GAP = 6;

function glossOf(target: EventTarget | null): HTMLButtonElement | null {
  return target instanceof Element ? target.closest<HTMLButtonElement>("button.gloss") : null;
}

function useGlossPopover(html: string) {
  const [open, setOpen] = useState<OpenGloss | null>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const skipFocusOpen = useRef(false);
  const id = useId();

  const show = (btn: HTMLButtonElement) =>
    setOpen({
      btn,
      surface: btn.textContent ?? "",
      reading: btn.dataset.reading ?? null,
      meaning: btn.dataset.meaning ?? "",
    });

  // New content: whatever was open belongs to the old DOM.
  useEffect(() => setOpen(null), [html]);

  // aria-expanded / aria-controls live on the (non-React) button.
  useEffect(() => {
    if (!open) return;
    const { btn } = open;
    btn.setAttribute("aria-expanded", "true");
    btn.setAttribute("aria-controls", id);
    btn.setAttribute("aria-describedby", id);
    return () => {
      btn.setAttribute("aria-expanded", "false");
      btn.removeAttribute("aria-controls");
      btn.removeAttribute("aria-describedby");
    };
  }, [open, id]);

  // Place under the term (above it when there is no room below), never past the viewport edge.
  useLayoutEffect(() => {
    if (!open) return;
    const place = () => {
      const pop = popRef.current;
      if (!pop) return;
      const r = open.btn.getBoundingClientRect();
      const vw = document.documentElement.clientWidth;
      const vh = window.innerHeight;
      const w = pop.offsetWidth;
      const h = pop.offsetHeight;
      const left = Math.max(EDGE, Math.min(r.left + r.width / 2 - w / 2, vw - w - EDGE));
      const below = r.bottom + GAP;
      const top = below + h > vh - EDGE && r.top - GAP - h >= EDGE ? r.top - GAP - h : below;
      pop.style.left = `${Math.round(left)}px`;
      pop.style.top = `${Math.round(top)}px`;
    };
    place();
    window.addEventListener("scroll", place, true);
    window.addEventListener("resize", place);
    return () => {
      window.removeEventListener("scroll", place, true);
      window.removeEventListener("resize", place);
    };
  }, [open]);

  // Esc closes (focus back on the term); a press anywhere but the term or the popover closes.
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      setOpen(null);
      if (document.activeElement !== open.btn) return;
      skipFocusOpen.current = true;
      open.btn.focus();
      skipFocusOpen.current = false;
    };
    const onDown = (e: PointerEvent) => {
      const t = e.target as Node;
      if (open.btn.contains(t) || popRef.current?.contains(t)) return;
      setOpen(null);
    };
    document.addEventListener("keydown", onKey, true);
    document.addEventListener("pointerdown", onDown, true);
    return () => {
      document.removeEventListener("keydown", onKey, true);
      document.removeEventListener("pointerdown", onDown, true);
    };
  }, [open]);

  return {
    /** Click on a term toggles its popover. True when the click was on a term (handled). */
    onClick(e: MouseEvent<HTMLElement>): boolean {
      const btn = glossOf(e.target);
      if (!btn || !e.currentTarget.contains(btn)) return false;
      e.preventDefault();
      if (open?.btn === btn) setOpen(null);
      else show(btn);
      return true;
    },
    /** Keyboard focus opens (a tap focuses without :focus-visible, and its click opens instead). */
    onFocus(e: FocusEvent<HTMLElement>) {
      const btn = glossOf(e.target);
      if (!btn || skipFocusOpen.current || !btn.matches(":focus-visible")) return;
      show(btn);
    },
    onBlur(e: FocusEvent<HTMLElement>) {
      if (!open || e.target !== open.btn) return;
      const next = e.relatedTarget as Node | null;
      if (next && popRef.current?.contains(next)) return;
      setOpen(null);
    },
    popover: open
      ? createPortal(
          <div ref={popRef} id={id} role="note" className="gloss-pop" style={{ left: EDGE, top: 0 }}>
            <p className="gloss-pop-term" lang="ja">
              <span className="gloss-pop-surface">{open.surface}</span>
              {open.reading && <span className="gloss-pop-reading">{open.reading}</span>}
            </p>
            <p className="gloss-pop-meaning" lang="vi">
              {open.meaning}
            </p>
          </div>,
          open.btn.closest("dialog") ?? document.body,
        )
      : null,
  };
}

/**
 * Sanitised inline markdown (code spans, emphasis) inside a `<span>`: safe within buttons and labels, so links are
 * unwrapped to their text and images dropped (no nested interactive content, no stray loads).
 */
export function InlineMarkdown({ source, className = "", lang }: { source: string; className?: string; lang?: string }) {
  const html = useMemo(() => sanitizeHtml(inlineMarkdownToHtml(source), ["a", "img", "button"]), [source]);
  return <span lang={lang} className={`inline-md ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}
