CREATE TABLE `salesReturnLines` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`returnId` varchar(36) NOT NULL,
	`orderLineId` varchar(36) NOT NULL,
	`productName` varchar(255) NOT NULL,
	`lotNumber` varchar(128),
	`expiryDate` date,
	`quantity` int NOT NULL,
	`condition` enum('sellable','damaged') NOT NULL,
	`netAmount` decimal(14,2) NOT NULL,
	`taxAmount` decimal(14,2) NOT NULL,
	CONSTRAINT `salesReturnLines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `salesReturns` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`returnNumber` int NOT NULL,
	`invoiceId` varchar(36) NOT NULL,
	`reason` text NOT NULL,
	`netTotal` decimal(14,2) NOT NULL,
	`taxTotal` decimal(14,2) NOT NULL,
	`total` decimal(14,2) NOT NULL,
	`status` enum('issued','voided') NOT NULL DEFAULT 'issued',
	`voidReason` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `salesReturns_id` PRIMARY KEY(`id`),
	CONSTRAINT `sales_returns_tenant_number_unique` UNIQUE(`tenantId`,`returnNumber`)
);
--> statement-breakpoint
ALTER TABLE `salesReturnLines` ADD CONSTRAINT `salesReturnLines_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesReturnLines` ADD CONSTRAINT `salesReturnLines_returnId_salesReturns_id_fk` FOREIGN KEY (`returnId`) REFERENCES `salesReturns`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesReturnLines` ADD CONSTRAINT `salesReturnLines_orderLineId_salesOrderLines_id_fk` FOREIGN KEY (`orderLineId`) REFERENCES `salesOrderLines`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesReturns` ADD CONSTRAINT `salesReturns_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesReturns` ADD CONSTRAINT `salesReturns_invoiceId_salesInvoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `salesInvoices`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesReturns` ADD CONSTRAINT `salesReturns_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `sales_return_lines_tenant_return_idx` ON `salesReturnLines` (`tenantId`,`returnId`);--> statement-breakpoint
CREATE INDEX `sales_returns_tenant_invoice_idx` ON `salesReturns` (`tenantId`,`invoiceId`);