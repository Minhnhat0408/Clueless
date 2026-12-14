# English app, AWS SAA-C03 domain, per-domain settings: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal**
- Each domain can be switched on or off and paced per domain.
- New AWS SAA-C03 domain in English.
- Whole app in English.
- Japanese content in Japanese with tap-to-see Vietnamese glosses.

**Architecture**
- Pacing moves from tracks to domains: `domains.lessons_per_day` is the default.
- The user's choices live in a new table `user_domains(user_id, domain_id, enabled, lessons_per_day NULL)`. A missing row means enabled with the domain default.
- This table is the future "subscriptions" table: per-domain sharing would later add owner/visibility columns elsewhere.
- Disabled domains are excluded inside SQL through one shared predicate (`NOT EXISTS` on `user_domains` with `enabled = 0`), so the reminder cron keeps its single-batch read.
- Content phases follow the proven batch flow: writer subagents → reviewer → fixer → `content:validate` → user OK → deploy/seed.

**Tech Stack:** Cloudflare Workers + Hono + D1/Drizzle, React, vitest (node + workerd pools), zod content schema.

**Spec:** `docs/superpowers/specs/2026-12-14-english-app-aws-domain-design.md`

## Global Constraints
- Never lose review history.
  - Card/question/topic ids are never changed or reused.
  - Seed upserts, and retires instead of deleting.
- Deploy, seed or push only after the user's explicit OK. Order: `npm run db:migrate:remote` → `npm run deploy` → `npm run seed:remote`.
- The migration must be backward compatible with the currently deployed worker. Add columns only, drop nothing, because migrate runs before deploy.
- Default lessons/day:
  - be 1, sd 1;
  - jp-biz 1, jp-daily 1;
  - aws 2.

  0 = no new lessons, reviews only.
- A disabled domain contributes:
  - no new lesson;
  - no due/review cards;
  - no pending/introduced new cards;
  - no test questions.

  Its lessons stay readable in Library, shown dimmed.
- Language:
  - New UI strings are English.
  - Tech and AWS content is English.
  - JP content is Japanese, with `{term|reading|nghĩa tiếng Việt}` glosses.
- Content rules: `.claude/skills/clueless-content/SKILL.md` + `authoring-rules.md`.
  - Every number is checked against a primary doc. For AWS that means current AWS docs (`curl <docs-url>.md` works).
  - Mermaid: no `;`.

## Review Focus
1. A `user_domains` row for an unknown/retired domain id, or for another user, must be ignored without error. Pinned in Task 1 and Task 2 tests.
2. Disabling a domain while it has a lesson **started but not completed**: that lesson must not show as "next" on Today. Re-enabling must bring it back. Pinned in Task 2.
3. lessonsPerDay = 0 for a domain: no new lesson, but its due cards still appear in Review. Pinned in Task 2.
4. All domains disabled: Today shows no lessons, no reviews and no test, and nothing crashes. Pinned in Task 2.
5. Reminder cron: `getReminderPlan` stays one `orm.batch` and honours disabled domains. Pinned in Task 2 (reminder-plan test).

---

## Phase 1: per-domain settings (code)

### Task 1: Domain lessons/day in content + DB, prefs types

**Files**
- Modify:
  - `src/content/schema.ts`: `DomainInput` gets `lessonsPerDay: z.int().min(0)`; `TrackInput` drops `lessonsPerDay`.
  - `src/content/compile.ts`, `src/content/sql.ts`:
    - seed writes `domains.lessons_per_day`;
    - tracks still write `lessons_per_day: 0`, because the column stays NOT NULL for the old worker.
  - `src/worker/db/schema.ts`:
    - `domains.lessonsPerDay = integer("lessons_per_day").notNull().default(1)`;
    - new table `userDomains` (`user_domains`): `userId int not null`, `domainId text not null`, `enabled int not null default 1`, `lessonsPerDay int` (nullable = use default). PK `(user_id, domain_id)`.
    - Add `"user_domains"` to `PROGRESS_TABLES`.
  - `content/domains.yaml`:
    - move lessonsPerDay to domains with the defaults above;
    - add track `{ id: aws, name: "AWS" }`;
    - add domain `{ id: aws, track: aws, name: "AWS SAA-C03", order: 1, lessonsPerDay: 2 }`.

    Tracks are listed in this order: tech, aws, jp.
  - `src/core/types.ts`: add
    ```ts
    export interface DomainPref { enabled: boolean; lessonsPerDay: number }
    ```
- Create:
  - `migrations/0003_domain_lessons_per_day.sql` (via `npm run db:generate` or hand-written to match drizzle meta):
    ```sql
    ALTER TABLE domains ADD lessons_per_day integer DEFAULT 1 NOT NULL;
    CREATE TABLE user_domains (user_id integer NOT NULL, domain_id text NOT NULL, enabled integer DEFAULT 1 NOT NULL, lessons_per_day integer, PRIMARY KEY(user_id, domain_id));
    ```
  - `src/core/domain-prefs.ts`:
    ```ts
    export function resolveDomainPrefs(
      domains: { id: string; lessonsPerDay: number }[],
      rows: { domainId: string; enabled: number; lessonsPerDay: number | null }[],
    ): Map<string, DomainPref>;
    ```
    How it resolves each domain:
    - It uses the domain default unless a row overrides it.
    - Rows for unknown ids are ignored.
    - A null, negative or non-integer `lessonsPerDay` → default.
    - It never throws.
- Test:
  - `test/core/domain-prefs.test.ts`;
  - update every test bundle literal that has `tracks: [{… lessonsPerDay …}]`: move it to domains.

**Steps**
- [ ] Write `test/core/domain-prefs.test.ts`:
  - defaults when no rows;
  - row `{sd, enabled:0}` → sd `enabled:false`, lessonsPerDay = default;
  - rows `{aws, 1, 3}`, `{zz, 1, 5}` → aws 3, zz ignored;
  - `lessonsPerDay` null, `-1` or `1.5` → default kept.
- [ ] Run `npx vitest run test/core/domain-prefs.test.ts`. Expect FAIL (module missing).
- [ ] Implement the schema/yaml/compile/sql/db-schema/migration/types/domain-prefs changes.
- [ ] Update test fixtures and `test/content/compile.test.ts` expectations:
  - track `{id,name,order}`;
  - domain has `lessonsPerDay`.
- [ ] Run `npm test` and `npm run content:validate`. Expect all pass.
- [ ] Commit `feat(domains): lessons/day per domain (default in domains.yaml), aws track scaffold, domain prefs resolver`.

**Interfaces**
- Produces:
  - `resolveDomainPrefs`;
  - `DomainPref`;
  - `userDomains` table;
  - `domains.lessonsPerDay` column.

### Task 2: Planner + queries honour domain prefs

**Files**
- Modify:
  - `src/core/types.ts`:
    - `TrackPlanInput` → `DomainPlanInput { id, name, trackId, trackName, lessonsPerDay, completedToday, next, remainingTopics }`;
    - `PlanInput.tracks` → `PlanInput.domains`;
    - `TodayPlan.lessons` items become `{ domainId, domainName, trackId, trackName, topic, doneForToday }`;
    - `lowRunway` items become `{ domainId, remainingTopics }`.
  - `src/core/planner.ts`: same rules, per domain.
    - Only enabled domains are passed in.
    - `lessonsPerDay = 0` → `topic: null, doneForToday: true`.
  - `src/worker/services/domain-filter.ts` (create):
    ```ts
    /** SQL predicate: the user has not disabled topics.domain_id (no user_domains row with enabled = 0). */
    export function domainEnabled(userId: number): SQL;
    // NOT EXISTS (SELECT 1 FROM user_domains ud WHERE ud.user_id = ? AND ud.domain_id = topics.domain_id AND ud.enabled = 0)
    ```
  - Add `domainEnabled(userId)` to:
    - `liveCard` in `review.ts`;
    - `liveQuestion` / `testCandidatesQuery` in `tests.ts`;
    - `pendingNewCardsQuery` and `introduceNewCards` in `lessons.ts`;
    - `dueCountQuery`, the open-topics query and the done-today query in `today.ts`.

    `getTopic` / `startTopic` / `completeTopic` are NOT filtered: lessons stay readable.
  - `src/worker/services/today.ts`:
    - `trackQueries` → `domainQueries`. It selects live domains joined to tracks (id, name, trackId, trackName, lessonsPerDay, orderIndex) plus open topics grouped per domain.
    - `doneToday` is grouped by `domains.id`.
    - The user's `user_domains` rows are loaded in the same batch.
    - `buildDomainPlans(domainRows, openTopics, doneToday, userDomainRows)` applies `resolveDomainPrefs` and drops disabled domains.
    - Order: track order, then domain order.
    - Next-topic rule per domain:
      - oldest started-but-incomplete first;
      - else lowest order, tie-break id.
  - `src/core/reminder.ts`: no logic change beyond the renamed fields.
  - `src/web/pages/Today.tsx`: render `plan.lessons` per domain. The label is `domainName`, and `trackName` is shown only when the track has >1 domain.
- Test (workerd + node):
  - `test/core/planner.test.ts`: adapt; add "lessonsPerDay 0 → no topic, doneForToday true".
  - `test/worker/domain-prefs.test.ts` (create), with a seeded bundle of two domains `be`, `aws`, cards due in both, questions in both:
    - aws disabled (user_domains row) → `getReviewQueue` returns only be cards; `countDue` counts only be; `getTestToday` has no aws question; `getToday().lessons` has no aws entry.
    - A started-not-completed aws lesson is hidden while aws is disabled, and is `next` again after re-enabling.
    - be lessonsPerDay 0 → be lesson topic null, be due cards still in the review queue.
    - All disabled → `lessons` empty, `reviews.due` 0, `test.remaining` 0.
    - A user_domains row for another user's id does not affect this user.
  - `test/worker/reminder-plan.test.ts`:
    - add "disabled domain excluded";
    - assert `getReminderPlan` still issues one batch (existing spy pattern in that file).

**Steps**
- [ ] Write the failing tests above.
- [ ] Run `npx vitest run test/worker/domain-prefs.test.ts test/core/planner.test.ts`. Expect FAIL.
- [ ] Implement.
- [ ] Run `npm test` and `npx tsc --noEmit -p .`. Expect pass.
- [ ] Commit `feat(today): per-domain new lessons, disabled domains excluded from review/test/new cards`.

**Interfaces**
- Consumes: Task 1.
- Produces: `domainEnabled(userId)`, `DomainPlanInput`, the new `TodayPlan.lessons` shape.

### Task 3: Domain settings API + Settings UI + Library dimming

**Files**
- Modify:
  - `src/worker/routes.ts`:
    - `GET /api/settings/domains` → `{ domains: DomainSetting[] }` where
      ```ts
      interface DomainSetting {
        id; name; trackId; trackName;
        enabled: boolean; lessonsPerDay: number; defaultLessonsPerDay: number;
      }
      ```
      Live domains only, ordered by track then domain.
    - `PUT /api/settings/domains` with body `{ domains: { id: string; enabled: boolean; lessonsPerDay: number }[] }`.
      - zod validation: lessonsPerDay int 0..10.
      - Unknown id → 400.
      - Upserts one `user_domains` row per domain in one batch and returns the GET shape.
  - `src/worker/services/settings.ts`: `getDomainSettings(db, userId)`, `updateDomainSettings(db, userId, input)`.
  - `src/core/types.ts`: `DomainSetting`.
  - `src/web/pages/Settings.tsx`: new section **"What to study"**, grouped by track. Each domain row has:
    - a toggle (`role="switch"`, `aria-checked`) labelled with the domain name;
    - a number input "New lessons per day", disabled while the toggle is off;
    - help text "0 = review only".

    One "Save" button for the section. On success, invalidate the cached `/api/today`, the same way the existing settings save does.
  - `src/worker/services/library.ts` + `src/web/pages/Library.tsx` + `src/web/lazy/LibraryGraph.tsx`:
    - `LibraryDomain` gets `enabled: boolean`;
    - disabled domains render at reduced opacity with the tag "Off";
    - lessons still open.
- Test:
  - `test/worker/settings-domains.test.ts`: GET defaults; PUT round-trip; unknown id 400; lessonsPerDay 11 → 400.
  - `test/core/settings-client.test.ts`: draft/parse for the domain form.
  - `test/worker/library.test.ts`: `enabled` false when disabled.

**Steps**
- [ ] Failing tests.
- [ ] Implement API + service.
- [ ] UI.
- [ ] `npm test`.
- [ ] Run the app (`npm run dev`, port 5190), toggle sd off, check Today/Review/Library at 390 px and 1280 px, screenshot.
- [ ] Commit `feat(settings): per-domain on/off and lessons per day; library dims disabled domains`.

**Phase 1 gate**
- Whole-branch review (subagent).
- Then ask the user to deploy: migrate → deploy → seed.

---

## Phase 2: AWS SAA-C03 content (English)

**Source**
- `~/Documents/Obsidian Vault/90 - AWS SAA-C03/`: 110 notes, sections 05–21, plus `00 - MOC/MOC - AWS SAA-C03.md`.
- Notes are source material, not copy. The authority for every number is the current AWS docs.

### Task 4: AWS skeleton + writer brief
- **Skeleton:** `content/aws/NNN-slug/lesson.md` as `planned: true` topics, ~90–95 of them.
  - Each has an id `aws-NNN-slug`, `order`, `section` (Cantrill section name) and an English title.
  - Mapping: one lesson per Obsidian note. Merge very short related notes (<700 words); split notes >2,400 words into two lessons.
  - Prepend 3 AWS Fundamentals lessons (orders 1–3):
    - Shared Responsibility Model + Global Infrastructure (Regions/AZs/Edge);
    - HA vs FT vs DR;
    - Public vs Private AWS zones.
- **Brief:** `.superpowers/sdd/2026-12-14-aws/aws-shared.md`. It follows `tech-shared.md`, changed as follows:
  - English;
  - reader = backend engineer who finished SAA-C03 prep months ago and forgot;
  - goal = pass SAA-C03, Feb 2027.
  - Each lesson:
    - 1000–1600 words;
    - a mermaid diagram;
    - an **"Exam tips & traps"** section;
    - 8–10 cards;
    - 3–5 questions, ≥3 of them SAA-style scenario MCQs ("MOST cost-effective", "LEAST operational overhead") with 4 plausible AWS-service choices and an explanation of why each distractor fails, plus 1 `free` question with a rubric.
  - Ids: `aws-NNN-cNN` / `aws-NNN-qNN`.
  - Sources: AWS docs URLs actually fetched.
- **Authoring rules:** update `authoring-rules.md` with an "AWS domain" section (English, exam style, AWS docs verification, 2025–26 changes framed as "exam-era vs now").
- Validate.
- Commit `content(aws): SAA-C03 skeleton (planned topics) + writer brief`.

### Task 5–10: AWS lessons in 6 batches (~15 each, by section order)

| Batch | Sections |
|---|---|
| 1 | Fundamentals + IAM (05) + S3 (06) |
| 2 | VPC (07) + EC2 (08) |
| 3 | Containers (09) + Route 53 (10) + RDS (11) |
| 4 | Network storage (12) + HA & Scaling (13) + Serverless (14) |
| 5 | CloudFront (15) + Advanced VPC (16) + Hybrid (17) |
| 6 | Security (18) + DynamoDB (19) + CloudFormation (20) + ML (21) |

**Per batch**
1. 3–4 writer subagents in parallel. Each owns its own folders and runs no git.
2. One reviewer. Checks: facts vs AWS docs, MCQ "longest answer" bias, duplicate drills, exam realism.
3. Fixer.
4. `npm run content:validate`.
5. Commit `content(aws): batch N — <sections>`.
6. Ask the user: deploy + seed now? Batches can ship one by one, so the user studies while later batches are written.

---

## Phase 3: UI → English

### Task 11: Translate all UI strings in place
- **Scope:** every Vietnamese string in `src/` (~313 lines in 34 files), as listed by `grep -rlE "[ăâđêôơưạảấầẩẫậắằẳẵặẹẻẽếềểễệịọỏốồổỗộớờởỡợụủứừửữự]" src`.
- **Includes:**
  - `src/web/**`: pages, components, toasts, empty states, aria-labels;
  - `src/core/reminder.ts`: push text;
  - `src/core/grading.ts`: AI-grading prompt. English frame: "You are a strict examiner…". The last line format stays machine-parsed, with keys translated consistently (`SCORE: <0-3>/3 · missing: …`), and the parser is updated;
  - `src/web/lib/settings.ts`;
  - weather labels;
  - date/number formatting `vi-VN` → `en-GB` (day-first, 24 h);
  - `index.html` `lang="en"`;
  - manifest name/description.
- **Not included:** content files.
- **Tests:** update assertions that match Vietnamese text. Add `test/core/no-vietnamese-ui.test.ts`: the grep above over `src/` returns no file (allow-list: none).
- **Verify:** run the app and screenshot each page at 390 px.
- Commit `feat(ui): English UI`.

---

## Phase 4: tech content → English

### Task 12: Rewrite written BE/SD lessons in English (24 lessons: be-001…006, sd-007, be-008…020, index series 113–116)
- **Rewrite, don't word-translate.** Keep:
  - every id;
  - structure, diagrams, examples, sources;
  - card/question ids and meaning. A card's answer may be rephrased but must test the same fact, so FSRS history still makes sense.
- **Translate as well:**
  - planned-topic titles and `section` names for all BE/SD topics;
  - domain/track names in `domains.yaml` ("Backend", "System Design", "Tech", "Japanese").
- **Workers:** 3 writer subagents (8 lessons each) + reviewer + fixer.
- Validate. Commit `content(be,sd): English`.

---

## Phase 5: Vietnamese glosses + Japanese-only JP content

### Task 13: Gloss markup feature
- **Syntax** in lesson markdown, card front/back/extra, question prompt/choices/explanation:
  - `{表層|よみ|nghĩa}`;
  - `{表層||nghĩa}` when no reading is needed.
- **Create `src/core/gloss.ts`:**
  ```ts
  export interface Gloss { surface: string; reading: string | null; meaning: string }
  export function parseGlosses(text: string): Gloss[];          // in order, deduped by surface
  export function stripGlosses(text: string): string;            // → surface only (for search, grading prompts)
  ```
  Rules: no nesting, no `{` inside a gloss, and anything inside code spans/fences is ignored.
- **Rendering:**
  - Hook into the existing markdown renderer: find it with `grep -rn "remark\|marked\|markdown" src/web`.
  - A gloss renders as a `<button class="gloss">` with a dotted underline. Tap or focus opens a popover with the reading and meaning. Esc or tapping outside closes it.
  - Lessons get an auto "語彙 / Vocabulary" table at the end from `parseGlosses(body)`.
  - The card back lists the glosses of the card's front and back.
- **Validator** (`src/content/compile.ts`): unbalanced `{…|…}` → error with file:line.
- **Tests:**
  - `test/core/gloss.test.ts`: parse, dedupe, empty reading, code-span ignored, malformed → treated as plain text by the parser but flagged by the validator;
  - `test/content/compile.test.ts`: the malformed-gloss error.
- **Verify:** check a sample lesson at 390 px, popover reachable by keyboard.
- Commit `feat(jp): tap-to-see Vietnamese glosses + vocab table`.

### Task 14: Rewrite 11 JP lessons in Japanese with glosses
- Applies to `content/jp-biz/01–06`, `content/jp-daily/01–05`.
- **Content:**
  - body, preQuestions, cards and questions in Japanese, at a level readable by an N2-ish learner;
  - gloss business/keigo terms and set phrases whose nuance matters (≈10–25 per lesson). Do not gloss every word.
  - Explanations of nuance that were in Vietnamese become Japanese, with glosses on the key terms.
- **Keep:** ids and meaning, the same as Task 12. Free-question rubrics stay in Japanese.
- **Authoring rules:** update with the JP = Japanese + gloss rules and gloss density.
- **Workers:** 2 writers + reviewer (Japanese naturalness, keigo accuracy) + fixer.
- Validate. Commit `content(jp): Japanese-only lessons with Vietnamese glosses`.

**Final:**
- whole-branch review;
- user OK;
- deploy + seed;
- verify on prod: a lesson per domain, Settings toggles, a JP gloss popover.
