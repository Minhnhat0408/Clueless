ALTER TABLE `topics` ADD `planned` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `topics` ADD `section` text;--> statement-breakpoint
ALTER TABLE `topics` ADD `roadmap_summary` text;