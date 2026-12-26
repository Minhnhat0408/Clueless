import { useEffect, useRef, useState } from "react";
import { prefersReducedMotion } from "../ambient";

/**
 * Full-screen streak show (lazy/streakScene.ts). `revived`: the title says the streak was brought back. Without WebGL or
 * a connection (the 3D code is fetched on first use) the number is shown as plain text instead.
 */
export function StreakShow({ streak, revived, onClose }: { streak: number; revived: boolean; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const [state, setState] = useState<"loading" | "on" | "failed">("loading");

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    // No close() on cleanup: it would fire onClose and, under StrictMode's double run, end the show at once.
  }, []);

  useEffect(() => {
    let scene: { dispose(): void } | undefined;
    let gone = false;
    import("../lazy/streakScene").then(
      (m) => {
        if (gone || !canvas.current) return;
        try {
          scene = m.createStreakScene({ canvas: canvas.current, streak, still: prefersReducedMotion() });
          setState("on");
        } catch {
          setState("failed");
        }
      },
      () => {
        if (!gone) setState("failed");
      },
    );
    return () => {
      gone = true;
      scene?.dispose();
    };
  }, [streak]);

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="streak-show-title" className="streak-show">
      <canvas ref={canvas} aria-hidden="true" data-on={state === "on" ? "" : undefined} />
      {state === "failed" && (
        <p aria-hidden="true" className="streak-show-plain">
          {streak}
        </p>
      )}
      <div className="streak-show-foot" data-state={state}>
        <h2 id="streak-show-title">
          {revived ? "Your streak is alive again" : `${streak} ${streak === 1 ? "day" : "days"} in a row`}
        </h2>
        {revived && (
          <p>
            {streak} {streak === 1 ? "day" : "days"} in a row
          </p>
        )}
        <button type="button" autoFocus onClick={() => dialog.current?.close()} className="btn-primary px-8">
          Back to today
        </button>
      </div>
    </dialog>
  );
}
