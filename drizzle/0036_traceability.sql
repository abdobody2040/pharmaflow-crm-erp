CREATE TABLE `traceContainers` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`sscc` varchar(18) NOT NULL,
	`parentId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `traceContainers_id` PRIMARY KEY(`id`),
	CONSTRAINT `trace_containers_sscc_unique` UNIQUE(`tenantId`,`sscc`)
);
--> statement-breakpoint
CREATE TABLE `traceEventItems` (
	`id` bigint AUTO_INCREMENT NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`eventId` varchar(36) NOT NULL,
	`packId` varchar(36),
	`containerId` varchar(36),
	`parentId` varchar(36),
	`scanned` boolean NOT NULL,
	CONSTRAINT `traceEventItems_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `traceEvents` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`eventNumber` int NOT NULL,
	`kind` enum('registered','commissioning','packing','unpacking','receiving','shipping','return','removal') NOT NULL,
	`siteId` varchar(36) NOT NULL,
	`toSiteId` varchar(36),
	`invoiceId` varchar(36),
	`manufacturedOn` date,
	`imported` boolean NOT NULL DEFAULT false,
	`damaged` boolean NOT NULL DEFAULT false,
	`reason` text,
	`packCount` int NOT NULL,
	`occurredAt` timestamp NOT NULL,
	`createdBy` int NOT NULL,
	`reportedAt` timestamp,
	`reportedBy` int,
	`cancelledAt` timestamp,
	CONSTRAINT `traceEvents_id` PRIMARY KEY(`id`),
	CONSTRAINT `trace_events_number_unique` UNIQUE(`tenantId`,`eventNumber`)
);
--> statement-breakpoint
CREATE TABLE `traceLocations` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`siteId` varchar(36),
	`accountId` varchar(36),
	`gln` varchar(13),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `traceLocations_id` PRIMARY KEY(`id`),
	CONSTRAINT `trace_locations_site_unique` UNIQUE(`siteId`),
	CONSTRAINT `trace_locations_account_unique` UNIQUE(`accountId`)
);
--> statement-breakpoint
CREATE TABLE `tracePacks` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`productId` varchar(36) NOT NULL,
	`gtin` varchar(14) NOT NULL,
	`serial` varchar(20) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin NOT NULL,
	`lotNumber` varchar(20) NOT NULL,
	`expiryDate` date NOT NULL,
	`status` enum('expected','in_stock','in_transit','shipped','damaged','removed','cancelled') NOT NULL,
	`siteId` varchar(36),
	`containerId` varchar(36),
	`invoiceId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `tracePacks_id` PRIMARY KEY(`id`),
	CONSTRAINT `trace_packs_serial_unique` UNIQUE(`tenantId`,`gtin`,`serial`)
);
--> statement-breakpoint
CREATE TABLE `traceProducts` (
	`productId` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`gtin` varchar(14),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `traceProducts_productId` PRIMARY KEY(`productId`),
	CONSTRAINT `trace_products_gtin_unique` UNIQUE(`tenantId`,`gtin`)
);
--> statement-breakpoint
CREATE TABLE `traceRecalls` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`productId` varchar(36) NOT NULL,
	`lotNumber` varchar(128) NOT NULL,
	`reason` text NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	`closedAt` timestamp,
	`closedBy` int,
	CONSTRAINT `traceRecalls_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `traceSettings` (
	`tenantId` varchar(36) NOT NULL,
	`companyPrefix` varchar(12),
	`otherPrefixes` json NOT NULL,
	`lastCarton` int NOT NULL DEFAULT 0,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `traceSettings_tenantId` PRIMARY KEY(`tenantId`)
);
--> statement-breakpoint
ALTER TABLE `traceContainers` ADD CONSTRAINT `traceContainers_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEventItems` ADD CONSTRAINT `traceEventItems_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEventItems` ADD CONSTRAINT `traceEventItems_eventId_traceEvents_id_fk` FOREIGN KEY (`eventId`) REFERENCES `traceEvents`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEventItems` ADD CONSTRAINT `traceEventItems_packId_tracePacks_id_fk` FOREIGN KEY (`packId`) REFERENCES `tracePacks`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEventItems` ADD CONSTRAINT `traceEventItems_containerId_traceContainers_id_fk` FOREIGN KEY (`containerId`) REFERENCES `traceContainers`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEventItems` ADD CONSTRAINT `traceEventItems_parentId_traceContainers_id_fk` FOREIGN KEY (`parentId`) REFERENCES `traceContainers`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEvents` ADD CONSTRAINT `traceEvents_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEvents` ADD CONSTRAINT `traceEvents_siteId_inventorySites_id_fk` FOREIGN KEY (`siteId`) REFERENCES `inventorySites`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEvents` ADD CONSTRAINT `traceEvents_toSiteId_inventorySites_id_fk` FOREIGN KEY (`toSiteId`) REFERENCES `inventorySites`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEvents` ADD CONSTRAINT `traceEvents_invoiceId_salesInvoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `salesInvoices`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEvents` ADD CONSTRAINT `traceEvents_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceEvents` ADD CONSTRAINT `traceEvents_reportedBy_users_id_fk` FOREIGN KEY (`reportedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceLocations` ADD CONSTRAINT `traceLocations_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceLocations` ADD CONSTRAINT `traceLocations_siteId_inventorySites_id_fk` FOREIGN KEY (`siteId`) REFERENCES `inventorySites`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceLocations` ADD CONSTRAINT `traceLocations_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceLocations` ADD CONSTRAINT `traceLocations_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `tracePacks` ADD CONSTRAINT `tracePacks_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `tracePacks` ADD CONSTRAINT `tracePacks_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `tracePacks` ADD CONSTRAINT `tracePacks_siteId_inventorySites_id_fk` FOREIGN KEY (`siteId`) REFERENCES `inventorySites`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `tracePacks` ADD CONSTRAINT `tracePacks_containerId_traceContainers_id_fk` FOREIGN KEY (`containerId`) REFERENCES `traceContainers`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `tracePacks` ADD CONSTRAINT `tracePacks_invoiceId_salesInvoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `salesInvoices`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceProducts` ADD CONSTRAINT `traceProducts_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceProducts` ADD CONSTRAINT `traceProducts_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceProducts` ADD CONSTRAINT `traceProducts_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceRecalls` ADD CONSTRAINT `traceRecalls_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceRecalls` ADD CONSTRAINT `traceRecalls_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceRecalls` ADD CONSTRAINT `traceRecalls_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceRecalls` ADD CONSTRAINT `traceRecalls_closedBy_users_id_fk` FOREIGN KEY (`closedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceSettings` ADD CONSTRAINT `traceSettings_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `traceSettings` ADD CONSTRAINT `traceSettings_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `trace_containers_parent_idx` ON `traceContainers` (`parentId`);--> statement-breakpoint
CREATE INDEX `trace_event_items_event_idx` ON `traceEventItems` (`eventId`);--> statement-breakpoint
CREATE INDEX `trace_events_invoice_idx` ON `traceEvents` (`invoiceId`);--> statement-breakpoint
CREATE INDEX `trace_locations_tenant_idx` ON `traceLocations` (`tenantId`);--> statement-breakpoint
CREATE INDEX `trace_packs_lot_idx` ON `tracePacks` (`tenantId`,`productId`,`lotNumber`);--> statement-breakpoint
CREATE INDEX `trace_packs_status_idx` ON `tracePacks` (`tenantId`,`status`);--> statement-breakpoint
CREATE INDEX `trace_recalls_tenant_idx` ON `traceRecalls` (`tenantId`);