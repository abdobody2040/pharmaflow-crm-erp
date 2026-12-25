CREATE TABLE `products` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`code` varchar(64) NOT NULL,
	`name` varchar(255) NOT NULL,
	`unitPrice` decimal(14,2) NOT NULL,
	`taxRate` decimal(5,2) NOT NULL,
	`status` enum('active','archived') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdBy` int NOT NULL,
	CONSTRAINT `products_id` PRIMARY KEY(`id`),
	CONSTRAINT `products_tenant_code_unique` UNIQUE(`tenantId`,`code`),
	CONSTRAINT `products_tenant_name_unique` UNIQUE(`tenantId`,`name`)
);
--> statement-breakpoint
CREATE TABLE `salesInvoices` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`invoiceNumber` int NOT NULL,
	`orderId` varchar(36) NOT NULL,
	`accountId` varchar(36) NOT NULL,
	`siteId` varchar(36) NOT NULL,
	`dueDate` date NOT NULL,
	`netTotal` decimal(14,2) NOT NULL,
	`taxTotal` decimal(14,2) NOT NULL,
	`total` decimal(14,2) NOT NULL,
	`status` enum('issued','voided') NOT NULL DEFAULT 'issued',
	`voidReason` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `salesInvoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `sales_invoices_tenant_number_unique` UNIQUE(`tenantId`,`invoiceNumber`),
	CONSTRAINT `sales_invoices_order_unique` UNIQUE(`orderId`)
);
--> statement-breakpoint
CREATE TABLE `salesOrderLines` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`orderId` varchar(36) NOT NULL,
	`productId` varchar(36) NOT NULL,
	`productName` varchar(255) NOT NULL,
	`quantity` int NOT NULL,
	`unitPrice` decimal(14,2) NOT NULL,
	`discountPercent` decimal(5,2) NOT NULL,
	`taxRate` decimal(5,2) NOT NULL,
	`netAmount` decimal(14,2) NOT NULL,
	`taxAmount` decimal(14,2) NOT NULL,
	CONSTRAINT `salesOrderLines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `salesOrders` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`orderNumber` int NOT NULL,
	`accountId` varchar(36) NOT NULL,
	`status` enum('submitted','invoiced','cancelled') NOT NULL DEFAULT 'submitted',
	`note` text,
	`netTotal` decimal(14,2) NOT NULL,
	`taxTotal` decimal(14,2) NOT NULL,
	`total` decimal(14,2) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdBy` int NOT NULL,
	CONSTRAINT `salesOrders_id` PRIMARY KEY(`id`),
	CONSTRAINT `sales_orders_tenant_number_unique` UNIQUE(`tenantId`,`orderNumber`)
);
--> statement-breakpoint
CREATE TABLE `salesPayments` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`invoiceId` varchar(36) NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`method` enum('cash','cheque','bank_transfer','other') NOT NULL,
	`reference` varchar(160),
	`reversesPaymentId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `salesPayments_id` PRIMARY KEY(`id`),
	CONSTRAINT `sales_payments_reverses_unique` UNIQUE(`reversesPaymentId`)
);
--> statement-breakpoint
ALTER TABLE `products` ADD CONSTRAINT `products_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `products` ADD CONSTRAINT `products_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD CONSTRAINT `salesInvoices_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD CONSTRAINT `salesInvoices_orderId_salesOrders_id_fk` FOREIGN KEY (`orderId`) REFERENCES `salesOrders`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD CONSTRAINT `salesInvoices_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD CONSTRAINT `salesInvoices_siteId_inventorySites_id_fk` FOREIGN KEY (`siteId`) REFERENCES `inventorySites`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD CONSTRAINT `salesInvoices_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesOrderLines` ADD CONSTRAINT `salesOrderLines_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesOrderLines` ADD CONSTRAINT `salesOrderLines_orderId_salesOrders_id_fk` FOREIGN KEY (`orderId`) REFERENCES `salesOrders`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesOrderLines` ADD CONSTRAINT `salesOrderLines_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesOrders` ADD CONSTRAINT `salesOrders_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesOrders` ADD CONSTRAINT `salesOrders_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesOrders` ADD CONSTRAINT `salesOrders_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesPayments` ADD CONSTRAINT `salesPayments_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesPayments` ADD CONSTRAINT `salesPayments_invoiceId_salesInvoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `salesInvoices`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesPayments` ADD CONSTRAINT `salesPayments_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `sales_invoices_tenant_account_idx` ON `salesInvoices` (`tenantId`,`accountId`);--> statement-breakpoint
CREATE INDEX `sales_order_lines_tenant_order_idx` ON `salesOrderLines` (`tenantId`,`orderId`);--> statement-breakpoint
CREATE INDEX `sales_orders_tenant_creator_idx` ON `salesOrders` (`tenantId`,`createdBy`,`createdAt`);--> statement-breakpoint
CREATE INDEX `sales_payments_tenant_invoice_idx` ON `salesPayments` (`tenantId`,`invoiceId`);