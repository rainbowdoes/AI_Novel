CREATE TABLE `batch_heads` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`queueRev` integer NOT NULL,
	PRIMARY KEY(`owner`, `book`)
);
--> statement-breakpoint
CREATE TABLE `batch_ops` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`requestId` text NOT NULL,
	`fingerprint` text NOT NULL,
	`receipt` text NOT NULL,
	PRIMARY KEY(`owner`, `book`, `requestId`)
);
--> statement-breakpoint
CREATE TABLE `batch_queue` (
	`owner` text NOT NULL,
	`book` text NOT NULL,
	`chapterNo` integer NOT NULL,
	`status` text NOT NULL,
	`revision` integer NOT NULL,
	`baseNo` integer NOT NULL,
	`baseId` text NOT NULL,
	`title` text NOT NULL,
	`body` text NOT NULL,
	`notes` text NOT NULL,
	`snapshot` text NOT NULL,
	`snapshotQuote` text NOT NULL,
	`hooks` text NOT NULL,
	`audit` text NOT NULL,
	`words` integer NOT NULL,
	`updated` integer NOT NULL,
	`chapterId` text,
	PRIMARY KEY(`owner`, `book`, `chapterNo`)
);
