CREATE TABLE `user_domains` (
	`user_id` integer NOT NULL,
	`domain_id` text NOT NULL,
	`enabled` integer DEFAULT 1 NOT NULL,
	`lessons_per_day` integer,
	PRIMARY KEY(`user_id`, `domain_id`)
);
--> statement-breakpoint
ALTER TABLE `domains` ADD `lessons_per_day` integer DEFAULT 1 NOT NULL;