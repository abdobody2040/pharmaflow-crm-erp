CREATE TABLE `dataBreaches` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`description` text NOT NULL,
	`impact` text NOT NULL,
	`measures` text,
	`peopleAffected` int,
	`discoveredAt` timestamp NOT NULL,
	`authorityNotifiedAt` timestamp,
	`peopleNotifiedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdBy` int NOT NULL,
	CONSTRAINT `dataBreaches_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `dataRequests` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`requestType` enum('access','correction','erasure','objection') NOT NULL,
	`personName` varchar(255) NOT NULL,
	`contactId` varchar(36),
	`accountId` varchar(36),
	`details` text,
	`receivedOn` date NOT NULL,
	`dueOn` date NOT NULL,
	`status` enum('open','completed','refused') NOT NULL DEFAULT 'open',
	`answer` text,
	`answeredAt` timestamp,
	`answeredBy` int,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `dataRequests_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `messageConsents` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`contactId` varchar(36),
	`channel` enum('email','sms','whatsapp') NOT NULL,
	`addressHash` varchar(64) NOT NULL,
	`decision` enum('granted','withdrawn') NOT NULL,
	`source` enum('signed_form','in_person','phone','email','website','message_link','erasure') NOT NULL,
	`note` varchar(500),
	`occurredAt` timestamp NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int,
	CONSTRAINT `messageConsents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `privacySettings` (
	`tenantId` varchar(36) NOT NULL,
	`senderName` varchar(160) NOT NULL,
	`contactAddress` varchar(320) NOT NULL,
	`officerName` varchar(160),
	`licenceNumber` varchar(120),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `privacySettings_tenantId` PRIMARY KEY(`tenantId`)
);
--> statement-breakpoint
CREATE TABLE `userTwoStep` (
	`userId` int NOT NULL,
	`secretEncrypted` varchar(255) NOT NULL,
	`lastStep` int NOT NULL DEFAULT 0,
	`recoveryCodeHashes` json NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `userTwoStep_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
ALTER TABLE `repLocationEvents` MODIFY COLUMN `latitude` decimal(10,7);--> statement-breakpoint
ALTER TABLE `repLocationEvents` MODIFY COLUMN `longitude` decimal(10,7);--> statement-breakpoint
ALTER TABLE `campaignDeliveries` ADD `optOutTokenHash` varchar(64);--> statement-breakpoint
ALTER TABLE `tenants` ADD `twoStepPolicy` enum('optional','managers','everyone') DEFAULT 'optional' NOT NULL;--> statement-breakpoint
ALTER TABLE `users` ADD `twoStepEnabledAt` timestamp;--> statement-breakpoint
ALTER TABLE `campaignDeliveries` ADD CONSTRAINT `campaign_deliveries_opt_out_unique` UNIQUE(`optOutTokenHash`);--> statement-breakpoint
ALTER TABLE `dataBreaches` ADD CONSTRAINT `dataBreaches_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `dataBreaches` ADD CONSTRAINT `dataBreaches_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `dataRequests` ADD CONSTRAINT `dataRequests_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `dataRequests` ADD CONSTRAINT `dataRequests_contactId_contacts_id_fk` FOREIGN KEY (`contactId`) REFERENCES `contacts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `dataRequests` ADD CONSTRAINT `dataRequests_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `dataRequests` ADD CONSTRAINT `dataRequests_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `messageConsents` ADD CONSTRAINT `messageConsents_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `messageConsents` ADD CONSTRAINT `messageConsents_contactId_contacts_id_fk` FOREIGN KEY (`contactId`) REFERENCES `contacts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `messageConsents` ADD CONSTRAINT `messageConsents_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `privacySettings` ADD CONSTRAINT `privacySettings_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `userTwoStep` ADD CONSTRAINT `userTwoStep_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE cascade ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `data_breaches_tenant_idx` ON `dataBreaches` (`tenantId`,`discoveredAt`);--> statement-breakpoint
CREATE INDEX `data_requests_tenant_status_idx` ON `dataRequests` (`tenantId`,`status`,`dueOn`);--> statement-breakpoint
CREATE INDEX `message_consents_address_idx` ON `messageConsents` (`tenantId`,`channel`,`addressHash`);--> statement-breakpoint
CREATE INDEX `message_consents_contact_idx` ON `messageConsents` (`contactId`);--> statement-breakpoint
CREATE INDEX `rep_location_events_captured_idx` ON `repLocationEvents` (`capturedAt`);--> statement-breakpoint
CREATE TRIGGER `message_consents_insert_only_no_update` BEFORE UPDATE ON `messageConsents` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'messageConsents is append-only';
--> statement-breakpoint
CREATE TRIGGER `message_consents_insert_only_no_delete` BEFORE DELETE ON `messageConsents` FOR EACH ROW SIGNAL SQLSTATE '45000' SET MESSAGE_TEXT = 'messageConsents is append-only';
