import { sql, type SQL } from "drizzle-orm";
import { topics } from "../db/schema";

/**
 * SQL predicate: the user has not disabled topics.domain_id (no user_domains row with enabled = 0).
 * The query must have `topics` in scope. No row = enabled (content default).
 */
export function domainEnabled(userId: number): SQL {
  return sql`NOT EXISTS (SELECT 1 FROM user_domains ud WHERE ud.user_id = ${userId} AND ud.domain_id = ${topics.domainId} AND ud.enabled = 0)`;
}
