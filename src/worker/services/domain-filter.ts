import { sql, type SQL } from "drizzle-orm";
import { topics } from "../db/schema";

/**
 * SQL: the VISIBILITY RULE on a `domains` row named `d` (the table or an alias of it). The user studies and sees a
 * domain that is not taken down and is one of: their own, not removed; a seed one (author_id NULL: the app owner's
 * work, owner-only or not) and they are the app owner (users.is_owner = 1); someone else's or a seed one, not
 * owner-only, that they joined. Being public or shared by link gives no access here (only services/catalog.ts
 * previews those). Every lookup is by primary key.
 */
function visibleRow(d: "domains" | "vd", userId: number): SQL {
  const c = (column: string): SQL => sql.raw(`${d}.${column}`);
  return sql`(${c("taken_down_at")} IS NULL AND (
    (${c("author_id")} = ${userId} AND ${c("removed_at")} IS NULL)
    OR (${c("author_id")} IS NULL AND EXISTS (SELECT 1 FROM users ou WHERE ou.id = ${userId} AND ou.is_owner = 1))
    OR (${c("owner_only")} = 0 AND ${c("author_id")} IS NOT ${userId}
      AND EXISTS (SELECT 1 FROM user_domains uj WHERE uj.user_id = ${userId} AND uj.domain_id = ${c("id")} AND uj.joined = 1))
  ))`;
}

/** SQL predicate: the user may see `domains`. The query must have `domains` in scope. */
export function domainRowVisible(userId: number): SQL {
  return visibleRow("domains", userId);
}

/**
 * SQL predicate: the user may see topics.domain_id. The query must have `topics` in scope. Every query that serves a
 * topic, card or question to a user goes through this (directly or via domainEnabled), so another user can never read
 * content that is not theirs to study. The subquery does not refer to the outer row: SQLite builds the set of ids once
 * per statement instead of once per topic or card.
 */
export function domainVisible(userId: number): SQL {
  return sql`${topics.domainId} IN (SELECT vd.id FROM domains vd WHERE ${visibleRow("vd", userId)})`;
}

/**
 * SQL predicate: topics.domain_id is visible to the user and they have not switched it off (user_domains.enabled = 0).
 * The query must have `topics` in scope. No row = on (own courses, and seed domains for the app owner, need none).
 */
export function domainEnabled(userId: number): SQL {
  return sql`${topics.domainId} IN (SELECT vd.id FROM domains vd WHERE ${visibleRow("vd", userId)}
    AND NOT EXISTS (SELECT 1 FROM user_domains ud WHERE ud.user_id = ${userId} AND ud.domain_id = vd.id AND ud.enabled = 0))`;
}
