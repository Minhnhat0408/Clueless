import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { DomainSetting, Me, Settings as SettingsData } from "../../core/types";
import { api } from "../api";
import { ConnectAI } from "../components/ConnectAI";
import { PushToggle } from "../components/PushToggle";
import { SkyPicker } from "../components/SkyPicker";
import { notifyError } from "../errors";
import {
  DOMAIN_LESSONS_MAX,
  domainsDirty,
  fieldError,
  groupByTrack,
  parseDomainsDraft,
  parseDraft,
  SETTING_FIELDS,
  toDomainsDraft,
  toDraft,
  type DomainsDraft,
  type SettingsDraft,
} from "../lib/settings";
import { useApiQuery } from "../useApi";

export function Settings() {
  const settings = useApiQuery<SettingsData>("/api/settings");
  const domains = useApiQuery<{ domains: DomainSetting[] }>("/api/settings/domains");
  const me = useApiQuery<Me>("/api/me");

  return (
    <section className="flex flex-col gap-5">
      <h1 className="text-[28px] font-extrabold leading-tight tracking-[-0.02em] md:text-[32px]">Settings</h1>

      {settings.data ? (
        // key: a reload after saving resets the draft to the stored values
        <SettingsForm key={JSON.stringify(settings.data)} initial={settings.data} />
      ) : settings.loading ? (
        <div className="slab h-80 animate-pulse" aria-busy="true" aria-label="Loading" />
      ) : (
        <div className="slab px-4 py-6 text-center">
          <p className="text-sm text-muted">Couldn't load your settings.</p>
          <button type="button" onClick={() => void settings.reload()} className="btn-primary mt-3">
            Try again
          </button>
        </div>
      )}

      {domains.data ? (
        <DomainsForm key={JSON.stringify(domains.data)} initial={domains.data.domains} />
      ) : domains.loading ? (
        <div className="slab h-60 animate-pulse" aria-busy="true" aria-label="Loading" />
      ) : (
        <div className="slab px-4 py-6 text-center">
          <p className="text-sm text-muted">Couldn't load your study domains.</p>
          <button type="button" onClick={() => void domains.reload()} className="btn-primary mt-3">
            Try again
          </button>
        </div>
      )}

      <ConnectAI />

      <SkyPicker />

      <PushToggle />

      <div className="px-1 text-sm text-muted">
        <p>
          Signed in as <span className="break-all font-medium text-ink">{me.data?.email ?? "…"}</span>
        </p>
        <p className="mt-1 text-xs">Clueless{import.meta.env.DEV ? " (dev)" : ""}</p>
      </div>
    </section>
  );
}

function SettingsForm({ initial }: { initial: SettingsData }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<SettingsDraft>(() => toDraft(initial));
  const [saving, setSaving] = useState(false);
  const parsed = parseDraft(draft);
  const dirty = parsed === null || SETTING_FIELDS.some((f) => parsed[f.key] !== saved[f.key]);

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!parsed || saving) return;
    setSaving(true);
    try {
      const next = await api<SettingsData>("/api/settings", { method: "PUT", json: parsed });
      setSaved(next);
      setDraft(toDraft(next));
      toast.success("Settings saved");
    } catch (err) {
      notifyError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="slab grain px-4 py-5 sm:px-6" noValidate>
      <h2 className="relative text-lg font-bold">Daily limits</h2>
      <div className="relative mt-3 flex flex-col gap-4">
        {SETTING_FIELDS.map((f) => {
          const error = fieldError(draft[f.key], f.max);
          const id = `setting-${f.key}`;
          return (
            <div key={f.key}>
              <div className="flex items-center justify-between gap-3">
                <label htmlFor={id} className="min-w-0 text-[15px] font-medium leading-snug">
                  {f.label}
                </label>
                <input
                  id={id}
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={f.max}
                  step={1}
                  value={draft[f.key]}
                  aria-invalid={error !== null}
                  aria-describedby={`${id}-help`}
                  onChange={(e) => setDraft((d) => ({ ...d, [f.key]: e.target.value }))}
                  className="field min-h-11 w-24 shrink-0 px-3 text-right font-display text-lg font-bold tabular-nums"
                />
              </div>
              <p id={`${id}-help`} className={`mt-1 text-xs ${error ? "text-danger" : "text-muted"}`}>
                {error ?? `${f.help} (0–${f.max})`}
              </p>
            </div>
          );
        })}
      </div>
      <button
        type="submit"
        disabled={!parsed || !dirty || saving}
        className="btn-primary relative mt-5 w-full"
      >
        {saving ? "Saving…" : "Save"}
      </button>
    </form>
  );
}

/**
 * "What to study": per-domain on/off and new lessons per day. Saving needs no cache invalidation: Today and
 * Review fetch /api/today when they mount (there is no client cache, and the service worker never caches /api),
 * so the next visit to either already reflects the change.
 */
function DomainsForm({ initial }: { initial: DomainSetting[] }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<DomainsDraft>(() => toDomainsDraft(initial));
  const [saving, setSaving] = useState(false);
  const parsed = parseDomainsDraft(draft, saved);
  const dirty = domainsDirty(draft, saved);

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

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="slab grain px-4 py-5 sm:px-6" noValidate>
      <h2 className="relative text-lg font-bold">What to study</h2>
      <p className="relative mt-1 text-xs text-muted">
        Turn a domain off to leave it out of Today, reviews and tests. Its lessons stay readable in the Library.
      </p>
      <div className="relative mt-4 flex flex-col gap-6">
        {groupByTrack(saved).map((g) => (
          <div key={g.trackId} role="group" aria-labelledby={`dom-track-${g.trackId}`}>
            <h3 id={`dom-track-${g.trackId}`} className="text-[13px] font-semibold uppercase tracking-wide text-muted">
              {g.trackName}
            </h3>
            <ul className="mt-2 flex flex-col gap-4">
              {g.domains.map((dom) => {
                const row = draft[dom.id]!;
                const error = row.enabled && fieldError(row.lessonsPerDay, DOMAIN_LESSONS_MAX) !== null ? `Whole number, 0–${DOMAIN_LESSONS_MAX}` : null;
                const nameId = `dom-${dom.id}-name`;
                const numId = `dom-${dom.id}-n`;
                return (
                  <li key={dom.id}>
                    <div className="flex items-center justify-between gap-3">
                      <span id={nameId} className="min-w-0 text-[15px] font-medium leading-snug [overflow-wrap:anywhere]">
                        {dom.name}
                      </span>
                      <button
                        type="button"
                        role="switch"
                        aria-checked={row.enabled}
                        aria-labelledby={nameId}
                        onClick={() => patch(dom.id, { enabled: !row.enabled })}
                        className="relative inline-flex h-11 w-[72px] shrink-0 items-center justify-center rounded-full"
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
                    <div className="mt-1 flex items-center justify-between gap-3">
                      <label htmlFor={numId} className={`min-w-0 text-sm ${row.enabled ? "" : "text-muted"}`}>
                        New lessons per day
                      </label>
                      <input
                        id={numId}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={DOMAIN_LESSONS_MAX}
                        step={1}
                        value={row.lessonsPerDay}
                        disabled={!row.enabled}
                        aria-invalid={error !== null}
                        aria-describedby={`${numId}-help`}
                        onChange={(e) => patch(dom.id, { lessonsPerDay: e.target.value })}
                        className="field min-h-11 w-24 shrink-0 px-3 text-right font-display text-lg font-bold tabular-nums disabled:opacity-50"
                      />
                    </div>
                    <p id={`${numId}-help`} className={`mt-1 text-xs ${error ? "text-danger" : "text-muted"}`}>
                      {error ?? `0 = review only (default ${dom.defaultLessonsPerDay})`}
                    </p>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <button type="submit" disabled={!parsed || !dirty || saving} className="btn-primary relative mt-5 w-full">
        {saving ? "Saving…" : "Save"}
      </button>
    </form>
  );
}
