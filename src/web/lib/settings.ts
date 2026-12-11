/**
 * Pure helpers for the Settings form (no DOM, no React): the node test project imports them.
 * Limits mirror the server's PUT /api/settings schema (integers, 0..max).
 */
import type { Settings } from "../../core/types";

export interface SettingField {
  key: keyof Settings;
  label: string;
  help: string;
  max: number;
}

export const SETTING_FIELDS: readonly SettingField[] = [
  { key: "newCardsPerDay", label: "Thẻ mới mỗi ngày", help: "Số thẻ mới đưa vào ôn mỗi ngày.", max: 100 },
  { key: "maxReviewsPerDay", label: "Thẻ ôn tối đa mỗi ngày", help: "Quá số này, thẻ đến hạn để sang mai.", max: 1000 },
  { key: "testSize", label: "Số câu test mỗi ngày", help: "0 = không test.", max: 50 },
  {
    key: "backlogPause",
    label: "Tạm dừng bài mới khi thẻ đến hạn vượt",
    help: "Còn nhiều thẻ đến hạn hơn số này thì chưa học bài mới.",
    max: 5000,
  },
];

export type SettingsDraft = Record<keyof Settings, string>;

export function toDraft(s: Settings): SettingsDraft {
  return {
    newCardsPerDay: String(s.newCardsPerDay),
    maxReviewsPerDay: String(s.maxReviewsPerDay),
    testSize: String(s.testSize),
    backlogPause: String(s.backlogPause),
  };
}

/** Error text for one field's raw input, or null when valid. */
export function fieldError(raw: string, max: number): string | null {
  const t = raw.trim();
  if (!/^\d+$/.test(t)) return "Nhập số nguyên ≥ 0";
  const n = Number(t);
  if (n > max) return `Tối đa ${max}`;
  return null;
}

/** The settings to PUT, or null while any field is invalid. */
export function parseDraft(draft: SettingsDraft): Settings | null {
  const out = {} as Settings;
  for (const f of SETTING_FIELDS) {
    if (fieldError(draft[f.key], f.max) !== null) return null;
    out[f.key] = Number(draft[f.key].trim());
  }
  return out;
}
