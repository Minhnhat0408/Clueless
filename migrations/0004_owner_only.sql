ALTER TABLE `domains` ADD `owner_only` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `is_owner` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- The first user ever (the one who set the app up) is the owner. Later users are never owners.
UPDATE `users` SET `is_owner` = 1 WHERE `id` = (SELECT MIN(`id`) FROM `users`);
