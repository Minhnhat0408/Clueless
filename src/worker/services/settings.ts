import { drizzle } from "drizzle-orm/d1";
import { eq } from "drizzle-orm";
import { DEFAULT_SETTINGS, type Settings } from "../../core/types";
import { settings } from "../db/schema";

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
