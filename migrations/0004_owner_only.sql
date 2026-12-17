ALTER TABLE `domains` ADD `owner_only` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `is_owner` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- The first user ever (the one who set the app up) is the owner. Later users are never owners.
UPDATE `users` SET `is_owner` = 1 WHERE `id` = (SELECT MIN(`id`) FROM `users`);
--> statement-breakpoint
-- Fail closed before the next seed runs: the JP domains (built from the owner's own phrasing) are owner-only.
UPDATE `domains` SET `owner_only` = 1 WHERE `id` IN ('jp-biz', 'jp-daily');
