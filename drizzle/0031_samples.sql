CREATE TABLE `sampleLimits` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`productName` varchar(255) NOT NULL,
	`maxQuantity` int NOT NULL,
	`periodDays` int NOT NULL,
	`status` enum('active','inactive') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdBy` int NOT NULL,
	CONSTRAINT `sampleLimits_id` PRIMARY KEY(`id`),
	CONSTRAINT `sample_limits_tenant_product_unique` UNIQUE(`tenantId`,`productName`)
);
--> statement-breakpoint
CREATE TABLE `sampleReceipts` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`visitLogId` varchar(36) NOT NULL,
	`signerName` varchar(255) NOT NULL,
	`statement` varchar(500) NOT NULL,
	`strokes` json NOT NULL,
	`signedAt` timestamp NOT NULL,
	`recordHash` varchar(64) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `sampleReceipts_id` PRIMARY KEY(`id`),
	CONSTRAINT `sample_receipts_visit_unique` UNIQUE(`visitLogId`)
);
--> statement-breakpoint
ALTER TABLE `sampleTransactions` ADD `accountId` varchar(36);--> statement-breakpoint
ALTER TABLE `sampleTransactions` ADD `siteId` varchar(36);--> statement-breakpoint
ALTER TABLE `sampleTransactions` ADD `overLimit` boolean DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `sampleTransactions` ADD `note` varchar(500);--> statement-breakpoint
ALTER TABLE `tenants` ADD `sampleSignatureRequired` boolean DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `sampleLimits` ADD CONSTRAINT `sampleLimits_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `sampleLimits` ADD CONSTRAINT `sampleLimits_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `sampleReceipts` ADD CONSTRAINT `sampleReceipts_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `sampleReceipts` ADD CONSTRAINT `sampleReceipts_visitLogId_visitLogs_id_fk` FOREIGN KEY (`visitLogId`) REFERENCES `visitLogs`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `sampleReceipts` ADD CONSTRAINT `sampleReceipts_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `sample_receipts_tenant_idx` ON `sampleReceipts` (`tenantId`);--> statement-breakpoint
ALTER TABLE `sampleTransactions` ADD CONSTRAINT `sampleTransactions_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `sampleTransactions` ADD CONSTRAINT `sampleTransactions_siteId_inventorySites_id_fk` FOREIGN KEY (`siteId`) REFERENCES `inventorySites`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `sample_transactions_tenant_from_idx` ON `sampleTransactions` (`tenantId`,`fromUserId`);--> statement-breakpoint
CREATE INDEX `sample_transactions_tenant_to_idx` ON `sampleTransactions` (`tenantId`,`toUserId`);--> statement-breakpoint
CREATE INDEX `sample_transactions_tenant_account_idx` ON `sampleTransactions` (`tenantId`,`accountId`,`occurredAt`);--> statement-breakpoint
CREATE INDEX `sample_transactions_compensates_idx` ON `sampleTransactions` (`compensatesId`);
--> statement-breakpoint
CREATE TRIGGER `sample_receipts_insert_only_no_update` BEFORE UPDATE ON `sampleReceipts` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'sampleReceipts is append-only';
--> statement-breakpoint
CREATE TRIGGER `sample_receipts_insert_only_no_delete` BEFORE DELETE ON `sampleReceipts` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'sampleReceipts is append-only';
