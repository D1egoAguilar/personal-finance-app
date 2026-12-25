CREATE TABLE `accounts` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`institution` text,
	`kind` text NOT NULL,
	`subtype` text NOT NULL,
	`currency` text DEFAULT 'MXN' NOT NULL,
	`last4` text,
	`parent_account_id` text,
	`is_liquid` integer DEFAULT false NOT NULL,
	`is_system` integer DEFAULT false NOT NULL,
	`system_key` text,
	`archived_at` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	CONSTRAINT "accounts_last4_chk" CHECK("accounts"."last4" IS NULL OR (length("accounts"."last4") = 4 AND "accounts"."last4" GLOB '[0-9][0-9][0-9][0-9]')),
	CONSTRAINT "accounts_liquid_chk" CHECK("accounts"."is_liquid" = 0 OR "accounts"."kind" = 'asset')
);
--> statement-breakpoint
CREATE UNIQUE INDEX `accounts_system_key_unique` ON `accounts` (`system_key`);--> statement-breakpoint
CREATE TABLE `app_settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `audit_log` (
	`id` text PRIMARY KEY NOT NULL,
	`entity` text NOT NULL,
	`entity_id` text NOT NULL,
	`action` text NOT NULL,
	`before_json` text,
	`after_json` text,
	`reason` text,
	`at` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `audit_entity_idx` ON `audit_log` (`entity`,`entity_id`);--> statement-breakpoint
CREATE TABLE `backups` (
	`id` text PRIMARY KEY NOT NULL,
	`created_at` text NOT NULL,
	`file_path` text NOT NULL,
	`size_bytes` integer NOT NULL,
	`sha256` text NOT NULL,
	`kind` text NOT NULL,
	`note` text
);
--> statement-breakpoint
CREATE TABLE `balance_snapshots` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`as_of` text NOT NULL,
	`balance_cents` integer NOT NULL,
	`certainty` text NOT NULL,
	`source_id` text,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `snapshots_account_idx` ON `balance_snapshots` (`account_id`,`as_of`);--> statement-breakpoint
CREATE TABLE `budgets` (
	`id` text PRIMARY KEY NOT NULL,
	`category_id` text NOT NULL,
	`limit_cents` integer NOT NULL,
	`alert_pct` integer DEFAULT 80 NOT NULL,
	`start_month` text NOT NULL,
	`end_month` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "budgets_limit_chk" CHECK("budgets"."limit_cents" > 0),
	CONSTRAINT "budgets_alert_chk" CHECK("budgets"."alert_pct" BETWEEN 1 AND 100)
);
--> statement-breakpoint
CREATE INDEX `budgets_category_idx` ON `budgets` (`category_id`,`start_month`);--> statement-breakpoint
CREATE TABLE `card_statements` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`closing_date` text NOT NULL,
	`due_date` text NOT NULL,
	`statement_balance_cents` integer,
	`minimum_payment_cents` integer,
	`no_interest_payment_cents` integer,
	`status` text DEFAULT 'pendiente' NOT NULL,
	`status_at` text,
	`note` text,
	`source_id` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `card_statements_uq` ON `card_statements` (`account_id`,`closing_date`);--> statement-breakpoint
CREATE TABLE `categories` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`parent_id` text,
	`color` text,
	`is_system` integer DEFAULT false NOT NULL,
	`system_key` text,
	`exclude_from_averages` integer DEFAULT false NOT NULL,
	`archived_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `categories_system_key_unique` ON `categories` (`system_key`);--> statement-breakpoint
CREATE UNIQUE INDEX `categories_name_kind_uq` ON `categories` (`name`,`kind`);--> statement-breakpoint
CREATE TABLE `conflicts` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text,
	`topic` text NOT NULL,
	`entity` text,
	`entity_id` text,
	`values_json` text NOT NULL,
	`note` text,
	`status` text DEFAULT 'abierto' NOT NULL,
	`resolution` text,
	`resolved_at` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `conflicts_code_unique` ON `conflicts` (`code`);--> statement-breakpoint
CREATE TABLE `credit_card_terms` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`statement_day` integer NOT NULL,
	`due_day` integer NOT NULL,
	`credit_limit_cents` integer,
	`effective_from` text NOT NULL,
	`certainty` text NOT NULL,
	`source_id` text,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "terms_statement_day_chk" CHECK("credit_card_terms"."statement_day" BETWEEN 1 AND 31),
	CONSTRAINT "terms_due_day_chk" CHECK("credit_card_terms"."due_day" BETWEEN 1 AND 31)
);
--> statement-breakpoint
CREATE INDEX `terms_account_idx` ON `credit_card_terms` (`account_id`,`effective_from`);--> statement-breakpoint
CREATE TABLE `debts` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`debt_type` text NOT NULL,
	`status` text DEFAULT 'pendiente_confirmacion' NOT NULL,
	`status_confirmed_at` text,
	`status_source_id` text,
	`status_note` text,
	`annual_rate_bp` integer,
	`strategy_order` integer,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`status_source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE UNIQUE INDEX `debts_account_id_unique` ON `debts` (`account_id`);--> statement-breakpoint
CREATE TABLE `goal_contributions` (
	`id` text PRIMARY KEY NOT NULL,
	`goal_id` text NOT NULL,
	`date` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`transaction_id` text,
	`note` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "contrib_nonzero_chk" CHECK("goal_contributions"."amount_cents" <> 0)
);
--> statement-breakpoint
CREATE INDEX `contrib_goal_idx` ON `goal_contributions` (`goal_id`,`date`);--> statement-breakpoint
CREATE TABLE `goals` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`target_cents` integer NOT NULL,
	`target_date` text,
	`monthly_contribution_cents` integer,
	`account_id` text,
	`priority` integer DEFAULT 3 NOT NULL,
	`status` text DEFAULT 'activa' NOT NULL,
	`description` text,
	`source_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "goals_target_chk" CHECK("goals"."target_cents" > 0),
	CONSTRAINT "goals_priority_chk" CHECK("goals"."priority" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE `import_batches` (
	`id` text PRIMARY KEY NOT NULL,
	`filename` text NOT NULL,
	`account_id` text NOT NULL,
	`status` text NOT NULL,
	`raw_text` text NOT NULL,
	`mapping_json` text,
	`row_count` integer DEFAULT 0 NOT NULL,
	`imported_count` integer DEFAULT 0 NOT NULL,
	`source_id` text,
	`created_at` text NOT NULL,
	`confirmed_at` text,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `import_rows` (
	`id` text PRIMARY KEY NOT NULL,
	`batch_id` text NOT NULL,
	`idx` integer NOT NULL,
	`raw_json` text NOT NULL,
	`date` text,
	`description` text,
	`amount_cents` integer,
	`kind` text,
	`category_id` text,
	`counter_account_id` text,
	`category_suggested` integer DEFAULT false NOT NULL,
	`decision` text DEFAULT 'importar' NOT NULL,
	`flag` text,
	`flag_detail` text,
	`duplicate_of_transaction_id` text,
	`transaction_id` text,
	FOREIGN KEY (`batch_id`) REFERENCES `import_batches`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`counter_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`duplicate_of_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `import_rows_batch_idx` ON `import_rows` (`batch_id`,`idx`);--> statement-breakpoint
CREATE TABLE `installment_plans` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`billing_account_id` text,
	`kind` text NOT NULL,
	`description` text NOT NULL,
	`purchase_date` text,
	`original_cents` integer,
	`months` integer NOT NULL,
	`installment_cents` integer NOT NULL,
	`billed_count` integer NOT NULL,
	`remaining_cents` integer NOT NULL,
	`as_of` text NOT NULL,
	`annual_rate_bp` integer DEFAULT 0 NOT NULL,
	`due_day` integer,
	`status` text DEFAULT 'activo' NOT NULL,
	`certainty` text NOT NULL,
	`source_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`billing_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "plans_months_chk" CHECK("installment_plans"."months" >= 1),
	CONSTRAINT "plans_billed_chk" CHECK("installment_plans"."billed_count" >= 0 AND "installment_plans"."billed_count" <= "installment_plans"."months"),
	CONSTRAINT "plans_remaining_chk" CHECK("installment_plans"."remaining_cents" >= 0),
	CONSTRAINT "plans_installment_chk" CHECK("installment_plans"."installment_cents" > 0),
	CONSTRAINT "plans_due_day_chk" CHECK("installment_plans"."due_day" IS NULL OR "installment_plans"."due_day" BETWEEN 1 AND 31)
);
--> statement-breakpoint
CREATE TABLE `pending_items` (
	`id` text PRIMARY KEY NOT NULL,
	`entity` text,
	`entity_id` text,
	`question` text NOT NULL,
	`detail` text,
	`due_date` text,
	`source_id` text,
	`status` text DEFAULT 'abierto' NOT NULL,
	`resolution` text,
	`resolved_at` text,
	`created_at` text NOT NULL,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `planned_purchases` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`estimated_price_cents` integer NOT NULL,
	`priority` integer DEFAULT 3 NOT NULL,
	`category_id` text,
	`desired_date` text,
	`payment_method` text DEFAULT 'contado' NOT NULL,
	`msi_months` integer,
	`annual_rate_bp` integer,
	`card_account_id` text,
	`status` text DEFAULT 'idea' NOT NULL,
	`goal_id` text,
	`transaction_id` text,
	`url` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`card_account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "purchases_price_chk" CHECK("planned_purchases"."estimated_price_cents" > 0),
	CONSTRAINT "purchases_priority_chk" CHECK("planned_purchases"."priority" BETWEEN 1 AND 5)
);
--> statement-breakpoint
CREATE TABLE `postings` (
	`id` text PRIMARY KEY NOT NULL,
	`transaction_id` text NOT NULL,
	`account_id` text,
	`category_id` text,
	`amount_cents` integer NOT NULL,
	`memo` text,
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "postings_one_ref_chk" CHECK(("postings"."account_id" IS NULL) <> ("postings"."category_id" IS NULL)),
	CONSTRAINT "postings_nonzero_chk" CHECK("postings"."amount_cents" <> 0)
);
--> statement-breakpoint
CREATE INDEX `postings_tx_idx` ON `postings` (`transaction_id`);--> statement-breakpoint
CREATE INDEX `postings_account_idx` ON `postings` (`account_id`);--> statement-breakpoint
CREATE INDEX `postings_category_idx` ON `postings` (`category_id`);--> statement-breakpoint
CREATE TABLE `reconciliations` (
	`id` text PRIMARY KEY NOT NULL,
	`account_id` text NOT NULL,
	`snapshot_id` text NOT NULL,
	`ledger_balance_cents` integer NOT NULL,
	`difference_cents` integer NOT NULL,
	`status` text NOT NULL,
	`adjustment_transaction_id` text,
	`at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`snapshot_id`) REFERENCES `balance_snapshots`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`adjustment_transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `recurring_rules` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`kind` text NOT NULL,
	`amount_cents` integer NOT NULL,
	`account_id` text,
	`category_id` text,
	`frequency` text NOT NULL,
	`day_of_month` integer,
	`weekend_adjust` text DEFAULT 'ninguno' NOT NULL,
	`start_date` text NOT NULL,
	`end_date` text,
	`active` integer DEFAULT true NOT NULL,
	`certainty` text NOT NULL,
	`source_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`account_id`) REFERENCES `accounts`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`category_id`) REFERENCES `categories`(`id`) ON UPDATE no action ON DELETE no action,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action,
	CONSTRAINT "rules_amount_chk" CHECK("recurring_rules"."amount_cents" > 0),
	CONSTRAINT "rules_day_chk" CHECK("recurring_rules"."day_of_month" IS NULL OR "recurring_rules"."day_of_month" BETWEEN 1 AND 31)
);
--> statement-breakpoint
CREATE TABLE `sources` (
	`id` text PRIMARY KEY NOT NULL,
	`code` text,
	`label` text NOT NULL,
	`kind` text NOT NULL,
	`source_date` text,
	`notes` text,
	`created_at` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `sources_code_unique` ON `sources` (`code`);--> statement-breakpoint
CREATE TABLE `tags` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tags_name_unique` ON `tags` (`name`);--> statement-breakpoint
CREATE TABLE `transaction_tags` (
	`transaction_id` text NOT NULL,
	`tag_id` text NOT NULL,
	PRIMARY KEY(`transaction_id`, `tag_id`),
	FOREIGN KEY (`transaction_id`) REFERENCES `transactions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`tag_id`) REFERENCES `tags`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `transactions` (
	`id` text PRIMARY KEY NOT NULL,
	`date` text NOT NULL,
	`description` text NOT NULL,
	`type` text NOT NULL,
	`payment_method` text,
	`notes` text,
	`certainty` text DEFAULT 'confirmado' NOT NULL,
	`source_id` text,
	`is_recurring` integer DEFAULT false NOT NULL,
	`trip_id` text,
	`dedup_hash` text NOT NULL,
	`external_id` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	`deleted_at` text,
	FOREIGN KEY (`source_id`) REFERENCES `sources`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE INDEX `tx_date_idx` ON `transactions` (`date`);--> statement-breakpoint
CREATE INDEX `tx_dedup_idx` ON `transactions` (`dedup_hash`);--> statement-breakpoint
CREATE TABLE `trip_budget_items` (
	`id` text PRIMARY KEY NOT NULL,
	`trip_id` text NOT NULL,
	`bucket` text NOT NULL,
	`planned_cents` integer NOT NULL,
	`notes` text,
	FOREIGN KEY (`trip_id`) REFERENCES `trips`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "trip_item_chk" CHECK("trip_budget_items"."planned_cents" >= 0)
);
--> statement-breakpoint
CREATE UNIQUE INDEX `trip_bucket_uq` ON `trip_budget_items` (`trip_id`,`bucket`);--> statement-breakpoint
CREATE TABLE `trips` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`destination` text,
	`start_date` text NOT NULL,
	`end_date` text,
	`status` text DEFAULT 'planeado' NOT NULL,
	`goal_id` text,
	`notes` text,
	`created_at` text NOT NULL,
	`updated_at` text NOT NULL,
	FOREIGN KEY (`goal_id`) REFERENCES `goals`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`locale` text DEFAULT 'es-MX' NOT NULL,
	`currency` text DEFAULT 'MXN' NOT NULL,
	`created_at` text NOT NULL
);
