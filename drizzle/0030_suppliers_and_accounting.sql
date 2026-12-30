CREATE TABLE `accountingSettings` (
	`tenantId` varchar(36) NOT NULL,
	`closedThrough` date,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `accountingSettings_tenantId` PRIMARY KEY(`tenantId`)
);
--> statement-breakpoint
CREATE TABLE `bankStatementLines` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`accountId` varchar(36) NOT NULL,
	`lineDate` date NOT NULL,
	`description` varchar(500) NOT NULL,
	`reference` varchar(160),
	`amount` decimal(14,2) NOT NULL,
	`status` enum('open','matched') NOT NULL DEFAULT 'open',
	`fingerprint` varchar(64) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `bankStatementLines_id` PRIMARY KEY(`id`),
	CONSTRAINT `bank_statement_lines_fingerprint_unique` UNIQUE(`accountId`,`fingerprint`)
);
--> statement-breakpoint
CREATE TABLE `chequeEvents` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`chequeId` varchar(36) NOT NULL,
	`event` enum('deposited','cleared','uncleared','returned','cancelled') NOT NULL,
	`moneyAccountId` varchar(36),
	`note` varchar(500),
	`occurredOn` date NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `chequeEvents_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `cheques` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`direction` enum('received','issued') NOT NULL,
	`number` varchar(160),
	`bankName` varchar(160),
	`dueDate` date NOT NULL,
	`amount` decimal(14,2) NOT NULL,
	`currency` enum('EGP','USD') NOT NULL,
	`status` enum('held','deposited','cleared','returned','cancelled') NOT NULL DEFAULT 'held',
	`salesPaymentId` varchar(36),
	`supplierPaymentId` varchar(36),
	`moneyAccountId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `cheques_id` PRIMARY KEY(`id`),
	CONSTRAINT `cheques_sales_payment_unique` UNIQUE(`salesPaymentId`),
	CONSTRAINT `cheques_supplier_payment_unique` UNIQUE(`supplierPaymentId`)
);
--> statement-breakpoint
CREATE TABLE `costChanges` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`productName` varchar(255) NOT NULL,
	`unitCost` decimal(14,4) NOT NULL,
	`difference` decimal(14,2) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `costChanges_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `journalEntries` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`entryNumber` int NOT NULL,
	`entryDate` date NOT NULL,
	`sourceType` varchar(32) NOT NULL,
	`sourceId` varchar(36) NOT NULL,
	`description` varchar(500) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int,
	CONSTRAINT `journalEntries_id` PRIMARY KEY(`id`),
	CONSTRAINT `journal_entries_tenant_number_unique` UNIQUE(`tenantId`,`entryNumber`),
	CONSTRAINT `journal_entries_source_unique` UNIQUE(`tenantId`,`sourceType`,`sourceId`)
);
--> statement-breakpoint
CREATE TABLE `journalLines` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`entryId` varchar(36) NOT NULL,
	`accountId` varchar(36) NOT NULL,
	`debit` decimal(14,2) NOT NULL DEFAULT '0.00',
	`credit` decimal(14,2) NOT NULL DEFAULT '0.00',
	`taxRate` decimal(5,2),
	`taxBase` decimal(14,2),
	`statementLineId` varchar(36),
	CONSTRAINT `journalLines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `ledgerAccounts` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`code` varchar(16) NOT NULL,
	`name` varchar(160) NOT NULL,
	`type` enum('asset','liability','equity','income','expense') NOT NULL,
	`systemKey` varchar(32),
	`moneyKind` enum('cash','bank'),
	`bankAccountNumber` varchar(64),
	`status` enum('active','archived') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `ledgerAccounts_id` PRIMARY KEY(`id`),
	CONSTRAINT `ledger_accounts_tenant_code_unique` UNIQUE(`tenantId`,`code`),
	CONSTRAINT `ledger_accounts_tenant_key_unique` UNIQUE(`tenantId`,`systemKey`)
);
--> statement-breakpoint
CREATE TABLE `productCosts` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`productName` varchar(255) NOT NULL,
	`quantity` decimal(14,2) NOT NULL DEFAULT '0.00',
	`value` decimal(14,2) NOT NULL DEFAULT '0.00',
	`unitCost` decimal(14,4),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	CONSTRAINT `productCosts_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `stockValues` (
	`ledgerEntryId` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`value` decimal(14,2) NOT NULL,
	`counterAccount` varchar(32) NOT NULL,
	`journalEntryId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	CONSTRAINT `stockValues_ledgerEntryId` PRIMARY KEY(`ledgerEntryId`)
);
--> statement-breakpoint
CREATE TABLE `supplierInvoiceLines` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`invoiceId` varchar(36) NOT NULL,
	`purchaseOrderId` varchar(36),
	`expenseAccountId` varchar(36),
	`description` varchar(255) NOT NULL,
	`quantity` int NOT NULL,
	`unitCost` decimal(14,2) NOT NULL,
	`taxRate` decimal(5,2) NOT NULL,
	`netAmount` decimal(14,2) NOT NULL,
	`taxAmount` decimal(14,2) NOT NULL,
	CONSTRAINT `supplierInvoiceLines_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `supplierInvoices` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`supplierId` varchar(36) NOT NULL,
	`reference` varchar(120) NOT NULL,
	`invoiceDate` date NOT NULL,
	`dueDate` date NOT NULL,
	`currency` enum('EGP','USD') NOT NULL,
	`netTotal` decimal(14,2) NOT NULL,
	`taxTotal` decimal(14,2) NOT NULL,
	`total` decimal(14,2) NOT NULL,
	`status` enum('recorded','voided') NOT NULL DEFAULT 'recorded',
	`voidReason` text,
	`voidedAt` timestamp,
	`requestId` varchar(36) NOT NULL,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `supplierInvoices_id` PRIMARY KEY(`id`),
	CONSTRAINT `supplier_invoices_request_unique` UNIQUE(`tenantId`,`requestId`)
);
--> statement-breakpoint
CREATE TABLE `supplierPayments` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`supplierId` varchar(36) NOT NULL,
	`invoiceId` varchar(36),
	`amount` decimal(14,2) NOT NULL,
	`currency` enum('EGP','USD') NOT NULL,
	`method` enum('cash','cheque','bank_transfer','other','advance') NOT NULL,
	`moneyAccountId` varchar(36),
	`reference` varchar(160),
	`paidOn` date NOT NULL,
	`reversesPaymentId` varchar(36),
	`requestId` varchar(36),
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `supplierPayments_id` PRIMARY KEY(`id`),
	CONSTRAINT `supplier_payments_request_unique` UNIQUE(`tenantId`,`requestId`),
	CONSTRAINT `supplier_payments_reverses_unique` UNIQUE(`reversesPaymentId`)
);
--> statement-breakpoint
CREATE TABLE `suppliers` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`name` varchar(255) NOT NULL,
	`contactName` varchar(160),
	`phone` varchar(64),
	`email` varchar(320),
	`address` text,
	`taxNumber` varchar(30),
	`paymentDays` int NOT NULL DEFAULT 30,
	`status` enum('active','archived') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`createdBy` int NOT NULL,
	CONSTRAINT `suppliers_id` PRIMARY KEY(`id`),
	CONSTRAINT `suppliers_tenant_name_unique` UNIQUE(`tenantId`,`name`)
);
--> statement-breakpoint
ALTER TABLE `roles` MODIFY COLUMN `code` enum('super_admin','admin','manager','rep','hr','exec','accountant') NOT NULL;--> statement-breakpoint
ALTER TABLE `users` MODIFY COLUMN `role` enum('super_admin','admin','manager','rep','hr','exec','accountant') NOT NULL DEFAULT 'rep';--> statement-breakpoint
ALTER TABLE `purchaseOrders` ADD `supplierId` varchar(36);--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD `voidedAt` timestamp;--> statement-breakpoint
ALTER TABLE `salesPayments` ADD `moneyAccountId` varchar(36);--> statement-breakpoint
ALTER TABLE `salesReturns` ADD `voidedAt` timestamp;--> statement-breakpoint
ALTER TABLE `accountingSettings` ADD CONSTRAINT `accountingSettings_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `bankStatementLines` ADD CONSTRAINT `bankStatementLines_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `bankStatementLines` ADD CONSTRAINT `bankStatementLines_accountId_ledgerAccounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `ledgerAccounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `bankStatementLines` ADD CONSTRAINT `bankStatementLines_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `chequeEvents` ADD CONSTRAINT `chequeEvents_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `chequeEvents` ADD CONSTRAINT `chequeEvents_chequeId_cheques_id_fk` FOREIGN KEY (`chequeId`) REFERENCES `cheques`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `chequeEvents` ADD CONSTRAINT `chequeEvents_moneyAccountId_ledgerAccounts_id_fk` FOREIGN KEY (`moneyAccountId`) REFERENCES `ledgerAccounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `chequeEvents` ADD CONSTRAINT `chequeEvents_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `cheques` ADD CONSTRAINT `cheques_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `cheques` ADD CONSTRAINT `cheques_salesPaymentId_salesPayments_id_fk` FOREIGN KEY (`salesPaymentId`) REFERENCES `salesPayments`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `cheques` ADD CONSTRAINT `cheques_supplierPaymentId_supplierPayments_id_fk` FOREIGN KEY (`supplierPaymentId`) REFERENCES `supplierPayments`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `cheques` ADD CONSTRAINT `cheques_moneyAccountId_ledgerAccounts_id_fk` FOREIGN KEY (`moneyAccountId`) REFERENCES `ledgerAccounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `cheques` ADD CONSTRAINT `cheques_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `costChanges` ADD CONSTRAINT `costChanges_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `costChanges` ADD CONSTRAINT `costChanges_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `journalEntries` ADD CONSTRAINT `journalEntries_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `journalEntries` ADD CONSTRAINT `journalEntries_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `journalLines` ADD CONSTRAINT `journalLines_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `journalLines` ADD CONSTRAINT `journalLines_entryId_journalEntries_id_fk` FOREIGN KEY (`entryId`) REFERENCES `journalEntries`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `journalLines` ADD CONSTRAINT `journalLines_accountId_ledgerAccounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `ledgerAccounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `journalLines` ADD CONSTRAINT `journalLines_statementLineId_bankStatementLines_id_fk` FOREIGN KEY (`statementLineId`) REFERENCES `bankStatementLines`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `ledgerAccounts` ADD CONSTRAINT `ledgerAccounts_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `productCosts` ADD CONSTRAINT `productCosts_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockValues` ADD CONSTRAINT `stockValues_ledgerEntryId_inventoryStockLedger_id_fk` FOREIGN KEY (`ledgerEntryId`) REFERENCES `inventoryStockLedger`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockValues` ADD CONSTRAINT `stockValues_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `stockValues` ADD CONSTRAINT `stockValues_journalEntryId_journalEntries_id_fk` FOREIGN KEY (`journalEntryId`) REFERENCES `journalEntries`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierInvoiceLines` ADD CONSTRAINT `supplierInvoiceLines_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierInvoiceLines` ADD CONSTRAINT `supplierInvoiceLines_invoiceId_supplierInvoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `supplierInvoices`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierInvoiceLines` ADD CONSTRAINT `supplierInvoiceLines_purchaseOrderId_purchaseOrders_id_fk` FOREIGN KEY (`purchaseOrderId`) REFERENCES `purchaseOrders`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierInvoiceLines` ADD CONSTRAINT `supplierInvoiceLines_expenseAccountId_ledgerAccounts_id_fk` FOREIGN KEY (`expenseAccountId`) REFERENCES `ledgerAccounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierInvoices` ADD CONSTRAINT `supplierInvoices_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierInvoices` ADD CONSTRAINT `supplierInvoices_supplierId_suppliers_id_fk` FOREIGN KEY (`supplierId`) REFERENCES `suppliers`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierInvoices` ADD CONSTRAINT `supplierInvoices_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierPayments` ADD CONSTRAINT `supplierPayments_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierPayments` ADD CONSTRAINT `supplierPayments_supplierId_suppliers_id_fk` FOREIGN KEY (`supplierId`) REFERENCES `suppliers`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierPayments` ADD CONSTRAINT `supplierPayments_invoiceId_supplierInvoices_id_fk` FOREIGN KEY (`invoiceId`) REFERENCES `supplierInvoices`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierPayments` ADD CONSTRAINT `supplierPayments_moneyAccountId_ledgerAccounts_id_fk` FOREIGN KEY (`moneyAccountId`) REFERENCES `ledgerAccounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `supplierPayments` ADD CONSTRAINT `supplierPayments_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `suppliers` ADD CONSTRAINT `suppliers_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `suppliers` ADD CONSTRAINT `suppliers_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `bank_statement_lines_tenant_status_idx` ON `bankStatementLines` (`tenantId`,`accountId`,`status`);--> statement-breakpoint
CREATE INDEX `cheque_events_tenant_cheque_idx` ON `chequeEvents` (`tenantId`,`chequeId`);--> statement-breakpoint
CREATE INDEX `cheques_tenant_status_due_idx` ON `cheques` (`tenantId`,`status`,`dueDate`);--> statement-breakpoint
CREATE INDEX `cost_changes_tenant_product_idx` ON `costChanges` (`tenantId`,`productName`);--> statement-breakpoint
CREATE INDEX `journal_entries_tenant_date_idx` ON `journalEntries` (`tenantId`,`entryDate`);--> statement-breakpoint
CREATE INDEX `journal_lines_entry_idx` ON `journalLines` (`entryId`);--> statement-breakpoint
CREATE INDEX `journal_lines_tenant_account_idx` ON `journalLines` (`tenantId`,`accountId`);--> statement-breakpoint
CREATE INDEX `journal_lines_statement_idx` ON `journalLines` (`statementLineId`);--> statement-breakpoint
CREATE INDEX `product_costs_tenant_product_idx` ON `productCosts` (`tenantId`,`productName`);--> statement-breakpoint
CREATE INDEX `stock_values_tenant_journal_idx` ON `stockValues` (`tenantId`,`journalEntryId`);--> statement-breakpoint
CREATE INDEX `supplier_invoice_lines_invoice_idx` ON `supplierInvoiceLines` (`invoiceId`);--> statement-breakpoint
CREATE INDEX `supplier_invoice_lines_order_idx` ON `supplierInvoiceLines` (`purchaseOrderId`);--> statement-breakpoint
CREATE INDEX `supplier_invoices_tenant_supplier_idx` ON `supplierInvoices` (`tenantId`,`supplierId`);--> statement-breakpoint
CREATE INDEX `supplier_payments_tenant_supplier_idx` ON `supplierPayments` (`tenantId`,`supplierId`);--> statement-breakpoint
CREATE INDEX `supplier_payments_invoice_idx` ON `supplierPayments` (`invoiceId`);--> statement-breakpoint
ALTER TABLE `purchaseOrders` ADD CONSTRAINT `purchaseOrders_supplierId_suppliers_id_fk` FOREIGN KEY (`supplierId`) REFERENCES `suppliers`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `salesPayments` ADD CONSTRAINT `salesPayments_moneyAccountId_ledgerAccounts_id_fk` FOREIGN KEY (`moneyAccountId`) REFERENCES `ledgerAccounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
-- Suppliers that were only typed on purchase orders get a record of their own.
INSERT INTO `suppliers` (`id`, `tenantId`, `name`, `createdBy`)
SELECT UUID(), `tenantId`, MIN(TRIM(`supplierName`)), MIN(`createdBy`) FROM `purchaseOrders` GROUP BY `tenantId`, TRIM(`supplierName`);--> statement-breakpoint
UPDATE `purchaseOrders` o JOIN `suppliers` s ON s.`tenantId` = o.`tenantId` AND s.`name` = TRIM(o.`supplierName`) SET o.`supplierId` = s.`id`;--> statement-breakpoint
-- Cheques recorded before this only as a payment method. Their due date was not kept.
INSERT INTO `cheques` (`id`, `tenantId`, `direction`, `number`, `dueDate`, `amount`, `currency`, `salesPaymentId`, `createdAt`, `createdBy`)
SELECT UUID(), p.`tenantId`, IF(p.`amount` > 0, 'received', 'issued'), p.`reference`, DATE(p.`createdAt`), ABS(p.`amount`), i.`currency`, p.`id`, p.`createdAt`, p.`createdBy`
FROM `salesPayments` p JOIN `salesInvoices` i ON i.`id` = p.`invoiceId`
WHERE p.`method` = 'cheque' AND p.`reversesPaymentId` IS NULL
AND NOT EXISTS (SELECT 1 FROM `salesPayments` r WHERE r.`reversesPaymentId` = p.`id`);
