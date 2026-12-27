import { sql, type SQL } from "drizzle-orm";
import { domains, topics } from "../db/schema";

/** SQL: the user is the app owner (users.is_owner = 1); only the owner sees owner-only domains. */
const isOwner = (userId: number): SQL => sql`EXISTS (SELECT 1 FROM users ou WHERE ou.id = ${userId} AND ou.is_owner = 1)`;

/**
 * SQL predicate: the user may see `domains`: it is not owner-only (or the user is the owner), AND it is seed
 * content or the user's own course (the app owner does not see other people's). The query must have `domains` in scope.
 */
export function domainRowVisible(userId: number): SQL {
  return sql`((${domains.ownerOnly} = 0 OR ${isOwner(userId)}) AND (${domains.authorId} IS NULL OR ${domains.authorId} = ${userId}))`;
}

/**
 * SQL predicate: the user may see topics.domain_id (same rule as domainRowVisible). The query must have `topics`
 * in scope. Every query that serves a topic, card or question to a user goes through this (directly or via
 * domainEnabled), so another user can never read owner-only or authored content.
 */
export function domainVisible(userId: number): SQL {
  return sql`((NOT EXISTS (SELECT 1 FROM domains vd WHERE vd.id = ${topics.domainId} AND vd.owner_only = 1) OR ${isOwner(userId)}) AND NOT EXISTS (SELECT 1 FROM domains ad WHERE ad.id = ${topics.domainId} AND ad.author_id IS NOT NULL AND ad.author_id <> ${userId}))`;
}

/**
 * SQL predicate: topics.domain_id is visible to the user and the user has not disabled it (no user_domains row
 * with enabled = 0). The query must have `topics` in scope. No row = enabled (content default).
 */
export function domainEnabled(userId: number): SQL {
  return sql`(${domainVisible(userId)} AND NOT EXISTS (SELECT 1 FROM user_domains ud WHERE ud.user_id = ${userId} AND ud.domain_id = ${topics.domainId} AND ud.enabled = 0))`;
}
