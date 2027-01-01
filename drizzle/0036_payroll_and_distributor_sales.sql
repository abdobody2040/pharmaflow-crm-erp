CREATE TABLE `distributorFiles` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`distributorId` varchar(36) NOT NULL,
	`month` date NOT NULL,
	`fileName` varchar(255) NOT NULL,
	`currency` enum('EGP','USD') NOT NULL,
	`status` enum('active','replaced','cancelled') NOT NULL DEFAULT 'active',
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `distributorFiles_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `distributorNames` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`distributorId` varchar(36) NOT NULL,
	`kind` enum('customer','area','product') NOT NULL,
	`nameHash` varchar(64) NOT NULL,
	`code` varchar(64),
	`name` varchar(255) NOT NULL,
	`accountId` varchar(36),
	`territoryId` varchar(36),
	`productId` varchar(36),
	CONSTRAINT `distributorNames_id` PRIMARY KEY(`id`),
	CONSTRAINT `distributor_names_unique` UNIQUE(`distributorId`,`kind`,`nameHash`)
);
--> statement-breakpoint
CREATE TABLE `distributorSalesRows` (
	`id` int AUTO_INCREMENT NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`fileId` varchar(36) NOT NULL,
	`customerNameId` varchar(36),
	`areaNameId` varchar(36),
	`productNameId` varchar(36) NOT NULL,
	`quantity` decimal(14,2) NOT NULL,
	`freeQuantity` decimal(14,2) NOT NULL,
	`value` decimal(14,2),
	CONSTRAINT `distributorSalesRows_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
CREATE TABLE `employeeSalaries` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`fromMonth` date NOT NULL,
	`terms` json NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `employeeSalaries_id` PRIMARY KEY(`id`),
	CONSTRAINT `employee_salaries_month_unique` UNIQUE(`userId`,`fromMonth`)
);
--> statement-breakpoint
CREATE TABLE `payrollAdjustments` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`month` date NOT NULL,
	`entries` json NOT NULL,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `payrollAdjustments_id` PRIMARY KEY(`id`),
	CONSTRAINT `payroll_adjustments_month_unique` UNIQUE(`userId`,`month`)
);
--> statement-breakpoint
CREATE TABLE `payrollItems` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`runId` varchar(36) NOT NULL,
	`userId` int NOT NULL,
	`net` decimal(14,2) NOT NULL,
	`details` json NOT NULL,
	CONSTRAINT `payrollItems_id` PRIMARY KEY(`id`),
	CONSTRAINT `payroll_items_run_user_unique` UNIQUE(`runId`,`userId`)
);
--> statement-breakpoint
CREATE TABLE `payrollProfiles` (
	`userId` int NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`startDate` date NOT NULL,
	`lastDay` date,
	`nationalId` varchar(32),
	`insuranceNumber` varchar(32),
	`bankAccount` varchar(64),
	`opening` json,
	`updatedAt` timestamp NOT NULL DEFAULT (now()) ON UPDATE CURRENT_TIMESTAMP,
	`updatedBy` int NOT NULL,
	CONSTRAINT `payrollProfiles_userId` PRIMARY KEY(`userId`)
);
--> statement-breakpoint
CREATE TABLE `payrollRuns` (
	`id` varchar(36) NOT NULL,
	`tenantId` varchar(36) NOT NULL,
	`month` date NOT NULL,
	`status` enum('approved','cancelled') NOT NULL DEFAULT 'approved',
	`cancelReason` text,
	`createdAt` timestamp NOT NULL DEFAULT (now()),
	`createdBy` int NOT NULL,
	CONSTRAINT `payrollRuns_id` PRIMARY KEY(`id`)
);
--> statement-breakpoint
ALTER TABLE `incentiveResults` ADD `payrollRunId` varchar(36);--> statement-breakpoint
ALTER TABLE `distributorFiles` ADD CONSTRAINT `distributorFiles_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorFiles` ADD CONSTRAINT `distributorFiles_distributorId_accounts_id_fk` FOREIGN KEY (`distributorId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorFiles` ADD CONSTRAINT `distributorFiles_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorNames` ADD CONSTRAINT `distributorNames_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorNames` ADD CONSTRAINT `distributorNames_distributorId_accounts_id_fk` FOREIGN KEY (`distributorId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorNames` ADD CONSTRAINT `distributorNames_accountId_accounts_id_fk` FOREIGN KEY (`accountId`) REFERENCES `accounts`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorNames` ADD CONSTRAINT `distributorNames_territoryId_territories_id_fk` FOREIGN KEY (`territoryId`) REFERENCES `territories`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorNames` ADD CONSTRAINT `distributorNames_productId_products_id_fk` FOREIGN KEY (`productId`) REFERENCES `products`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorSalesRows` ADD CONSTRAINT `distributorSalesRows_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorSalesRows` ADD CONSTRAINT `distributorSalesRows_fileId_distributorFiles_id_fk` FOREIGN KEY (`fileId`) REFERENCES `distributorFiles`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorSalesRows` ADD CONSTRAINT `distributorSalesRows_customerNameId_distributorNames_id_fk` FOREIGN KEY (`customerNameId`) REFERENCES `distributorNames`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorSalesRows` ADD CONSTRAINT `distributorSalesRows_areaNameId_distributorNames_id_fk` FOREIGN KEY (`areaNameId`) REFERENCES `distributorNames`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `distributorSalesRows` ADD CONSTRAINT `distributorSalesRows_productNameId_distributorNames_id_fk` FOREIGN KEY (`productNameId`) REFERENCES `distributorNames`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `employeeSalaries` ADD CONSTRAINT `employeeSalaries_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `employeeSalaries` ADD CONSTRAINT `employeeSalaries_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `employeeSalaries` ADD CONSTRAINT `employeeSalaries_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollAdjustments` ADD CONSTRAINT `payrollAdjustments_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollAdjustments` ADD CONSTRAINT `payrollAdjustments_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollAdjustments` ADD CONSTRAINT `payrollAdjustments_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollItems` ADD CONSTRAINT `payrollItems_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollItems` ADD CONSTRAINT `payrollItems_runId_payrollRuns_id_fk` FOREIGN KEY (`runId`) REFERENCES `payrollRuns`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollItems` ADD CONSTRAINT `payrollItems_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollProfiles` ADD CONSTRAINT `payrollProfiles_userId_users_id_fk` FOREIGN KEY (`userId`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollProfiles` ADD CONSTRAINT `payrollProfiles_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollProfiles` ADD CONSTRAINT `payrollProfiles_updatedBy_users_id_fk` FOREIGN KEY (`updatedBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollRuns` ADD CONSTRAINT `payrollRuns_tenantId_tenants_id_fk` FOREIGN KEY (`tenantId`) REFERENCES `tenants`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
ALTER TABLE `payrollRuns` ADD CONSTRAINT `payrollRuns_createdBy_users_id_fk` FOREIGN KEY (`createdBy`) REFERENCES `users`(`id`) ON DELETE restrict ON UPDATE restrict;--> statement-breakpoint
CREATE INDEX `distributor_files_tenant_month_idx` ON `distributorFiles` (`tenantId`,`month`);--> statement-breakpoint
CREATE INDEX `distributor_names_tenant_idx` ON `distributorNames` (`tenantId`,`kind`);--> statement-breakpoint
CREATE INDEX `distributor_sales_rows_file_idx` ON `distributorSalesRows` (`fileId`);--> statement-breakpoint
CREATE INDEX `employee_salaries_tenant_idx` ON `employeeSalaries` (`tenantId`);--> statement-breakpoint
CREATE INDEX `payroll_adjustments_tenant_month_idx` ON `payrollAdjustments` (`tenantId`,`month`);--> statement-breakpoint
CREATE INDEX `payroll_items_tenant_user_idx` ON `payrollItems` (`tenantId`,`userId`);--> statement-breakpoint
CREATE INDEX `payroll_profiles_tenant_idx` ON `payrollProfiles` (`tenantId`);--> statement-breakpoint
CREATE INDEX `payroll_runs_tenant_month_idx` ON `payrollRuns` (`tenantId`,`month`);--> statement-breakpoint
ALTER TABLE `incentiveResults` ADD CONSTRAINT `incentiveResults_payrollRunId_payrollRuns_id_fk` FOREIGN KEY (`payrollRunId`) REFERENCES `payrollRuns`(`id`) ON DELETE restrict ON UPDATE restrict;