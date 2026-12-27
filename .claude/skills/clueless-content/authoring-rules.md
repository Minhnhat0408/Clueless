# Clueless authoring rules

The goal is understanding that survives months of FSRS review, not coverage. When in doubt, write fewer and deeper items.

## Language

- The app UI is English.
- **Tech domains (`be`, `sd`) and `aws`**: lessons, cards, questions and explanations are in **English** (technical, clear, natural).
- **JP domains (`jp-biz`, `jp-daily`)**: everything is **fully in Japanese**. Explanations are in plain, clear 丁寧体; example sentences are at the register they teach. Vietnamese appears only inside glosses.
- **Vietnamese glosses (JP only)**: `{表層|よみ|nghĩa tiếng Việt}`, or `{表層||nghĩa}` when no reading is needed.
  - Gloss hard business/keigo terms, set phrases whose nuance matters, and kanji words above ~N2. Do not gloss everyday words.
  - About 10–25 per lesson body, a few per card. Keep the meaning short but capture the nuance.
  - NOT allowed: in titles, section names, headings, link/wikilink labels or MCQ choices; nested; a `{` inside a gloss; inside code.
  - A gloss inside a markdown table cell is fine (the renderer masks it).
  - Use ``` fences for code: indented code blocks and `~~~` fences are not recognised as code by the gloss/wikilink parsers.
  - Lessons get an automatic "語彙 / Vocabulary" table, and card backs list their glosses, so do not write a vocabulary list by hand.

## Lessons (`lesson.md`)

- **Mechanism first.** Explain how the thing works inside (data structures, message flow, what the machine actually does) before any list of pros and cons or best practices. A reader should be able to predict behavior they were never told about.
- Order the body as: the problem → the mechanism → the consequences and trade-offs → when to use it and when not → a short worked example (query, config, dialogue, position).
- Diagrams: use fenced ```` ```mermaid ```` blocks.
  - Inside mermaid, never use `;`.
  - In `sequenceDiagram`, no `(` `)` anywhere in its text: messages, participant names/aliases and notes. Rephrase instead (`A->>B: commit, phase 2 of 2PC`).
  - Keep node labels short. In a flowchart, wrap any label that has special characters in quotes (`A["SELECT (cached)"]`).
  - Code blocks (SQL, etc.) may use `;` normally.
- Images (lesson bodies only; never in cards or questions):
  - Local: SVG or PNG files in `content/<domain>/assets/`, referenced as `/content-assets/<domain>/<file>`. Prefer hand-written SVG and keep it small. Mostly for non-tech domains such as chess boards or guitar chord charts.
  - Remote: allowed only as `https://` on exactly `docs.aws.amazon.com`, `d1.awsstatic.com` or `d2908q01vomqb2.cloudfront.net` (no other host, no subdomain, no port, no userinfo). Verify each URL with `curl -sIL <url>`: final `200` and `content-type: image/…`. Put an italic caption line right under every remote image: `*Source: <AWS doc page title>, <page URL>*`. `content:validate` rejects any other host; `npm run content:check-images` fetches every remote URL (run it before deploying).
- **Pre-questions (1–2)** must make the learner commit to a concrete answer before reading: a prediction, a choice or a "what happens if". Do not ask "what is X?". They must be answerable by guessing from experience, and the lesson must resolve them.
  - Good: "Bảng 10 triệu dòng, không có index — `WHERE email = ?` phải làm gì?"
  - Bad: "Index là gì?"
- Length: 400–1600 words of body. If it needs more, split the topic.
- Liên kết giữa bài: `[[topic-id|chữ]]`, chỉ trỏ tới topic có thật (id trong frontmatter của bài đó, không phải id card), tối đa khoảng 5 liên kết mỗi bài, đặt ở chỗ thật sự cần đọc thêm. `[[topic-id]]` không có chữ sẽ hiện tiêu đề bài. Không tự trỏ vào chính bài đang viết. `content:validate` báo lỗi nếu id không tồn tại. Wikilink trong code span hoặc fenced code bị bỏ qua.
- Every claim that carries a number (limits, defaults, complexities, timeouts, version-specific behavior) must be checked against the primary doc first. If you cannot verify a number, drop it or mark it "(engine/version dependent)".
- `sources`: primary docs first (official manuals, RFCs, vendor docs, the original paper), then 1–2 high-quality secondary sources. Use real, public URLs you actually read. JP topics drawn from private sources (meetings, Slack, Anki) use `sources: []`. Never put Gmail or Slack URLs, permalinks or message ids in `sources`, `extra` or anywhere else in content.

## roadmap.sh (BE / SD domains)

- roadmap.sh is the **skeleton only**: the topic list, the order and the curated links. Take them from github.com/kamranahmedse/developer-roadmap at `roadmaps/backend/content/*.md` and `roadmaps/system-design/content/*.md` (303 nodes in total). Read the node `.md` and follow its links as research input.
- The main lesson is **your own, deeper writing**. Never paste or paraphrase-copy roadmap text into the body.
- Set `roadmap:` in the frontmatter to the roadmap page URL.
- **Never in a shared domain** (`visibility: public` or `link`, today `be`): no `## Roadmap.sh` section and no `roadmapSummary`; validate rejects both. Only in an `ownerOnly` domain (`sd`):
- The body may end with a final `## Roadmap.sh` section: the node's summary quoted as a `>` blockquote, plus its links. This is the ONLY place roadmap text may appear. It is allowed under the personal-use license because the repo stays private and the site stays behind Access. Never publish the content.
- Never use roadmap.sh's paid video lessons (Pro).

## Cards (`items.yaml` → `cards`)

- At most **10 cards per topic**. 5–8 is typical.
- Prefer **"why / what happens if / when would you"** cards over definitions. A definition card is acceptable only for a term the rest of the topic depends on.
  - Good: "Điều gì xảy ra với `INSERT` khi bảng có thêm 5 index?"
  - Bad: "Index là gì?"
- One fact per card (minimum information principle). If the back has two independent ideas, split it into two cards.
- The back is short, 1–2 sentences with the key term in **bold**. Put nuance, exceptions and "cũng được: …" alternatives in `extra`.
- `cloze`: hide one key term or number with `{{c1::…}}`. The surrounding sentence must make it unambiguous. The `back` repeats the answer plus a short reason.
  - The answer inside `{{c1::…}}` is shown as **plain text**: markdown in it renders literally (`{{c1::**B-tree**}}` shows the asterisks). The one exception is an answer that is entirely one code span, `{{c1::`EXPLAIN`}}`, which renders as code. Put other formatting outside the cloze: `**{{c1::B-tree}}**`.
- `produce`: the front is a situation or meaning in the domain's content language (Japanese for JP), and the back is the target-language sentence (Japanese for JP, a move or a chord name for other domains, and so on).
- A card must stand alone. It is reviewed months later, outside the lesson, so name the context ("Trong PostgreSQL, …", "Trong cuộc họp với khách, …").

## Questions (`items.yaml` → `questions`)

- **3–6 questions per topic**, mixing `mcq` and `free`. Include at least one `free` question for conceptual topics.
- `mcq`:
  - 3–4 plausible choices. The distractors are real misconceptions, not jokes.
  - Choices are **shuffled on display**, so never write position-dependent options ("Cả A và B", "Tất cả các ý trên", "Không ý nào").
  - `explanation` says why the answer is right AND why the main distractor is wrong.
  - Optional `relatedCards`: the 1–3 cards that teach the tested idea. A wrong answer makes them due now.
- `free`:
  - Ask for an explanation, a trade-off or an application, not recall.
  - `modelAnswer` is a complete answer, 3–6 sentences.
  - `rubric` has **3–4 checkable points**. Each one is a concrete idea a grader can mark as present or absent ("Nêu được ghi chậm vì mọi index phải được cập nhật"), not "trả lời hay".
  - The external grader scores 0–3 against the rubric, so every point must matter.
  - `relatedCards` lists the 1–3 cards that teach the same ideas. When the user scores ≤ 1, those cards become due again.
- Questions are spaced repeatedly. Write them so that remembering the wording does not give away the answer.

## Japanese (`jp-biz`, `jp-daily`)

- Use **real sentences** wherever possible:
  - meeting transcripts in Gmail, read with the chrome-live browser tools (`mcp__chrome-live__*`);
  - the user's Slack JP channels (Slack MCP search/read);
  - the user's Anki decks `Japanese [Now]::*` and `日常会話単語`, read with the anki MCP (`mcp__anki__anki_find_notes` and `anki_get_notes_info`). Read-only: never modify the decks.
  - AI-authored IT-meeting scenarios are allowed to fill gaps; label them as such to yourself, and do not present them as real quotes.
- **Gmail and Slack are client work: take only the phrase pattern, never the business content.**
  - Lift the expression (〜かと思います, 一点、懸念がございまして, …). Rewrite everything around it into a generic IT scenario: no real features, figures, schedules, incidents, system names, client, company, person or project names (use A社, 田中さん, プロジェクトX, ログイン機能).
  - Never paste multi-sentence transcript or message passages, not even anonymised. Quote at most one sentence, already rewritten.
  - Content lives in git and D1 and may be shown to a second user.
- For each pattern, explain in Japanese (plain 丁寧体, hard words glossed): the meaning, the **politeness level** (タメ口 / 丁寧語 / 尊敬語 / 謙譲語), who says it to whom, and what a too-blunt version would sound like.
- Every JP topic includes **`produce` cards**: a situation in Japanese goes on the front ("お客様に丁寧に伝える: …") and the natural Japanese on the back, with acceptable variants in `extra`.
- Readings for hard or rare words go inside the gloss (`{表層|よみ|nghĩa}`), not as `漢字（かんじ）`. Do not add them everywhere.

## AWS domain (`aws`)

The goal is to pass SAA-C03 (around Feb 2027) *and* understand the mechanisms. The full writer brief is `.superpowers/sdd/2026-12-14-english-app-aws-domain/aws-shared.md`.

- **English everywhere**: lesson, cards, questions and explanations (as in the Language section above).
- **Lesson**
  - Body is 1000–1600 words, with ≥ 1 mermaid diagram.
  - Include a `## Exam tips & traps` section covering stem keywords, the classic wrong answer, and the numbers to memorise.
  - Use 2 commit-to-an-answer pre-questions.
- **Cards and questions**
  - 8–10 cards and 3–5 questions.
  - At least 3 questions are SAA-style scenario MCQs:
    - the stem says "MOST cost-effective", "LEAST operational overhead", "MOST highly available", or similar;
    - there are 4 plausible AWS-service choices, and the correct one is not the longest;
    - the explanation says why *each* distractor fails.
  - Exactly 1 `free` question, with 3–4 rubric points.
  - Ids are `aws-NNN-cNN` / `aws-NNN-qNN`.
- **Verification**
  - Check every number against current AWS docs you actually fetched (`curl -sL <docs-url>.md` often works). `sources` = those docs URLs.
  - Where AWS changed anything since the SAA-C03 question pool was written, give both versions: "On the exam, … / As of 2026, …".
- **The user's Obsidian SAA notes** (`~/Documents/Obsidian Vault/90 - AWS SAA-C03/`) are source material only. Never copy their text.
- **Wikilinks**: ≤ 5 `[[aws-…]]` per lesson.

## Self-check before showing the user (step 5)

- [ ] `npm run content:validate` and `npm run content:build` both pass.
- [ ] Every new topic has ≤ 10 cards and 3–6 questions, and every `free` question has a rubric of 3–4 checkable points. Validate does not check these.
- [ ] Every `relatedCards` id exists in the content, and no id was reused, including ids that were rewritten or deleted.
- [ ] Every number and limit in the lessons and cards was verified against a primary doc, and the doc is listed in `sources`.
- [ ] No roadmap.sh text appears outside the final `## Roadmap.sh` section.
- [ ] Mermaid blocks have no `;`, and sequence diagrams have no `(` `)` anywhere in their text (messages, participants, notes).
- [ ] The pre-questions force a concrete answer, and the lesson answers them.
- [ ] MCQs have no position-dependent choices, and the explanation covers the main distractor.
- [ ] JP: the sentences are real or plausible, there are `produce` cards, and the nuance is explained in Japanese with glosses that follow the Language rules.
- [ ] Language: tech/aws content is English; JP content has no Vietnamese outside glosses, and no gloss in a title, heading, link label, MCQ choice, code or nested.
- [ ] Gmail/Slack material:
  - only phrase patterns were taken, and the business content was rewritten as a generic scenario;
  - there are no real names, features, figures, schedules, incidents or system names;
  - there are no multi-sentence passages;
  - there are no Gmail or Slack URLs, permalinks or message ids anywhere.
- [ ] Images: local ones use `/content-assets/<domain>/…` and the files exist under `content/<domain>/assets/`; remote ones are only on the three AWS hosts above, checked with `curl -sIL` (200, `image/*`), each with an italic `*Source: …*` caption line, and none in cards or questions.
