import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Condition, Phase } from "../../core/weather";
import { prefersReducedMotion } from "../ambient";
import { Frog } from "./icons";

interface Scene {
  /** Settles when the show has begun, if that takes a moment; the words are timed from here. */
  ready?: Promise<void>;
  dispose(): void;
}

interface ShowProps {
  /** Fetches the 3D code (src/web/lazy/) and returns the call that starts the scene. Read once, on mount. */
  load: () => Promise<(canvas: HTMLCanvasElement) => Scene>;
  /** Shown instead of the scene without WebGL or a connection. */
  plain: ReactNode;
  className?: string;
  title: string;
  text: string | null;
  onClose: () => void;
}

/** A full-screen 3D show (three.js, fetched on first use) with its words and the way back below. */
function Show({ load, plain, className = "", title, text, onClose }: ShowProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);
  const loader = useRef(load);
  const [state, setState] = useState<"loading" | "on" | "failed">("loading");

  useEffect(() => {
    const d = dialog.current;
    if (d && !d.open) d.showModal();
    // No close() on cleanup: it would fire onClose and, under StrictMode's double run, end the show at once.
  }, []);

  useEffect(() => {
    let scene: Scene | undefined;
    let gone = false;
    void loader
      .current()
      .then((start) => {
        if (gone || !canvas.current) return;
        scene = start(canvas.current);
        return scene.ready;
      })
      .then(
        () => {
          if (!gone) setState("on");
        },
        () => {
          if (!gone) setState("failed");
        },
      );
    return () => {
      gone = true;
      scene?.dispose();
    };
  }, []);

  return (
    <dialog ref={dialog} onClose={onClose} aria-labelledby="show-title" className={`streak-show ${className}`}>
      <canvas ref={canvas} aria-hidden="true" data-on={state === "on" ? "" : undefined} />
      {state === "failed" && plain}
      <div className="streak-show-foot" data-state={state}>
        <h2 id="show-title">{title}</h2>
        {text && <p>{text}</p>}
        <button type="button" autoFocus onClick={() => dialog.current?.close()} className="btn-primary px-8">
          Back to today
        </button>
      </div>
    </dialog>
  );
}

/** The learner's sky, set on <html> by ambient.ts before the first render. */
function sky(): { phase: Phase; weather: Condition } {
  const { phase = "night", weather = "clear" } = document.documentElement.dataset;
  return { phase: phase as Phase, weather: weather as Condition };
}

/** The streak spelled by fireflies (lazy/streakScene.ts). `revived`: the title says the streak was brought back. */
export function StreakShow({ streak, revived, onClose }: { streak: number; revived: boolean; onClose: () => void }) {
  const days = `${streak} ${streak === 1 ? "day" : "days"} in a row`;
  return (
    <Show
      key={streak}
      load={() =>
        import("../lazy/streakScene").then(
          (m) => (canvas) => m.createStreakScene({ canvas, streak, ...sky(), still: prefersReducedMotion() }),
        )
      }
      plain={
        <p aria-hidden="true" className="streak-show-plain">
          {streak}
        </p>
      }
      title={revived ? "Your streak is alive again" : days}
      text={revived ? days : null}
      onClose={onClose}
    />
  );
}

/** All of the day's steps are done: the frog climbs out of the well, under the learner's own sky (lazy/escapeScene.ts). */
export function EscapeShow({ summary, onClose }: { summary: string; onClose: () => void }) {
  return (
    <Show
      className="escape-show"
      load={() =>
        import("../lazy/escapeScene").then((m) => (canvas) => {
          return m.createEscapeScene({ canvas, ...sky(), still: prefersReducedMotion() });
        })
      }
      plain={
        <div aria-hidden="true" className="escape-show-plain">
          <Frog />
        </div>
      }
      title="Out of the well"
      text={summary}
      onClose={onClose}
    />
  );
}
