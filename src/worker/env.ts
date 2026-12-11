export type Env = {
  DB: D1Database;
  ACCESS_AUD?: string;
  ACCESS_TEAM?: string;
  DEV_BYPASS_AUTH?: string;
  DEV_USER_EMAIL?: string;
};

/** Hono generic for the whole app: bindings plus what the auth middleware sets. */
export type AppEnv = {
  Bindings: Env;
  Variables: { userId: number; email: string };
};
