# Clueless

A personal daily-study PWA: FSRS card reviews, a daily test, new lessons, Web Push reminders and a
weakness report. Cloudflare Worker (Hono) + D1, React SPA, content compiled from `content/` (markdown +
YAML, authored with the `clueless-content` Claude skill). Sign-in is Cloudflare Access in front of everything.

## Prerequisites

- Node ≥ 24, `npm ci`.
- A Cloudflare account, `npx wrangler login`.
- **Plan.** Everything is sized for **Workers Free**: 10 ms CPU, 50 subrequests (each D1 query/batch
  and push `fetch` counts) and 128 MB per invocation, 100k requests/day. The reminder cron costs 1 D1 call plus
  ~4 per subscribed user. That is plenty for a couple of users.
  Switch to Workers Paid ($5/month, far higher CPU/subrequest limits) if `npx wrangler tail` shows
  "Exceeded CPU" / "Too many subrequests" on a cron run. D1 Time Travel keeps 7 days on Free, 30 on Paid.

## First-time deploy

Run in this order (the API fails closed with `500 auth_config` / `push_config` until its config is set):

1. **D1.** `npx wrangler d1 create clueless` and paste the printed `database_id` into `wrangler.jsonc`.
2. **Vars** in `wrangler.jsonc` → `"vars"` (replace the `<set-at-deploy>` placeholders):
   - `ACCESS_TEAM`: your Zero Trust team name (Zero Trust → Settings: `https://<team>.cloudflareaccess.com`).
   - `VAPID_PUBLIC_KEY`: generate a VAPID pair with the command in `.dev.vars.example`; keep the private half
     for step 6.

   Never edit vars in the dashboard: every deploy replaces them with the built config's `"vars"`.
3. **Build:** `npm run build`. Deploy reads the BUILT config (`dist/clueless/wrangler.json`), so always
   rebuild after editing `wrangler.jsonc` (`npm run deploy` does it for you). `wrangler d1|secret`
   commands read the root `wrangler.jsonc`.
4. **Schema:** `npm run db:migrate:remote`.
5. **Content:** `npm run content:build && npm run seed:remote`.
6. **Secrets** (they survive deploys; before the first deploy wrangler asks whether to create the Worker
   to hold them: answer yes):
   - `npx wrangler secret put VAPID_PRIVATE_KEY` (the private half from step 2)
   - `npx wrangler secret put VAPID_SUBJECT` (a `mailto:` URL, e.g. `mailto:you@example.com`)
   - `npx wrangler secret put ACCESS_AUD`: the Access application's AUD tag. It only exists once the Access
     application is created (step 8), so put it right after step 8. Secrets apply without a redeploy.
7. **Deploy:** `npm run deploy` (content build + build + `wrangler deploy`). It does not seed: run
   `npm run seed:remote` yourself when content changed. Preview URLs are off (`preview_urls: false`).
8. **Cloudflare Access** (Zero Trust → Access → Applications → Add → Self-hosted, or Worker → Settings →
   Domains & Routes → workers.dev → enable Cloudflare Access, then edit that application):
   - Domain: the Worker's `clueless.<your-subdomain>.workers.dev` hostname (the whole host, all paths).
   - Policy: Allow, include → Emails → the learners' addresses only.
   - Session duration: 1 month.
   - Cookie settings: SameSite = Lax (the installed PWA and notification taps open top-level navigations).
   - Copy the application's AUD tag → `npx wrangler secret put ACCESS_AUD` (step 6).
9. **Lessons over MCP** (`/mcp`, lets a user's own AI write drafts for them): in the same Access application →
   Advanced settings → turn on **Managed OAuth**. Allowed redirect URIs: `https://claude.ai/api/mcp/auth_callback`;
   allow localhost and loopback clients (Claude Code). Access then does the sign-in and the Worker still checks the
   usual `Cf-Access-Jwt-Assertion`. The Worker itself implements no OAuth.

### Verify

- `curl -sI https://clueless.<sub>.workers.dev/` → `302` to `<team>.cloudflareaccess.com` (Access is in front).
- In a browser: sign in → the Today page loads; `/api/me` shows your email and user id.
- `npx wrangler deploy --dry-run` lists the D1 binding and the vars; the Worker's settings in the dashboard
  list the two cron triggers: `0 0 * * mon-fri`, `0 12 * * mon-fri` (UTC).
- Settings → "Bật nhắc học" subscribes this device (on iPhone: Add to Home Screen first, open from there).
  The next weekday 09:00 JST brings the summary; `npx wrangler tail` shows the cron log line
  (`push morning <day>: users=… sent=…`).

## Day-2 operations

- **Content batch:** ask Claude (e.g. "soạn đợt tiếp"); the `clueless-content` skill writes, validates and
  shows the batch, then after your OK commits and runs `npm run content:build && npm run seed:remote`.
  New or changed images under `content/*/assets/` also need `npm run deploy`.
- **Add a person:** Zero Trust → Access controls → Policies → `clueless-learners` → Include → Emails → add their
  address. They need no Cloudflare account: they sign in with that email and a one-time code, and their app user is
  created on the first visit. To remove someone, delete the address and revoke their Access session.
- **User-written lessons** have `author_id` set in D1 and are private to that user. The seed never touches them, but
  only with a `seed.sql` built after migration 0007: always run a fresh `npm run content:build` before seeding.
- **Code or `wrangler.jsonc` changes:** `npm run deploy`. Run `npm run db:migrate:remote` first when a
  change adds a migration.
- **Weakness report:** `npm run report -- --remote` (production) or `npm run report -- --local` (dev DB)
  → `reports/latest.md` (gitignored).
- **Logs:** `npx wrangler tail`.
- **Restore progress:** there is no separate backup; D1 Time Travel restores the whole DB to any minute
  of the last 7 days (Free): `npx wrangler d1 time-travel info clueless`, then
  `npx wrangler d1 time-travel restore clueless --timestamp=<ISO-8601>`.
- **VAPID keys:** rotating the pair invalidates every browser subscription (users re-enable reminders).

## Local development

```
npm ci
cp .dev.vars.example .dev.vars      # DEV_BYPASS_AUTH=1 + blank ACCESS_TEAM/ACCESS_AUD: no Access locally
npm run db:migrate:local
npm run content:build && npm run seed:local
npm run dev                         # open the URL vite prints
```

`.dev.vars` overrides `wrangler.jsonc` vars locally. Keep its blank `ACCESS_TEAM=` / `ACCESS_AUD=` lines even after
you put the real team in `wrangler.jsonc`: the bypass is ignored whenever either holds a real value, so without
the blank override `npm run dev` would answer every `/api` call with `500 auth_config`. The bypass never applies
to the deployed Worker, which has no `.dev.vars`.

Checks: `npm test` (vitest: `core` in node, `worker` in workerd), `npm run typecheck`, `npm run build`
(its `postbuild` step fails if a precached chunk statically imports `assets/lazy/`).
Web Push locally needs a VAPID pair in `.dev.vars`.
