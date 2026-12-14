# Clueless: English app, AWS SAA-C03 domain, domain toggles, glossed Japanese

Status: approved 2026-12-14 (user added per-domain pacing)

## Why
- The user takes **AWS SAA-C03 around Feb 2027** (in Vietnam). They finished the course months ago and forgot much of it. They need solid review and exam-style practice. The exam is in English, so the material must be English.
- They want the **whole app in English**, not only AWS.
- **Japanese content becomes fully Japanese.** Hard words and phrases carry a **Vietnamese gloss**, because they sometimes read Japanese without catching a word's or phrase's exact meaning.
- They want to **choose which domains to study**.

## Goals
1. **Per-domain study settings.** Each domain in Settings gets:
   - an **on/off toggle**. Off means no new lessons, no reviews and no tests from that domain. Progress is kept, and turning the domain back on resumes where it stopped.
   - a **lessons-per-day number** (0 = review only, no new lessons).

   Pacing moves from tracks to domains. Tracks stay as display grouping only.
2. **New track/domain "AWS SAA-C03" (English).**
   - Built from the user's Obsidian notes (`90 - AWS SAA-C03/`, 110 notes, ~200k words), merged/split into ~85–95 lessons.
   - Cards plus scenario-style exam questions.
   - Finishable by end of January.
3. **UI in English.** Every page, label, toast, empty state and push text, plus the AI-grading prompts.
4. **Existing tech content in English.** Rewrite the 35 written BE/SD lessons with their cards and questions; translate planned-topic titles and section names. Card/question ids are kept so FSRS history survives.
5. **Japanese content in Japanese, with Vietnamese glosses (option B, user's choice).**
   - Glossed terms are underlined. Tap one to see its reading and Vietnamese meaning.
   - Each lesson ends with an auto-generated vocab table.
   - A card shows glosses for its marked terms on the back.

## Non-goals / anti-goals
- **No i18n framework or language switcher.** The app is English-only, and strings are translated in place (YAGNI).
- **No copying of Obsidian notes verbatim.** Lessons are rewritten to the app's format. Notes are the source, and AWS docs are the authority for numbers.
- **Failure:** losing any review history, or AWS numbers that are stale or wrong.
- **No full mock-exam mode in this round.** The Test page's existing question flow is used. A 65-question timed mock is a possible follow-up.

## Decisions
**Pacing**
- Each domain has a default lessons/day in `domains.yaml`, which the user overrides in Settings:
  - be 1, sd 1;
  - jp-biz 1, jp-daily 1;
  - aws 2.
- Note: SD topics used to be interleaved with BE in roadmap order. With per-domain pacing, SD runs its own queue.
- AWS is its own track/domain `aws`. ~90 lessons at 2/day take ~45 days (mid-Dec to end of Jan), leaving February for review and practice.

**AWS lesson order and content**
- Lessons follow the Cantrill/Obsidian order: IAM → S3 → VPC → EC2 → … → ML.
- AWS Fundamentals (Cantrill section 4) has no note. Claude writes ~3 lessons for it from AWS docs and puts them first.
- Every number is re-checked against current AWS docs at writing time.
- Questions are **SAA-C03 scenario style**: "most cost-effective", "least operational overhead", etc. They are single-answer MCQ, because the schema has no multi-response type.
- Each lesson ends with an "Exam tips and traps" section.

**Gloss syntax**
- Inline markup in markdown: `{懸念|けねん|mối lo ngại}`. The middle reading is optional: `{懸念||mối lo ngại}`.
- It renders as an underlined term with a tap popover.
- The vocab table is generated from all glosses in the lesson.
- The validator checks the syntax.

**Japanese lessons**
- 11 lessons: jp-biz 6, jp-daily 5.
- Body, pre-questions, cards and questions are rewritten in Japanese, with glosses on the terms a learner might misread.
- Free-question rubrics stay readable by the AI grader.

**Grading prompts**
- English frame for all domains.
- JP free answers are judged on Japanese, and the feedback is in English with Vietnamese glosses where useful.

**Authoring rules**
- `clueless-content` skill and `authoring-rules.md` are updated:
  - tech = English;
  - JP = Japanese + glosses;
  - AWS-specific rules (verify vs AWS docs, exam scenario style).

**Deploy**
- Each phase is deployed only on the user's OK. The deploy order is unchanged: migrate → deploy → seed.

## Phases (in order)
1. **Per-domain toggles + lessons/day + AWS track scaffold.** Code only:
   - settings, per-domain new-lesson picking, filters in today/review/test, Settings UI;
   - `aws` track/domain in `domains.yaml`.
2. **AWS content**, in batches by Cantrill section. The user can study as batches land.
3. **UI → English.** About 313 Vietnamese string lines in 34 files.
4. **Tech content → English.** 35 lessons plus planned titles and sections.
5. **Gloss feature + JP content → Japanese.** 11 lessons.

## Left to the builder
- Per-domain settings are stored in a table `user_domains(user_id, domain_id, enabled, lessons_per_day)`, decided with the user 2026-12-14 as the future subscription table for shared domains. `lessonsPerDay` moves from the track to the domain in `domains.yaml` and the DB (migration).
- Whether the Library shows disabled domains dimmed or hidden. Proposal: dimmed, still readable.
- Exact merge/split of Obsidian notes into lessons. Target 1000–1600 words per lesson, 8–10 cards, 3–5 questions.
