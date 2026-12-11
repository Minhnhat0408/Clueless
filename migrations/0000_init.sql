CREATE TABLE `card_flags` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`card_id` text NOT NULL,
	`reason` text NOT NULL,
	`created_at` text NOT NULL,
	`resolved_at` text
);
--> statement-breakpoint
CREATE TABLE `card_state` (
	`user_id` integer NOT NULL,
	`card_id` text NOT NULL,
	`fsrs_json` text NOT NULL,
	`due_at` text NOT NULL,
	`introduced_day` text,
	`suspended` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `card_id`)
);
--> statement-breakpoint
CREATE INDEX `card_state_user_due_idx` ON `card_state` (`user_id`,`due_at`);--> statement-breakpoint
CREATE TABLE `cards` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`kind` text NOT NULL,
	`front` text NOT NULL,
	`back` text NOT NULL,
	`extra` text,
	`retired` integer DEFAULT 0 NOT NULL,
	`seed_rev` integer
);
--> statement-breakpoint
CREATE INDEX `cards_topic_id_idx` ON `cards` (`topic_id`);--> statement-breakpoint
CREATE TABLE `day_flags` (
	`user_id` integer NOT NULL,
	`study_day` text NOT NULL,
	`busy` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`user_id`, `study_day`)
);
--> statement-breakpoint
CREATE TABLE `domains` (
	`id` text PRIMARY KEY NOT NULL,
	`track_id` text NOT NULL,
	`name` text NOT NULL,
	`order_index` integer NOT NULL,
	`retired` integer DEFAULT 0 NOT NULL,
	`seed_rev` integer
);
--> statement-breakpoint
CREATE INDEX `domains_track_id_idx` ON `domains` (`track_id`);--> statement-breakpoint
CREATE TABLE `notification_log` (
	`user_id` integer NOT NULL,
	`kind` text NOT NULL,
	`study_day` text NOT NULL,
	`sent_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `kind`, `study_day`)
);
--> statement-breakpoint
CREATE TABLE `push_subscriptions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`endpoint` text NOT NULL,
	`p256dh` text NOT NULL,
	`auth` text NOT NULL,
	`created_at` text NOT NULL,
	`fail_count` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `push_subscriptions_endpoint_unique` ON `push_subscriptions` (`endpoint`);--> statement-breakpoint
CREATE TABLE `question_state` (
	`user_id` integer NOT NULL,
	`question_id` text NOT NULL,
	`fsrs_json` text NOT NULL,
	`due_at` text NOT NULL,
	PRIMARY KEY(`user_id`, `question_id`)
);
--> statement-breakpoint
CREATE TABLE `questions` (
	`id` text PRIMARY KEY NOT NULL,
	`topic_id` text NOT NULL,
	`kind` text NOT NULL,
	`prompt` text NOT NULL,
	`choices_json` text,
	`answer_index` integer,
	`explanation` text,
	`model_answer` text,
	`rubric_json` text,
	`related_card_ids_json` text,
	`retired` integer DEFAULT 0 NOT NULL,
	`seed_rev` integer
);
--> statement-breakpoint
CREATE INDEX `questions_topic_id_idx` ON `questions` (`topic_id`);--> statement-breakpoint
CREATE TABLE `review_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`client_review_id` text NOT NULL,
	`card_id` text NOT NULL,
	`rating` integer NOT NULL,
	`reviewed_at` text NOT NULL,
	`study_day` text NOT NULL,
	`duration_ms` integer,
	`revlog_json` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `review_log_client_review_id_unique` ON `review_log` (`client_review_id`);--> statement-breakpoint
CREATE INDEX `review_log_user_day_idx` ON `review_log` (`user_id`,`study_day`);--> statement-breakpoint
CREATE TABLE `settings` (
	`user_id` integer NOT NULL,
	`key` text NOT NULL,
	`value_json` text NOT NULL,
	PRIMARY KEY(`user_id`, `key`)
);
--> statement-breakpoint
CREATE TABLE `test_attempts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`user_id` integer NOT NULL,
	`client_attempt_id` text NOT NULL,
	`question_id` text NOT NULL,
	`study_day` text NOT NULL,
	`answered_at` text NOT NULL,
	`user_answer` text,
	`choice_index` integer,
	`score` integer,
	`grader` text,
	`note` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `test_attempts_client_attempt_id_unique` ON `test_attempts` (`client_attempt_id`);--> statement-breakpoint
CREATE TABLE `topic_progress` (
	`user_id` integer NOT NULL,
	`topic_id` text NOT NULL,
	`started_at` text,
	`completed_at` text,
	`completed_day` text,
	`pre_answers_json` text,
	PRIMARY KEY(`user_id`, `topic_id`)
);
--> statement-breakpoint
CREATE TABLE `topics` (
	`id` text PRIMARY KEY NOT NULL,
	`domain_id` text NOT NULL,
	`title` text NOT NULL,
	`order_index` integer NOT NULL,
	`roadmap_url` text,
	`lesson_md` text NOT NULL,
	`pre_questions_json` text NOT NULL,
	`sources_json` text NOT NULL,
	`retired` integer DEFAULT 0 NOT NULL,
	`seed_rev` integer
);
--> statement-breakpoint
CREATE INDEX `topics_domain_id_idx` ON `topics` (`domain_id`);--> statement-breakpoint
CREATE TABLE `tracks` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`lessons_per_day` integer NOT NULL,
	`order_index` integer NOT NULL,
	`retired` integer DEFAULT 0 NOT NULL,
	`seed_rev` integer
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`email` text NOT NULL,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `users_email_unique` ON `users` (`email`);