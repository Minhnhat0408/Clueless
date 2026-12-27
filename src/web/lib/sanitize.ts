/**
 * The two sanitisers (browser only): rendered markdown, and the SVG mermaid returns. The rules are in
 * renderPolicy.ts. Private DOMPurify instances: nothing here may leak into the global singleton mermaid uses.
 */
import DOMPurify from "dompurify";
import { isAllowedImageSrc, isExternalHref } from "../lesson";
import { HTML_ATTRS, HTML_TAGS, isAllowedClass, isAllowedLinkHref, isSafeCss, isScopedSelector } from "./renderPolicy";

let instance: ReturnType<typeof DOMPurify> | null = null;
const purifier = () => (instance ??= DOMPurify(window));

/** The fragment's HTML, read in its own (inert) document so nothing loads meanwhile. */
function serialize(fragment: DocumentFragment): string {
  const host = fragment.ownerDocument.createElement("div");
  host.append(fragment);
  return host.innerHTML;
}

const unwrap = (el: Element) => el.replaceWith(...Array.from(el.childNodes));

/**
 * `extraForbid`: more tags to drop; a dropped element keeps its text (DOMPurify KEEP_CONTENT), so `a` unwraps.
 * `button` survives only as a gloss.
 */
export function sanitizeHtml(html: string, extraForbid: string[] = []): string {
  const fragment = purifier().sanitize(html, {
    ALLOWED_TAGS: HTML_TAGS,
    ALLOWED_ATTR: HTML_ATTRS,
    ALLOW_DATA_ATTR: false,
    ALLOW_ARIA_ATTR: false,
    FORBID_TAGS: extraForbid,
    RETURN_DOM_FRAGMENT: true,
  })!;
  for (const el of Array.from(fragment.querySelectorAll("*"))) {
    const tag = el.localName;
    const cls = el.getAttribute("class");
    if (cls !== null && !isAllowedClass(tag, cls)) el.removeAttribute("class");
    if (tag !== "button") {
      for (const a of ["aria-expanded", "data-meaning", "data-reading", "type"]) el.removeAttribute(a);
    }
    if (tag === "a") {
      const href = el.getAttribute("href");
      if (href === null) continue;
      if (!isAllowedLinkHref(href, window.location.origin)) el.removeAttribute("href");
      else if (isExternalHref(href, window.location.origin)) {
        el.setAttribute("target", "_blank");
        el.setAttribute("rel", "noopener noreferrer");
      }
    } else if (tag === "img") {
      const src = el.getAttribute("src") ?? "";
      if (!isAllowedImageSrc(src)) {
        el.remove();
        continue;
      }
      el.setAttribute("loading", "lazy");
      el.setAttribute("decoding", "async");
      // A remote (AWS-hosted) image must not learn which lesson, or which app, the reader is on.
      if (!src.startsWith("/")) el.setAttribute("referrerpolicy", "no-referrer");
    } else {
      el.removeAttribute("src");
      el.removeAttribute("href");
      if (tag === "button") {
        // Only the gloss buttons lesson.ts emits; any other button is unwrapped to its content.
        const gloss = el.getAttribute("class") === "gloss" && el.getAttribute("type") === "button" && el.hasAttribute("data-meaning");
        if (!gloss) unwrap(el);
      }
    }
  }
  return serialize(fragment);
}

/** Never in a diagram: links, loads, controls, and animation (it can rewrite a href after the check). */
const SVG_FORBID = [
  "a", "animate", "animatemotion", "animatetransform", "audio", "button", "feimage", "form", "image", "img", "input",
  "picture", "select", "set", "source", "textarea", "video",
];

let svgInstance: ReturnType<typeof DOMPurify> | null = null;

/** The page-wide part of a diagram: keep only rules that stay inside `#id` and load nothing. */
function scopedCss(css: string, id: string): string {
  const sheet = new CSSStyleSheet();
  sheet.replaceSync(css); // drops @import
  return Array.from(sheet.cssRules)
    .filter((rule) => {
      // CSSOM decodes escapes, so a string could now spell `</style>`.
      if (!isSafeCss(rule.cssText) || rule.cssText.includes("<")) return false;
      if (rule instanceof CSSStyleRule) return !rule.cssRules?.length && isScopedSelector(rule.selectorText, id);
      // Keyframe names are page-wide: only mermaid's own.
      return rule instanceof CSSKeyframesRule && /^(?:dash|edge-animation-frame)$/.test(rule.name);
    })
    .map((rule) => rule.cssText)
    .join("\n");
}

/** `svg` as mermaid returned it for the render id `id`. */
export function sanitizeSvg(svg: string, id: string): string {
  svgInstance ??= DOMPurify(window);
  const fragment = svgInstance.sanitize(svg, {
    ADD_TAGS: ["foreignobject"],
    ADD_ATTR: ["dominant-baseline"],
    HTML_INTEGRATION_POINTS: { foreignobject: true },
    FORBID_TAGS: SVG_FORBID,
    RETURN_DOM_FRAGMENT: true,
  })!;
  for (const el of Array.from(fragment.querySelectorAll("*"))) {
    for (const { name, value, localName } of Array.from(el.attributes)) {
      const link = localName === "href";
      const loads = /^(?:src|srcset|background|poster|action|formaction|ping|target)$/.test(localName);
      if (loads || (link && !value.startsWith("#")) || (!name.startsWith("aria-") && !isSafeCss(value))) el.removeAttribute(name);
    }
    if (el.localName !== "style") continue;
    // In HTML content a style's text is serialised unescaped; mermaid puts none there.
    if (el.closest("foreignObject")) el.remove();
    else el.textContent = scopedCss(el.textContent ?? "", id);
  }
  return serialize(fragment);
}
