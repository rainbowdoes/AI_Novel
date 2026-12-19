CREATE TABLE `books` (
	`owner` text NOT NULL,
	`id` text NOT NULL,
	`rev` integer NOT NULL,
	`title` text NOT NULL,
	`genre` text NOT NULL,
	`total` integer NOT NULL,
	`updated` integer NOT NULL,
	PRIMARY KEY(`owner`, `id`)
);
--> statement-breakpoint
CREATE TABLE `pages` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`part` integer NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`owner`, `book`, `part`)
);
