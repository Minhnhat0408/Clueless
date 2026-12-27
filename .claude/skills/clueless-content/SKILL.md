---
name: clueless-content
description: Use when the user asks to add or author study content for Clueless — a new batch, topic or lesson, more cards/questions, rewriting weak, leech or flagged cards, or a new domain/subject/track (guitar, cờ vua/chess, …). Triggers on Vietnamese and English, e.g. "soạn đợt tiếp", "soạn bài mới", "thêm topic", "thêm domain cờ vua", "viết lại thẻ leech", "sửa thẻ bị flag", "add a batch", "new topic", "add a chess domain", "rewrite weak cards".
---

# Authoring Clueless content

The user never edits `content/`; you write it, validate it, show it, and seed it only after the user says OK.
Read `authoring-rules.md` (next to this file) before writing anything — it holds the quality bar.

## Format (source of truth: `src/content/schema.ts`, re-read it if anything below looks stale)

```
content/domains.yaml                      tracks + domains
content/<domain>/<NN-slug>/lesson.md      YAML frontmatter + markdown body
content/<domain>/<NN-slug>/items.yaml     cards + questions
content/<domain>/assets/**                optional images (SVG/PNG)
```

- **Language**: UI English; `be`/`sd`/`aws` content English; `jp-biz`/`jp-daily` content Japanese with Vietnamese `{表層|よみ|nghĩa}` glosses. Details in `authoring-rules.md` "Language".
- **Ids**: lowercase slug `^[a-z0-9][a-z0-9-]*$`. Topic, card and question ids share ONE global namespace (validate rejects duplicates). Never reuse an id, not even a retired one: the seed would un-retire it and it would inherit the old FSRS history. Retired ids are gone from `content/` but remain in git, so if you are unsure run `git log --oneline -S "<id>" -- content`.
- **lesson.md frontmatter** (strict, no extra keys): `id`, `domain` (must equal the folder name), `title`, `order` (int), `section` (roadmap group name in English, e.g. `Internet`, `Databases`; optional, the library graph groups topics by it), `roadmap` (URL, optional), `sources` (list, may be `[]`), `preQuestions` (1–2 strings). Body must be non-empty.
- **Planned topic** (a roadmap entry not written yet): frontmatter only, with `planned: true` (never `planned: false`: omit the key on a written lesson). Rules enforced by validate:
  - no body (nothing after the closing `---`);
  - NO `items.yaml` file at all (not even an empty one): a planned topic has no cards or questions;
  - `preQuestions` optional;
  - `roadmapSummary` (ownerOnly domains only, never in a shared one such as `be`; optional string) holds the quoted, attributed roadmap.sh description shown on its summary page. It is allowed ONLY on a planned topic; a written lesson quotes roadmap.sh in its final `## Roadmap.sh` section instead.
  - Planned topics are listed in the library ("Sắp có") but never picked as the next lesson and never counted in the runway. `[[id]]` wikilinks to a planned topic are valid.
  - **Writing it** = keep the `id` (and folder), delete `planned: true` and `roadmapSummary`, add `preQuestions`, the body and `items.yaml`. The seed flips it to a real lesson and any user progress on that id is kept. Merging or dropping a planned topic = delete its folder; validate then rejects any `[[id]]` still pointing at it.
- **cards**: `id`, `kind: qa | cloze | produce`, `front`, `back`, optional `extra`. A cloze `front` must contain `{{c1::…}}`. Faces are markdown.
- **questions**: `kind: mcq` → `prompt`, `choices` (2–6), `answerIndex` (0-based), `explanation`, optional `relatedCards` (card ids that must exist; they become due now on a wrong answer). `kind: free` → `prompt`, `modelAnswer`, `rubric` (list), optional `relatedCards` (card ids that must exist; they become due now when the user scores ≤ 1).
- **Id conventions** (follow the existing files):
  - topic folder `NN-slug` with NN = `order` zero-padded (`01-database-indexes`); topic id = `<domain-id>-<NN>-<slug>`, i.e. the full domain id + `-` + the folder name (`be-01-database-indexes`, `jp-biz-01-konnen-tsutaeru`).
  - cards `<prefix>-<topic-short>-cNN`, questions `<prefix>-<topic-short>-qNN` (`be-idx-c01`, `be-idx-q02`, `jpb-konnen-c04`). The prefix is a SHORT code, not the domain id (`jpb`, not `jp-biz`), and `<topic-short>` is one short word for the topic (`idx`, `konnen`). Domain prefixes: `be`, `sd`, `jpb` (jp-biz), `jpd` (jp-daily); a new domain gets a 2–4 letter prefix.
  - a rewrite gets `-r2`, then `-r3`, … appended (`be-idx-c04` → `be-idx-c04-r2`).
- **Order**: the next lesson of a track is the lowest `order` not yet done across ALL domains of that track. So `order` is a track-wide sequence: give every topic in a track a unique `order` and continue from the track's current maximum.

## Procedure

**(0) Read the weakness report.** Run `npm run report -- --remote` (production data; `npm run report -- --local` reads the local dev DB instead) and read `reports/latest.md`. Its last section says when the newest R2 backup was written. Use it to decide this batch: the weakest topics get remedial cards or questions, flagged cards and leeches get rewritten, the "thiếu:" grading notes show the gaps to cover, and the runway shows which track is running out of lessons. `reports/` is gitignored, so never commit it. If the report fails (not logged in to wrangler, no users yet), say so and continue.

**(1) Read what exists.** Read `content/domains.yaml`, then list `content/<domain>/` for the target domain(s) and read 1–2 existing topics. Note the max `order` per track and the ids already in use: `grep -rhoE "id: [a-z0-9-]+" content | sort`.

**(2) New domain or track** (e.g. "thêm domain cờ vua"):
- Add the domain to `domains.yaml`: `- { id: chess, track: <track>, name: "Cờ vua", order: <next>, lessonsPerDay: 1, ownerOnly: true }`.
- Who sees it (ask the user): The app owner always sees and studies every domain here. `ownerOnly: true` = nobody else. `visibility: public` = listed in the catalog, anyone in the app may join; `visibility: link` = anyone with `/c/<domain-id>`. Both need `summary` (≤160 characters), `description` (≤2000, plain text, `|-` block, blank line = paragraph; only claims the written lessons back up) and `language` (≤40), and cannot be `ownerOnly`. A domain with neither is private: besides the owner only people who joined it earlier see it.
- If it fits no existing track, add a track first: `- id: games` / `name: "Cờ vua"` / `lessonsPerDay: 1`. Track order in the app = list order.
- Create `content/chess/`. Images go in `content/chess/assets/` and are referenced in markdown as `![alt](/content-assets/chess/board-01.svg)`. Use the absolute `/content-assets/<domain>/…` path; other image URLs are not allowed.
- Agree the topic skeleton (list + order) with the user before writing more than one topic.

**(3) Write each topic.** Create `lesson.md` + `items.yaml` per `authoring-rules.md`. Do the research first: primary docs; for BE/SD, the roadmap.sh node; for JP, the user's real sentences. Verify every number before writing it.

**(4) Validate and self-check.**
```
npm run content:validate     # schema, ids, relatedCards, domain/folder match
npm run content:build        # also checks seed statement size (< 90 KB); output is gitignored
```
Fix every error and re-run. Then go through the self-check list at the end of `authoring-rules.md`. Validate does NOT enforce the card, question or rubric limits.

**Preview locally** (lesson rendering, mermaid, images, cloze gaps), especially for a new domain or diagrams:
```
cp .dev.vars.example .dev.vars     # once: local login bypass (DEV_BYPASS_AUTH=1)
npm run db:migrate:local           # once per new migration
npm run content:build && npm run seed:local
npm run dev                        # open the URL vite prints (its port, usually http://localhost:5173)
```
Local progress is separate from production; `npm run report -- --local` reports on it.

**(5) Review gate: show the user, then STOP.** Report:
- the topics added or changed (id, title, order, track) and the cards rewritten (old id → new id);
- counts per topic plus the total that validate printed (`N topics, N cards, N questions`);
- 2–3 sample cards (front/back) and one free question with its rubric;
- sources used, plus anything you could not verify.

Do not commit or seed until the user says OK ("ok", "seed đi", "được"). Apply the feedback, re-validate, and show the changes again.

**(6) After the OK:**
```
git add content/ && git commit -m "content: <what was added>"
npm run content:build
npm run seed:remote
```
If the batch added or changed files under `content/*/assets/`, the images ship with the Worker's static assets and `seed:remote` does not deliver them: also run `npm run deploy` (content build + build + `wrangler deploy`; see "Day-2 operations" in `README.md`). Finally, tell the user what is live.

## Rewriting a leech or flagged card

- **Meaning changes** (a better question, a split, a clearer angle): give it a NEW id (`-r2`). Delete the old card from `items.yaml`, because seed retires every id that is no longer present. Then replace the old id in every `relatedCards` (`grep -rn "<old-id>" content`). The new card starts fresh in FSRS. A completed topic's new cards are introduced automatically by the daily top-up.
- **Leeches ALWAYS get a new id** (`-r2`), even for a wording-only fix. Six lapses set `card_state.suspended = 1`, and nothing clears it because seed never touches progress. A leech that keeps its id stays out of every queue forever and keeps showing up in the report.
- **Flagged card that is NOT a leech, typo or wording fix with the same meaning**: keep the id, so the FSRS history is kept. Any meaning change gets a new id, as above.
- A leech usually means the card asks for two things at once, is ambiguous, or tests a definition. Split it, or turn it into a "why / what happens if" question (see the rules).
- Mention each rewrite (old → new, and why) in the step (5) report.

## Editing or removing content

- Removing a topic, card or question = delete it from `content/`. The seed retires it, and user progress is never deleted.
- Changing `order` reorders the lessons that are not done yet. Keep folder NN in sync by renaming the folder, but keep the topic `id` unchanged (the id need not match the folder after a rename).
