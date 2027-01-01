CREATE TABLE `accountSalesTerms` (
	`accountId` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`priceListId` varchar(36),
	`creditLimit` decimal(14,2),
	`creditCurrency` enum('EGP','USD'),
	`paymentDays` int,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `accountSalesTerms_accountId` PRIMARY KEY(`accountId`)
);
--> statement-breakpoint
CREATE TABLE `bonusOffers` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`productId` varchar(36) NOT NULL,
	`priceListId` varchar(36),
	`buyQuantity` int NOT NULL,
	`freeQuantity` int NOT NULL,
	`startsOn` date NOT NULL,
	`endsOn` date,
	`status` enum('active','stopped') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `bonusOffers_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `collectionFollowUps` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`accountId` varchar(36) NOT NULL,
	`channel` enum('call','visit','whatsapp','email','other') NOT NULL,
	`note` text NOT NULL,
	`promisedDate` date,
	`nextFollowUpOn` date,
	`createdAt` timestamp(3) NOT NULL,
	`createdBy` int NOT NULL,
	CONSTRAINT `collectionFollowUps_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `priceListItems` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`priceListId` varchar(36) NOT NULL,
	`productId` varchar(36) NOT NULL,
	`unitPrice` decimal(14,2),
	`currency` enum('EGP','USD') NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `priceListItems_id` PRIMARY KEY(`id`),
	CONSTRAINT `price_list_items_list_product_unique` UNIQUE(`priceListId`,`productId`)
);
--> statement-breakpoint
CREATE TABLE `priceLists` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`name` varchar(160) NOT NULL,
	`status` enum('active','archived') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `priceLists_id` PRIMARY KEY(`id`),
	CONSTRAINT `price_lists_tenant_name_unique` UNIQUE(`tenantId`,`name`)
);
--> statement-breakpoint
CREATE TABLE `stockCountLines` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`countId` varchar(36) NOT NULL,
	`productName` varchar(255) NOT NULL,
	`lotNumber` varchar(128),
	`expiryDate` date,
	`expectedQuantity` decimal(12,2) NOT NULL,
	`countedQuantity` decimal(12,2),
	CONSTRAINT `stockCountLines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `stockCounts` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`countNumber` int NOT NULL,
	`siteId` varchar(36) NOT NULL,
	`status` enum('open','approved','cancelled') NOT NULL DEFAULT 'open',
	`note` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	`closedAt` timestamp,
	`closedBy` int,
	CONSTRAINT `stockCounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `stock_counts_tenant_number_unique` UNIQUE(`tenantId`,`countNumber`)
);
--> statement-breakpoint
ALTER TABLE `salesOrderLines` ADD `bonusQuantity` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `salesReturnLines` ADD `bonusQuantity` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `accountSalesTerms` ADD CONSTRAINT `accountSalesTerms_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `accountSalesTerms` ADD CONSTRAINT `accountSalesTerms_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `accountSalesTerms` ADD CONSTRAINT `accountSalesTerms_priceListId_priceLists_id_fk` FOREIGN KEY (`priceListId`) REFERENCES `priceLists`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `accountSalesTerms` ADD CONSTRAINT `accountSalesTerms_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `bonusOffers` ADD CONSTRAINT `bonusOffers_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `bonusOffers` ADD CONSTRAINT `bonusOffers_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `bonusOffers` ADD CONSTRAINT `bonusOffers_priceListId_priceLists_id_fk` FOREIGN KEY (`priceListId`) REFERENCES `priceLists`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `bonusOffers` ADD CONSTRAINT `bonusOffers_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `collectionFollowUps` ADD CONSTRAINT `collectionFollowUps_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `collectionFollowUps` ADD CONSTRAINT `collectionFollowUps_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `collectionFollowUps` ADD CONSTRAINT `collectionFollowUps_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `priceListItems` ADD CONSTRAINT `priceListItems_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `priceListItems` ADD CONSTRAINT `priceListItems_priceListId_priceLists_id_fk` FOREIGN KEY (`priceListId`) REFERENCES `priceLists`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `priceListItems` ADD CONSTRAINT `priceListItems_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `priceListItems` ADD CONSTRAINT `priceListItems_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `priceLists` ADD CONSTRAINT `priceLists_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `priceLists` ADD CONSTRAINT `priceLists_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockCountLines` ADD CONSTRAINT `stockCountLines_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockCountLines` ADD CONSTRAINT `stockCountLines_countId_stockCounts_id_fk` FOREIGN KEY (`countId`) REFERENCES `stockCounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockCounts` ADD CONSTRAINT `stockCounts_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockCounts` ADD CONSTRAINT `stockCounts_siteId_inventorySites_id_fk` FOREIGN KEY (`siteId`) REFERENCES `inventorySites`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockCounts` ADD CONSTRAINT `stockCounts_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockCounts` ADD CONSTRAINT `stockCounts_closedBy_users_id_fk` FOREIGN KEY (`closedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `bonus_offers_tenant_product_idx` ON `bonusOffers` (`tenantId`,`productId`);--> statement-breakpoint
CREATE INDEX `collection_follow_ups_tenant_account_idx` ON `collectionFollowUps` (`tenantId`,`accountId`,`createdAt`);--> statement-breakpoint
CREATE INDEX `stock_count_lines_tenant_count_idx` ON `stockCountLines` (`tenantId`,`countId`);