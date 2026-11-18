CREATE TABLE `api_keys` (
	`id` varchar(64) NOT NULL,
	`owner_uid` varchar(128) NOT NULL,
	`org_id` varchar(64),
	`name` varchar(100) NOT NULL,
	`key_prefix` varchar(24) NOT NULL,
	`key_hash` char(64) NOT NULL,
	`status` enum('active','revoked') NOT NULL DEFAULT 'active',
	`usage_count` int unsigned NOT NULL DEFAULT 0,
	`last_used_at` datetime(3),
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `api_keys_id` PRIMARY KEY(`id`),
	CONSTRAINT `api_keys_hash_uq` UNIQUE(`key_hash`)
);
--> statement-breakpoint
CREATE TABLE `audit_logs` (
	`id` varchar(64) NOT NULL,
	`actor_uid` varchar(128) NOT NULL,
	`actor_email` varchar(254) NOT NULL,
	`action` varchar(100) NOT NULL,
	`target_type` varchar(60) NOT NULL,
	`target_id` varchar(128) NOT NULL,
	`details` varchar(600) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `audit_logs_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `authoritative_records` (
	`id` varchar(64) NOT NULL,
	`org_id` varchar(64) NOT NULL,
	`reference_number` varchar(128) NOT NULL,
	`sha256_hash` char(64) NOT NULL,
	`document_category` varchar(100) NOT NULL,
	`recipient_name` varchar(140) NOT NULL,
	`issued_date` varchar(40) NOT NULL,
	`status` enum('active','revoked') NOT NULL DEFAULT 'active',
	`created_by_uid` varchar(128) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `authoritative_records_id` PRIMARY KEY(`id`),
	CONSTRAINT `authoritative_records_org_hash_uq` UNIQUE(`org_id`,`sha256_hash`)
);
--> statement-breakpoint
CREATE TABLE `feedback` (
	`id` varchar(64) NOT NULL,
	`submitter_uid` varchar(128),
	`contact_email` varchar(254),
	`category` enum('feature_request','bug_report') NOT NULL,
	`severity_or_priority` enum('low','medium','high') NOT NULL,
	`subject` varchar(140) NOT NULL,
	`message` text NOT NULL,
	`page_context` varchar(60) NOT NULL,
	`status` enum('new','reviewed','resolved') NOT NULL DEFAULT 'new',
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `feedback_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `org_members` (
	`org_id` varchar(64) NOT NULL,
	`uid` varchar(128) NOT NULL,
	`email` varchar(254) NOT NULL,
	`member_role` enum('owner','analyst','viewer') NOT NULL,
	`added_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `org_members_org_id_uid_pk` PRIMARY KEY(`org_id`,`uid`)
);
--> statement-breakpoint
CREATE TABLE `organizations` (
	`id` varchar(64) NOT NULL,
	`name` varchar(140) NOT NULL,
	`official_domain` varchar(253) NOT NULL,
	`sector` varchar(80) NOT NULL,
	`owner_uid` varchar(128) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `organizations_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `shared_reports` (
	`share_id` varchar(128) NOT NULL,
	`reference_id` varchar(64) NOT NULL,
	`type` enum('document','qr','url') NOT NULL,
	`subject_title` varchar(240) NOT NULL,
	`risk_score` tinyint unsigned NOT NULL,
	`risk_classification` enum('Low Risk','Moderate Risk','Elevated Risk','High Risk','Critical Risk') NOT NULL,
	`verification_status` enum('VERIFIED','SAFE INDICATORS','SUSPICIOUS','HIGH RISK','UNVERIFIED','ANALYSIS FAILED') NOT NULL,
	`summary` text NOT NULL,
	`report_payload` json NOT NULL,
	`original_created_at` datetime(3) NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `shared_reports_share_id` PRIMARY KEY(`share_id`)
);
--> statement-breakpoint
CREATE TABLE `users` (
	`uid` varchar(128) NOT NULL,
	`email` varchar(254) NOT NULL,
	`display_name` varchar(120) NOT NULL,
	`role` enum('user','business','admin') NOT NULL DEFAULT 'user',
	`org_id` varchar(64),
	`retention_days` smallint unsigned NOT NULL DEFAULT 90,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	`updated_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `users_uid` PRIMARY KEY(`uid`),
	CONSTRAINT `users_email_uq` UNIQUE(`email`)
);
--> statement-breakpoint
CREATE TABLE `verifications` (
	`id` varchar(64) NOT NULL,
	`reference_id` varchar(64) NOT NULL,
	`owner_uid` varchar(128) NOT NULL,
	`org_id` varchar(64),
	`type` enum('document','qr','url') NOT NULL,
	`subject_title` varchar(240) NOT NULL,
	`risk_score` tinyint unsigned NOT NULL,
	`risk_classification` enum('Low Risk','Moderate Risk','Elevated Risk','High Risk','Critical Risk') NOT NULL,
	`verification_status` enum('VERIFIED','SAFE INDICATORS','SUSPICIOUS','HIGH RISK','UNVERIFIED','ANALYSIS FAILED') NOT NULL,
	`summary` text NOT NULL,
	`sha256_hash` char(64),
	`report_payload` json NOT NULL,
	`created_at` datetime(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
	CONSTRAINT `verifications_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `api_keys` ADD CONSTRAINT `api_keys_owner_uid_users_uid_fk` FOREIGN KEY (`owner_uid`) REFERENCES `users`(`uid`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `authoritative_records` ADD CONSTRAINT `authoritative_records_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `authoritative_records` ADD CONSTRAINT `authoritative_records_created_by_uid_users_uid_fk` FOREIGN KEY (`created_by_uid`) REFERENCES `users`(`uid`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `feedback` ADD CONSTRAINT `feedback_submitter_uid_users_uid_fk` FOREIGN KEY (`submitter_uid`) REFERENCES `users`(`uid`) ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_members` ADD CONSTRAINT `org_members_org_id_organizations_id_fk` FOREIGN KEY (`org_id`) REFERENCES `organizations`(`id`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `org_members` ADD CONSTRAINT `org_members_uid_users_uid_fk` FOREIGN KEY (`uid`) REFERENCES `users`(`uid`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `organizations` ADD CONSTRAINT `organizations_owner_uid_users_uid_fk` FOREIGN KEY (`owner_uid`) REFERENCES `users`(`uid`) ON DELETE restrict ON UPDATE no action;--> statement-breakpoint
ALTER TABLE `verifications` ADD CONSTRAINT `verifications_owner_uid_users_uid_fk` FOREIGN KEY (`owner_uid`) REFERENCES `users`(`uid`) ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE INDEX `api_keys_owner_idx` ON `api_keys` (`owner_uid`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_actor_created_idx` ON `audit_logs` (`actor_uid`,`created_at`);--> statement-breakpoint
CREATE INDEX `audit_logs_created_idx` ON `audit_logs` (`created_at`);--> statement-breakpoint
CREATE INDEX `authoritative_records_hash_idx` ON `authoritative_records` (`sha256_hash`);--> statement-breakpoint
CREATE INDEX `authoritative_records_org_created_idx` ON `authoritative_records` (`org_id`,`created_at`);--> statement-breakpoint
CREATE INDEX `feedback_status_created_idx` ON `feedback` (`status`,`created_at`);--> statement-breakpoint
CREATE INDEX `org_members_uid_idx` ON `org_members` (`uid`);--> statement-breakpoint
CREATE INDEX `organizations_owner_idx` ON `organizations` (`owner_uid`);--> statement-breakpoint
CREATE INDEX `verifications_owner_created_idx` ON `verifications` (`owner_uid`,`created_at`);--> statement-breakpoint
CREATE INDEX `verifications_owner_hash_idx` ON `verifications` (`owner_uid`,`sha256_hash`);--> statement-breakpoint
CREATE INDEX `verifications_created_idx` ON `verifications` (`created_at`);