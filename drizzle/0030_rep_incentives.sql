CREATE TABLE `incentivePlans` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`period` enum('month','quarter') NOT NULL,
	`firstPeriod` date NOT NULL,
	`lastPeriod` date,
	`currency` enum('EGP','USD') NOT NULL,
	`terms` json NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdBy` int NOT NULL,
	CONSTRAINT `incentivePlans_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `incentiveResults` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`planId` varchar(36) NOT NULL,
	`period` date NOT NULL,
	`repUserId` int NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`currency` enum('EGP','USD') NOT NULL,
	`details` json NOT NULL,
	`status` enum('approved','cancelled') NOT NULL DEFAULT 'approved',
	`cancelReason` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `incentiveResults_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `repTargets` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`planId` varchar(36) NOT NULL,
	`repUserId` int NOT NULL,
	`period` date NOT NULL,
	`goalId` varchar(36) NOT NULL,
	`target` decimal(14,2),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `repTargets_id` PRIMARY KEY(`id`),
	CONSTRAINT `rep_targets_unique` UNIQUE(`planId`,`period`,`repUserId`,`goalId`)
);
--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD `voidedAt` timestamp;--> statement-breakpoint
ALTER TABLE `salesReturns` ADD `voidedAt` timestamp;--> statement-breakpoint
ALTER TABLE `incentivePlans` ADD CONSTRAINT `incentivePlans_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `incentivePlans` ADD CONSTRAINT `incentivePlans_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `incentiveResults` ADD CONSTRAINT `incentiveResults_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `incentiveResults` ADD CONSTRAINT `incentiveResults_planId_incentivePlans_id_fk` FOREIGN KEY (`planId`) REFERENCES `incentivePlans`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `incentiveResults` ADD CONSTRAINT `incentiveResults_repUserId_users_id_fk` FOREIGN KEY (`repUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `incentiveResults` ADD CONSTRAINT `incentiveResults_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `repTargets` ADD CONSTRAINT `repTargets_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `repTargets` ADD CONSTRAINT `repTargets_planId_incentivePlans_id_fk` FOREIGN KEY (`planId`) REFERENCES `incentivePlans`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `repTargets` ADD CONSTRAINT `repTargets_repUserId_users_id_fk` FOREIGN KEY (`repUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `repTargets` ADD CONSTRAINT `repTargets_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `incentive_plans_tenant_idx` ON `incentivePlans` (`tenantId`);--> statement-breakpoint
CREATE INDEX `incentive_results_plan_period_idx` ON `incentiveResults` (`planId`,`period`);--> statement-breakpoint
CREATE INDEX `incentive_results_tenant_created_idx` ON `incentiveResults` (`tenantId`,`createdAt`);