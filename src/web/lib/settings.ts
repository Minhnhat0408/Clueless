/**
 * Pure helpers for the Settings form (no DOM, no React): the node test project imports them.
 * Limits mirror the server's PUT /api/settings schema (integers, 0..max).
 */
import type { DomainSetting, DomainSettingInput, Settings } from "../../core/types";

export interface SettingField {
  key: keyof Settings;
  label: string;
  help: string;
  max: number;
}

export const SETTING_FIELDS: readonly SettingField[] = [
  { key: "newCardsPerDay", label: "New cards per day", help: "How many new cards enter review each day.", max: 100 },
  { key: "maxReviewsPerDay", label: "Max reviews per day", help: "Due cards beyond this wait until tomorrow.", max: 1000 },
  { key: "testSize", label: "Test questions per day", help: "0 = no test.", max: 50 },
  {
    key: "backlogPause",
    label: "Pause new lessons when due cards exceed",
    help: "With more due cards than this, no new lesson starts.",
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
  if (!/^\d+$/.test(t)) return "Enter a whole number ≥ 0";
  const n = Number(t);
  if (n > max) return `Max ${max}`;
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

// ---------------------------------------------------------------------------
// "What to study": per-domain on/off and new lessons per day (PUT /api/settings/domains, integers 0..10).

export const DOMAIN_LESSONS_MAX = 10;

export interface DomainDraft {
  enabled: boolean;
  /** Raw input text. */
  lessonsPerDay: string;
}
export type DomainsDraft = Record<string, DomainDraft>;

export function toDomainsDraft(domains: readonly DomainSetting[]): DomainsDraft {
  return Object.fromEntries(domains.map((d) => [d.id, { enabled: d.enabled, lessonsPerDay: String(d.lessonsPerDay) }]));
}

/**
 * The domains to PUT (in draft order), or null while an enabled row's number is invalid. A disabled row's
 * input is locked, so invalid text left in it must not block Save: it sends its saved number instead.
 */
export function parseDomainsDraft(draft: DomainsDraft, saved: readonly DomainSetting[]): DomainSettingInput[] | null {
  const savedBy = new Map(saved.map((s) => [s.id, s.lessonsPerDay]));
  const out: DomainSettingInput[] = [];
  for (const [id, d] of Object.entries(draft)) {
    if (fieldError(d.lessonsPerDay, DOMAIN_LESSONS_MAX) === null) {
      out.push({ id, enabled: d.enabled, lessonsPerDay: Number(d.lessonsPerDay.trim()) });
    } else if (!d.enabled && savedBy.has(id)) {
      out.push({ id, enabled: false, lessonsPerDay: savedBy.get(id)! });
    } else {
      return null;
    }
  }
  return out;
}

/** True when the draft differs from what is saved (an unparseable number counts as a change). */
export function domainsDirty(draft: DomainsDraft, saved: readonly DomainSetting[]): boolean {
  return saved.some((s) => {
    const d = draft[s.id];
    return !d || d.enabled !== s.enabled || d.lessonsPerDay.trim() !== String(s.lessonsPerDay);
  });
}

/** Domains grouped by track, in the order given (the API already sorts by track then domain). */
export function groupByTrack(domains: readonly DomainSetting[]): { trackId: string; trackName: string; domains: DomainSetting[] }[] {
  const out: { trackId: string; trackName: string; domains: DomainSetting[] }[] = [];
  for (const d of domains) {
    let g = out.find((x) => x.trackId === d.trackId);
    if (!g) out.push((g = { trackId: d.trackId, trackName: d.trackName, domains: [] }));
    g.domains.push(d);
  }
  return out;
}
