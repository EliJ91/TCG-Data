CREATE TABLE `tcg_marketplace_parts` (
	`owner` text NOT NULL,
	`part` integer NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`owner`, `part`)
) WITHOUT ROWID;
