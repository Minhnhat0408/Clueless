export type Env = {
  DB: D1Database;
  /** Weekly progress backups (`backups/<studyDay>.json`, newest 8 kept). */
  BACKUP: R2Bucket;
  ACCESS_AUD?: string;
  ACCESS_TEAM?: string;
  DEV_BYPASS_AUTH?: string;
  DEV_USER_EMAIL?: string;
  /** Web Push VAPID key pair (base64url: raw P-256 public point / private scalar `d`). Private key is a secret. */
  VAPID_PUBLIC_KEY?: string;
  VAPID_PRIVATE_KEY?: string;
  /** VAPID contact, e.g. `mailto:me@example.com`. */
  VAPID_SUBJECT?: string;
};

/** Hono generic for the whole app: bindings plus what the auth middleware sets. */
export type AppEnv = {
  Bindings: Env;
  Variables: { userId: number; email: string };
};
