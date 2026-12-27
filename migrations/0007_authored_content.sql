CREATE TABLE `lesson_drafts` (
	`topic_id` text PRIMARY KEY NOT NULL,
	`user_id` integer NOT NULL,
	`domain_id` text NOT NULL,
	`order_index` integer NOT NULL,
	`payload_json` text NOT NULL,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `lesson_drafts_user_idx` ON `lesson_drafts` (`user_id`,`domain_id`);--> statement-breakpoint
ALTER TABLE `cards` ADD `author_id` integer;--> statement-breakpoint
ALTER TABLE `domains` ADD `author_id` integer;--> statement-breakpoint
ALTER TABLE `domains` ADD `removed_at` text;--> statement-breakpoint
CREATE INDEX `domains_author_id_idx` ON `domains` (`author_id`);--> statement-breakpoint
ALTER TABLE `questions` ADD `author_id` integer;--> statement-breakpoint
ALTER TABLE `topics` ADD `author_id` integer;