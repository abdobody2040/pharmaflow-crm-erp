CREATE TABLE `accountTokens` (
	`id` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`purpose` enum('password_reset','email_verification') NOT NULL,
	`email` varchar(320) NOT NULL,
	`tokenHash` varchar(64) NOT NULL,
	`expiresAt` timestamp NOT NULL,
	`usedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `accountTokens_id` PRIMARY KEY(`id`),
	CONSTRAINT `account_tokens_hash_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `auditChains` (
	`tenantId` varchar(36) NOT NULL,
	`lastEventHash` varchar(128),
	CONSTRAINT `auditChains_tenantId` PRIMARY KEY(`tenantId`)
);
--> statement-breakpoint
ALTER TABLE `salesOrders` ADD `requestId` varchar(36);--> statement-breakpoint
ALTER TABLE `salesPayments` ADD `requestId` varchar(36);--> statement-breakpoint
ALTER TABLE `users` ADD `tokenVersion` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `emailVerifiedAt` timestamp;--> statement-breakpoint
ALTER TABLE `salesOrders` ADD CONSTRAINT `sales_orders_request_unique` UNIQUE(`tenantId`,`requestId`);--> statement-breakpoint
ALTER TABLE `salesPayments` ADD CONSTRAINT `sales_payments_request_unique` UNIQUE(`tenantId`,`requestId`);--> statement-breakpoint
ALTER TABLE `accountTokens` ADD CONSTRAINT `accountTokens_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `auditChains` ADD CONSTRAINT `auditChains_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `account_tokens_user_idx` ON `accountTokens` (`userId`,`purpose`);--> statement-breakpoint
-- Continue each company's existing audit chain from its latest event.
INSERT INTO `auditChains` (`tenantId`, `lastEventHash`)
SELECT `tenantId`, `eventHash` FROM (
	SELECT `tenantId`, `eventHash`, ROW_NUMBER() OVER (PARTITION BY `tenantId` ORDER BY `createdAt` DESC, `id`) AS `position`
	FROM `auditEvents`
) AS `latest` WHERE `position` = 1;
