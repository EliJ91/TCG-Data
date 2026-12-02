CREATE TABLE `sortswift_csv_parts` (
	`owner` text NOT NULL,
	`part` integer NOT NULL,
	`data` text NOT NULL,
	PRIMARY KEY(`owner`, `part`)
) WITHOUT ROWID;
