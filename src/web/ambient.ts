/**
 * Ambient state on <html>, read by CSS (index.css):
 * - data-hidden: present while the tab is hidden, pausing the ambient loops
 * The sky itself is always night (no time-of-day palette).
 */
export function startAmbient(): void {
  const root = document.documentElement;
  const setHidden = () => {
    if (document.hidden) root.dataset.hidden = "";
    else delete root.dataset.hidden;
  };
  setHidden();
  document.addEventListener("visibilitychange", setHidden);
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
