CREATE TABLE `course_reports` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`domain_id` text NOT NULL,
	`user_id` integer NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	`resolved_at` text
);
--> statement-breakpoint
CREATE INDEX `course_reports_domain_idx` ON `course_reports` (`domain_id`);--> statement-breakpoint
ALTER TABLE `domains` ADD `visibility` text DEFAULT 'private' NOT NULL;--> statement-breakpoint
ALTER TABLE `domains` ADD `share_slug` text;--> statement-breakpoint
ALTER TABLE `domains` ADD `summary` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `domains` ADD `description` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `domains` ADD `language` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `domains` ADD `taken_down_at` text;--> statement-breakpoint
CREATE UNIQUE INDEX `domains_share_slug_unique` ON `domains` (`share_slug`);--> statement-breakpoint
ALTER TABLE `user_domains` ADD `joined` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `user_domains` ADD `joined_at` text;--> statement-breakpoint
ALTER TABLE `users` ADD `display_name` text;--> statement-breakpoint
-- Only Backend is in the catalog; every other seed domain is the app owner's alone. Fail closed before the next seed runs.
UPDATE `domains` SET `owner_only` = 1 WHERE `author_id` IS NULL AND `id` <> 'be';--> statement-breakpoint
-- Until now every user had every visible seed domain; from here on only joined ones. Keep what existing users had.
INSERT INTO `user_domains` (`user_id`, `domain_id`, `enabled`, `joined`, `joined_at`)
  SELECT u.`id`, d.`id`, 1, 1, strftime('%Y-%m-%dT%H:%M:%fZ', 'now') FROM `users` u JOIN `domains` d
  WHERE d.`author_id` IS NULL AND d.`owner_only` = 0
  ON CONFLICT(`user_id`, `domain_id`) DO UPDATE SET `joined` = 1, `joined_at` = excluded.`joined_at`;--> statement-breakpoint
-- The seed courses are the app owner's work: they show under this name.
UPDATE `users` SET `display_name` = 'MinhMatMong' WHERE `is_owner` = 1 AND `display_name` IS NULL;
