import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Settings } from "../../core/types";
import { api } from "../api";
import { LoadError, Skeletons } from "../components/CourseBits";
import { SettingsPage } from "../components/SettingsPage";
import { useUnsavedGuard } from "../components/useUnsavedGuard";
import { notifyError } from "../errors";
import { fieldError, parseDraft, SETTING_FIELDS, toDraft, type SettingsDraft } from "../lib/settings";
import { useApiQuery } from "../useApi";

export function SettingsLimits() {
  const settings = useApiQuery<Settings>("/api/settings");
  return (
    <SettingsPage title="Daily limits">
      {settings.data ? (
        <LimitsForm initial={settings.data} />
      ) : settings.loading ? (
        <Skeletons rows={4} className="h-16" />
      ) : (
        <LoadError text="Couldn't load your settings." onRetry={settings.reload} />
      )}
    </SettingsPage>
  );
}

function LimitsForm({ initial }: { initial: Settings }) {
  const [saved, setSaved] = useState(initial);
  const [draft, setDraft] = useState<SettingsDraft>(() => toDraft(initial));
  const [saving, setSaving] = useState(false);
  const parsed = parseDraft(draft);
  const dirty = parsed === null || SETTING_FIELDS.some((f) => parsed[f.key] !== saved[f.key]);

  const guard = useUnsavedGuard(dirty, "Your daily limits are not saved yet.");

  async function onSubmit(e: FormEvent) {
    e.preventDefault();
    if (!parsed || saving) return;
    setSaving(true);
    try {
      const next = await api<Settings>("/api/settings", { method: "PUT", json: parsed });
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
      <div className="relative flex flex-col gap-4">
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
      {dirty && (
        <button type="submit" disabled={!parsed || saving} className="btn-primary relative mt-5 w-full">
          {saving ? "Saving…" : "Save"}
        </button>
      )}
      {guard}
    </form>
  );
}
