// The signed-in user's own profile, and the rules for text that other users will read.
import { COURSE_INFO_LIMITS } from "../../core/catalog";
import { hasGlossMarkup } from "../../core/gloss";
import type { Me } from "../../core/types";
import { badRequest, conflict } from "./errors";
import { fold } from "./library";

/**
 * Invisible or layout-changing characters: C0/C1 controls, format characters (bidi overrides and marks,
 * zero-width characters, BOM), line and paragraph separators, and the Hangul fillers that render as nothing.
 */
const UNSAFE = /[\p{Cc}\p{Cf}\u2028\u2029\u115F\u1160\u3164\uFFA0]/u;

/** Trimmed one-line plain text of at most `max` characters. */
export function cleanLine(what: string, value: string, max: number, { required = false } = {}): string {
  const clean = value.trim();
  if (required && clean === "") throw badRequest(`${what} is required`);
  if (clean.length > max) throw badRequest(`${what} must be at most ${max} characters`);
  if (UNSAFE.test(clean)) throw badRequest(`${what} must not contain line breaks, control or invisible characters`);
  if (hasGlossMarkup(clean)) throw badRequest(`${what} must be plain text, without {word|reading|meaning} glosses`);
  return clean;
}

/** The same for multi-line plain text: line breaks are kept (as \n), everything else in UNSAFE is refused. */
export function cleanText(what: string, value: string, max: number, { required = false } = {}): string {
  const clean = value.replace(/\r\n?/g, "\n").trim();
  if (required && clean === "") throw badRequest(`${what} is required`);
  if (clean.length > max) throw badRequest(`${what} must be at most ${max} characters`);
  if (clean.split("\n").some((line) => UNSAFE.test(line))) {
    throw badRequest(`${what} must not contain control or invisible characters (line breaks are fine)`);
  }
  if (hasGlossMarkup(clean)) throw badRequest(`${what} must be plain text, without {word|reading|meaning} glosses`);
  return clean;
}

export async function isAppOwner(db: D1Database, userId: number): Promise<boolean> {
  return (await db.prepare("SELECT 1 FROM users WHERE id = ?1 AND is_owner = 1").bind(userId).first()) !== null;
}

export async function getMe(db: D1Database, userId: number, email: string): Promise<Me> {
  const row = await db
    .prepare("SELECT display_name AS displayName, is_owner AS isOwner FROM users WHERE id = ?1")
    .bind(userId)
    .first<{ displayName: string | null; isOwner: number }>();
  return { userId, email, displayName: row?.displayName ?? null, isOwner: row?.isOwner === 1 };
}

/** What two display names are compared by: compatibility forms (full-width letters) and case do not tell them apart. */
const nameKey = (name: string) => fold(name.normalize("NFKC"));

/** Every other user's display name, in one string: the compare-and-set value of setDisplayName. */
const OTHER_NAMES = `SELECT COALESCE(group_concat(display_name, char(10) ORDER BY id), '') FROM users
  WHERE id <> ?1 AND display_name IS NOT NULL`;

export async function setDisplayName(db: D1Database, userId: number, raw: string): Promise<void> {
  const name = cleanLine("display name", raw.normalize("NFC"), COURSE_INFO_LIMITS.displayName, { required: true }).replace(/\s+/g, " ");
  const key = nameKey(name);
  if (key.includes("@")) throw badRequest('display name must not contain "@"');
  if (key === "clueless") throw badRequest("that display name is reserved");

  // SQLite folds ASCII only, so names are compared here; the UPDATE then only runs if nobody changed theirs meanwhile.
  for (let attempt = 0; attempt < 3; attempt++) {
    const others = (await db.prepare(`SELECT (${OTHER_NAMES}) AS names`).bind(userId).first<{ names: string }>())!.names;
    if (others.split("\n").some((o) => o !== "" && nameKey(o) === key)) throw badRequest("that display name is taken");
    const res = await db
      .prepare(`UPDATE users SET display_name = ?2 WHERE id = ?1 AND (${OTHER_NAMES}) = ?3`)
      .bind(userId, name, others)
      .run();
    if (res.meta.changes > 0) return;
  }
  throw conflict("display names are changing right now: try again");
}
