/**
 * Ambient state on <html>, read by CSS (index.css):
 * - data-tod: morning | day | afternoon | night from the local clock (the sky at the well mouth)
 * - data-hidden: present while the tab is hidden, pausing the ambient loops
 */
export type TimeOfDay = "morning" | "day" | "afternoon" | "night";

export function timeOfDay(hour: number): TimeOfDay {
  if (hour >= 4 && hour < 10) return "morning";
  if (hour >= 10 && hour < 15) return "day";
  if (hour >= 15 && hour < 19) return "afternoon";
  return "night";
}

export function startAmbient(): void {
  const root = document.documentElement;
  const setTod = () => {
    root.dataset.tod = timeOfDay(new Date().getHours());
  };
  const setHidden = () => {
    if (document.hidden) root.dataset.hidden = "";
    else delete root.dataset.hidden;
  };
  setTod();
  setHidden();
  setInterval(setTod, 5 * 60_000);
  document.addEventListener("visibilitychange", () => {
    setHidden();
    if (!document.hidden) setTod();
  });
}

export function prefersReducedMotion(): boolean {
  return window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}
