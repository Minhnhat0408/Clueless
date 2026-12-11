/**
 * Worker bindings. Where each value lives in production (deploy reads the BUILT config
 * dist/clueless/wrangler.json, generated from wrangler.jsonc by `npm run build`):
 *   - wrangler.jsonc "vars" (plain text, re-applied on every deploy): ACCESS_TEAM, VAPID_PUBLIC_KEY.
 *     They ship as the placeholder "<set-at-deploy>", which counts as unset (see `isConfigured`).
 *   - secrets (`npx wrangler secret put <NAME>`, survive deploys): ACCESS_AUD, VAPID_PRIVATE_KEY, VAPID_SUBJECT.
 *   - local only (.dev.vars): DEV_BYPASS_AUTH, DEV_USER_EMAIL.
 * Never set vars in the dashboard: the next deploy replaces them with the built config's "vars".
 */
export type Env = {
  DB: D1Database;
  /** Weekly progress backups (`backups/<studyDay>/<table>.json` + `backups/latest.json`, newest 8 days kept). */
  BACKUP: R2Bucket;
  /** Access application AUD tag. Secret. */
  ACCESS_AUD?: string;
  /** Zero Trust team name (`https://<team>.cloudflareaccess.com`). wrangler.jsonc var. */
  ACCESS_TEAM?: string;
  /** "1" skips Access (local dev only); ignored whenever ACCESS_AUD or ACCESS_TEAM is configured. */
  DEV_BYPASS_AUTH?: string;
  DEV_USER_EMAIL?: string;
  /** Web Push VAPID public key (base64url raw P-256 point). wrangler.jsonc var. */
  VAPID_PUBLIC_KEY?: string;
  /** VAPID private scalar `d` (base64url). Secret. */
  VAPID_PRIVATE_KEY?: string;
  /** VAPID contact, e.g. `mailto:me@example.com`. Secret (keeps the address out of git). */
  VAPID_SUBJECT?: string;
};

/** Hono generic for the whole app: bindings plus what the auth middleware sets. */
export type AppEnv = {
  Bindings: Env;
  Variables: { userId: number; email: string };
};

/**
 * True when a config value is really set: non-blank and not a wrangler.jsonc placeholder such as
 * "<set-at-deploy>". Config left at its placeholder must fail closed, exactly like a missing value.
 */
export function isConfigured(value: string | undefined): value is string {
  const v = value?.trim();
  return Boolean(v) && !v!.startsWith("<");
}
