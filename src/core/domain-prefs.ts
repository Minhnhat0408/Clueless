import type { DomainPref } from "./types";

/**
 * Resolves each domain's pref: the content default unless a user_domains row overrides it.
 * Rows for unknown domains are ignored; a null, negative or non-integer lessonsPerDay keeps the default. Never throws.
 */
export function resolveDomainPrefs(
  domains: { id: string; lessonsPerDay: number }[],
  rows: { domainId: string; enabled: number; lessonsPerDay: number | null }[],
): Map<string, DomainPref> {
  const byDomain = new Map(rows.map((r) => [r.domainId, r]));
  const out = new Map<string, DomainPref>();
  for (const d of domains) {
    const row = byDomain.get(d.id);
    const override = row?.lessonsPerDay;
    const valid = typeof override === "number" && Number.isInteger(override) && override >= 0;
    out.set(d.id, { enabled: row ? row.enabled !== 0 : true, lessonsPerDay: valid ? override : d.lessonsPerDay });
  }
  return out;
}
