ALTER TABLE `webhookDeliveryLogs` MODIFY COLUMN `payloadHash` varchar(128);--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` MODIFY COLUMN `deliveryStatus` enum('pending','delivered','failed','blocked') NOT NULL;--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` MODIFY COLUMN `attemptedAt` timestamp;--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` MODIFY COLUMN `durationMs` int;--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` MODIFY COLUMN `createdBy` int;--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` ADD `entityId` varchar(36);--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` ADD `apiKeyId` varchar(36);--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` ADD `attempts` int DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `webhookDeliveryLogs` ADD `nextAttemptAt` timestamp;--> statement-breakpoint
ALTER TABLE `accounts` ADD CONSTRAINT `accounts_tenant_external_reference_unique` UNIQUE(`tenantId`,`externalReference`);--> statement-breakpoint
ALTER TABLE `integrationApiKeys` ADD CONSTRAINT `integration_api_keys_hash_unique` UNIQUE(`keyHash`);--> statement-breakpoint
CREATE INDEX `webhook_delivery_due_idx` ON `webhookDeliveryLogs` (`deliveryStatus`,`nextAttemptAt`);--> statement-breakpoint
CREATE INDEX `webhook_delivery_tenant_created_idx` ON `webhookDeliveryLogs` (`tenantId`,`createdAt`);