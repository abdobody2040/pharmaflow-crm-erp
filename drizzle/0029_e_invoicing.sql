CREATE TABLE `accountTaxDetails` (
	`accountId` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`receiverType` enum('B','P','F') NOT NULL,
	`registrationId` varchar(30),
	`legalName` varchar(200) NOT NULL,
	`country` varchar(2) NOT NULL DEFAULT 'EG',
	`governorate` varchar(100) NOT NULL,
	`city` varchar(100) NOT NULL,
	`street` varchar(200) NOT NULL,
	`buildingNumber` varchar(100) NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `accountTaxDetails_accountId` PRIMARY KEY(`accountId`)
);
--> statement-breakpoint
CREATE TABLE `eInvoiceDocuments` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`environment` enum('preprod','production') NOT NULL,
	`invoiceId` varchar(36) NOT NULL,
	`returnId` varchar(36),
	`internalId` varchar(50) NOT NULL,
	`document` mediumtext NOT NULL,
	`signature` mediumtext,
	`status` enum('awaiting_signature','signed','submitted','valid','invalid','rejected','cancelled','failed','withdrawn') NOT NULL DEFAULT 'awaiting_signature',
	`uuid` varchar(64),
	`longId` varchar(128),
	`submissionId` varchar(64),
	`problem` text,
	`cancelRequestedAt` timestamp,
	`attempts` int NOT NULL DEFAULT 0,
	`nextCheckAt` timestamp,
	`submittedAt` timestamp,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdBy` int NOT NULL,
	CONSTRAINT `eInvoiceDocuments_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `eInvoiceSettings` (
	`tenantId` varchar(36) NOT NULL,
	`environment` enum('preprod','production') NOT NULL DEFAULT 'preprod',
	`registrationNumber` varchar(9) NOT NULL,
	`legalName` varchar(200) NOT NULL,
	`activityCode` varchar(10) NOT NULL,
	`branchCode` varchar(50) NOT NULL,
	`governorate` varchar(100) NOT NULL,
	`city` varchar(100) NOT NULL,
	`street` varchar(200) NOT NULL,
	`buildingNumber` varchar(100) NOT NULL,
	`clientId` varchar(128) NOT NULL,
	`clientSecretEncrypted` varchar(1024) NOT NULL,
	`signerKeyHash` varchar(64),
	`signerSeenAt` timestamp,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `eInvoiceSettings_tenantId` PRIMARY KEY(`tenantId`),
	CONSTRAINT `e_invoice_signer_key_unique` UNIQUE(`signerKeyHash`)
);
--> statement-breakpoint
CREATE TABLE `productTaxCodes` (
	`productId` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`itemType` enum('GS1','EGS') NOT NULL,
	`itemCode` varchar(100) NOT NULL,
	`unitType` varchar(10) NOT NULL,
	`taxSubtype` varchar(10) NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `productTaxCodes_productId` PRIMARY KEY(`productId`)
);
--> statement-breakpoint
ALTER TABLE `accountTaxDetails` ADD CONSTRAINT `accountTaxDetails_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `accountTaxDetails` ADD CONSTRAINT `accountTaxDetails_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `accountTaxDetails` ADD CONSTRAINT `accountTaxDetails_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `eInvoiceDocuments` ADD CONSTRAINT `eInvoiceDocuments_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `eInvoiceDocuments` ADD CONSTRAINT `eInvoiceDocuments_invoiceId_salesInvoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `salesInvoices`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `eInvoiceDocuments` ADD CONSTRAINT `eInvoiceDocuments_returnId_salesReturns_id_fk` FOREIGN KEY (`returnId`) REFERENCES `salesReturns`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `eInvoiceDocuments` ADD CONSTRAINT `eInvoiceDocuments_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `eInvoiceSettings` ADD CONSTRAINT `eInvoiceSettings_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `eInvoiceSettings` ADD CONSTRAINT `eInvoiceSettings_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `productTaxCodes` ADD CONSTRAINT `productTaxCodes_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `productTaxCodes` ADD CONSTRAINT `productTaxCodes_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `productTaxCodes` ADD CONSTRAINT `productTaxCodes_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `e_invoice_documents_tenant_invoice_idx` ON `eInvoiceDocuments` (`tenantId`,`invoiceId`);--> statement-breakpoint
CREATE INDEX `e_invoice_documents_due_idx` ON `eInvoiceDocuments` (`status`,`nextCheckAt`);