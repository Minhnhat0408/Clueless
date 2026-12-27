import { useEffect, useRef } from "react";
import { Link, useLocation } from "react-router";
import type { AuthoringOverview } from "../../core/authoring";
import { claudeCodeCommand, draftsWaiting, starterPrompt } from "../lib/courses";
import "../styles/courses.css";
import { useApiQuery } from "../useApi";
import { CopyButton } from "./CopyButton";
import { ChevronIcon } from "./icons";

const SNIPPET = "course-snippet slab-recess block px-3 py-2.5 text-[13px] leading-relaxed";

/** Settings → "Your courses": how to plug an AI in, and the way to the drafts it has written. */
export function ConnectAI() {
  const address = `${window.location.origin}/mcp`;
  const command = claudeCodeCommand(address);
  const { data } = useApiQuery<AuthoringOverview>("/api/authoring");
  const waiting = data ? draftsWaiting(data) : 0;
  const ref = useRef<HTMLElement>(null);
  const { hash } = useLocation();
  // The courses page links straight here; the sections above may still be loading, so settle twice.
  useEffect(() => {
    if (hash !== "#courses") return;
    const go = () => ref.current?.scrollIntoView({ block: "start" });
    const t = window.setTimeout(go, 350);
    go();
    return () => window.clearTimeout(t);
  }, [hash]);

  return (
    <section ref={ref} aria-labelledby="courses-title" className="slab grain scroll-mt-24 px-4 py-5 sm:px-6">
      <h2 id="courses-title" className="relative text-lg font-bold">
        Your courses
      </h2>

      <Link to="/courses" className="stone lib-stone relative mt-3">
        <span className="min-w-0 flex-1 leading-snug">
          <span className="block text-[15.5px] font-semibold">Read and publish</span>
          <span className={`block text-[13px] ${waiting ? "font-semibold text-accent-text" : "text-muted"}`}>
            {!data ? "Lessons your AI wrote" : waiting ? `${waiting} ${waiting === 1 ? "draft" : "drafts"} waiting` : "No drafts waiting"}
          </span>
        </span>
        <ChevronIcon className="shrink-0 text-muted" />
      </Link>

      <h3 className="relative mt-5 text-[15px] font-semibold">Connect your AI</h3>
      <p className="relative mt-1 text-sm text-muted">Your own AI writes the lessons as drafts; you read them here before they count.</p>
      <div className="relative mt-3 flex flex-wrap items-stretch gap-2">
        <code className={`${SNIPPET} min-w-0 flex-1 basis-56 self-center`}>{address}</code>
        <CopyButton text={address} label="Copy address" />
      </div>

      <dl className="relative mt-4 flex flex-col gap-3 text-sm">
        <div>
          <dt className="font-semibold">Claude</dt>
          <dd className="text-muted">
            Settings &gt; Connectors &gt; Add custom connector, paste the address, sign in with the email you use here.
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Claude Code</dt>
          <dd className="mt-1 flex flex-col items-start gap-2">
            <code className={`${SNIPPET} w-full`}>{command}</code>
            <CopyButton text={command} label="Copy command" />
          </dd>
        </div>
        <div>
          <dt className="font-semibold">Other AI apps</dt>
          <dd className="text-muted">Any app that supports remote MCP servers: add the same address. If its sign-in is refused, ask whoever invited you to Clueless to allow that app.</dd>
        </div>
      </dl>

      <h3 className="relative mt-5 text-[15px] font-semibold">Then say something like</h3>
      <p className="relative mt-2 flex flex-col items-start gap-2">
        <span className={`${SNIPPET} w-full`}>{starterPrompt}</span>
        <CopyButton text={starterPrompt} label="Copy prompt" />
      </p>
    </section>
  );
}
