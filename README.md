# Clueless

A personal daily-study PWA: FSRS card reviews, a daily test, new lessons, Web Push reminders and a weekly
progress backup. Cloudflare Worker (Hono) + D1 + R2, React SPA, content compiled from `content/` (markdown +
YAML, authored with the `clueless-content` Claude skill). Sign-in is Cloudflare Access in front of everything.

## Prerequisites

- Node ≥ 24, `npm ci`.
- A Cloudflare account, `npx wrangler login`.
- **Plan.** Everything is sized for **Workers Free**: 10 ms CPU, 50 subrequests (each D1 query/batch, R2 call
  and push `fetch` counts) and 128 MB per invocation, 100k requests/day. The reminder cron costs 1 D1 call plus
  ~4 per subscribed user; the weekly backup ~11 D1 reads + ~14 R2 calls. That is plenty for a couple of users.
  Switch to Workers Paid ($5/month, far higher CPU/subrequest limits) if `npx wrangler tail` shows
  "Exceeded CPU" / "Too many subrequests" on a cron run. D1 Time Travel keeps 7 days on Free, 30 on Paid.

## First-time deploy

Run in this order (the API fails closed with `500 auth_config` / `push_config` until its config is set):

1. **R2.** Enable R2 in the dashboard (needs a payment method on file, even for the free tier), then
   `npx wrangler r2 bucket create clueless-backup`.
2. **D1.** `npx wrangler d1 create clueless` and paste the printed `database_id` into `wrangler.jsonc`.
3. **Vars** in `wrangler.jsonc` → `"vars"` (replace the `<set-at-deploy>` placeholders):
   - `ACCESS_TEAM`: your Zero Trust team name (Zero Trust → Settings: `https://<team>.cloudflareaccess.com`).
   - `VAPID_PUBLIC_KEY`: generate a VAPID pair with the command in `.dev.vars.example`; keep the private half
     for step 7.

   Never edit vars in the dashboard: every deploy replaces them with the built config's `"vars"`.
4. **Build:** `npm run build`. Deploy reads the BUILT config (`dist/clueless/wrangler.json`), so always
   rebuild after editing `wrangler.jsonc` (`npm run deploy` does it for you). `wrangler d1|r2|secret`
   commands read the root `wrangler.jsonc`.
5. **Schema:** `npm run db:migrate:remote`.
6. **Content:** `npm run content:build && npm run seed:remote`.
7. **Secrets** (they survive deploys; before the first deploy wrangler asks whether to create the Worker
   to hold them: answer yes):
   - `npx wrangler secret put VAPID_PRIVATE_KEY` (the private half from step 3)
   - `npx wrangler secret put VAPID_SUBJECT` (a `mailto:` URL, e.g. `mailto:you@example.com`)
   - `npx wrangler secret put ACCESS_AUD`: the Access application's AUD tag. It only exists once the Access
     application is created (step 9), so put it right after step 9. Secrets apply without a redeploy.
8. **Deploy:** `npm run deploy` (content build + build + `wrangler deploy`). It does not seed: run
   `npm run seed:remote` yourself when content changed. Preview URLs are off (`preview_urls: false`).
9. **Cloudflare Access** (Zero Trust → Access → Applications → Add → Self-hosted, or Worker → Settings →
   Domains & Routes → workers.dev → enable Cloudflare Access, then edit that application):
   - Domain: the Worker's `clueless.<your-subdomain>.workers.dev` hostname (the whole host, all paths).
   - Policy: Allow, include → Emails → the learners' addresses only.
   - Session duration: 1 month.
   - Cookie settings: SameSite = Lax (the installed PWA and notification taps open top-level navigations).
   - Copy the application's AUD tag → `npx wrangler secret put ACCESS_AUD` (step 7).

### Verify

- `curl -sI https://clueless.<sub>.workers.dev/` → `302` to `<team>.cloudflareaccess.com` (Access is in front).
- In a browser: sign in → the Today page loads; `/api/me` shows your email and user id.
- `npx wrangler deploy --dry-run` lists the D1/R2 bindings and the vars; the Worker's settings in the dashboard
  list the three cron triggers: `0 0 * * mon-fri`, `0 12 * * mon-fri`, `0 18 * * sat` (UTC).
- Settings → "Bật nhắc học" subscribes this device (on iPhone: Add to Home Screen first, open from there).
  The next weekday 09:00 JST brings the summary; `npx wrangler tail` shows the cron log line
  (`push morning <day>: users=… sent=…`).
- After the first Sunday 03:00 JST: `npm run report -- --remote` ends with "Newest backup: study day …".

## Day-2 operations

- **Content batch:** ask Claude (e.g. "soạn đợt tiếp"); the `clueless-content` skill writes, validates and
  shows the batch, then after your OK commits and runs `npm run content:build && npm run seed:remote`.
  New or changed images under `content/*/assets/` also need `npm run deploy`.
- **Code or `wrangler.jsonc` changes:** `npm run deploy`. Run `npm run db:migrate:remote` first when a
  change adds a migration.
- **Weakness report:** `npm run report -- --remote` (production) or `npm run report -- --local` (dev DB)
  → `reports/latest.md` (gitignored).
- **Logs:** `npx wrangler tail`.
- **Restore progress**, in this order:
  1. D1 Time Travel first (restores the whole DB to a minute, within its window):
     `npx wrangler d1 time-travel info clueless`, then
     `npx wrangler d1 time-travel restore clueless --timestamp=<ISO-8601>`.
  2. Otherwise the weekly R2 backup (`backups/<YYYY-MM-DD>/<table>.json`, newest 8 study days; the newest
     good one is named in `backups/latest.json`). `npm run restore -- --help` prints the download loop; then
     try it locally first (`npm run restore -- backup-<day>`), and for production restore into a DB whose
     progress tables are empty (e.g. a fresh `d1 create` + migrate + seed):
     `npm run restore -- backup-<day> --remote --yes`. The script refuses a non-empty remote DB unless
     `--force` is added.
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
