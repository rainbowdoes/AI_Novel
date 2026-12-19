CREATE TABLE `reading_state` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`pos` text NOT NULL,
	`read` integer NOT NULL,
	`marks` text NOT NULL,
	`updated` integer NOT NULL,
	PRIMARY KEY(`owner`, `book`)
);
--> statement-breakpoint
ALTER TABLE `batch_queue` ADD `summary` text DEFAULT '' NOT NULL;