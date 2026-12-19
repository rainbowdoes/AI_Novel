CREATE TABLE `lore_entries` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`key` text NOT NULL,
	`scope` text NOT NULL,
	`kind` text NOT NULL,
	`name` text NOT NULL,
	`aliases` text NOT NULL,
	`fields` text NOT NULL,
	PRIMARY KEY(`owner`, `book`, `key`)
);
--> statement-breakpoint
CREATE TABLE `lore_heads` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`loreRev` integer NOT NULL,
	`locked` integer NOT NULL,
	`digest` text NOT NULL,
	PRIMARY KEY(`owner`, `book`)
);
--> statement-breakpoint
CREATE TABLE `lore_ops` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`requestId` text NOT NULL,
	`fingerprint` text NOT NULL,
	`receipt` text NOT NULL,
	PRIMARY KEY(`owner`, `book`, `requestId`)
);
