ALTER TABLE `products` ADD `currency` enum('EGP','USD') DEFAULT 'EGP' NOT NULL;--> statement-breakpoint
ALTER TABLE `salesInvoices` ADD `currency` enum('EGP','USD') DEFAULT 'EGP' NOT NULL;--> statement-breakpoint
ALTER TABLE `salesOrders` ADD `currency` enum('EGP','USD') DEFAULT 'EGP' NOT NULL;