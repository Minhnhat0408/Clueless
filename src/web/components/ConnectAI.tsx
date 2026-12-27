import { Link } from "react-router";
import { claudeCodeCommand, starterPrompt } from "../lib/courses";
import "../styles/courses.css";
import { CopyButton } from "./CopyButton";

const SNIPPET = "course-snippet slab-recess block px-3 py-2.5 text-[13px] leading-relaxed";

/** Settings → "Connect your AI": how to plug an AI in. */
export function ConnectAI() {
  const address = `${window.location.origin}/mcp`;
  const command = claudeCodeCommand(address);
  return (
    <section aria-labelledby="ai-title" className="slab grain px-4 py-5 sm:px-6">
      <h2 id="ai-title" className="sr-only">
        Connect your AI
      </h2>

      <p className="relative text-sm text-muted">
        Your own AI writes the lessons as drafts. You read them in{" "}
        <Link to="/courses" className="font-semibold text-ink underline underline-offset-[0.25em]">
          Your courses
        </Link>{" "}
        before they count.
      </p>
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
