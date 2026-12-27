-- Queries for `npm run report` (scripts/report.ts). Each block starts with `-- name: <key>`.
-- Placeholders substituted by the script (validated numbers/dates only, never free text):
--   :user_id  integer users.id        :since  'YYYY-MM-DD' (quoted by the script), first study day of the 30-day window
-- No json_extract on fsrs_json: lapses are parsed in Node (global constraint).
-- Seed content only (author_id IS NULL): the report plans seed batches, so lessons users wrote are left out.

-- name: topics
-- Live written (not planned) topics in getMastery's order (src/worker/services/progress.ts).
SELECT t.id AS id, t.title AS title, d.name AS domain
FROM topics t
JOIN domains d ON d.id = t.domain_id AND d.retired = 0
JOIN tracks tr ON tr.id = d.track_id AND tr.retired = 0
WHERE t.retired = 0 AND t.planned = 0 AND d.author_id IS NULL
ORDER BY tr.order_index, d.order_index, t.order_index, t.id;

-- name: attempts
-- Mirrors getMastery: graded attempts only (score IS NOT NULL), retired questions excluded, newest first
-- (answered_at DESC, id DESC). The mean of the newest 5 per topic is computed in Node via
-- masteryFromAttempts (src/core/mastery.ts), the same function getMastery uses.
SELECT q.topic_id AS topic_id, a.score AS score
FROM test_attempts a
JOIN questions q ON q.id = a.question_id AND q.retired = 0 AND q.author_id IS NULL
WHERE a.user_id = :user_id AND a.score IS NOT NULL
ORDER BY a.answered_at DESC, a.id DESC;

-- name: flags
-- Unresolved flags on live (non-retired) cards: rewriting a card retires it, so old flags drop out.
SELECT f.card_id AS card_id, c.front AS front, f.reason AS reason, f.created_at AS created_at
FROM card_flags f
JOIN cards c ON c.id = f.card_id AND c.retired = 0 AND c.author_id IS NULL
WHERE f.user_id = :user_id AND f.resolved_at IS NULL
ORDER BY f.created_at DESC, f.id DESC;

-- name: leeches
-- Suspended live cards; lapses are read from fsrs_json in Node.
SELECT s.card_id AS card_id, c.front AS front, s.fsrs_json AS fsrs_json
FROM card_state s
JOIN cards c ON c.id = s.card_id AND c.retired = 0 AND c.author_id IS NULL
WHERE s.user_id = :user_id AND s.suspended = 1;

-- name: grading_notes
-- Weak (score <= 1) graded answers in the last 30 study days on live questions, newest first, max 20.
SELECT a.question_id AS question_id, q.prompt AS prompt, a.score AS score, a.note AS note, a.study_day AS day
FROM test_attempts a
JOIN questions q ON q.id = a.question_id AND q.retired = 0 AND q.author_id IS NULL
WHERE a.user_id = :user_id AND a.score IS NOT NULL AND a.score <= 1 AND a.study_day >= :since
ORDER BY a.answered_at DESC, a.id DESC
LIMIT 20;

-- name: runway
-- Per live track with a live seed domain: live written (not planned) seed topics the user has not completed
-- (such a track is listed even with 0 left). The track that only holds users' own courses is not listed.
-- Otherwise the same rule as the Today runway (src/worker/services/today.ts).
SELECT tr.id AS track_id,
  (SELECT COUNT(*)
   FROM topics t
   JOIN domains d ON d.id = t.domain_id AND d.retired = 0
   WHERE d.track_id = tr.id AND d.author_id IS NULL AND t.retired = 0 AND t.planned = 0
     AND NOT EXISTS (
       SELECT 1 FROM topic_progress p
       WHERE p.user_id = :user_id AND p.topic_id = t.id AND p.completed_at IS NOT NULL
     )) AS remaining_topics
FROM tracks tr
WHERE tr.retired = 0
  AND EXISTS (SELECT 1 FROM domains sd WHERE sd.track_id = tr.id AND sd.retired = 0 AND sd.author_id IS NULL)
ORDER BY tr.order_index, tr.id;

-- name: reviews
-- Reviews of seed cards in the last 30 study days; retention (Review-state share not rated Again) is computed
-- in Node like getProgress (which also counts the user's own cards).
SELECT rating, revlog_json
FROM review_log
WHERE user_id = :user_id AND study_day >= :since
  AND NOT EXISTS (SELECT 1 FROM cards c WHERE c.id = review_log.card_id AND c.author_id IS NOT NULL);
