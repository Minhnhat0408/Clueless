import { env } from "cloudflare:test";

/**
 * Joins users to every seed course that takes members (not owner-only), as they would from the catalog: a user who
 * has joined nothing has nothing to study. A user given by email is created first; the app finds that row at their
 * first request.
 */
export async function joinSeedCourses(...users: (number | string)[]): Promise<void> {
  for (const user of users) {
    if (typeof user === "string") {
      await env.DB.prepare("INSERT OR IGNORE INTO users (email, created_at) VALUES (?, '2026-12-01T00:00:00.000Z')").bind(user).run();
    }
    await env.DB.prepare(
      `INSERT INTO user_domains (user_id, domain_id, joined)
       SELECT u.id, d.id, 1 FROM users u JOIN domains d ON d.author_id IS NULL AND d.owner_only = 0
       WHERE ${typeof user === "string" ? "u.email" : "u.id"} = ?
       ON CONFLICT (user_id, domain_id) DO UPDATE SET joined = 1`,
    )
      .bind(user)
      .run();
  }
}
