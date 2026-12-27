import { useEffect, type ReactNode } from "react";
import { HistoryBackLink } from "./BackLink";

/** One page under Settings: a back link, one title, one job. */
export function SettingsPage({ title, children }: { title: string; children: ReactNode }) {
  useEffect(() => {
    window.scrollTo({ top: 0 }); // braces: scrollTo returns a promise in newer Chrome, not a clean-up
  }, []);
  return (
    <section>
      <HistoryBackLink to="/settings" label="Settings" />
      <h1 className="mb-4 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">{title}</h1>
      {children}
    </section>
  );
}
