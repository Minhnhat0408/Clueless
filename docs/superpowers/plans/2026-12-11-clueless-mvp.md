# Clueless MVP Implementation Plan

> Name chosen by the user (2026-12-11): a daily reminder of "I'm still clueless, keep learning".

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A personal daily-study web app (Mac + phone) with FSRS flashcards, spaced daily tests, and "answer-first" lessons, whose content is authored by Claude Code into git and seeded into the DB in batches.

**Architecture:** One Cloudflare Worker serves a React SPA (static assets) and a Hono JSON API under `/api/*`, backed by D1 via Drizzle. Domain logic (FSRS wrapper, study-day, planner, test picker, grading prompt) lives in pure `src/core/*` modules; the Worker only does I/O. Content lives in `content/` (markdown + YAML), is validated by Zod and compiled to idempotent upsert SQL that never touches progress tables. Cloudflare Access (email OTP) guards the whole Worker.

**Tech Stack:** Node 24, TypeScript, Vite 8.4 + `@cloudflare/vite-plugin` 2.0, React 19, react-router 8, Tailwind 4, `vite-plugin-pwa` 2.0, Hono 5, Drizzle ORM 0.45 + drizzle-kit 0.31 (D1), Zod 4, `ts-fsrs` 6.0.1 (FSRS-7), `jose` 6, `yaml`, `marked` 18 + `dompurify`, `mermaid` (lazy), Vitest **4.1.x** (pinned: `@cloudflare/vitest-pool-workers` 0.23 peers `vitest ^4.1.0`, NOT vitest 5).

**Spec:** the "Design" section of this file (user-confirmed in conversation 2026-12-11).

---

## Design

### Why
After ~1 year of leaning on AI, the user has lost grip on fundamentals (e.g. how a B-tree index works, what a clustered index is). The app exists to force **retrieval without AI help**, daily. Anti-goal: anything that turns into passive reading.

### Functional requirements
- FR1 **Domains are data, not code.** `content/domains.yaml` lists tracks and domains. MVP data: tracks `tech` (domains `be`, `sd`) and `jp` (domains `jp-biz`, `jp-daily`). Adding guitar/chess = add a domain (and optionally a track) + a content folder; zero code change. **Claude does the adding, never the user** (via the `clueless-content` project skill, Task 17). *(user-confirmed)*
- FR2 **Topic = lesson + cards + questions.** BE/SD topics follow roadmap.sh nodes (backend + system-design = 303 nodes on GitHub `kamranahmedse/developer-roadmap`, `roadmaps/<id>/content/*.md`). A node only has a 3–4 sentence summary + ~4 free links (the site's video lessons are paid Pro → never used). So: roadmap = **skeleton** (topic list, order, curated links); the **main lesson is Claude's own writing**, deeper and clearer, researched from the node's linked articles + primary docs (YouTube transcripts when available); each lesson ends with a "Roadmap.sh" section quoting the node summary + its links (personal-use license; shown to all logged-in users incl. a future friend — user-confirmed). *(user-confirmed)*
- FR3 **Answer-first lessons:** 1–2 pre-questions answered (typed) before the lesson body is shown; completing a lesson introduces its cards into FSRS. *(user-confirmed)*
- FR4 **FSRS card review:** reveal → rate Again/Hard/Good/Easy (keys 1–4, Space reveals; swipe on phone: left = Again, right = Good). Card kinds: `qa`, `cloze`, `produce` (prompt in Vietnamese → user produces target-language sentence). Card faces are markdown (images allowed). *(user-confirmed)*
- FR5 **Daily test:** spaced questions from completed topics. `mcq` auto-graded; `free` → "Copy prompt chấm bài" → user pastes Claude's `SCORE: n/3 · thiếu: …` line back, or self-grades 0–3. Score ≤ 1 makes related cards due now. *(user-confirmed)*
- FR6 **Today screen** in order: reviews → test → one new lesson per track. *(user-confirmed)*
- FR7 **Caps** (editable in Settings): 1 lesson/track/day, 15 new cards/day, 150 reviews/day, test size 8; if due backlog > 200, new lessons pause. *(user-confirmed)* Also pause new lessons while un-introduced cards (pending) > `newCardsPerDay` *(Claude's call: otherwise 2 lessons/day outpace 15 new cards/day and the pending pile grows forever)*.
- FR8 **No AI at runtime.** On the user's request ("soạn đợt tiếp …", "thêm domain cờ vua") Claude Code authors content into `content/`, validates, shows the user a summary to review, then runs `npm run seed:remote`. The user never edits content by hand. *(user-confirmed)*
- FR9 Works on Mac + iPhone (PWA) behind Cloudflare Access (email OTP allowlist, configured in the dashboard, not in git). Starts with 1 user; a friend may be added later → **progress is per user** (keyed by Access email), content is shared. *(user-confirmed)*
- FR10 Progress page: per-domain topics done/total, 30-day retention, streak.
- FR11 *(2026-12-12: weekly R2 backup dropped at deploy by the user — "không cần backup"; recovery = D1 Time Travel 7 days)* **Web Push reminders + weekly backup.** 09:00 JST Mon–Fri: "Hôm nay: N thẻ · M câu test · bài: X". 21:00 JST Mon–Fri only if no review yet today and not busy. Never twice for the same (user, kind, day). Sunday 03:00 JST: export progress tables to R2, keep last 8. *(user-confirmed: Web Push)*
- FR12 **Weakness loop.** 🚩 flag button on cards (reason text). A card reaching **6 lapses** becomes a *leech*: suspended (out of queues) until Claude rewrites it. `npm run report` produces `reports/latest.md` (per-topic test accuracy, weakest topics, flagged cards, leeches, recent "thiếu:" grading notes, content runway) that Claude reads before authoring each batch. *(user-confirmed)*
- FR13 **Content runway warning.** When a track has < 5 unlearned topics, Today shows "Sắp hết bài — bảo Claude soạn đợt mới" and the morning push mentions it. *(user-confirmed)*
- FR14 **Busy mode.** "Hôm nay bận" button: today's queue caps at 10 reviews total, no test, no lesson; still counts for streak. *(user-confirmed)*
- FR18 **Heatmaps** on Progress: (a) calendar heatmap of last 26 weeks (reviews/day; weekends with no activity styled as rest, not missed; tap a day → reviews, tests, correct); (b) mastery grid, one cell per topic coloured by test accuracy (≥90 / 70–89 / 50–69 / <50 / not learned), tap → topic. *(user-confirmed)*
- Deferred to the next plan (user-confirmed order): FR15 cluster checkpoint tests (pre/post score per cluster), FR16 weekly scenario challenge (EXPLAIN / design case, rubric-graded), FR17 JP listening & speaking (🔊 `speechSynthesis` ja-JP + "say it aloud" step).

### Data model (D1)
Content tables (owned by seed, upserted by id, never deleted — every content table has `retired` and `seed_rev`; each seed run upserts with `seed_rev = N, retired = 0`, then retires rows with `seed_rev <> N`):
`domains(id, track_id, name, order_index, retired)`, `tracks(id, name, lessons_per_day, order_index, retired)`,
`topics(id, domain_id, title, order_index, roadmap_url, lesson_md, pre_questions_json, sources_json, retired)`,
`cards(id, topic_id, kind, front, back, extra, retired)`,
`questions(id, topic_id, kind, prompt, choices_json, answer_index, explanation, model_answer, rubric_json, related_card_ids_json, retired)`.
Progress tables (owned by app, never written by seed):
`users(id PK, email UNIQUE, created_at)`,
`topic_progress(user_id, topic_id, PK(user_id, topic_id), started_at, completed_at, completed_day, pre_answers_json)`,
`card_state(user_id, card_id, PK(user_id, card_id), fsrs_json, due_at, introduced_day)` + index on `(user_id, due_at)`,
`review_log(id PK, user_id, client_review_id UNIQUE, card_id, rating, reviewed_at, study_day, duration_ms, revlog_json)` + index on `(user_id, study_day)`,
`question_state(user_id, question_id, PK(user_id, question_id), fsrs_json, due_at)`,
`test_attempts(id PK, user_id, client_attempt_id UNIQUE, question_id, study_day, answered_at, user_answer, choice_index, score, grader, note)`,
`settings(user_id, key, PK(user_id, key), value_json)`,
`card_state` also has `suspended INT DEFAULT 0` (leech),
`card_flags(id PK, user_id, card_id, reason, created_at, resolved_at)`,
`day_flags(user_id, study_day, busy INT, PK(user_id, study_day))`,
`push_subscriptions(id PK, user_id, endpoint UNIQUE, p256dh, auth, created_at, fail_count)`,
`notification_log(user_id, kind, study_day, sent_at, PK(user_id, kind, study_day))`.
Every progress query filters by `user_id` from the auth middleware.

### Decisions that are Claude's call (user may override)
- Study day = `Asia/Tokyo`, rolls over at **04:00 JST** (Anki convention).
- Next lesson per track = lowest `order_index` across the track's domains that is not completed and not retired; a started-but-incomplete topic is shown first.
- 150-review cap counts all `review_log` rows of the study day. New-card intro is separate (15/day).
- Score → FSRS rating: 0→Again, 1→Hard, 2→Good, 3→Easy. MCQ correct→Good, wrong→Again.
- Reminder/backup times are fixed in `wrangler.jsonc` crons (UTC): `0 0 * * mon-fri` (09:00 JST), `0 12 * * mon-fri` (21:00 JST), `0 18 * * sat` (Sun 03:00 JST) — named days because Cloudflare cron numbers 1=Sunday (final-review fix). Not user-configurable in MVP.
- Rewriting a leech = Claude gives the rewritten card a **new id** (old one retires) so it starts fresh in FSRS; seed never touches progress.
- Due dates with an interval ≥ 1 day are stored rounded to the start of their study day (04:00 JST); sub-day learning steps keep the exact time (final-review ruling).
- Mastery accuracy = mean of the last 5 attempts per topic (mcq correct = 1, free = score/3).
- MCQ choices are shuffled per display on the client; the client sends back the original index (authored MCQs tend to put the answer in the same slot).
- Streak: consecutive study days with ≥ 1 review, test attempt, completed lesson or busy flag (final-review ruling); Sat/Sun with no activity are skipped, not breaks; today without activity yet doesn't break it.
- UI copy in Vietnamese. Lesson bodies in Vietnamese with English technical terms; JP content in Japanese with Vietnamese explanation.
- roadmap.sh license allows personal use (user-confirmed: copying for own study is fine). Keep the repo **private** (no public remote) and the site behind Access. If a friend is added, that is still private study use; never publish the content.
- Card id from content is passed to `scheduler.newCard({ now, cardId })` (verified: ts-fsrs 6.0.1 accepts it), so revlogs carry content ids.

### Out of scope (this plan)
FR15–17. Writing real content batches (Database cluster, JP from Gmail via chrome-live, Slack, Anki decks) → separate content plan after the app ships. Anki sync. Sign-up/user management UI (users are auto-created on first authenticated request). Runtime LLM calls. Undo.

---

## Global Constraints

- Node `>=24`; `"type": "module"`; TypeScript `strict: true`.
- Vitest pinned `~4.1.11`; `@cloudflare/vitest-pool-workers` `0.23.0`. Don't upgrade vitest to 5.
- All times stored as ISO-8601 UTC strings; study day stored as `YYYY-MM-DD` (JST, 04:00 rollover).
- FSRS card JSON must go through `serializeCard`/`reviveCard` (Task 2). Raw `JSON.parse` output throws `SRSSchemaError: Expected valid Date fields`.
- Never run SQL with `json_extract` on `fsrs_json` for queries; query `due_at` columns.
- Seed SQL: each statement < **90,000 bytes** (D1 limit is 100 KB per statement); seed never writes progress tables.
- D1 bound parameters ≤ 100 per query; chunk `IN (...)` lists.
- API errors are JSON `{ error: string }`; auth failure → `401 { error: "auth" }`.
- Service worker must never cache or fallback `/api/*`.
- Git identity is already set in the repo (MinhMatMong + noreply). Commit after every task. No remote yet.

## Review Focus

1. **Access session expired on the phone PWA** (after a weekend off): `/api` fetches get redirected to `*.cloudflareaccess.com` (opaque/CORS failure, non-JSON). Expect a visible "Đăng nhập lại" button that does a full navigation to `/api/login`, not an empty queue. → Task 9 test `classifyResponse`.
2. **Double submit on flaky network** (tap twice, retry): the same `clientReviewId`/`clientAttemptId` must not advance FSRS twice; the second call returns the first result. → Tasks 6 and 7 tests.
3. **Re-seed after editing content** must keep FSRS state and logs; a card removed from content becomes retired and leaves queues. → Task 3 test `reseed preserves progress`.
4. **Around 04:00 JST / midnight** the caps, `introduced_day` and streak use the right study day. → Task 2 test + Task 5 caps test.
5. **Paste-back score variants** (bold, full-width `：／`, spaces, extra text, out of range). → Task 2 `parseScoreLine` tests.

---

## File Structure

```
wrangler.jsonc               Worker + assets (SPA fallback) + D1 binding DB
vite.config.ts               react, tailwind, cloudflare, pwa plugins
vitest.config.ts             projects: "core" (node) + "worker" (pool-workers)
drizzle.config.ts            dialect sqlite, driver d1-http not needed (generate only)
migrations/                  drizzle-kit generated SQL (wrangler d1 migrations apply)
content/domains.yaml         tracks + domains (FR1)
content/<domain>/assets/     optional SVG/PNG for card/lesson images (copied to public/content-assets at build)
.claude/skills/clueless-content/  Claude's authoring procedure + quality rules (Task 17)
content/<domain>/<NN-slug>/lesson.md   frontmatter + body
content/<domain>/<NN-slug>/items.yaml  cards + questions
scripts/content.ts           `validate` | `build` → dist-content/seed.sql
src/core/fsrs.ts             scheduler singleton, newState, review, (de)serialize, scoreToRating
src/core/day.ts              studyDay(), dayStartUtc()
src/core/planner.ts          planToday() pure
src/core/test-picker.ts      pickTestQuestions() pure
src/core/grading.ts          buildGradingPrompt(), parseScoreLine()
src/core/streak.ts           computeStreak()
src/core/types.ts            shared API types (imported by web + worker)
src/content/schema.ts        Zod schemas for content files
src/content/compile.ts       loadContent(dir) → ContentBundle; toSeedSql(bundle)
src/worker/index.ts          Hono app export default { fetch }
src/worker/db/schema.ts      Drizzle tables
src/worker/auth.ts           Access JWT middleware + /api/login
src/worker/services/*.ts     settings, lessons, review, tests, today, progress
src/worker/routes.ts         route wiring → services
src/web/main.tsx, App.tsx    router, layout
src/web/api.ts               fetch wrapper + classifyResponse
src/web/pages/{Today,Lesson,Review,Test,Progress,Settings}.tsx
src/web/components/{Markdown,RatingBar,ReloginBanner}.tsx
test/core/*.test.ts, test/worker/*.test.ts, test/content/*.test.ts
```

---

### Task 1: Scaffold, toolchain, FSRS runs inside workerd

**Files:**
- Create: `package.json`, `tsconfig.json`, `wrangler.jsonc`, `vite.config.ts`, `vitest.config.ts`, `index.html`, `src/web/main.tsx`, `src/worker/index.ts`, `.gitignore`
- Test: `test/worker/smoke.test.ts`

**Interfaces:**
- Produces: `app` (Hono) default-exported from `src/worker/index.ts`; `Env = { DB: D1Database; ACCESS_AUD: string; ACCESS_TEAM: string; DEV_BYPASS_AUTH?: string; DEV_USER_EMAIL?: string }` in `src/worker/env.ts`.

- [ ] **Step 1:** Install deps at the versions in Tech Stack (vitest `~4.1.11`). `wrangler.jsonc`: `name: "clueless"`, `compatibility_date` = today, `assets.not_found_handling: "single-page-application"`, `assets.run_worker_first: ["/api/*"]`, `d1_databases: [{ binding: "DB", database_name: "clueless", database_id: "local-placeholder", migrations_dir: "migrations" }]`. Configure vitest projects per the pool-workers 0.23 README (vitest 4 config API).
- [ ] **Step 2: Write failing tests** in `test/worker/smoke.test.ts`:
  - `GET /api/health` → `200`, body `{ ok: true }`.
  - inside workerd: `await DefaultScheduler()` then `scheduler.review({ card: scheduler.newCard({ now, cardId: "x" }), grade: Rating.Good, now })` → `result.card.cardId === "x"` and `result.card.dueAt > now`.
- [ ] **Step 3:** Run `npx vitest run --project worker` → FAIL (no route).
- [ ] **Step 4:** Implement `/api/health` in Hono.
- [ ] **Step 5:** Run → PASS. Also `npm run dev` serves a "Clueless" placeholder page and `/api/health`.
- [ ] **Step 6:** Commit `chore: scaffold worker + spa + test harness`.

### Task 2: Pure core (FSRS wrapper, study day, grading, streak)

**Files:**
- Create: `src/core/fsrs.ts`, `src/core/day.ts`, `src/core/grading.ts`, `src/core/streak.ts`, `src/core/types.ts`
- Test: `test/core/fsrs.test.ts`, `test/core/day.test.ts`, `test/core/grading.test.ts`, `test/core/streak.test.ts`

**Interfaces:**
- Produces:
  - `getScheduler(): Promise<Scheduler>` (memoized `DefaultScheduler()`)
  - `newState(cardId: string, now: Date): Promise<FsrsCard>`
  - `applyReview(card: FsrsCard, rating: 1|2|3|4, now: Date): Promise<{ card: FsrsCard; revlog: unknown }>`
  - `previewIntervals(card: FsrsCard, now: Date): Promise<Record<1|2|3|4, string>>` (human label like `"10m"`, `"4d"`, `"1.2mo"`)
  - `serializeCard(c: FsrsCard): string`, `reviveCard(json: string): FsrsCard` (revives `dueAt`, `lastReviewAt`)
  - `scoreToRating(score: 0|1|2|3): 1|2|3|4`
  - `studyDay(now: Date): string` and `dayStartUtc(day: string): Date` (Asia/Tokyo, rollover 04:00)
  - `buildGradingPrompt(q: { prompt: string; modelAnswer: string; rubric: string[] }, userAnswer: string): string`
  - `parseScoreLine(text: string): { score: 0|1|2|3; note: string } | null`
  - `computeStreak(activeDays: string[], today: string): number`

- [ ] **Step 1: Write failing tests:**
  - `reviveCard(JSON.stringify(card))` → `applyReview` succeeds; and a test that `JSON.parse` without revive makes `applyReview` reject (documents the trap).
  - `newState("be-idx-c01", now).cardId === "be-idx-c01"`.
  - `studyDay(new Date("2026-12-12T18:59:00Z")) === "2026-12-12"`; `studyDay(new Date("2026-12-12T19:00:00Z")) === "2026-12-13"`; `dayStartUtc("2026-12-13").toISOString() === "2026-12-12T19:00:00.000Z"`.
  - `scoreToRating`: 0→1, 1→2, 2→3, 3→4.
  - `parseScoreLine` returns `{score:2, note:"isolation level"}` for each of: `"SCORE: 2/3 · thiếu: isolation level"`, `"**SCORE: 2/3** · thiếu: isolation level"`, `"SCORE：2／3 · thiếu：isolation level"`, `"blah\nSCORE: 2 / 3 · thiếu: isolation level\nthanks"`; returns `null` for `"SCORE: 4/3"`, `"SCORE: 2/5"`, `"no score here"`; with two SCORE lines takes the last; note may be empty (`"SCORE: 3/3"` → `{score:3, note:""}`).
  - `buildGradingPrompt` output contains the question, model answer, each rubric line, the user answer verbatim, and the literal format line `SCORE: <0-3>/3 · thiếu: <ý còn thiếu hoặc "không">`.
  - `computeStreak`: today `2026-12-14` (Mon), active `["2026-12-11","2026-12-14"]` (Fri, Mon) → 2; active `["2026-12-10","2026-12-11"]`, today `2026-12-14` with no activity yet → 2; gap on Wed `2026-12-09` breaks.
- [ ] **Step 2:** Run `npx vitest run --project core` → FAIL.
- [ ] **Step 3:** Implement. `studyDay`: shift `now` by +9h −4h = +5h, take UTC date. `parseScoreLine`: strip `*` and backticks, normalize `：`→`:`, `／`→`/`, then last match of `/SCORE\s*:\s*(\d)\s*\/\s*(\d)(?:\s*[·・|\-]\s*(?:thiếu\s*:\s*)?(.*))?/gi`; require denominator `3` and score 0–3. Prompt body in Vietnamese: role = strict senior backend reviewer, grade 0–3 against rubric, list wrong/missing points, end with the format line.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(core): fsrs wrapper, study day, grading prompt, streak`.

### Task 3: DB schema, content format, compiler + seed

**Files:**
- Create: `src/worker/db/schema.ts`, `drizzle.config.ts`, `migrations/0000_*.sql` (generated), `src/content/schema.ts`, `src/content/compile.ts`, `scripts/content.ts`, `content/domains.yaml`, fixture content `content/be/01-database-indexes/{lesson.md,items.yaml}`, `content/jp-biz/01-konnen-tsutaeru/{lesson.md,items.yaml}`
- Test: `test/content/compile.test.ts`, `test/worker/seed.test.ts`

**Interfaces:**
- Produces:
  - Drizzle tables exactly as Design › Data model.
  - `loadContent(rootDir: string): Promise<ContentBundle>` (throws `ContentError` with file path + message)
  - `ContentBundle = { tracks: Track[]; domains: Domain[]; topics: Topic[]; cards: Card[]; questions: Question[] }`
  - `toSeedSql(bundle: ContentBundle, seedRev: number): string[]` (one statement per element; `seedRev` = `Date.now()` in the build script)
  - npm scripts: `content:validate`, `content:build` (writes `dist-content/seed.sql`), `seed:local`, `seed:remote` (`wrangler d1 execute clueless --file dist-content/seed.sql [--local|--remote]`), `db:migrate:local|remote`.
- Content format:
  - `domains.yaml`: `tracks: [{id, name, lessonsPerDay}]`, `domains: [{id, track, name, order}]`.
  - `lesson.md` frontmatter: `id, domain, title, order, roadmap?, sources: string[], preQuestions: string[] (1–2)`; body = markdown.
  - `items.yaml`: `cards: [{id, kind: qa|cloze|produce, front, back, extra?}]`, `questions: [{id, kind: mcq, prompt, choices (2–6), answerIndex, explanation} | {id, kind: free, prompt, modelAnswer, rubric: string[], relatedCards?: string[]}]`.

- [ ] **Step 1: Write failing tests** (`compile.test.ts`, using temp dirs):
  - valid fixture tree loads; counts match.
  - rejects: duplicate id across any items; `answerIndex` out of range; `relatedCards` id not in the bundle; topic `domain` not in `domains.yaml`; domain `track` unknown.
  - `toSeedSql` throws if any statement ≥ 90,000 bytes; `toSeedSql(bundle, seedRev)`: every statement is `INSERT ... ON CONFLICT(id) DO UPDATE SET ..., retired=0, seed_rev=N` or exactly one `UPDATE <table> SET retired=1 WHERE seed_rev <> N` per content table (seed SQL uses literals, so only the 100 KB statement limit applies); no statement mentions a progress table.
- [ ] **Step 2: Write failing test** `seed.test.ts` (workerd, migrations applied via `applyD1Migrations`):
  - `reseed preserves progress`: seed bundle A; insert a `card_state` + `review_log` row for card `c1`; seed bundle A' where `c1.front` changed and `c2` removed → `cards.c1.front` updated, `card_state(c1)` and its log unchanged, `cards.c2.retired = 1`.
  - `retire is exact at scale`: bundle with 120 cards, re-seed without card #57 → exactly 1 retired row (#57); re-seed with #57 back → 0 retired.
- [ ] **Step 3:** Run → FAIL.
- [ ] **Step 4:** Implement schema, `drizzle-kit generate`, loader (`yaml` + frontmatter split), Zod schemas, SQL generator (escape via single-quote doubling; JSON columns as text). Write the two fixture topics (short, original text). `content:build` also copies `content/<domain>/assets/**` to `public/content-assets/<domain>/` (gitignored output).
- [ ] **Step 5:** Run tests → PASS; `npm run content:validate` exits 0.
- [ ] **Step 6:** Commit `feat(content): schema, compiler, idempotent seed`.

### Task 4: Auth (Cloudflare Access)

**Files:**
- Create: `src/worker/auth.ts`; Modify: `src/worker/index.ts`
- Test: `test/worker/auth.test.ts`

**Interfaces:**
- Produces: `accessAuth(): MiddlewareHandler<{ Bindings: Env; Variables: { userId: number; email: string } }>` mounted on `/api/*` except `/api/health`; upserts `users` by email (lowercased) and sets `c.var.userId`;  `verifyAccessJwt(token: string, opts: { jwks: JWTVerifyGetKey; aud: string; issuer: string }): Promise<{ email: string }>`; `GET /api/login` → `302 /` (Access intercepts it at the edge when the session is gone).

- [ ] **Step 1: Write failing tests:**
  - no `Cf-Access-Jwt-Assertion` and no bypass → `401 { error: "auth" }`.
  - `DEV_BYPASS_AUTH=1` → request passes as `DEV_USER_EMAIL` (default `dev@local`).
  - two different emails → two `users` rows; same email in different case → one row.
  - (Task 6 adds) user A's reviews never appear in user B's queue or counts.
  - `verifyAccessJwt` with a locally generated key pair (`jose.generateKeyPair`, `createLocalJWKSet`): valid aud/iss → email; wrong aud → throws.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Remote JWKS = `createRemoteJWKSet(new URL(\`https://${ACCESS_TEAM}.cloudflareaccess.com/cdn-cgi/access/certs\`))`, issuer `https://${ACCESS_TEAM}.cloudflareaccess.com`. `.dev.vars` sets `DEV_BYPASS_AUTH=1` (gitignored).
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat(auth): cloudflare access jwt middleware`.

### Task 5: Settings, lessons, Today planner

**Files:**
- Create: `src/core/planner.ts`, `src/worker/services/settings.ts`, `src/worker/services/lessons.ts`, `src/worker/services/today.ts`, `src/worker/routes.ts`
- Test: `test/core/planner.test.ts`, `test/worker/lessons.test.ts`

**Interfaces:**
- Consumes: Task 2 `newState`, `serializeCard`, `studyDay`; Task 3 tables.
- Produces:
  - `Settings = { newCardsPerDay: 15; maxReviewsPerDay: 150; testSize: 8; backlogPause: 200 }` (defaults; lessons-per-day comes from `tracks.lessons_per_day`). `GET/PUT /api/settings` (Zod-validated, ints ≥ 0).
  - `planToday(input: PlanInput): TodayPlan` where `PlanInput = { settings; dueCount; pendingNewCards: number; busy: boolean; reviewsDoneToday; tracks: { id; name; lessonsPerDay; completedToday: number; next: TopicSummary | null; remainingTopics: number }[]; testRemaining: number; streak: number }`.
  - `TodayPlan = { studyDay: string; reviews: { due: number; remainingCap: number }; test: { remaining: number }; lessons: { trackId: string; trackName: string; topic: TopicSummary | null; doneForToday: boolean }[]; pausedNewLessons: boolean; pauseReason: "backlog" | "pending" | "busy" | null; busy: boolean; lowRunway: { trackId: string; remainingTopics: number }[]; streak: number }`; `TopicSummary = { id; title; domainName }`.
  - `GET /api/today` → `TodayPlan`; `GET /api/topics/:id` → `{ topic, lessonMd, preQuestions, progress }`; `POST /api/topics/:id/start { preAnswers: string[] }`; `POST /api/topics/:id/complete` → `{ introduced: number; queued: number }`.
  - `introduceNewCards(db, now): Promise<number>` (top-up from completed topics, oldest completed first, respects `newCardsPerDay` counted by `card_state.introduced_day`). Called by `complete` and by `GET /api/today`.
- [ ] **Step 1: Write failing tests:**
  - planner: `dueCount 250 > backlogPause 200` → `pausedNewLessons: true` and every `lessons[].topic === null`; `pendingNewCards 16 > newCardsPerDay 15` → paused too; `pendingNewCards 15` → not paused; `busy: true, reviewsDoneToday 3` → `remainingCap 7`, `test.remaining 0`, lessons null, `pauseReason "busy"`; track with `remainingTopics 4` → listed in `lowRunway`, `5` → not; `reviewsDoneToday 140` → `remainingCap 10`; track with `completedToday >= lessonsPerDay` → `doneForToday: true, topic: null`; a 3rd track in input (e.g. `guitar`) appears in output (FR1 data-driven).
  - lessons (workerd): seed fixture topic with 20 cards; `complete` → `introduced 15, queued 5`; next study day `GET /api/today` tops up remaining 5. Caps around 04:00 JST: completion at `2026-12-12T18:59Z` and `19:01Z` count against different days.
  - next topic per track: lowest `order` not completed, not retired; started-incomplete topic wins.
- [ ] **Step 2:** Run → FAIL.
  - `POST /api/today/busy` → `day_flags.busy=1` for today's study day; `GET /api/today` reflects it; calling twice is harmless.
- [ ] **Step 3:** Implement (also `POST /api/today/busy` → `{ ok: true }`). Lesson body is returned only after `start` was called (anti-peek): `GET /api/topics/:id` returns `lessonMd: null` until `topic_progress.started_at` exists.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: today planner, lessons, card intro`.

### Task 6: Review queue + rating

**Files:**
- Create: `src/worker/services/review.ts`; Modify: `src/worker/routes.ts`
- Test: `test/worker/review.test.ts`

**Interfaces:**
- Consumes: Task 2 `applyReview`, `previewIntervals`, `reviveCard`, `serializeCard`, `studyDay`.
- Produces: `GET /api/review/queue?limit=50` → `ReviewCard[] = { cardId; kind; front; back; extra?; topicTitle; domainName; intervals: Record<1|2|3|4,string> }` (due ≤ now, not retired, ordered by `due_at`, limited by remaining daily cap); `POST /api/review { clientReviewId: string; cardId: string; rating: 1|2|3|4; durationMs: number }` → `{ nextDueAt: string }`.
- [ ] **Step 1: Write failing tests:**
  - rating Good moves `due_at` forward and writes one `review_log` with `study_day`.
  - same `clientReviewId` posted twice → one log row, identical `nextDueAt`, FSRS state advanced once.
  - retired card is excluded from the queue even if due.
  - leech: a card whose post-review `lapses` reaches 6 gets `suspended=1` and leaves the queue; 5 lapses stays.
  - busy day: queue total for the day capped at 10 reviews.
  - `POST /api/cards/:id/flag { reason }` (reason 1–500 chars) inserts a `card_flags` row → `{ ok: true }`; unknown card → 404.
  - with `maxReviewsPerDay=2` and 2 reviews done today → queue empty.
  - isolation: user A rates card c1; user B's `GET /api/review/queue` and `/api/today` counts are unaffected (B gets its own `card_state` on lesson completion).
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Idempotency: look up `client_review_id` first; insert log + update state in one `db.batch`.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: fsrs review queue and rating`.

### Task 7: Daily test

**Files:**
- Create: `src/core/test-picker.ts`, `src/worker/services/tests.ts`; Modify: `src/worker/routes.ts`
- Test: `test/core/test-picker.test.ts`, `test/worker/tests.test.ts`

**Interfaces:**
- Consumes: Task 2 `scoreToRating`, `buildGradingPrompt`, `applyReview`; Task 6 card state.
- Produces:
  - `pickTestQuestions(input: { candidates: { id; topicCompletedDay; dueAt: string | null }[]; answeredToday: Set<string>; today: string; size: number }): string[]`. Eligible = topic completed on a day < today, not answered today, `dueAt` null or ≤ now. Order: overdue (oldest `dueAt`) first, then never-seen by oldest `topicCompletedDay`.
  - `GET /api/test/today` → `TestQuestion[] = { questionId; kind: "mcq"|"free"; prompt; choices?: string[]; topicTitle }` (no answers leaked).
  - `POST /api/test/answer { clientAttemptId; questionId; userAnswer?: string; choiceIndex?: number }` → mcq: `{ attemptId; correct: boolean; answerIndex; explanation }` (graded and scheduled immediately); free: `{ attemptId; modelAnswer; rubric: string[]; gradingPrompt: string }` (ungraded).
  - `POST /api/test/grade { attemptId; score: 0|1|2|3; grader: "self"|"claude"; note?: string }` → `{ ok: true }`.
- [ ] **Step 1: Write failing tests:**
  - picker: topic completed today → excluded; answered today → excluded; ordering as specified; `size` respected.
  - answer mcq wrong → `question_state` scheduled with Again and each `relatedCards` card with state gets `due_at = now`.
  - free answer then grade `score 1` → related cards due now; grade `score 3` → untouched.
  - `GET /api/test/today` response never contains `answerIndex`, `modelAnswer` or `explanation`.
  - duplicate `clientAttemptId` → same `attemptId`, one row.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement.
- [ ] **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: spaced daily test with copy-prompt grading`.

### Task 8: Progress endpoint

**Files:**
- Create: `src/worker/services/progress.ts`; Modify: `src/worker/routes.ts`
- Test: `test/worker/progress.test.ts`

**Interfaces:**
- Consumes: Task 2 `computeStreak`.
- Produces: `GET /api/progress/heatmap?weeks=26` → `{ days: { day: string; reviews: number; tests: number; correct: number }[] }` (only days with activity); `GET /api/progress/mastery` → `{ topics: { topicId; title; domainId; accuracy: number | null; attempts: number }[] }` (accuracy per Design: last 5 attempts; non-retired topics, `null` if never tested).
- Also: `GET /api/progress` → `{ domains: { id; name; trackName; done: number; total: number }[]; retention30d: number | null; reviews30d: number; streak: number }`. `retention30d` = share of review logs in last 30 study days with rating ≠ 1, among cards whose state was `review` before the log (from `revlog_json.state === 2`); `null` if no such logs.
- [ ] **Step 1: Write failing test:** fixture with 3 review logs (2 Good, 1 Again, all on review-state cards) → `retention30d ≈ 0.667`; retired topics excluded from `total`. Heatmap: 3 reviews on one day + 2 test attempts (1 correct mcq, 1 free score 3) → `{reviews:3, tests:2, correct:2}` (free counts correct when score ≥ 2). Mastery: 6 attempts on a topic → only the last 5 averaged.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: progress stats`.

### Task 9: Web shell, API client, Today page, PWA

**Files:**
- Create: `src/web/App.tsx`, `src/web/api.ts`, `src/web/components/ReloginBanner.tsx`, `src/web/pages/Today.tsx`, PWA config in `vite.config.ts`, `public/icons/*`
- Test: `test/core/api-client.test.ts` (node project; `api.ts` has no DOM deps in `classifyResponse`)

**Interfaces:**
- Produces: `classifyResponse(r: { type: string; redirected: boolean; status: number; url: string; contentType: string | null }): "ok" | "auth" | "error"`; `api<T>(path, init?): Promise<T>` throwing `AuthExpiredError` on `"auth"`; global `ReloginBanner` shown on `AuthExpiredError`, button sets `location.href = "/api/login"`.
- [ ] **Step 1: Write failing tests** for `classifyResponse`: `type "opaqueredirect"` → auth; `redirected: true` with url host ending `cloudflareaccess.com` → auth; status 401 → auth; 200 with `text/html` → auth; 200 `application/json` → ok; 500 json → error. `api()` must call fetch with `redirect: "manual"`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement client, router (`/`, `/topic/:id`, `/review`, `/test`, `/progress`, `/settings`), layout with bottom tab bar on mobile, Today page per the approved sketch (4 rows: reviews, test, one row per track lesson, paused notice). Today also shows the **runway banner** (FR13) and a **"Hôm nay bận"** button (FR14). PWA: `strategies: "injectManifest"` with custom `src/web/sw.ts` (precache + SPA navigation fallback that skips `/api/*`; Task 13 adds push handlers there), `registerType: "autoUpdate"`, nothing under `/api` cached.
- [ ] **Step 4:** Run tests → PASS. Manual: `npm run dev`, open at 390px width via chrome-live, Today renders fixture data, no horizontal scroll.
- [ ] **Step 4b (SW only exists in prod build):** `npm run build` then serve the built Worker locally (`npx wrangler dev` / `vite preview` per `@cloudflare/vite-plugin` docs). Confirm: `sw.js` is in the assets dir wrangler serves; the precache manifest has no `/api` entry; navigating to `/api/login` hits the network (DevTools → Network shows it not from ServiceWorker).
- [ ] **Step 5:** Commit `feat(web): shell, api client, today, pwa`.

### Task 10: Lesson page

**Files:**
- Create: `src/web/pages/Lesson.tsx`, `src/web/components/Markdown.tsx`
- [ ] **Step 1:** Implement flow: show pre-questions with textareas → "Nộp & đọc bài" (POST start) → render lesson (`marked` + `dompurify`; fenced ```` ```mermaid ```` blocks rendered by lazily imported `mermaid`; images allowed from `/content-assets/`) → "Hoàn thành" (POST complete) → toast "Đã thêm N thẻ (M thẻ chờ)". Pre-answers stay visible above the lesson so the user can compare.
- [ ] **Step 2:** Manual verify with the fixture BE topic (has one mermaid diagram) on desktop and 390px; mermaid chunk is not in the initial bundle (`npm run build` output shows separate chunk).
- [ ] **Step 3:** Commit `feat(web): answer-first lesson page`.

### Task 11: Review page

**Files:**
- Create: `src/web/pages/Review.tsx`, `src/web/components/RatingBar.tsx`
- [ ] **Step 1:** Implement (plus a 🚩 button opening a short reason box → `POST /api/cards/:id/flag`): fetch queue; front (markdown) + optional "gõ câu trả lời" textarea; Space/click reveals back; `RatingBar` shows 4 buttons with `intervals` labels; keys 1–4; on touch, horizontal swipe ≥ 80px after reveal: left = Again(1), right = Good(3). Each rating POSTs with a `crypto.randomUUID()` `clientReviewId` generated once per card display (retries reuse it). Refetch when local queue < 5. End screen shows count + link back to Today. `cloze` front renders `{{c1::text}}` as `[...]`, back highlights the text.
- [ ] **Step 2:** Manual verify: keyboard on desktop, swipe via chrome-live touch emulation at 390px.
- [ ] **Step 3:** Commit `feat(web): review page`.

### Task 12: Test, Progress, Settings pages

**Files:**
- Create: `src/web/pages/Test.tsx`, `src/web/pages/Progress.tsx`, `src/web/pages/Settings.tsx`
- [ ] **Step 1:** Test page: mcq → choices shuffled per display (Fisher–Yates over indices), POST sends the **original** index → immediate feedback with explanation. free → textarea → submit → shows model answer + rubric + **"Copy prompt chấm bài"** (clipboard) + paste box (live `parseScoreLine`, shows parsed score or "không đọc được điểm") + self-grade buttons 0–3; submit grade. Progress: per-domain bars, retention, streak, **calendar heatmap** + **mastery grid** (FR18) as hand-written SVG (no chart lib), weekend-rest cells styled differently, tap → day details / topic. Settings also has the "Bật nhắc học" button (Task 13 wires it). Settings: form for the 4 numeric settings.
- [ ] **Step 2:** Manual verify full day loop on fixture: lesson → (advance day via test helper or wait) → review → test with a free question pasted `**SCORE: 1/3** · thiếu: x` → related card appears in review queue.
- [ ] **Step 3:** Commit `feat(web): test, progress, settings`.

### Task 13: Web Push reminders

**Files:**
- Create: `src/worker/services/push.ts`, `src/worker/cron.ts`, `src/core/reminder.ts`; Modify: `src/web/sw.ts`, `src/web/pages/Settings.tsx`, `src/worker/index.ts` (export `scheduled`), `wrangler.jsonc` (`triggers.crons`)
- Test: `test/core/reminder.test.ts`, `test/worker/push.test.ts`

**Interfaces:**
- Consumes: Task 5 `planToday` inputs (reuse the today service to compute counts), Task 2 `studyDay`.
- Produces: `buildReminder(kind: "morning"|"evening", plan: TodayPlan, isWeekend: boolean): { title: string; body: string; url: string } | null`; `GET /api/push/key` → `{ publicKey }`; `POST /api/push/subscribe { endpoint, keys: { p256dh, auth } }`; `DELETE /api/push/subscribe { endpoint }`; `runReminders(env, kind, now)`. Lib: `@block65/webcrypto-web-push` 2.0.0 (Web Crypto, Workers-compatible; check its README for the call shape). Env adds `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` (secret), `VAPID_SUBJECT` (`mailto:` placeholder, real value set at deploy).
- [ ] **Step 1: Write failing tests:**
  - `buildReminder("morning", plan)` body contains due count, test count and lesson title(s); with `lowRunway` non-empty adds "Sắp hết bài"; on weekend → `null`.
  - `buildReminder("evening", …)` → `null` when `reviewsDoneToday > 0` or `busy`; otherwise a nudge.
  - `runReminders` twice for the same kind/day → one `notification_log` row and one send (send function injected as a stub).
  - stub send returning 404/410 → subscription deleted; other errors → `fail_count + 1`.
- [ ] **Step 2:** Run → FAIL.
- [ ] **Step 3:** Implement. Cron handler maps `controller.cron` to `morning`/`evening`/`backup` (backup = Task 14). SW: `push` event → `showNotification(title, { body, data: { url } })`; `notificationclick` → focus/open `url`. Settings "Bật nhắc học": requests `Notification.requestPermission()` from the click, subscribes with the VAPID public key, POSTs the subscription; shows a hint that on iPhone it only works from the Home-Screen app.
- [ ] **Step 4:** Run → PASS. Manual: `npx wrangler dev --test-scheduled` + `curl "http://localhost:8787/__scheduled?cron=0+0+*+*+mon-fri"` with a real subscription from Chrome → notification appears.
- [ ] **Step 5:** Commit `feat: web push reminders`.

### Task 14: Weekly backup to R2 + restore

**Files:**
- Create: `src/worker/services/backup.ts`, `scripts/restore.ts`; Modify: `src/worker/cron.ts`, `wrangler.jsonc` (`r2_buckets: [{ binding: "BACKUP", bucket_name: "clueless-backup" }]`)
- Test: `test/worker/backup.test.ts`

**Interfaces:**
- Produces: `exportProgress(db): Promise<BackupFile>` where `BackupFile = { version: 1; createdAt: string; tables: Record<string, unknown[]> }` covering every progress table (users, topic_progress, card_state, review_log, question_state, test_attempts, settings, card_flags, day_flags, push_subscriptions, notification_log); `runBackup(env, now)` writes `backups/<studyDay>.json` and deletes all but the newest 8; `toRestoreSql(file: BackupFile): string[]` (same 90 KB statement guard as Task 3); npm script `restore -- <file.json> [--local|--remote]`.
- [ ] **Step 1: Write failing tests:** export → restore SQL applied to an empty migrated DB → every table's rows deep-equal the original; with 10 existing backup objects `runBackup` leaves exactly 8 (newest kept).
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement (rows read with `LIMIT/OFFSET` pages of 1000). **Step 4:** Run → PASS.
- [ ] **Step 5:** Commit `feat: weekly r2 backup and restore script`.

### Task 15: `npm run report` (weakness report for Claude)

**Files:**
- Create: `scripts/report.ts`, `src/core/report.ts`, `scripts/report-queries.sql`; Modify: `.gitignore` (`reports/`)
- Test: `test/core/report.test.ts`

**Interfaces:**
- Produces: `renderReport(data: ReportData): string` (markdown) where `ReportData = { generatedAt; user: string; topics: { id; title; domain; accuracy: number | null; attempts: number }[]; flags: { cardId; front; reason; createdAt }[]; leeches: { cardId; front; lapses }[]; gradingNotes: { questionId; prompt; score; note; day }[]; runway: { trackId; remainingTopics }[]; reviews30d: number; retention30d: number | null }`. Script: `npm run report -- [--local|--remote] [--user <email>]` (default: first user) runs the queries via `wrangler d1 execute --json`, writes `reports/latest.md`.
- [ ] **Step 1: Write failing test:** `renderReport` on a fixture → contains sections `## Weakest topics` (sorted ascending accuracy, max 10, untested excluded), `## Flagged cards`, `## Leeches`, `## Grading notes (last 30 days)` (only notes with score ≤ 1), `## Runway`; empty sections print `_none_`.
- [ ] **Step 2:** Run → FAIL. **Step 3:** Implement. **Step 4:** Run → PASS; `npm run report -- --local` writes the file against the dev DB.
- [ ] **Step 5:** Commit `feat: weakness report for content authoring`.

### Task 16: Deploy (⚠ includes MANUAL user steps)

**Files:**
- Modify: `wrangler.jsonc` (real `database_id`), `README.md` (runbook)
- Also: `npx wrangler r2 bucket create clueless-backup`; generate VAPID keys (`npx @block65/webcrypto-web-push`-documented method or `web-push generate-vapid-keys` locally) → `wrangler secret put VAPID_PRIVATE_KEY`, public key + `VAPID_SUBJECT` as vars.
- [ ] **Step 1 (user):** `! npx wrangler login`.
- [ ] **Step 2:** `npx wrangler d1 create clueless` → put id in `wrangler.jsonc`; `npm run db:migrate:remote`; `npm run content:build && npm run seed:remote`; `npx wrangler deploy`.
- [ ] **Step 3 (user, dashboard):** Worker `clueless` → Settings → Domains & Routes / Access: "Protect this Worker behind Access" → All traffic; policy = Include → Emails: the user's personal Gmail (given in chat 2026-12-11; enter it in the dashboard only, never commit it); a friend's email can be added to the same policy later; session duration **1 month**; copy AUD tag + team name → `npx wrangler secret put ACCESS_AUD`, set `ACCESS_TEAM` var. Redeploy.
- [ ] **Step 4:** Verify: unauthenticated `curl -s -o /dev/null -w "%{http_code}" https://clueless.<sub>.workers.dev/api/today` is not 200; logged-in browser loads Today; iPhone Safari "Add to Home Screen" works; after clearing the `CF_Authorization` cookie the app shows "Đăng nhập lại" and recovers.
- [ ] **Step 5:** README runbook (deploy, migrate, seed commands; content authoring points to the Task 17 skill). Commit `chore: deploy config + runbook`.

---

### Task 17: `clueless-content` project skill (how Claude adds content)

**Files:**
- Create: `.claude/skills/clueless-content/SKILL.md`, `.claude/skills/clueless-content/authoring-rules.md`
- [ ] **Step 1:** Write the skill. Trigger: user asks to add a batch, a topic, or a new domain (any subject, e.g. guitar, chess). Procedure: (0) run `npm run report -- --remote` and read `reports/latest.md` — weakest topics, flagged cards, leeches and "thiếu:" notes drive what this batch adds or rewrites (rewritten cards get new ids); (1) read `content/domains.yaml` and existing topics of that domain to continue `order`; (2) new domain → add track/domain entries; (3) per topic write `lesson.md` + `items.yaml` per the content format in this plan; (4) `npm run content:validate`; (5) report to the user: topics added, card/question counts, 2–3 sample cards; (6) after the user's OK: commit, `content:build`, `seed:remote`.
- [ ] **Step 2:** `authoring-rules.md` pins quality rules: mechanism-first lessons (how it works inside, diagrams via mermaid without `;`), "why / what happens if" cards over definitions, ≤ 10 cards and 3–6 questions per topic, every free question has a rubric of 3–4 checkable points, cite primary docs in `sources`, verify numbers against docs before writing, roadmap.sh = link only (personal-use license, never copy text), JP: real sentences from Gmail transcripts (via chrome-live) / Slack / Anki decks with nuance explanation in Vietnamese and `produce` cards; non-tech domains may use SVG images under `content/<domain>/assets/` (served at `/content-assets/<domain>/…`).
- [ ] **Step 3:** Dry run: use the skill to add a tiny `chess` domain with 1 topic (2 cards, 1 mcq) in a scratch branch → `content:validate` passes and Today shows a 3rd track locally; then discard the branch.
- [ ] **Step 4:** Commit `docs: clueless-content authoring skill`.

---

## Next plan (not this one): content batch 1
BE Database cluster (indexes/B+tree, clustered vs secondary, covering & composite, transactions/isolation, replication) + SD basics; JP business phrases from meeting transcripts in Gmail **read via chrome-live**, Slack JP channels, and AI-authored IT-meeting scenarios; JP daily from the user's Anki decks (`Japanese [Now]::*`, `日常会話単語`) via the anki MCP.
