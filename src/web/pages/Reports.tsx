import { useState } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import type { CourseReport } from "../../core/catalog";
import type { Me } from "../../core/types";
import { api } from "../api";
import { HistoryBackLink } from "../components/BackLink";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { LoadError, Skeletons } from "../components/CourseBits";
import { notifyError } from "../errors";
import "../styles/courses.css";
import { useScrollTop } from "../useScrollTop";
import { useApiQuery } from "../useApi";
import { NotFound } from "./Placeholder";

const date = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "long" });

/** /reports: what people flagged, for the app owner only. */
export function Reports() {
  const me = useApiQuery<Me>("/api/me");
  useScrollTop();
  if (!me.data) return me.error && !me.loading ? <LoadError text="Couldn't load the reports." onRetry={me.reload} /> : <Skeletons rows={2} />;
  return me.data.isOwner ? <ReportList /> : <NotFound />;
}

function ReportList() {
  const { data, error, loading, reload } = useApiQuery<{ reports: CourseReport[] }>("/api/reports");
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const [busy, setBusy] = useState(false);

  async function resolve(r: CourseReport, action: "dismiss" | "takedown") {
    if (busy) return;
    setBusy(true);
    try {
      await api(`/api/reports/${r.id}`, { method: "POST", json: { action } });
      toast.success(action === "takedown" ? "Course taken down" : "Report dismissed");
      // A takedown resolves every report of that course.
      await reload();
    } catch (e) {
      notifyError(e);
    } finally {
      setBusy(false);
    }
  }

  return (
    <section>
      <HistoryBackLink to="/settings" label="Settings" />
      <h1 className="mb-5 text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Reports</h1>
      {!data ? (
        error && !loading ? (
          <LoadError text="Couldn't load the reports." onRetry={reload} />
        ) : (
          <Skeletons rows={2} className="h-36" />
        )
      ) : data.reports.length === 0 ? (
        <p className="slab px-4 py-6 text-center text-sm text-muted">No open reports.</p>
      ) : (
        <ul className="flex flex-col gap-3">
          {data.reports.map((r) => (
            <li key={r.id} className="slab px-4 py-4">
              <h2 className="text-[17px] font-bold leading-snug [overflow-wrap:anywhere]">
                {r.slug ? (
                  <Link to={`/c/${encodeURIComponent(r.slug)}`} className="underline underline-offset-[0.2em]">
                    {r.courseName}
                  </Link>
                ) : (
                  r.courseName
                )}
              </h2>
              <p className="mt-0.5 text-[13px] text-muted [overflow-wrap:anywhere]">
                By {r.author}. Reported on {date.format(new Date(r.createdAt))}.{r.takenDown && " Already taken down."}
              </p>
              <p className="slab-recess mt-3 whitespace-pre-line px-3 py-2.5 text-sm leading-relaxed [overflow-wrap:anywhere]">{r.reason}</p>
              <div className="mt-3 flex gap-2">
                <button type="button" disabled={busy} onClick={() => void resolve(r, "dismiss")} className="btn-quiet flex-1">
                  Dismiss
                </button>
                <button
                  type="button"
                  disabled={busy || r.takenDown}
                  onClick={() =>
                    setConfirm({
                      title: `Take down "${r.courseName}"?`,
                      text: "It is hidden for everyone, its author included, and it can't be shared again.",
                      action: "Take down",
                      cancel: "Cancel",
                      run: () => resolve(r, "takedown"),
                    })
                  }
                  className="btn-quiet flex-1 text-danger!"
                >
                  Take down
                </button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
    </section>
  );
}
