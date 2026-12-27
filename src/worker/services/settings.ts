import { drizzle } from "drizzle-orm/d1";
import { and, asc, eq, sql } from "drizzle-orm";
import { resolveDomainPrefs } from "../../core/domain-prefs";
import { DEFAULT_SETTINGS, type DomainSetting, type DomainSettingInput, type Settings } from "../../core/types";
import { domains, settings, tracks, userDomains } from "../db/schema";
import { domainRowVisible } from "./domain-filter";
import { badRequest } from "./errors";

const KEYS = Object.keys(DEFAULT_SETTINGS) as (keyof Settings)[];

function isKey(k: string): k is keyof Settings {
  return (KEYS as string[]).includes(k);
}

type Db = ReturnType<typeof drizzle>;

/** The user's settings rows (unexecuted query: await it, or put it in a batch). */
export function settingsQuery(orm: Db, userId: number) {
  return orm.select({ key: settings.key, valueJson: settings.valueJson }).from(settings).where(eq(settings.userId, userId));
}

/** Rows → settings; missing or unreadable values fall back to the defaults. */
export function settingsFromRows(rows: { key: string; valueJson: string }[]): Settings {
  const out: Settings = { ...DEFAULT_SETTINGS };
  for (const { key, valueJson } of rows) {
    if (!isKey(key)) continue;
    try {
      const v: unknown = JSON.parse(valueJson);
      if (Number.isSafeInteger(v) && (v as number) >= 0) out[key] = v as number;
    } catch {
      // keep the default
    }
  }
  return out;
}

/** One row per (user, key); missing or unreadable values fall back to the defaults. */
export async function getSettings(db: D1Database, userId: number): Promise<Settings> {
  return settingsFromRows(await settingsQuery(drizzle(db), userId));
}

/** Upserts the given keys (already validated by the route) and returns the merged settings. */
export async function updateSettings(db: D1Database, userId: number, patch: Partial<Settings>): Promise<Settings> {
  const orm = drizzle(db);
  const stmts = Object.entries(patch)
    .filter((e): e is [keyof Settings, number] => isKey(e[0]) && typeof e[1] === "number")
    .map(([key, value]) =>
      orm
        .insert(settings)
        .values({ userId, key, valueJson: JSON.stringify(value) })
        .onConflictDoUpdate({ target: [settings.userId, settings.key], set: { valueJson: JSON.stringify(value) } }),
    );
  const [first, ...rest] = stmts;
  if (first) await orm.batch([first, ...rest]);
  return getSettings(db, userId);
}

/** Live domains of live tracks (track order, then domain order) with this user's resolved on/off and lessons/day. */
export async function getDomainSettings(db: D1Database, userId: number): Promise<{ domains: DomainSetting[] }> {
  const orm = drizzle(db);
  const [domainRows, userRows] = await orm.batch([
    orm
      .select({
        id: domains.id,
        name: domains.name,
        trackId: domains.trackId,
        // Aliased: D1 batch rows are keyed by column name, so tracks.name would collide with domains.name.
        trackName: sql<string>`${tracks.name}`.as("track_name"),
        lessonsPerDay: domains.lessonsPerDay,
        // Aliased: a bare expression has no column name for D1 to key it by.
        appOwner: sql<number>`EXISTS (SELECT 1 FROM users ou WHERE ou.id = ${userId} AND ou.is_owner = 1)`.as("app_owner"),
        authorId: domains.authorId,
        slug: domains.shareSlug,
      })
      .from(domains)
      .innerJoin(tracks, and(eq(tracks.id, domains.trackId), eq(tracks.retired, 0)))
      // A domain the user may not see (domain-filter) is not listed, and updating it is a 400 "unknown domain".
      .where(and(eq(domains.retired, 0), domainRowVisible(userId)))
      .orderBy(asc(tracks.orderIndex), asc(tracks.id), asc(domains.orderIndex), asc(domains.id)),
    orm
      .select({ domainId: userDomains.domainId, enabled: userDomains.enabled, lessonsPerDay: userDomains.lessonsPerDay })
      .from(userDomains)
      .where(eq(userDomains.userId, userId)),
  ]);
  const prefs = resolveDomainPrefs(domainRows, userRows);
  return {
    domains: domainRows.map((d) => {
      const pref = prefs.get(d.id)!;
      return {
        id: d.id,
        name: d.name,
        trackId: d.trackId,
        trackName: d.trackName,
        enabled: pref.enabled,
        lessonsPerDay: pref.lessonsPerDay,
        defaultLessonsPerDay: d.lessonsPerDay,
        // Own courses, and seed domains for the app owner, are theirs; anything else is listed because it was joined
        // (domain-filter), so there is a membership to leave.
        canLeave: d.authorId !== userId && !(d.authorId === null && d.appOwner === 1),
        slug: d.slug,
      };
    }),
  };
}

/**
 * Upserts one user_domains row per given domain in one batch (lessons_per_day is NULL when the number equals the
 * domain's current default, so the default stays live). An unknown or retired id is a 400 and nothing is written. Never
 * changes `joined`: only services/catalog.ts joins and leaves. Returns the GET shape.
 */
export async function updateDomainSettings(
  db: D1Database,
  userId: number,
  input: DomainSettingInput[],
): Promise<{ domains: DomainSetting[] }> {
  const orm = drizzle(db);
  const defaults = new Map((await getDomainSettings(db, userId)).domains.map((d) => [d.id, d.defaultLessonsPerDay]));
  const unknown = input.find((d) => !defaults.has(d.id));
  if (unknown) throw badRequest(`unknown domain: ${unknown.id}`);
  const [first, ...rest] = input.map((d) => {
    // A number equal to the content default is stored as NULL ("follow the default"), so a later change of the
    // default in domains.yaml still reaches this user. Only a real override is stored.
    const override = d.lessonsPerDay === defaults.get(d.id) ? null : d.lessonsPerDay;
    return orm
      .insert(userDomains)
      .values({ userId, domainId: d.id, enabled: d.enabled ? 1 : 0, lessonsPerDay: override })
      .onConflictDoUpdate({
        target: [userDomains.userId, userDomains.domainId],
        set: { enabled: d.enabled ? 1 : 0, lessonsPerDay: override },
      });
  });
  if (first) await orm.batch([first, ...rest]);
  return getDomainSettings(db, userId);
}
