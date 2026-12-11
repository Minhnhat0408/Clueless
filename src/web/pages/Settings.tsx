import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import type { Me, Settings as SettingsData } from "../../core/types";
import { api } from "../api";
import { PushToggle } from "../components/PushToggle";
import { notifyError } from "../errors";
import { fieldError, parseDraft, SETTING_FIELDS, toDraft, type SettingsDraft } from "../lib/settings";
import { useApiQuery } from "../useApi";

export function Settings() {
  const settings = useApiQuery<SettingsData>("/api/settings");
  const me = useApiQuery<Me>("/api/me");

  return (
    <section className="flex flex-col gap-5">
      <h1 className="text-[28px] font-semibold leading-tight tracking-tight">Cài đặt</h1>

      {settings.data ? (
        // key: a reload after saving resets the draft to the stored values
        <SettingsForm key={JSON.stringify(settings.data)} initial={settings.data} />
      ) : settings.loading ? (
        <div className="h-80 animate-pulse rounded-2xl border border-line bg-surface" aria-busy="true" aria-label="Đang tải" />
      ) : (
        <div className="rounded-2xl border border-line bg-surface px-4 py-6 text-center">
          <p className="text-sm text-muted">Không tải được cài đặt.</p>
          <button
            type="button"
            onClick={() => void settings.reload()}
            className="mt-3 min-h-11 rounded-xl bg-accent px-5 text-sm font-semibold text-accent-ink"
          >
            Thử lại
          </button>
        </div>
      )}

      <PushToggle />

      <div className="px-1 text-sm text-muted">
        <p>
          Đăng nhập: <span className="break-all font-medium text-ink">{me.data?.email ?? "…"}</span>
        </p>
        <p className="mt-1 text-xs">Clueless{import.meta.env.DEV ? " · dev" : ""}</p>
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
      toast.success("Đã lưu cài đặt");
    } catch (err) {
      notifyError(err);
    } finally {
      setSaving(false);
    }
  }

  return (
    <form onSubmit={(e) => void onSubmit(e)} className="rounded-2xl border border-line bg-surface px-4 py-4" noValidate>
      <h2 className="text-base font-semibold">Giới hạn mỗi ngày</h2>
      <div className="mt-3 flex flex-col gap-4">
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
                  className={`min-h-11 w-24 shrink-0 rounded-xl border bg-bg px-3 text-right text-base tabular-nums outline-none focus:border-accent ${
                    error ? "border-danger" : "border-line"
                  }`}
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
        className="mt-5 min-h-11 w-full rounded-xl bg-accent px-4 text-sm font-semibold text-accent-ink active:opacity-80 disabled:opacity-50"
      >
        {saving ? "Đang lưu…" : "Lưu"}
      </button>
    </form>
  );
}
