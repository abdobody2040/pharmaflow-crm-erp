CREATE TABLE `calendarFeeds` (
	`userId` int NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`tokenHash` varchar(64),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `calendarFeeds_userId` PRIMARY KEY(`userId`),
	CONSTRAINT `calendar_feeds_token_unique` UNIQUE(`tokenHash`)
);
--> statement-breakpoint
CREATE TABLE `visitProposalLines` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`proposalId` varchar(36) NOT NULL,
	`accountId` varchar(36) NOT NULL,
	`plannedStartAt` timestamp NOT NULL,
	`priority` enum('critical','high','normal','low') NOT NULL DEFAULT 'normal',
	`objective` text,
	`removedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `visitProposalLines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `visitProposals` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`cyclePlanId` varchar(36) NOT NULL,
	`repUserId` int NOT NULL,
	`status` enum('draft','submitted','returned','approved') NOT NULL DEFAULT 'draft',
	`submittedAt` timestamp,
	`decidedAt` timestamp,
	`decidedBy` int,
	`decisionNote` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `visitProposals_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `calendarFeeds` ADD CONSTRAINT `calendarFeeds_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `calendarFeeds` ADD CONSTRAINT `calendarFeeds_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `visitProposalLines` ADD CONSTRAINT `visitProposalLines_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `visitProposalLines` ADD CONSTRAINT `visitProposalLines_proposalId_visitProposals_id_fk` FOREIGN KEY (`proposalId`) REFERENCES `visitProposals`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `visitProposalLines` ADD CONSTRAINT `visitProposalLines_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `visitProposals` ADD CONSTRAINT `visitProposals_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `visitProposals` ADD CONSTRAINT `visitProposals_cyclePlanId_cyclePlans_id_fk` FOREIGN KEY (`cyclePlanId`) REFERENCES `cyclePlans`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `visitProposals` ADD CONSTRAINT `visitProposals_repUserId_users_id_fk` FOREIGN KEY (`repUserId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `visitProposals` ADD CONSTRAINT `visitProposals_decidedBy_users_id_fk` FOREIGN KEY (`decidedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `visit_proposal_lines_proposal_idx` ON `visitProposalLines` (`tenantId`,`proposalId`);--> statement-breakpoint
CREATE INDEX `visit_proposals_tenant_status_idx` ON `visitProposals` (`tenantId`,`status`);--> statement-breakpoint
CREATE INDEX `visit_proposals_tenant_rep_cycle_idx` ON `visitProposals` (`tenantId`,`repUserId`,`cyclePlanId`);