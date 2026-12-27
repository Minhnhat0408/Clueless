import { useState, type FormEvent } from "react";
import { Link } from "react-router";
import { toast } from "sonner";
import type { DomainSetting } from "../../core/types";
import { api } from "../api";
import { ConfirmSheet, type Confirm } from "../components/ConfirmSheet";
import { LoadError, Skeletons } from "../components/CourseBits";
import { ChevronIcon } from "../components/icons";
import { NoCourses } from "../components/NoCourses";
import { SettingsPage } from "../components/SettingsPage";
import { useUnsavedGuard } from "../components/useUnsavedGuard";
import { notifyError } from "../errors";
import { dropFromDraft, leaveText } from "../lib/catalog";
import {
  DOMAIN_LESSONS_MAX,
  domainsDirty,
  fieldError,
  groupByTrack,
  parseDomainsDraft,
  toDomainsDraft,
  type DomainsDraft,
} from "../lib/settings";
import "../styles/courses.css";
import { useApiQuery } from "../useApi";

export function SettingsStudy() {
  const domains = useApiQuery<{ domains: DomainSetting[] }>("/api/settings/domains");
  return (
    <SettingsPage title="What to study">
      {domains.data ? (
        <DomainsForm initial={domains.data.domains} />
      ) : domains.loading ? (
        <Skeletons rows={3} className="h-28" />
      ) : (
        <LoadError text="Couldn't load your courses." onRetry={domains.reload} />
      )}
    </SettingsPage>
  );
}

/**
 * Per course: on/off, new lessons per day, and Leave. Saving needs no cache invalidation: Today and Review fetch
 * /api/today when they mount (there is no client cache, and the service worker never caches /api), so the next
 * visit to either already reflects the change.
 */
function DomainsForm({ initial }: { initial: DomainSetting[] }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<DomainsDraft>(() => toDomainsDraft(initial));
  const [saving, setSaving] = useState(false);
  const parsed = parseDomainsDraft(draft, saved);
  const dirty = domainsDirty(draft, saved);
  const [confirm, setConfirm] = useState<Confirm | null>(null);
  const guard = useUnsavedGuard(dirty, "Your changes under What to study are not saved yet.");

  const askLeave = (dom: DomainSetting) =>
    setConfirm({
      title: `Leave "${dom.name}"?`,
      // The list does not say whether the course is private, so the warning covers it.
      text: `${leaveText(false)} A private course can't be joined again.`,
      action: "Leave course",
      cancel: "Stay",
      run: async () => {
        try {
          await api(`/api/courses/${encodeURIComponent(dom.id)}/leave`, { method: "POST" });
          // Only this row goes: a reload would reset the other unsaved edits.
          setSaved((s) => s.filter((d) => d.id !== dom.id));
          setDraft((d) => dropFromDraft(d, dom.id));
          toast.success("You left the course");
        } catch (err) {
          notifyError(err);
        }
      },
    });

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!parsed || saving) return;
    setSaving(true);
    try {
      const next = await api<{ domains: DomainSetting[] }>("/api/settings/domains", { method: "PUT", json: { domains: parsed } });
      setSaved(next.domains);
      setDraft(toDomainsDraft(next.domains));
      toast.success("Saved");
    } catch (err) {
      notifyError(err);
    } finally {
      setSaving(false);
    }
  }

  const patch = (id: string, change: Partial<DomainsDraft[string]>) =>
    setDraft((d) => ({ ...d, [id]: { ...d[id]!, ...change } }));

  const groups = groupByTrack(saved);
  const step = (id: string, by: number) => {
    const now = Number(draft[id]!.lessonsPerDay.trim()) || 0;
    patch(id, { lessonsPerDay: String(Math.min(DOMAIN_LESSONS_MAX, Math.max(0, now + by))) });
  };

  if (saved.length === 0) {
    return (
      <>
        <NoCourses text="Join a course someone has shared, and its lessons start showing up in Today." />
        <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
      </>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      {/* amber marks the one next move: finding a course, until there is something to save */}
      <Link to="/explore" state={{ tab: "/settings" }} className={`stone lib-stone ${dirty ? "" : "course-find"}`}>
        <span className="min-w-0 flex-1 text-[15.5px] font-semibold">Find a course</span>
        <ChevronIcon className="shrink-0" />
      </Link>

      <form onSubmit={(e) => void onSubmit(e)} noValidate className="slab grain px-4 pb-4 pt-3 sm:px-6">
        <p className="relative text-[13px] leading-relaxed text-muted">
          New lessons a day, per course. 0 keeps only the reviews. A course switched off leaves Today, reviews and tests.
        </p>
        {groups.map((g) => (
          <div key={g.trackId} role="group" aria-label={g.trackName} className="relative mt-3">
            {groups.length > 1 && <h2 className="text-[13px] font-semibold text-muted">{g.trackName}</h2>}
            <ul className="flex flex-col divide-y divide-line/70">
              {g.domains.map((dom) => {
                const row = draft[dom.id]!;
                const invalid = row.enabled && fieldError(row.lessonsPerDay, DOMAIN_LESSONS_MAX) !== null;
                const nameId = `dom-${dom.id}-name`;
                const numId = `dom-${dom.id}-n`;
                return (
                  <li key={dom.id} className="py-3">
                    <div className="flex items-center justify-between gap-3">
                      <span id={nameId} className="min-w-0 text-[15.5px] font-semibold leading-snug [overflow-wrap:anywhere]">
                        {dom.slug ? (
                          <Link
                            to={`/c/${encodeURIComponent(dom.slug)}`}
                            state={{ tab: "/settings" }}
                            className="inline-block py-2.5 underline decoration-line underline-offset-[0.25em]"
                          >
                            {dom.name}
                          </Link>
                        ) : (
                          dom.name
                        )}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={row.enabled}
                        aria-labelledby={nameId}
                        onClick={() => patch(dom.id, { enabled: !row.enabled })}
                        className="relative -mr-3 inline-flex h-11 w-[72px] shrink-0 items-center justify-center rounded-full"
                      >
                        <span
                          aria-hidden="true"
                          className={`relative block h-7 w-12 rounded-full shadow-[inset_0_0_0_1.5px_var(--line)] motion-safe:transition-colors ${row.enabled ? "bg-[var(--accent)]" : "bg-[var(--surface-2)]"}`}
                        >
                          <span
                            className={`absolute top-1 left-1 block h-5 w-5 rounded-full motion-safe:transition-transform ${row.enabled ? "translate-x-5 bg-[var(--accent-ink)]" : "bg-[var(--muted)]"}`}
                          />
                        </span>
                      </button>
                    </div>
                    <div className="mt-1 flex items-center gap-2">
                      <div className={`course-stepper ${row.enabled ? "" : "opacity-50"}`}>
                        <button type="button" disabled={!row.enabled} onClick={() => step(dom.id, -1)} aria-label={`Fewer new lessons of ${dom.name}`}>
                          −
                        </button>
                        <input
                          id={numId}
                          type="text"
                          inputMode="numeric"
                          autoComplete="off"
                          maxLength={2}
                          value={row.lessonsPerDay}
                          disabled={!row.enabled}
                          aria-label={`New lessons a day of ${dom.name}`}
                          aria-invalid={invalid}
                          onChange={(e) => patch(dom.id, { lessonsPerDay: e.target.value })}
                        />
                        <button type="button" disabled={!row.enabled} onClick={() => step(dom.id, 1)} aria-label={`More new lessons of ${dom.name}`}>
                          +
                        </button>
                      </div>
                      <span className={`text-[13px] ${invalid ? "text-danger" : "text-muted"}`}>
                        {invalid ? `0 to ${DOMAIN_LESSONS_MAX}` : row.enabled ? "a day" : "off"}
                      </span>
                      {dom.canLeave && (
                        <button
                          type="button"
                          onClick={() => askLeave(dom)}
                          aria-label={`Leave ${dom.name}`}
                          className="-mr-2 ml-auto min-h-11 shrink-0 rounded-xl px-2 text-[13px] text-muted underline decoration-line underline-offset-[0.25em] hover:text-danger"
                        >
                          Leave
                        </button>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
        {dirty && (
          <button type="submit" disabled={!parsed || saving} className="btn-primary relative mt-2 w-full">
            {saving ? "Saving…" : "Save"}
          </button>
        )}
      </form>
      <ConfirmSheet confirm={confirm} onClose={() => setConfirm(null)} />
      {guard}
    </div>
  );
}
