import { randomUUID } from "crypto";
import {
  bigint,
  boolean,
  customType,
  date,
  decimal,
  index,
  int,
  json,
  mediumtext,
  mysqlEnum,
  mysqlTable,
  text,
  timestamp,
  uniqueIndex,
  varchar,
  type AnyMySqlColumn,
} from "drizzle-orm/mysql-core";
import { ledgerAccountTypes } from "../shared/accounting";
import { companyCurrencies } from "../shared/currency";
import type { Feature } from "../shared/features";
import {
  consentDecisions,
  consentSources,
  dataRequestStatuses,
  dataRequestTypes,
  messageChannels,
} from "../shared/privacy";
import { twoStepPolicies } from "../shared/twoStep";
import {
  planPeriods,
  type IncentiveDetails,
  type PlanTerms,
} from "../shared/incentives";
import type {
  Adjustments,
  OpeningTax,
  PayDetails,
  SalaryTerms,
} from "../shared/payroll";

const tenantRecordId = (name: string) =>
  varchar(name, { length: 36 }).$defaultFn(() => randomUUID());

export const tenantPlans = [
  "starter",
  "growth",
  "enterprise",
  "regulated",
] as const;
export const tenantStatuses = ["active", "suspended", "pending"] as const;
export const userRoles = [
  "super_admin",
  "admin",
  "manager",
  "rep",
  "hr",
  "exec",
  "accountant",
] as const;
export const userStatuses = [
  "active",
  "suspended",
  "invited",
  "archived",
] as const;
export const complianceStatuses = ["recorded", "voided", "superseded"] as const;

export const tenants = mysqlTable(
  "tenants",
  {
    id: tenantRecordId("id").primaryKey(),
    slug: varchar("slug", { length: 96 }).notNull(),
    legalName: varchar("legalName", { length: 255 }).notNull(),
    displayName: varchar("displayName", { length: 255 }).notNull(),
    planTier: mysqlEnum("planTier", tenantPlans).notNull().default("starter"),
    billingStatus: mysqlEnum("billingStatus", [
      "trial",
      "current",
      "past_due",
      "cancelled",
    ])
      .notNull()
      .default("trial"),
    status: mysqlEnum("status", tenantStatuses).notNull().default("pending"),
    region: varchar("region", { length: 96 }).default("global"),
    dataRetentionDays: varchar("dataRetentionDays", { length: 10 })
      .notNull()
      .default("2555"),
    currency: mysqlEnum("currency", companyCurrencies).notNull().default("EGP"),
    /** What the platform operator opened for this company; null means everything. */
    features: json("features").$type<Feature[]>(),
    /** Who must sign in with a code from their phone as well as a password. */
    twoStepPolicy: mysqlEnum("twoStepPolicy", twoStepPolicies)
      .notNull()
      .default("optional"),
    /** Whether the doctor must sign on the screen before samples are handed over. */
    sampleSignatureRequired: boolean("sampleSignatureRequired")
      .notNull()
      .default(true),
    statusReason: text("statusReason"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy"),
    suspendedAt: timestamp("suspendedAt"),
  },
  table => [
    uniqueIndex("tenants_slug_unique").on(table.slug),
    index("tenants_status_idx").on(table.status),
  ]
);

/** User/employee master. Only global super-admin accounts have a null tenantId. */
export const users = mysqlTable(
  "users",
  {
    id: int("id").autoincrement().primaryKey(),
    openId: varchar("openId", { length: 128 }).notNull(),
    tenantId: varchar("tenantId", { length: 36 }).references(() => tenants.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    name: varchar("name", { length: 255 }),
    email: varchar("email", { length: 320 }).notNull(),
    /** Raised to end every session of the account. */
    tokenVersion: int("tokenVersion").notNull().default(0),
    emailVerifiedAt: timestamp("emailVerifiedAt"),
    passwordHash: varchar("passwordHash", { length: 255 }),
    /** Set while sign-in also asks for a code from the person's phone. */
    twoStepEnabledAt: timestamp("twoStepEnabledAt"),
    loginMethod: varchar("loginMethod", { length: 64 })
      .notNull()
      .default("local_jwt"),
    role: mysqlEnum("role", userRoles).notNull().default("rep"),
    department: varchar("department", { length: 160 }),
    territory: varchar("territory", { length: 160 }),
    hireDate: date("hireDate"),
    status: mysqlEnum("status", userStatuses).notNull().default("invited"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy"),
    lastSignedIn: timestamp("lastSignedIn").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("users_open_id_unique").on(table.openId),
    uniqueIndex("users_tenant_email_unique").on(table.tenantId, table.email),
    index("users_tenant_status_idx").on(table.tenantId, table.status),
    index("users_tenant_role_idx").on(table.tenantId, table.role),
    index("users_tenant_created_idx").on(table.tenantId, table.createdAt),
  ]
);

export const roles = mysqlTable(
  "roles",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    code: mysqlEnum("code", userRoles).notNull(),
    label: varchar("label", { length: 96 }).notNull(),
    permissions: json("permissions").notNull(),
    status: mysqlEnum("status", ["active", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy").notNull(),
  },
  table => [
    uniqueIndex("roles_tenant_code_unique").on(table.tenantId, table.code),
    index("roles_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const userRoleAssignments = mysqlTable(
  "userRoleAssignments",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    userId: int("userId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    roleId: varchar("roleId", { length: 36 })
      .notNull()
      .references(() => roles.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    status: mysqlEnum("status", ["active", "revoked"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy").notNull(),
    reason: varchar("reason", { length: 500 }),
  },
  table => [
    index("user_role_assignments_tenant_user_idx").on(
      table.tenantId,
      table.userId
    ),
    index("user_role_assignments_tenant_role_idx").on(
      table.tenantId,
      table.roleId
    ),
  ]
);

/** Tenant-managed terminology overrides used for specialized Arabic and English product language. */
export const tenantTerminology = mysqlTable(
  "tenantTerminology",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    termKey: varchar("termKey", { length: 120 }).notNull(),
    englishTerm: varchar("englishTerm", { length: 255 }).notNull(),
    arabicTerm: varchar("arabicTerm", { length: 255 }).notNull(),
    context: varchar("context", { length: 255 }),
    status: mysqlEnum("status", ["active", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("tenant_terminology_tenant_key_unique").on(
      table.tenantId,
      table.termKey
    ),
    index("tenant_terminology_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
  ]
);

export const territories = mysqlTable(
  "territories",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    name: varchar("name", { length: 180 }).notNull(),
    code: varchar("code", { length: 64 }).notNull(),
    region: varchar("region", { length: 120 }),
    managerUserId: int("managerUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    boundaryGeoJson: json("boundaryGeoJson"),
    status: mysqlEnum("status", ["active", "inactive", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("territories_tenant_code_unique").on(
      table.tenantId,
      table.code
    ),
    index("territories_tenant_status_idx").on(table.tenantId, table.status),
    index("territories_tenant_updated_idx").on(table.tenantId, table.updatedAt),
  ]
);

export const accounts = mysqlTable(
  "accounts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountType: mysqlEnum("accountType", [
      "hcp",
      "pharmacy",
      "hospital",
      "distributor",
      "organization",
    ]).notNull(),
    name: varchar("name", { length: 255 }).notNull(),
    /** The customer's number in the company's other system. */
    externalReference: varchar("externalReference", { length: 128 }),
    specialty: varchar("specialty", { length: 160 }),
    tier: mysqlEnum("tier", ["a", "b", "c", "unclassified"])
      .notNull()
      .default("unclassified"),
    territoryId: varchar("territoryId", { length: 36 }).references(
      () => territories.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 64 }),
    address: text("address"),
    latitude: decimal("latitude", { precision: 10, scale: 7 }),
    longitude: decimal("longitude", { precision: 10, scale: 7 }),
    status: mysqlEnum("status", ["active", "inactive", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("accounts_tenant_status_idx").on(table.tenantId, table.status),
    index("accounts_tenant_type_idx").on(table.tenantId, table.accountType),
    index("accounts_tenant_territory_idx").on(
      table.tenantId,
      table.territoryId
    ),
    index("accounts_tenant_updated_idx").on(table.tenantId, table.updatedAt),
    uniqueIndex("accounts_tenant_external_reference_unique").on(
      table.tenantId,
      table.externalReference
    ),
  ]
);

export const contacts = mysqlTable(
  "contacts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    firstName: varchar("firstName", { length: 128 }).notNull(),
    lastName: varchar("lastName", { length: 128 }).notNull(),
    title: varchar("title", { length: 160 }),
    email: varchar("email", { length: 320 }),
    phone: varchar("phone", { length: 64 }),
    preferredChannel: mysqlEnum("preferredChannel", [
      "email",
      "phone",
      "in_person",
      "whatsapp",
      "other",
    ])
      .notNull()
      .default("email"),
    status: mysqlEnum("status", ["active", "inactive", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("contacts_tenant_account_idx").on(table.tenantId, table.accountId),
    index("contacts_tenant_status_idx").on(table.tenantId, table.status),
    index("contacts_tenant_updated_idx").on(table.tenantId, table.updatedAt),
    index("contacts_tenant_account_updated_idx").on(
      table.tenantId,
      table.accountId,
      table.updatedAt
    ),
  ]
);

/** Account-to-account relationships retained with effective dates for Customer 360 and KAM planning. */
export const accountAffiliations = mysqlTable(
  "accountAffiliations",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    sourceAccountId: varchar("sourceAccountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    targetAccountId: varchar("targetAccountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    relationshipType: mysqlEnum("relationshipType", [
      "employs",
      "affiliated_with",
      "member_of",
      "refers_to",
      "influences",
      "parent_of",
      "other",
    ]).notNull(),
    startDate: date("startDate"),
    endDate: date("endDate"),
    notes: text("notes"),
    status: mysqlEnum("status", ["active", "ended", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("account_affiliations_tenant_source_target_type_unique").on(
      table.tenantId,
      table.sourceAccountId,
      table.targetAccountId,
      table.relationshipType
    ),
    index("account_affiliations_tenant_source_status_idx").on(
      table.tenantId,
      table.sourceAccountId,
      table.status
    ),
    index("account_affiliations_tenant_target_status_idx").on(
      table.tenantId,
      table.targetAccountId,
      table.status
    ),
  ]
);

export const cyclePlans = mysqlTable(
  "cyclePlans",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    startDate: date("startDate").notNull(),
    endDate: date("endDate").notNull(),
    status: mysqlEnum("status", ["draft", "active", "closed", "archived"])
      .notNull()
      .default("draft"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("cycle_plans_tenant_status_idx").on(table.tenantId, table.status),
    index("cycle_plans_tenant_date_idx").on(
      table.tenantId,
      table.startDate,
      table.endDate
    ),
  ]
);

export const plannedVisits = mysqlTable(
  "plannedVisits",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    cyclePlanId: varchar("cyclePlanId", { length: 36 })
      .notNull()
      .references(() => cyclePlans.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    plannedStartAt: timestamp("plannedStartAt").notNull(),
    plannedEndAt: timestamp("plannedEndAt"),
    priority: mysqlEnum("priority", ["critical", "high", "normal", "low"])
      .notNull()
      .default("normal"),
    objective: text("objective"),
    status: mysqlEnum("status", [
      "planned",
      "completed",
      "skipped",
      "rescheduled",
    ])
      .notNull()
      .default("planned"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("planned_visits_tenant_rep_date_idx").on(
      table.tenantId,
      table.repUserId,
      table.plannedStartAt
    ),
    index("planned_visits_tenant_cycle_idx").on(
      table.tenantId,
      table.cyclePlanId
    ),
    index("planned_visits_tenant_account_date_idx").on(
      table.tenantId,
      table.accountId,
      table.plannedStartAt
    ),
  ]
);

export const opportunities = mysqlTable(
  "opportunities",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    name: varchar("name", { length: 255 }).notNull(),
    stage: mysqlEnum("stage", [
      "qualification",
      "discovery",
      "proposal",
      "negotiation",
      "won",
      "lost",
    ])
      .notNull()
      .default("qualification"),
    value: decimal("value", { precision: 14, scale: 2 })
      .notNull()
      .default("0.00"),
    probability: int("probability").notNull().default(10),
    expectedCloseDate: date("expectedCloseDate"),
    ownerUserId: int("ownerUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    status: mysqlEnum("status", ["open", "won", "lost", "archived"])
      .notNull()
      .default("open"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("opportunities_tenant_stage_idx").on(table.tenantId, table.stage),
    index("opportunities_tenant_owner_idx").on(
      table.tenantId,
      table.ownerUserId
    ),
    index("opportunities_tenant_updated_idx").on(
      table.tenantId,
      table.updatedAt
    ),
    index("opportunities_tenant_account_updated_idx").on(
      table.tenantId,
      table.accountId,
      table.updatedAt
    ),
  ]
);

export const repLocationConsents = mysqlTable(
  "repLocationConsents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    policyVersion: varchar("policyVersion", { length: 64 }).notNull(),
    retentionDays: int("retentionDays").notNull(),
    status: mysqlEnum("status", ["consented", "revoked"]).notNull(),
    consentedAt: timestamp("consentedAt").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("rep_location_consents_tenant_rep_idx").on(
      table.tenantId,
      table.repUserId,
      table.consentedAt
    ),
  ]
);

export const repShifts = mysqlTable(
  "repShifts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    consentId: varchar("consentId", { length: 36 })
      .notNull()
      .references(() => repLocationConsents.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    startedAt: timestamp("startedAt").notNull(),
    endedAt: timestamp("endedAt"),
    status: mysqlEnum("status", ["active", "ended"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("rep_shifts_tenant_rep_status_idx").on(
      table.tenantId,
      table.repUserId,
      table.status
    ),
  ]
);

export const repLocationEvents = mysqlTable(
  "repLocationEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    shiftId: varchar("shiftId", { length: 36 })
      .notNull()
      .references(() => repShifts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    /** Emptied when the period the representative agreed to is over. */
    latitude: decimal("latitude", { precision: 10, scale: 7 }),
    longitude: decimal("longitude", { precision: 10, scale: 7 }),
    accuracyMeters: int("accuracyMeters"),
    cadenceSeconds: int("cadenceSeconds").notNull(),
    nearPlannedStop: int("nearPlannedStop").notNull().default(0),
    capturedAt: timestamp("capturedAt").notNull(),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("rep_location_events_tenant_shift_captured_idx").on(
      table.tenantId,
      table.shiftId,
      table.capturedAt
    ),
    index("rep_location_events_captured_idx").on(table.capturedAt),
  ]
);

export const repSyncOperations = mysqlTable(
  "repSyncOperations",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    clientMutationId: varchar("clientMutationId", { length: 96 }).notNull(),
    operationType: mysqlEnum("operationType", [
      "visit",
      "sample",
      "location",
    ]).notNull(),
    operationPayload: json("operationPayload").notNull(),
    status: mysqlEnum("status", ["applied", "rejected"]).notNull(),
    appliedAt: timestamp("appliedAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("rep_sync_operations_tenant_mutation_unique").on(
      table.tenantId,
      table.repUserId,
      table.clientMutationId
    ),
    index("rep_sync_operations_tenant_rep_idx").on(
      table.tenantId,
      table.repUserId,
      table.appliedAt
    ),
  ]
);

export const attendanceRecords = mysqlTable(
  "attendanceRecords",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    userId: int("userId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    locationEventId: varchar("locationEventId", { length: 36 }).references(
      () => repLocationEvents.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    geofenceId: varchar("geofenceId", { length: 36 }).references(
      () => geofences.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    attendanceDate: date("attendanceDate").notNull(),
    eventType: mysqlEnum("eventType", [
      "check_in",
      "check_out",
      "outside_geofence",
      "manual_review",
    ]).notNull(),
    latitude: decimal("latitude", { precision: 10, scale: 7 }),
    longitude: decimal("longitude", { precision: 10, scale: 7 }),
    distanceMeters: int("distanceMeters"),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("attendance_tenant_user_date_idx").on(
      table.tenantId,
      table.userId,
      table.attendanceDate
    ),
    index("attendance_tenant_created_idx").on(table.tenantId, table.createdAt),
  ]
);

export const leaveRequests = mysqlTable(
  "leaveRequests",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    employeeUserId: int("employeeUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    leaveType: mysqlEnum("leaveType", [
      "annual",
      "sick",
      "personal",
      "unpaid",
      "other",
    ]).notNull(),
    startDate: date("startDate").notNull(),
    endDate: date("endDate").notNull(),
    reason: text("reason"),
    status: mysqlEnum("status", [
      "submitted",
      "approved",
      "rejected",
      "cancelled",
    ])
      .notNull()
      .default("submitted"),
    reviewerUserId: int("reviewerUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    reviewedAt: timestamp("reviewedAt"),
    reviewNote: text("reviewNote"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("leave_requests_tenant_employee_idx").on(
      table.tenantId,
      table.employeeUserId,
      table.startDate
    ),
    index("leave_requests_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const expenseReports = mysqlTable(
  "expenseReports",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    employeeUserId: int("employeeUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    category: mysqlEnum("category", [
      "travel",
      "lodging",
      "meals",
      "mileage",
      "supplies",
      "other",
    ]).notNull(),
    amount: decimal("amount", { precision: 12, scale: 2 }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    expenseDate: date("expenseDate").notNull(),
    description: text("description"),
    receiptKey: varchar("receiptKey", { length: 512 }),
    receiptUrl: varchar("receiptUrl", { length: 768 }),
    receiptMimeType: varchar("receiptMimeType", { length: 128 }),
    status: mysqlEnum("status", [
      "submitted",
      "approved",
      "rejected",
      "reimbursed",
    ])
      .notNull()
      .default("submitted"),
    reviewerUserId: int("reviewerUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    reviewedAt: timestamp("reviewedAt"),
    reviewNote: text("reviewNote"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("expense_reports_tenant_employee_idx").on(
      table.tenantId,
      table.employeeUserId,
      table.expenseDate
    ),
    index("expense_reports_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const payrollExportRuns = mysqlTable(
  "payrollExportRuns",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    periodStart: date("periodStart").notNull(),
    periodEnd: date("periodEnd").notNull(),
    format: mysqlEnum("format", ["csv", "xlsx"]).notNull(),
    rowCount: int("rowCount").notNull().default(0),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("payroll_exports_tenant_created_idx").on(
      table.tenantId,
      table.createdAt
    ),
  ]
);

export const audienceSegments = mysqlTable(
  "audienceSegments",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    name: varchar("name", { length: 255 }).notNull(),
    description: text("description"),
    accountTypes: json("accountTypes").notNull(),
    specialties: json("specialties").notNull(),
    tiers: json("tiers").notNull(),
    territoryIds: json("territoryIds").notNull(),
    status: mysqlEnum("status", ["draft", "active", "archived"])
      .notNull()
      .default("draft"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("audience_segments_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
  ]
);

export const approvedContent = mysqlTable(
  "approvedContent",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    title: varchar("title", { length: 255 }).notNull(),
    description: text("description"),
    contentType: mysqlEnum("contentType", [
      "pdf",
      "image",
      "video",
      "html",
      "link",
    ]).notNull(),
    body: text("body"),
    assetKey: varchar("assetKey", { length: 512 }),
    assetUrl: varchar("assetUrl", { length: 768 }),
    assetMimeType: varchar("assetMimeType", { length: 128 }),
    version: varchar("version", { length: 64 }).notNull().default("1.0"),
    status: mysqlEnum("status", ["draft", "approved", "rejected", "retired"])
      .notNull()
      .default("draft"),
    approvalNote: text("approvalNote"),
    approvedBy: int("approvedBy").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    approvedAt: timestamp("approvedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("approved_content_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
    index("approved_content_tenant_type_idx").on(
      table.tenantId,
      table.contentType
    ),
  ]
);

export const marketingCampaigns = mysqlTable(
  "marketingCampaigns",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    segmentId: varchar("segmentId", { length: 36 }).references(
      () => audienceSegments.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    contentId: varchar("contentId", { length: 36 }).references(
      () => approvedContent.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    name: varchar("name", { length: 255 }).notNull(),
    channel: mysqlEnum("channel", ["email", "sms", "whatsapp"]).notNull(),
    subject: varchar("subject", { length: 255 }),
    messageBody: text("messageBody").notNull(),
    whatsappTemplateName: varchar("whatsappTemplateName", { length: 255 }),
    scheduledAt: timestamp("scheduledAt"),
    status: mysqlEnum("status", [
      "draft",
      "approved",
      "queued",
      "sending",
      "completed",
      "paused",
      "cancelled",
    ])
      .notNull()
      .default("draft"),
    approvedBy: int("approvedBy").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    approvedAt: timestamp("approvedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("marketing_campaigns_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
    index("marketing_campaigns_tenant_schedule_idx").on(
      table.tenantId,
      table.scheduledAt
    ),
  ]
);

export const campaignDeliveries = mysqlTable(
  "campaignDeliveries",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    campaignId: varchar("campaignId", { length: 36 })
      .notNull()
      .references(() => marketingCampaigns.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    contactId: varchar("contactId", { length: 36 }).references(
      () => contacts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    channel: mysqlEnum("channel", ["email", "sms", "whatsapp"]).notNull(),
    recipient: varchar("recipient", { length: 320 }).notNull(),
    providerMessageId: varchar("providerMessageId", { length: 255 }),
    status: mysqlEnum("status", [
      "queued",
      "sent",
      "delivered",
      "failed",
      "skipped",
      "cancelled",
    ])
      .notNull()
      .default("queued"),
    failureReason: text("failureReason"),
    payloadSnapshot: json("payloadSnapshot").notNull(),
    /** Hash of the token in this message's opt-out link. */
    optOutTokenHash: varchar("optOutTokenHash", { length: 64 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("campaign_deliveries_campaign_contact_channel_unique").on(
      table.campaignId,
      table.contactId,
      table.channel
    ),
    uniqueIndex("campaign_deliveries_opt_out_unique").on(table.optOutTokenHash),
    index("campaign_deliveries_tenant_campaign_idx").on(
      table.tenantId,
      table.campaignId
    ),
    index("campaign_deliveries_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
  ]
);

export const contentUsageEvents = mysqlTable(
  "contentUsageEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    contentId: varchar("contentId", { length: 36 })
      .notNull()
      .references(() => approvedContent.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    campaignId: varchar("campaignId", { length: 36 }).references(
      () => marketingCampaigns.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    plannedVisitId: varchar("plannedVisitId", { length: 36 }).references(
      () => plannedVisits.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    eventType: mysqlEnum("eventType", [
      "presented",
      "opened",
      "completed",
    ]).notNull(),
    occurredAt: timestamp("occurredAt").notNull(),
    durationSeconds: int("durationSeconds"),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("content_usage_tenant_content_time_idx").on(
      table.tenantId,
      table.contentId,
      table.occurredAt
    ),
    index("content_usage_tenant_account_time_idx").on(
      table.tenantId,
      table.accountId,
      table.occurredAt
    ),
    index("content_usage_tenant_rep_time_idx").on(
      table.tenantId,
      table.repUserId,
      table.occurredAt
    ),
  ]
);

export const aiTenantPolicies = mysqlTable(
  "aiTenantPolicies",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    dataSensitivity: mysqlEnum("dataSensitivity", ["standard", "sensitive"])
      .notNull()
      .default("standard"),
    defaultProvider: mysqlEnum("defaultProvider", [
      "openai",
      "anthropic",
      "gemini",
      "local",
      "manus",
    ])
      .notNull()
      .default("manus"),
    defaultModel: varchar("defaultModel", { length: 160 })
      .notNull()
      .default("gpt-5-mini"),
    localModel: varchar("localModel", { length: 160 }),
    taskRoutes: json("taskRoutes").notNull(),
    status: mysqlEnum("status", ["active", "disabled"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("ai_tenant_policies_tenant_unique").on(table.tenantId),
    index("ai_tenant_policies_sensitivity_idx").on(
      table.dataSensitivity,
      table.status
    ),
  ]
);

export const aiInvocationEvents = mysqlTable(
  "aiInvocationEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    policyId: varchar("policyId", { length: 36 }).references(
      () => aiTenantPolicies.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    actorUserId: int("actorUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    task: mysqlEnum("task", [
      "call_assist",
      "next_best_action",
      "visit_brief",
      "note_check",
      "data_question",
    ]).notNull(),
    provider: mysqlEnum("provider", [
      "openai",
      "anthropic",
      "gemini",
      "local",
      "manus",
    ]).notNull(),
    model: varchar("model", { length: 160 }).notNull(),
    inputHash: varchar("inputHash", { length: 128 }).notNull(),
    outputHash: varchar("outputHash", { length: 128 }),
    status: mysqlEnum("status", ["completed", "failed", "blocked"]).notNull(),
    latencyMs: int("latencyMs"),
    promptTokens: int("promptTokens"),
    completionTokens: int("completionTokens"),
    failureReason: varchar("failureReason", { length: 500 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("ai_invocations_tenant_task_created_idx").on(
      table.tenantId,
      table.task,
      table.createdAt
    ),
    index("ai_invocations_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const aiCallAssistDrafts = mysqlTable(
  "aiCallAssistDrafts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    invocationId: varchar("invocationId", { length: 36 }).references(
      () => aiInvocationEvents.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    sourceNoteHash: varchar("sourceNoteHash", { length: 128 }).notNull(),
    structuredDraft: json("structuredDraft").notNull(),
    confidence: int("confidence").notNull(),
    status: mysqlEnum("status", ["generated", "accepted", "discarded"])
      .notNull()
      .default("generated"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("ai_call_drafts_tenant_rep_created_idx").on(
      table.tenantId,
      table.repUserId,
      table.createdAt
    ),
    index("ai_call_drafts_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const accountCommercialSignals = mysqlTable(
  "accountCommercialSignals",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    signalType: mysqlEnum("signalType", ["sales", "prescribing"]).notNull(),
    value: decimal("value", { precision: 16, scale: 2 }).notNull(),
    observedAt: date("observedAt").notNull(),
    source: varchar("source", { length: 160 }).notNull(),
    status: mysqlEnum("status", ["active", "superseded"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("commercial_signals_tenant_account_type_date_idx").on(
      table.tenantId,
      table.accountId,
      table.signalType,
      table.observedAt
    ),
  ]
);

export const aiNextBestActions = mysqlTable(
  "aiNextBestActions",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    invocationId: varchar("invocationId", { length: 36 }).references(
      () => aiInvocationEvents.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    rank: int("rank").notNull(),
    score: int("score").notNull(),
    reasonComponents: json("reasonComponents").notNull(),
    recommendation: varchar("recommendation", { length: 500 }).notNull(),
    status: mysqlEnum("status", ["generated", "dismissed", "acted_on"])
      .notNull()
      .default("generated"),
    generatedAt: timestamp("generatedAt").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("next_best_actions_tenant_rep_rank_idx").on(
      table.tenantId,
      table.repUserId,
      table.generatedAt,
      table.rank
    ),
    index("next_best_actions_tenant_account_idx").on(
      table.tenantId,
      table.accountId,
      table.generatedAt
    ),
  ]
);

/** Governed analytics requests retain their approved semantic plan and compact result evidence, never raw SQL. */
export const analyticsQueries = mysqlTable(
  "analyticsQueries",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    userId: int("userId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    question: text("question").notNull(),
    semanticPlan: json("semanticPlan"),
    resultSummary: json("resultSummary"),
    chartSpec: json("chartSpec"),
    status: mysqlEnum("status", ["completed", "rejected", "failed"]).notNull(),
    rejectionReason: varchar("rejectionReason", { length: 500 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("analytics_queries_tenant_user_created_idx").on(
      table.tenantId,
      table.userId,
      table.createdAt
    ),
    index("analytics_queries_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
  ]
);

/** One tenant-owned monitor configuration drives a single authenticated daily Heartbeat callback. */
export const anomalyMonitorConfigs = mysqlTable(
  "anomalyMonitorConfigs",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    enabled: int("enabled").notNull().default(1),
    cronExpression: varchar("cronExpression", { length: 64 })
      .notNull()
      .default("0 0 2 * * *"),
    scheduleCronTaskUid: varchar("scheduleCronTaskUid", { length: 65 }),
    sampleMultiplier: int("sampleMultiplier").notNull().default(3),
    expenseMultiplier: int("expenseMultiplier").notNull().default(2),
    territoryLookbackHours: int("territoryLookbackHours").notNull().default(24),
    lastRunAt: timestamp("lastRunAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("anomaly_monitor_config_tenant_unique").on(table.tenantId),
    index("anomaly_monitor_task_uid_idx").on(table.scheduleCronTaskUid),
  ]
);

/** Alert records are deduplicated by active anomaly key; investigation actions are append-only in anomalyAlertReviews. */
export const anomalyAlerts = mysqlTable(
  "anomalyAlerts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    monitorConfigId: varchar("monitorConfigId", { length: 36 }).references(
      () => anomalyMonitorConfigs.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    anomalyType: mysqlEnum("anomalyType", [
      "sample_distribution",
      "expense_outlier",
      "territory_exception",
    ]).notNull(),
    severity: mysqlEnum("severity", [
      "low",
      "medium",
      "high",
      "critical",
    ]).notNull(),
    subjectType: varchar("subjectType", { length: 64 }).notNull(),
    subjectId: varchar("subjectId", { length: 36 }).notNull(),
    dedupeKey: varchar("dedupeKey", { length: 255 }).notNull(),
    evidence: json("evidence").notNull(),
    detectedAt: timestamp("detectedAt").notNull(),
    status: mysqlEnum("status", [
      "open",
      "acknowledged",
      "resolved",
      "dismissed",
    ])
      .notNull()
      .default("open"),
    lastReviewedAt: timestamp("lastReviewedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("anomaly_alerts_tenant_dedupe_unique").on(
      table.tenantId,
      table.dedupeKey
    ),
    index("anomaly_alerts_tenant_status_detected_idx").on(
      table.tenantId,
      table.status,
      table.detectedAt
    ),
    index("anomaly_alerts_tenant_type_idx").on(
      table.tenantId,
      table.anomalyType,
      table.detectedAt
    ),
  ]
);

/** Append-only manager investigation evidence for anomaly alert lifecycle changes. */
export const anomalyAlertReviews = mysqlTable(
  "anomalyAlertReviews",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    alertId: varchar("alertId", { length: 36 })
      .notNull()
      .references(() => anomalyAlerts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    action: mysqlEnum("action", [
      "acknowledged",
      "resolved",
      "dismissed",
      "reopened",
    ]).notNull(),
    note: text("note"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("anomaly_alert_reviews_tenant_alert_created_idx").on(
      table.tenantId,
      table.alertId,
      table.createdAt
    ),
  ]
);

/** Immutable evidence chain. No UPDATE or DELETE procedure is ever exposed for this table. */
/** The end of each company's audit chain. Locking the row keeps the chain in one line. */
export const auditChains = mysqlTable("auditChains", {
  tenantId: varchar("tenantId", { length: 36 })
    .primaryKey()
    .references(() => tenants.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
  lastEventHash: varchar("lastEventHash", { length: 128 }),
});

/** Single-use links sent by email. Only the hash of the token is kept. */
export const accountTokens = mysqlTable(
  "accountTokens",
  {
    id: varchar("id", { length: 36 }).primaryKey(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    purpose: mysqlEnum("purpose", [
      "password_reset",
      "email_verification",
    ]).notNull(),
    email: varchar("email", { length: 320 }).notNull(),
    tokenHash: varchar("tokenHash", { length: 64 }).notNull(),
    expiresAt: timestamp("expiresAt").notNull(),
    usedAt: timestamp("usedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("account_tokens_hash_unique").on(table.tokenHash),
    index("account_tokens_user_idx").on(table.userId, table.purpose),
  ]
);

export const auditEvents = mysqlTable(
  "auditEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    actorUserId: int("actorUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    entityType: varchar("entityType", { length: 96 }).notNull(),
    entityId: varchar("entityId", { length: 36 }).notNull(),
    eventType: varchar("eventType", { length: 96 }).notNull(),
    operation: mysqlEnum("operation", [
      "create",
      "status_change",
      "access",
      "provision",
    ]).notNull(),
    oldValue: json("oldValue"),
    newValue: json("newValue"),
    reason: varchar("reason", { length: 500 }),
    previousHash: varchar("previousHash", { length: 128 }),
    eventHash: varchar("eventHash", { length: 128 }).notNull(),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("audit_events_tenant_created_idx").on(
      table.tenantId,
      table.createdAt
    ),
    index("audit_events_entity_idx").on(
      table.tenantId,
      table.entityType,
      table.entityId
    ),
  ]
);

export const geofences = mysqlTable(
  "geofences",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    territoryId: varchar("territoryId", { length: 36 }).references(
      () => territories.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    name: varchar("name", { length: 255 }).notNull(),
    geofenceType: mysqlEnum("geofenceType", [
      "territory",
      "office",
      "hcp_stop",
    ]).notNull(),
    latitude: decimal("latitude", { precision: 10, scale: 7 }).notNull(),
    longitude: decimal("longitude", { precision: 10, scale: 7 }).notNull(),
    radiusMeters: int("radiusMeters").notNull(),
    status: mysqlEnum("status", ["active", "inactive"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("geofences_tenant_status_idx").on(table.tenantId, table.status),
    index("geofences_tenant_type_idx").on(table.tenantId, table.geofenceType),
  ]
);

export const repGeofenceStates = mysqlTable(
  "repGeofenceStates",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    geofenceId: varchar("geofenceId", { length: 36 })
      .notNull()
      .references(() => geofences.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    lastLocationEventId: varchar("lastLocationEventId", {
      length: 36,
    }).references(() => repLocationEvents.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    isInside: int("isInside").notNull().default(0),
    lastDistanceMeters: int("lastDistanceMeters").notNull(),
    lastObservedAt: timestamp("lastObservedAt").notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    uniqueIndex("rep_geofence_states_tenant_rep_geofence_unique").on(
      table.tenantId,
      table.repUserId,
      table.geofenceId
    ),
  ]
);

export const geofenceEvents = mysqlTable(
  "geofenceEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    shiftId: varchar("shiftId", { length: 36 })
      .notNull()
      .references(() => repShifts.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    locationEventId: varchar("locationEventId", { length: 36 })
      .notNull()
      .references(() => repLocationEvents.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    geofenceId: varchar("geofenceId", { length: 36 }).references(
      () => geofences.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    eventType: mysqlEnum("eventType", [
      "enter",
      "exit",
      "near",
      "far",
      "idle_started",
      "idle_ended",
    ]).notNull(),
    distanceMeters: int("distanceMeters"),
    observedAt: timestamp("observedAt").notNull(),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("geofence_events_tenant_shift_time_idx").on(
      table.tenantId,
      table.shiftId,
      table.observedAt
    ),
    index("geofence_events_tenant_rep_time_idx").on(
      table.tenantId,
      table.repUserId,
      table.observedAt
    ),
  ]
);

export const visitLogs = mysqlTable(
  "visitLogs",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    cyclePlanId: varchar("cyclePlanId", { length: 36 }).references(
      () => cyclePlans.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    plannedVisitId: varchar("plannedVisitId", { length: 36 }).references(
      () => plannedVisits.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    accountName: varchar("accountName", { length: 255 }).notNull(),
    objective: text("objective").notNull(),
    productsDiscussed: json("productsDiscussed").notNull(),
    samplesGiven: json("samplesGiven"),
    nextSteps: text("nextSteps"),
    eSignatureId: varchar("eSignatureId", { length: 36 }).references(
      () => electronicSignatures.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    occurredAt: timestamp("occurredAt").notNull(),
    supersedesId: varchar("supersedesId", { length: 36 }),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("visit_logs_tenant_occurred_idx").on(
      table.tenantId,
      table.occurredAt
    ),
    index("visit_logs_tenant_rep_idx").on(table.tenantId, table.repUserId),
  ]
);

export const sampleTransactions = mysqlTable(
  "sampleTransactions",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    transactionType: mysqlEnum("transactionType", [
      "allocation",
      "handoff",
      "return",
      "adjustment",
    ]).notNull(),
    productName: varchar("productName", { length: 255 }).notNull(),
    lotNumber: varchar("lotNumber", { length: 128 }).notNull(),
    expiryDate: date("expiryDate").notNull(),
    quantity: varchar("quantity", { length: 16 }).notNull(),
    fromUserId: int("fromUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    toUserId: int("toUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    visitLogId: varchar("visitLogId", { length: 36 }).references(
      () => visitLogs.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    /** The customer who received the samples. */
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    /** The warehouse the samples left or came back to. */
    siteId: varchar("siteId", { length: 36 }).references(
      () => inventorySites.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    /** Given above the customer's limit; saved all the same, because it already happened. */
    overLimit: boolean("overLimit").notNull().default(false),
    note: varchar("note", { length: 500 }),
    occurredAt: timestamp("occurredAt").notNull(),
    compensatesId: varchar("compensatesId", { length: 36 }),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("sample_transactions_tenant_occurred_idx").on(
      table.tenantId,
      table.occurredAt
    ),
    index("sample_transactions_tenant_lot_idx").on(
      table.tenantId,
      table.lotNumber
    ),
    index("sample_transactions_tenant_from_idx").on(
      table.tenantId,
      table.fromUserId
    ),
    index("sample_transactions_tenant_to_idx").on(
      table.tenantId,
      table.toUserId
    ),
    index("sample_transactions_tenant_account_idx").on(
      table.tenantId,
      table.accountId,
      table.occurredAt
    ),
    index("sample_transactions_compensates_idx").on(table.compensatesId),
  ]
);

/** The most a customer may receive of one product in a period. */
export const sampleLimits = mysqlTable(
  "sampleLimits",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    /** Empty means every product that has no limit of its own. */
    productName: varchar("productName", { length: 255 }).notNull(),
    maxQuantity: int("maxQuantity").notNull(),
    periodDays: int("periodDays").notNull(),
    status: mysqlEnum("status", ["active", "inactive"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("sample_limits_tenant_product_unique").on(
      table.tenantId,
      table.productName
    ),
  ]
);

/** The doctor's signature for the samples received in one visit. Never changed after saving. */
export const sampleReceipts = mysqlTable(
  "sampleReceipts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    visitLogId: varchar("visitLogId", { length: 36 })
      .notNull()
      .references(() => visitLogs.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    signerName: varchar("signerName", { length: 255 }).notNull(),
    statement: varchar("statement", { length: 500 }).notNull(),
    /** Lines drawn on a 1000 by 400 surface: [x, y, x, y, ...] for each. */
    strokes: json("strokes").$type<number[][]>().notNull(),
    signedAt: timestamp("signedAt").notNull(),
    /** Covers the samples, the signer, the sentence and the drawing. */
    recordHash: varchar("recordHash", { length: 64 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("sample_receipts_visit_unique").on(table.visitLogId),
    index("sample_receipts_tenant_idx").on(table.tenantId),
  ]
);

export const visitSampleLinks = mysqlTable(
  "visitSampleLinks",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    visitLogId: varchar("visitLogId", { length: 36 })
      .notNull()
      .references(() => visitLogs.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    sampleTransactionId: varchar("sampleTransactionId", { length: 36 })
      .notNull()
      .references(() => sampleTransactions.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("visit_sample_links_tenant_unique").on(
      table.tenantId,
      table.visitLogId,
      table.sampleTransactionId
    ),
    index("visit_sample_links_tenant_visit_idx").on(
      table.tenantId,
      table.visitLogId
    ),
  ]
);

export const electronicSignatures = mysqlTable(
  "electronicSignatures",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    subjectType: varchar("subjectType", { length: 96 }).notNull(),
    subjectId: varchar("subjectId", { length: 36 }).notNull(),
    signerUserId: int("signerUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    meaning: mysqlEnum("meaning", [
      "authorship",
      "approval",
      "review",
      "attestation",
    ]).notNull(),
    intentStatement: varchar("intentStatement", { length: 500 }).notNull(),
    /** Legacy signatures may be null; new two-component signing procedures always populate both values. */
    credentialVerifiedAt: timestamp("credentialVerifiedAt"),
    signingActionAt: timestamp("signingActionAt"),
    signatureTokenHash: varchar("signatureTokenHash", {
      length: 128,
    }).notNull(),
    signedAt: timestamp("signedAt").defaultNow().notNull(),
    status: mysqlEnum("status", complianceStatuses)
      .notNull()
      .default("recorded"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("electronic_signatures_tenant_subject_idx").on(
      table.tenantId,
      table.subjectType,
      table.subjectId
    ),
    index("electronic_signatures_tenant_signed_idx").on(
      table.tenantId,
      table.signedAt
    ),
  ]
);

/** Immutable reason-for-change linkage. Regulated records are superseded, never overwritten. */
export const regulatedRecordRevisions = mysqlTable(
  "regulatedRecordRevisions",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    recordType: mysqlEnum("recordType", [
      "visit_log",
      "sample_transaction",
      "electronic_signature",
    ]).notNull(),
    originalRecordId: varchar("originalRecordId", { length: 36 }).notNull(),
    replacementRecordId: varchar("replacementRecordId", {
      length: 36,
    }).notNull(),
    reasonForChange: varchar("reasonForChange", { length: 500 }).notNull(),
    revisionKind: mysqlEnum("revisionKind", [
      "correction",
      "void",
      "supersession",
    ]).notNull(),
    effectiveAt: timestamp("effectiveAt").defaultNow().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("regulated_revisions_tenant_record_idx").on(
      table.tenantId,
      table.recordType,
      table.originalRecordId
    ),
    index("regulated_revisions_tenant_created_idx").on(
      table.tenantId,
      table.createdAt
    ),
  ]
);

/** Immutable access-review evidence, generated from the effective tenant role and account status inventory. */
export const accessReviewReports = mysqlTable(
  "accessReviewReports",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    scope: mysqlEnum("scope", [
      "tenant",
      "regulated_workflows",
      "privileged_access",
    ]).notNull(),
    reportPeriodStart: timestamp("reportPeriodStart").notNull(),
    reportPeriodEnd: timestamp("reportPeriodEnd").notNull(),
    accessSnapshot: json("accessSnapshot").notNull(),
    findings: json("findings").notNull(),
    status: mysqlEnum("status", ["generated", "reviewed", "accepted"])
      .notNull()
      .default("generated"),
    reviewedAt: timestamp("reviewedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    reviewedBy: int("reviewedBy").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
  },
  table => [
    index("access_reviews_tenant_created_idx").on(
      table.tenantId,
      table.createdAt
    ),
    index("access_reviews_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

/** Append-only change-control evidence for validated workflow and business-rule modifications. */
export const workflowChangeControls = mysqlTable(
  "workflowChangeControls",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    workflowKey: varchar("workflowKey", { length: 128 }).notNull(),
    changeTitle: varchar("changeTitle", { length: 255 }).notNull(),
    rationale: text("rationale").notNull(),
    riskAssessment: text("riskAssessment").notNull(),
    validationImpact: text("validationImpact").notNull(),
    beforeState: json("beforeState").notNull(),
    proposedState: json("proposedState").notNull(),
    status: mysqlEnum("status", [
      "proposed",
      "approved",
      "implemented",
      "rejected",
      "retired",
    ])
      .notNull()
      .default("proposed"),
    approvedAt: timestamp("approvedAt"),
    implementedAt: timestamp("implementedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    approvedBy: int("approvedBy").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
  },
  table => [
    index("workflow_changes_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
    index("workflow_changes_tenant_workflow_idx").on(
      table.tenantId,
      table.workflowKey,
      table.createdAt
    ),
  ]
);

/** Baseline territory/product forecast evidence. Actuals are entered separately; no automated forecast claim is made without historical input. */
export const territoryForecasts = mysqlTable(
  "territoryForecasts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    territoryId: varchar("territoryId", { length: 36 }).references(
      () => territories.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    productName: varchar("productName", { length: 255 }).notNull(),
    periodStart: date("periodStart").notNull(),
    periodEnd: date("periodEnd").notNull(),
    historicalActual: decimal("historicalActual", { precision: 16, scale: 2 })
      .notNull()
      .default("0.00"),
    forecastValue: decimal("forecastValue", {
      precision: 16,
      scale: 2,
    }).notNull(),
    method: mysqlEnum("method", ["manual", "moving_average"])
      .notNull()
      .default("manual"),
    confidencePct: int("confidencePct").notNull().default(50),
    status: mysqlEnum("status", ["draft", "published", "superseded"])
      .notNull()
      .default("draft"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("territory_forecasts_tenant_period_idx").on(
      table.tenantId,
      table.periodStart,
      table.periodEnd
    ),
    index("territory_forecasts_tenant_territory_product_idx").on(
      table.tenantId,
      table.territoryId,
      table.productName
    ),
  ]
);

export const procurementRequests = mysqlTable(
  "procurementRequests",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    productName: varchar("productName", { length: 255 }).notNull(),
    sku: varchar("sku", { length: 128 }),
    requestedQuantity: int("requestedQuantity").notNull(),
    neededBy: date("neededBy"),
    rationale: text("rationale"),
    status: mysqlEnum("status", [
      "submitted",
      "approved",
      "rejected",
      "ordered",
      "received",
      "cancelled",
    ])
      .notNull()
      .default("submitted"),
    reviewerUserId: int("reviewerUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    reviewedAt: timestamp("reviewedAt"),
    reviewNote: text("reviewNote"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("procurement_requests_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
    index("procurement_requests_tenant_created_idx").on(
      table.tenantId,
      table.createdAt
    ),
    index("procurement_requests_tenant_creator_created_idx").on(
      table.tenantId,
      table.createdBy,
      table.createdAt
    ),
  ]
);

export const purchaseOrders = mysqlTable(
  "purchaseOrders",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    requestId: varchar("requestId", { length: 36 })
      .notNull()
      .references(() => procurementRequests.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    supplierId: varchar("supplierId", { length: 36 }).references(
      (): AnyMySqlColumn => suppliers.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    supplierName: varchar("supplierName", { length: 255 }).notNull(),
    orderedQuantity: int("orderedQuantity").notNull(),
    unitCost: decimal("unitCost", { precision: 14, scale: 2 })
      .notNull()
      .default("0.00"),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    expectedDeliveryDate: date("expectedDeliveryDate"),
    status: mysqlEnum("status", [
      "issued",
      "partially_received",
      "received",
      "cancelled",
    ])
      .notNull()
      .default("issued"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("purchase_orders_tenant_request_idx").on(
      table.tenantId,
      table.requestId
    ),
    index("purchase_orders_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const fleetVehicles = mysqlTable(
  "fleetVehicles",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    registrationNumber: varchar("registrationNumber", { length: 64 }).notNull(),
    makeModel: varchar("makeModel", { length: 255 }).notNull(),
    assignedUserId: int("assignedUserId").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
    odometerKm: int("odometerKm").notNull().default(0),
    status: mysqlEnum("status", [
      "active",
      "maintenance",
      "inactive",
      "archived",
    ])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("fleet_vehicles_tenant_registration_unique").on(
      table.tenantId,
      table.registrationNumber
    ),
    index("fleet_vehicles_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const fleetMaintenanceRecords = mysqlTable(
  "fleetMaintenanceRecords",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    vehicleId: varchar("vehicleId", { length: 36 })
      .notNull()
      .references(() => fleetVehicles.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    maintenanceType: varchar("maintenanceType", { length: 160 }).notNull(),
    dueDate: date("dueDate"),
    dueOdometerKm: int("dueOdometerKm"),
    completedAt: timestamp("completedAt"),
    cost: decimal("cost", { precision: 14, scale: 2 }),
    notes: text("notes"),
    status: mysqlEnum("status", [
      "scheduled",
      "completed",
      "overdue",
      "cancelled",
    ])
      .notNull()
      .default("scheduled"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("fleet_maintenance_tenant_vehicle_due_idx").on(
      table.tenantId,
      table.vehicleId,
      table.dueDate
    ),
    index("fleet_maintenance_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
  ]
);

export const fuelLogs = mysqlTable(
  "fuelLogs",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    vehicleId: varchar("vehicleId", { length: 36 })
      .notNull()
      .references(() => fleetVehicles.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    filledAt: timestamp("filledAt").notNull(),
    odometerKm: int("odometerKm").notNull(),
    liters: decimal("liters", { precision: 10, scale: 2 }).notNull(),
    totalCost: decimal("totalCost", { precision: 14, scale: 2 }).notNull(),
    currency: varchar("currency", { length: 3 }).notNull().default("USD"),
    stationName: varchar("stationName", { length: 255 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("fuel_logs_tenant_vehicle_filled_idx").on(
      table.tenantId,
      table.vehicleId,
      table.filledAt
    ),
  ]
);

export const fieldEvents = mysqlTable(
  "fieldEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    name: varchar("name", { length: 255 }).notNull(),
    eventType: mysqlEnum("eventType", [
      "medical_conference",
      "webinar",
      "product_launch",
      "training",
      "other",
    ]).notNull(),
    startsAt: timestamp("startsAt").notNull(),
    endsAt: timestamp("endsAt").notNull(),
    locationOrUrl: varchar("locationOrUrl", { length: 768 }),
    description: text("description"),
    status: mysqlEnum("status", [
      "draft",
      "published",
      "completed",
      "cancelled",
    ])
      .notNull()
      .default("draft"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("field_events_tenant_start_idx").on(table.tenantId, table.startsAt),
    index("field_events_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const fieldEventAttendees = mysqlTable(
  "fieldEventAttendees",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    eventId: varchar("eventId", { length: 36 })
      .notNull()
      .references(() => fieldEvents.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    contactId: varchar("contactId", { length: 36 }).references(
      () => contacts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    attendanceStatus: mysqlEnum("attendanceStatus", [
      "invited",
      "registered",
      "attended",
      "no_show",
      "cancelled",
    ])
      .notNull()
      .default("invited"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("field_event_attendees_tenant_event_idx").on(
      table.tenantId,
      table.eventId
    ),
    index("field_event_attendees_tenant_account_idx").on(
      table.tenantId,
      table.accountId
    ),
  ]
);

export const visitCoachingNotes = mysqlTable(
  "visitCoachingNotes",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    visitLogId: varchar("visitLogId", { length: 36 })
      .notNull()
      .references(() => visitLogs.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    coachingNote: text("coachingNote").notNull(),
    complianceFlag: int("complianceFlag").notNull().default(0),
    acknowledgementStatus: mysqlEnum("acknowledgementStatus", [
      "pending",
      "acknowledged",
    ])
      .notNull()
      .default("pending"),
    acknowledgedAt: timestamp("acknowledgedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("visit_coaching_tenant_visit_idx").on(
      table.tenantId,
      table.visitLogId
    ),
    index("visit_coaching_tenant_rep_created_idx").on(
      table.tenantId,
      table.repUserId,
      table.createdAt
    ),
  ]
);

/** Scheduled manager field observations; completion is evidenced separately by a coaching scorecard. */
export const rideAlongSessions = mysqlTable(
  "rideAlongSessions",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    managerUserId: int("managerUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    scheduledFor: timestamp("scheduledFor").notNull(),
    status: mysqlEnum("status", ["planned", "completed", "cancelled"])
      .notNull()
      .default("planned"),
    objective: text("objective"),
    completionNote: text("completionNote"),
    completedAt: timestamp("completedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("ride_alongs_tenant_rep_scheduled_idx").on(
      table.tenantId,
      table.repUserId,
      table.scheduledFor
    ),
    index("ride_alongs_tenant_manager_status_idx").on(
      table.tenantId,
      table.managerUserId,
      table.status
    ),
  ]
);

/** Manager assessment rubric that can be linked to a completed ride-along or a standalone coaching review. */
export const coachingScorecards = mysqlTable(
  "coachingScorecards",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    rideAlongId: varchar("rideAlongId", { length: 36 }).references(
      () => rideAlongSessions.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    preparationScore: int("preparationScore").notNull(),
    productKnowledgeScore: int("productKnowledgeScore").notNull(),
    callQualityScore: int("callQualityScore").notNull(),
    complianceScore: int("complianceScore").notNull(),
    followUpScore: int("followUpScore").notNull(),
    summary: text("summary").notNull(),
    actionPlan: text("actionPlan"),
    acknowledgementStatus: mysqlEnum("acknowledgementStatus", [
      "pending",
      "acknowledged",
    ])
      .notNull()
      .default("pending"),
    acknowledgedAt: timestamp("acknowledgedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("coaching_scorecards_tenant_rep_created_idx").on(
      table.tenantId,
      table.repUserId,
      table.createdAt
    ),
    index("coaching_scorecards_tenant_ride_along_idx").on(
      table.tenantId,
      table.rideAlongId
    ),
  ]
);

/** General warehouse layer independent of regulated sample custody; ledger rows are compensating, never edited or deleted. */
export const inventorySites = mysqlTable(
  "inventorySites",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    name: varchar("name", { length: 255 }).notNull(),
    code: varchar("code", { length: 64 }).notNull(),
    siteType: mysqlEnum("siteType", [
      "warehouse",
      "office",
      "vehicle",
      "field_stock",
      "other",
    ])
      .notNull()
      .default("warehouse"),
    address: text("address"),
    status: mysqlEnum("status", ["active", "inactive"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("inventory_sites_tenant_code_unique").on(
      table.tenantId,
      table.code
    ),
    index("inventory_sites_tenant_status_idx").on(table.tenantId, table.status),
  ]
);

export const inventoryStockLedger = mysqlTable(
  "inventoryStockLedger",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    siteId: varchar("siteId", { length: 36 })
      .notNull()
      .references(() => inventorySites.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    productName: varchar("productName", { length: 255 }).notNull(),
    lotNumber: varchar("lotNumber", { length: 128 }),
    expiryDate: date("expiryDate"),
    transactionType: mysqlEnum("transactionType", [
      "receipt",
      "issue",
      "transfer_in",
      "transfer_out",
      "return",
      "adjustment",
    ]).notNull(),
    quantityDelta: decimal("quantityDelta", {
      precision: 12,
      scale: 2,
    }).notNull(),
    referenceType: varchar("referenceType", { length: 128 }),
    referenceId: varchar("referenceId", { length: 36 }),
    reason: text("reason").notNull(),
    occurredAt: timestamp("occurredAt").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("inventory_ledger_tenant_site_product_occurred_idx").on(
      table.tenantId,
      table.siteId,
      table.productName,
      table.occurredAt
    ),
    index("inventory_ledger_tenant_lot_expiry_idx").on(
      table.tenantId,
      table.lotNumber,
      table.expiryDate
    ),
  ]
);

export const inventoryReorderLevels = mysqlTable(
  "inventoryReorderLevels",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    siteId: varchar("siteId", { length: 36 })
      .notNull()
      .references(() => inventorySites.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    productName: varchar("productName", { length: 255 }).notNull(),
    minimumQuantity: decimal("minimumQuantity", {
      precision: 12,
      scale: 2,
    }).notNull(),
    reorderQuantity: decimal("reorderQuantity", {
      precision: 12,
      scale: 2,
    }).notNull(),
    status: mysqlEnum("status", ["active", "inactive"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("inventory_reorder_tenant_site_product_unique").on(
      table.tenantId,
      table.siteId,
      table.productName
    ),
    index("inventory_reorder_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
  ]
);

/** New document versions append records; status transitions preserve the original storage and retention evidence. */
export const documentRecords = mysqlTable(
  "documentRecords",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    documentNumber: varchar("documentNumber", { length: 64 }).notNull(),
    previousVersionId: varchar("previousVersionId", { length: 36 }),
    title: varchar("title", { length: 255 }).notNull(),
    version: int("version").notNull(),
    fileKey: varchar("fileKey", { length: 1024 }).notNull(),
    fileName: varchar("fileName", { length: 512 }).notNull(),
    mimeType: varchar("mimeType", { length: 255 }).notNull(),
    classification: mysqlEnum("classification", [
      "general",
      "quality",
      "hr",
      "commercial",
      "compliance",
    ])
      .notNull()
      .default("general"),
    status: mysqlEnum("status", ["draft", "active", "superseded", "archived"])
      .notNull()
      .default("draft"),
    retentionDate: date("retentionDate").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    activatedAt: timestamp("activatedAt"),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("documents_tenant_number_version_unique").on(
      table.tenantId,
      table.documentNumber,
      table.version
    ),
    index("documents_tenant_status_retention_idx").on(
      table.tenantId,
      table.status,
      table.retentionDate
    ),
    index("documents_tenant_previous_version_idx").on(
      table.tenantId,
      table.previousVersionId
    ),
  ]
);

/** Self-hosted integration credentials retain only a hash; raw API key material is returned once at issuance. */
export const integrationApiKeys = mysqlTable(
  "integrationApiKeys",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    label: varchar("label", { length: 160 }).notNull(),
    apiVersion: mysqlEnum("apiVersion", ["v1"]).notNull().default("v1"),
    keyPrefix: varchar("keyPrefix", { length: 32 }).notNull(),
    keyHash: varchar("keyHash", { length: 128 }).notNull(),
    scopes: json("scopes").notNull(),
    status: mysqlEnum("status", ["active", "revoked", "expired"])
      .notNull()
      .default("active"),
    expiresAt: timestamp("expiresAt"),
    lastUsedAt: timestamp("lastUsedAt"),
    revokedAt: timestamp("revokedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    uniqueIndex("integration_api_keys_hash_unique").on(table.keyHash),
    uniqueIndex("integration_api_keys_tenant_prefix_unique").on(
      table.tenantId,
      table.keyPrefix
    ),
    index("integration_api_keys_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
    index("integration_api_keys_tenant_label_version_idx").on(
      table.tenantId,
      table.label,
      table.apiVersion
    ),
  ]
);

/** Controlled tenant outbound webhooks; endpoint secrets are deterministically derived from the server secret and never persisted raw. */
export const webhookEndpoints = mysqlTable(
  "webhookEndpoints",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    name: varchar("name", { length: 160 }).notNull(),
    endpointUrl: varchar("endpointUrl", { length: 2048 }).notNull(),
    payloadVersion: mysqlEnum("payloadVersion", ["v1"]).notNull().default("v1"),
    eventTypes: json("eventTypes").notNull(),
    status: mysqlEnum("status", ["active", "paused", "revoked"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("webhook_endpoints_tenant_status_idx").on(
      table.tenantId,
      table.status
    ),
    index("webhook_endpoints_tenant_version_idx").on(
      table.tenantId,
      table.payloadVersion
    ),
  ]
);

/**
 * Messages to other systems: waiting, delivered or given up. The content is read when a message
 * is sent, so no copy of it is kept here, only the hash of the last attempt.
 */
export const webhookDeliveryLogs = mysqlTable(
  "webhookDeliveryLogs",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    endpointId: varchar("endpointId", { length: 36 })
      .notNull()
      .references(() => webhookEndpoints.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    eventType: varchar("eventType", { length: 128 }).notNull(),
    /** The record the message is about. Empty for a test message. */
    entityId: varchar("entityId", { length: 36 }),
    /** The key that made the change, so a system can skip what it changed itself. */
    apiKeyId: varchar("apiKeyId", { length: 36 }),
    payloadHash: varchar("payloadHash", { length: 128 }),
    deliveryStatus: mysqlEnum("deliveryStatus", [
      "pending",
      "delivered",
      "failed",
      "blocked",
    ]).notNull(),
    httpStatus: int("httpStatus"),
    responseSummary: varchar("responseSummary", { length: 500 }),
    attempts: int("attempts").notNull().default(0),
    nextAttemptAt: timestamp("nextAttemptAt"),
    attemptedAt: timestamp("attemptedAt"),
    durationMs: int("durationMs"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    /** Who sent a test message. Empty for messages the system sends. */
    createdBy: int("createdBy").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
  },
  table => [
    index("webhook_delivery_due_idx").on(
      table.deliveryStatus,
      table.nextAttemptAt
    ),
    index("webhook_delivery_tenant_created_idx").on(
      table.tenantId,
      table.createdAt
    ),
    index("webhook_delivery_tenant_endpoint_attempt_idx").on(
      table.tenantId,
      table.endpointId,
      table.attemptedAt
    ),
    index("webhook_delivery_tenant_event_attempt_idx").on(
      table.tenantId,
      table.eventType,
      table.attemptedAt
    ),
  ]
);

const restrict = { onDelete: "restrict", onUpdate: "restrict" } as const;
const tenantRef = () =>
  varchar("tenantId", { length: 36 })
    .notNull()
    .references(() => tenants.id, restrict);
const createdByRef = () =>
  int("createdBy")
    .notNull()
    .references(() => users.id, restrict);
const money = (name: string) => decimal(name, { precision: 14, scale: 2 });

export const products = mysqlTable(
  "products",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    code: varchar("code", { length: 64 }).notNull(),
    /** Matches inventoryStockLedger.productName, so it cannot change once created. */
    name: varchar("name", { length: 255 }).notNull(),
    unitPrice: money("unitPrice").notNull(),
    /** The company currency when the price was last set; a price is never converted. */
    currency: mysqlEnum("currency", companyCurrencies).notNull().default("EGP"),
    taxRate: decimal("taxRate", { precision: 5, scale: 2 }).notNull(),
    status: mysqlEnum("status", ["active", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("products_tenant_code_unique").on(table.tenantId, table.code),
    uniqueIndex("products_tenant_name_unique").on(table.tenantId, table.name),
  ]
);

export const salesOrders = mysqlTable(
  "salesOrders",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    orderNumber: int("orderNumber").notNull(),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, restrict),
    status: mysqlEnum("status", ["submitted", "invoiced", "cancelled"])
      .notNull()
      .default("submitted"),
    note: text("note"),
    currency: mysqlEnum("currency", companyCurrencies).notNull().default("EGP"),
    netTotal: money("netTotal").notNull(),
    taxTotal: money("taxTotal").notNull(),
    total: money("total").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: createdByRef(),
    /** Set by the browser once per form, so a repeated request does not add a second order. */
    requestId: varchar("requestId", { length: 36 }),
  },
  table => [
    uniqueIndex("sales_orders_request_unique").on(
      table.tenantId,
      table.requestId
    ),
    uniqueIndex("sales_orders_tenant_number_unique").on(
      table.tenantId,
      table.orderNumber
    ),
    index("sales_orders_tenant_creator_idx").on(
      table.tenantId,
      table.createdBy,
      table.createdAt
    ),
  ]
);

/** Prices are copied from the product, so later price changes never alter an order. */
export const salesOrderLines = mysqlTable(
  "salesOrderLines",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    orderId: varchar("orderId", { length: 36 })
      .notNull()
      .references(() => salesOrders.id, restrict),
    productId: varchar("productId", { length: 36 })
      .notNull()
      .references(() => products.id, restrict),
    productName: varchar("productName", { length: 255 }).notNull(),
    quantity: int("quantity").notNull(),
    /** Free units on top of `quantity`. They leave the warehouse but are never charged. */
    bonusQuantity: int("bonusQuantity").notNull().default(0),
    unitPrice: money("unitPrice").notNull(),
    discountPercent: decimal("discountPercent", {
      precision: 5,
      scale: 2,
    }).notNull(),
    taxRate: decimal("taxRate", { precision: 5, scale: 2 }).notNull(),
    netAmount: money("netAmount").notNull(),
    taxAmount: money("taxAmount").notNull(),
  },
  table => [
    index("sales_order_lines_tenant_order_idx").on(
      table.tenantId,
      table.orderId
    ),
  ]
);

export const salesInvoices = mysqlTable(
  "salesInvoices",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    invoiceNumber: int("invoiceNumber").notNull(),
    orderId: varchar("orderId", { length: 36 })
      .notNull()
      .references(() => salesOrders.id, restrict),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, restrict),
    siteId: varchar("siteId", { length: 36 })
      .notNull()
      .references(() => inventorySites.id, restrict),
    dueDate: date("dueDate", { mode: "string" }).notNull(),
    currency: mysqlEnum("currency", companyCurrencies).notNull().default("EGP"),
    netTotal: money("netTotal").notNull(),
    taxTotal: money("taxTotal").notNull(),
    total: money("total").notNull(),
    status: mysqlEnum("status", ["issued", "voided"])
      .notNull()
      .default("issued"),
    voidReason: text("voidReason"),
    /** Empty for records voided before this column; those count in no period. */
    voidedAt: timestamp("voidedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("sales_invoices_tenant_number_unique").on(
      table.tenantId,
      table.invoiceNumber
    ),
    uniqueIndex("sales_invoices_order_unique").on(table.orderId),
    index("sales_invoices_tenant_account_idx").on(
      table.tenantId,
      table.accountId
    ),
  ]
);

/** A credit note for goods a customer sent back from one invoice. */
export const salesReturns = mysqlTable(
  "salesReturns",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    returnNumber: int("returnNumber").notNull(),
    invoiceId: varchar("invoiceId", { length: 36 })
      .notNull()
      .references(() => salesInvoices.id, restrict),
    reason: text("reason").notNull(),
    netTotal: money("netTotal").notNull(),
    taxTotal: money("taxTotal").notNull(),
    total: money("total").notNull(),
    status: mysqlEnum("status", ["issued", "voided"])
      .notNull()
      .default("issued"),
    voidReason: text("voidReason"),
    /** Empty for records voided before this column; those count in no period. */
    voidedAt: timestamp("voidedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("sales_returns_tenant_number_unique").on(
      table.tenantId,
      table.returnNumber
    ),
    index("sales_returns_tenant_invoice_idx").on(
      table.tenantId,
      table.invoiceId
    ),
  ]
);

export const salesReturnLines = mysqlTable(
  "salesReturnLines",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    returnId: varchar("returnId", { length: 36 })
      .notNull()
      .references(() => salesReturns.id, restrict),
    orderLineId: varchar("orderLineId", { length: 36 })
      .notNull()
      .references(() => salesOrderLines.id, restrict),
    productName: varchar("productName", { length: 255 }).notNull(),
    lotNumber: varchar("lotNumber", { length: 128 }),
    expiryDate: date("expiryDate"),
    quantity: int("quantity").notNull(),
    /** Free units sent back; they carry no credit. */
    bonusQuantity: int("bonusQuantity").notNull().default(0),
    /** Only sellable goods go back into stock. */
    condition: mysqlEnum("condition", ["sellable", "damaged"]).notNull(),
    netAmount: money("netAmount").notNull(),
    taxAmount: money("taxAmount").notNull(),
  },
  table => [
    index("sales_return_lines_tenant_return_idx").on(
      table.tenantId,
      table.returnId
    ),
  ]
);

/**
 * Append-only: a mistake is corrected by a second row with the opposite amount.
 * A negative row that reverses nothing is money given back to the customer.
 */
export const salesPayments = mysqlTable(
  "salesPayments",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    invoiceId: varchar("invoiceId", { length: 36 })
      .notNull()
      .references(() => salesInvoices.id, restrict),
    amount: money("amount").notNull(),
    method: mysqlEnum("method", [
      "cash",
      "cheque",
      "bank_transfer",
      "other",
    ]).notNull(),
    reference: varchar("reference", { length: 160 }),
    reversesPaymentId: varchar("reversesPaymentId", { length: 36 }),
    /** The cash box or bank account; empty means the company's main one. */
    moneyAccountId: varchar("moneyAccountId", { length: 36 }).references(
      (): AnyMySqlColumn => ledgerAccounts.id,
      restrict
    ),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
    /** Set by the browser once per form, so a repeated request does not add a second payment. */
    requestId: varchar("requestId", { length: 36 }),
  },
  table => [
    uniqueIndex("sales_payments_request_unique").on(
      table.tenantId,
      table.requestId
    ),
    index("sales_payments_tenant_invoice_idx").on(
      table.tenantId,
      table.invoiceId
    ),
    uniqueIndex("sales_payments_reverses_unique").on(table.reversesPaymentId),
  ]
);

/** Prices for a group of customers. A product without a price here keeps its usual price. */
export const priceLists = mysqlTable(
  "priceLists",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    name: varchar("name", { length: 160 }).notNull(),
    status: mysqlEnum("status", ["active", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("price_lists_tenant_name_unique").on(
      table.tenantId,
      table.name
    ),
  ]
);

export const priceListItems = mysqlTable(
  "priceListItems",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    priceListId: varchar("priceListId", { length: 36 })
      .notNull()
      .references(() => priceLists.id, restrict),
    productId: varchar("productId", { length: 36 })
      .notNull()
      .references(() => products.id, restrict),
    /** Empty when the special price was removed: the application never deletes rows. */
    unitPrice: money("unitPrice"),
    /** The company currency when the price was set, as on products. */
    currency: mysqlEnum("currency", companyCurrencies).notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("price_list_items_list_product_unique").on(
      table.priceListId,
      table.productId
    ),
  ]
);

/** "Buy 10, get 1 free", for everyone or for the customers of one price list. */
export const bonusOffers = mysqlTable(
  "bonusOffers",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    productId: varchar("productId", { length: 36 })
      .notNull()
      .references(() => products.id, restrict),
    priceListId: varchar("priceListId", { length: 36 }).references(
      () => priceLists.id,
      restrict
    ),
    buyQuantity: int("buyQuantity").notNull(),
    freeQuantity: int("freeQuantity").notNull(),
    startsOn: date("startsOn", { mode: "string" }).notNull(),
    endsOn: date("endsOn", { mode: "string" }),
    status: mysqlEnum("status", ["active", "stopped"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("bonus_offers_tenant_product_idx").on(
      table.tenantId,
      table.productId
    ),
  ]
);

/** What was agreed with a customer about prices and paying. */
export const accountSalesTerms = mysqlTable("accountSalesTerms", {
  accountId: varchar("accountId", { length: 36 })
    .primaryKey()
    .references(() => accounts.id, restrict),
  tenantId: tenantRef(),
  priceListId: varchar("priceListId", { length: 36 }).references(
    () => priceLists.id,
    restrict
  ),
  /** Empty means no limit; zero means the customer pays before a new invoice. */
  creditLimit: money("creditLimit"),
  creditCurrency: mysqlEnum("creditCurrency", companyCurrencies),
  paymentDays: int("paymentDays"),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  updatedBy: int("updatedBy")
    .notNull()
    .references(() => users.id, restrict),
});

/** Append-only record of asking a customer to pay. */
export const collectionFollowUps = mysqlTable(
  "collectionFollowUps",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, restrict),
    channel: mysqlEnum("channel", [
      "call",
      "visit",
      "whatsapp",
      "email",
      "other",
    ]).notNull(),
    note: text("note").notNull(),
    promisedDate: date("promisedDate", { mode: "string" }),
    /** The customer stays off the list of people to remind until this day. */
    nextFollowUpOn: date("nextFollowUpOn", { mode: "string" }),
    /** Written by the server with milliseconds, so the latest one is certain. */
    createdAt: timestamp("createdAt", { fsp: 3 }).notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("collection_follow_ups_tenant_account_idx").on(
      table.tenantId,
      table.accountId,
      table.createdAt
    ),
  ]
);

/** Counting what is really on the shelves of one site. */
export const stockCounts = mysqlTable(
  "stockCounts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    countNumber: int("countNumber").notNull(),
    siteId: varchar("siteId", { length: 36 })
      .notNull()
      .references(() => inventorySites.id, restrict),
    status: mysqlEnum("status", ["open", "approved", "cancelled"])
      .notNull()
      .default("open"),
    note: text("note"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
    closedAt: timestamp("closedAt"),
    closedBy: int("closedBy").references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("stock_counts_tenant_number_unique").on(
      table.tenantId,
      table.countNumber
    ),
  ]
);

export const stockCountLines = mysqlTable(
  "stockCountLines",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    countId: varchar("countId", { length: 36 })
      .notNull()
      .references(() => stockCounts.id, restrict),
    productName: varchar("productName", { length: 255 }).notNull(),
    lotNumber: varchar("lotNumber", { length: 128 }),
    expiryDate: date("expiryDate"),
    /** The balance in the books at the moment this line was counted. */
    expectedQuantity: decimal("expectedQuantity", {
      precision: 12,
      scale: 2,
    }).notNull(),
    /** Empty until someone counts it; an uncounted line changes nothing. */
    countedQuantity: decimal("countedQuantity", { precision: 12, scale: 2 }),
  },
  table => [
    index("stock_count_lines_tenant_count_idx").on(
      table.tenantId,
      table.countId
    ),
  ]
);

export type Tenant = typeof tenants.$inferSelect;
export type User = typeof users.$inferSelect;
export type InsertUser = typeof users.$inferInsert;
export type UserRole = (typeof userRoles)[number];
export type TenantPlan = (typeof tenantPlans)[number];

export const eInvoiceEnvironments = ["preprod", "production"] as const;

/**
 * A company's registration with the Egyptian Tax Authority (ETA). The client secret is
 * encrypted with SECRETS_KEY, and only a hash of the signing program's key is kept.
 */
export const eInvoiceSettings = mysqlTable(
  "eInvoiceSettings",
  {
    tenantId: tenantRef().primaryKey(),
    environment: mysqlEnum("environment", eInvoiceEnvironments)
      .notNull()
      .default("preprod"),
    registrationNumber: varchar("registrationNumber", { length: 9 }).notNull(),
    legalName: varchar("legalName", { length: 200 }).notNull(),
    activityCode: varchar("activityCode", { length: 10 }).notNull(),
    branchCode: varchar("branchCode", { length: 50 }).notNull(),
    governorate: varchar("governorate", { length: 100 }).notNull(),
    city: varchar("city", { length: 100 }).notNull(),
    street: varchar("street", { length: 200 }).notNull(),
    buildingNumber: varchar("buildingNumber", { length: 100 }).notNull(),
    clientId: varchar("clientId", { length: 128 }).notNull(),
    clientSecretEncrypted: varchar("clientSecretEncrypted", {
      length: 1024,
    }).notNull(),
    signerKeyHash: varchar("signerKeyHash", { length: 64 }),
    signerSeenAt: timestamp("signerSeenAt"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [uniqueIndex("e_invoice_signer_key_unique").on(table.signerKeyHash)]
);

/** What the tax authority needs to know about a customer. */
export const accountTaxDetails = mysqlTable("accountTaxDetails", {
  accountId: varchar("accountId", { length: 36 })
    .primaryKey()
    .references(() => accounts.id, restrict),
  tenantId: tenantRef(),
  /** Business in Egypt, natural person in Egypt, or foreigner. */
  receiverType: mysqlEnum("receiverType", ["B", "P", "F"]).notNull(),
  /** Tax registration number, national ID, or passport or foreign tax number. */
  registrationId: varchar("registrationId", { length: 30 }),
  legalName: varchar("legalName", { length: 200 }).notNull(),
  country: varchar("country", { length: 2 }).notNull().default("EG"),
  governorate: varchar("governorate", { length: 100 }).notNull(),
  city: varchar("city", { length: 100 }).notNull(),
  street: varchar("street", { length: 200 }).notNull(),
  buildingNumber: varchar("buildingNumber", { length: 100 }).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  updatedBy: int("updatedBy")
    .notNull()
    .references(() => users.id, restrict),
});

/** The product's code and tax category as registered with the tax authority. */
export const productTaxCodes = mysqlTable("productTaxCodes", {
  productId: varchar("productId", { length: 36 })
    .primaryKey()
    .references(() => products.id, restrict),
  tenantId: tenantRef(),
  itemType: mysqlEnum("itemType", ["GS1", "EGS"]).notNull(),
  itemCode: varchar("itemCode", { length: 100 }).notNull(),
  unitType: varchar("unitType", { length: 10 }).notNull(),
  taxSubtype: varchar("taxSubtype", { length: 10 }).notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  updatedBy: int("updatedBy")
    .notNull()
    .references(() => users.id, restrict),
});

export const eInvoiceStatuses = [
  "awaiting_signature",
  "signed",
  "submitted",
  "valid",
  "invalid",
  "rejected",
  "cancelled",
  "failed",
  "withdrawn",
] as const;

/**
 * One invoice or credit note as it was prepared for the tax authority. The document is
 * kept exactly as it was signed. After a refusal a new row is added, so a sales invoice
 * can have several rows but only one that is still going or accepted.
 */
export const eInvoiceDocuments = mysqlTable(
  "eInvoiceDocuments",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    environment: mysqlEnum("environment", eInvoiceEnvironments).notNull(),
    invoiceId: varchar("invoiceId", { length: 36 })
      .notNull()
      .references(() => salesInvoices.id, restrict),
    /** Set for a credit note, empty for the invoice itself. */
    returnId: varchar("returnId", { length: 36 }).references(
      () => salesReturns.id,
      restrict
    ),
    internalId: varchar("internalId", { length: 50 }).notNull(),
    document: mediumtext("document").notNull(),
    signature: mediumtext("signature"),
    status: mysqlEnum("status", eInvoiceStatuses)
      .notNull()
      .default("awaiting_signature"),
    /** Tax authority identifiers, known after it has received the document. */
    uuid: varchar("uuid", { length: 64 }),
    longId: varchar("longId", { length: 128 }),
    submissionId: varchar("submissionId", { length: 64 }),
    problem: text("problem"),
    /** A cancellation the tax authority received but may still be waiting for the buyer. */
    cancelRequestedAt: timestamp("cancelRequestedAt"),
    attempts: int("attempts").notNull().default(0),
    /** When the server sends or checks this document next; empty when nothing is left to do. */
    nextCheckAt: timestamp("nextCheckAt"),
    submittedAt: timestamp("submittedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("e_invoice_documents_tenant_invoice_idx").on(
      table.tenantId,
      table.invoiceId
    ),
    index("e_invoice_documents_due_idx").on(table.status, table.nextCheckAt),
  ]
);

/** Kept apart from `users`, so reading an account never carries its sign-in secret. */
export const userTwoStep = mysqlTable("userTwoStep", {
  userId: int("userId")
    .primaryKey()
    .references(() => users.id, { onDelete: "cascade", onUpdate: "restrict" }),
  secretEncrypted: varchar("secretEncrypted", { length: 255 }).notNull(),
  /** The 30-second step of the last accepted code, so no code works twice. */
  lastStep: int("lastStep").notNull().default(0),
  recoveryCodeHashes: json("recoveryCodeHashes").$type<string[]>().notNull(),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/**
 * Append-only: each row is one agreement or refusal, and the latest one for an address
 * decides. Only a hash of the address is kept, so the proof outlives erased contact details.
 */
export const messageConsents = mysqlTable(
  "messageConsents",
  {
    id: int("id").autoincrement().primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    contactId: varchar("contactId", { length: 36 }).references(
      () => contacts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    channel: mysqlEnum("channel", messageChannels).notNull(),
    addressHash: varchar("addressHash", { length: 64 }).notNull(),
    decision: mysqlEnum("decision", consentDecisions).notNull(),
    source: mysqlEnum("source", consentSources).notNull(),
    note: varchar("note", { length: 500 }),
    occurredAt: timestamp("occurredAt").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    /** Null when the person decided from the link in a message. */
    createdBy: int("createdBy").references(() => users.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
  },
  table => [
    index("message_consents_address_idx").on(
      table.tenantId,
      table.channel,
      table.addressHash
    ),
    index("message_consents_contact_idx").on(table.contactId),
  ]
);

/** What a company tells people about itself: shown in messages and on the opt-out page. */
export const privacySettings = mysqlTable("privacySettings", {
  tenantId: varchar("tenantId", { length: 36 })
    .primaryKey()
    .references(() => tenants.id, {
      onDelete: "restrict",
      onUpdate: "restrict",
    }),
  senderName: varchar("senderName", { length: 160 }).notNull(),
  contactAddress: varchar("contactAddress", { length: 320 }).notNull(),
  officerName: varchar("officerName", { length: 160 }),
  licenceNumber: varchar("licenceNumber", { length: 120 }),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  updatedBy: int("updatedBy").notNull(),
});

export const dataRequests = mysqlTable(
  "dataRequests",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    requestType: mysqlEnum("requestType", dataRequestTypes).notNull(),
    personName: varchar("personName", { length: 255 }).notNull(),
    contactId: varchar("contactId", { length: 36 }).references(
      () => contacts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      { onDelete: "restrict", onUpdate: "restrict" }
    ),
    details: text("details"),
    receivedOn: date("receivedOn", { mode: "string" }).notNull(),
    dueOn: date("dueOn", { mode: "string" }).notNull(),
    status: mysqlEnum("status", dataRequestStatuses).notNull().default("open"),
    answer: text("answer"),
    answeredAt: timestamp("answeredAt"),
    answeredBy: int("answeredBy"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("data_requests_tenant_status_idx").on(
      table.tenantId,
      table.status,
      table.dueOn
    ),
  ]
);

export const dataBreaches = mysqlTable(
  "dataBreaches",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: varchar("tenantId", { length: 36 })
      .notNull()
      .references(() => tenants.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
    description: text("description").notNull(),
    impact: text("impact").notNull(),
    measures: text("measures"),
    peopleAffected: int("peopleAffected"),
    discoveredAt: timestamp("discoveredAt").notNull(),
    authorityNotifiedAt: timestamp("authorityNotifiedAt"),
    peopleNotifiedAt: timestamp("peopleNotifiedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: int("createdBy")
      .notNull()
      .references(() => users.id, {
        onDelete: "restrict",
        onUpdate: "restrict",
      }),
  },
  table => [
    index("data_breaches_tenant_idx").on(table.tenantId, table.discoveredAt),
  ]
);

/** How one company pays its representatives. Several plans can cover the same person. */
export const incentivePlans = mysqlTable(
  "incentivePlans",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    period: mysqlEnum("period", planPeriods).notNull(),
    /** First days of the first and last period; an empty last one means it goes on. */
    firstPeriod: date("firstPeriod", { mode: "string" }).notNull(),
    lastPeriod: date("lastPeriod", { mode: "string" }),
    /** The company currency when the plan was made; other currencies are not counted. */
    currency: mysqlEnum("currency", companyCurrencies).notNull(),
    terms: json("terms").$type<PlanTerms>().notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [index("incentive_plans_tenant_idx").on(table.tenantId)]
);

/** A target for one person in one period, in place of the one in the plan. */
export const repTargets = mysqlTable(
  "repTargets",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    planId: varchar("planId", { length: 36 })
      .notNull()
      .references(() => incentivePlans.id, restrict),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, restrict),
    period: date("period", { mode: "string" }).notNull(),
    goalId: varchar("goalId", { length: 36 }).notNull(),
    /** Empty again when the person goes back to the plan's target. */
    target: money("target"),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("rep_targets_unique").on(
      table.planId,
      table.period,
      table.repUserId,
      table.goalId
    ),
  ]
);

/** What was approved, copied in full, so later sales or rule changes never alter it. */
export const incentiveResults = mysqlTable(
  "incentiveResults",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    planId: varchar("planId", { length: 36 })
      .notNull()
      .references(() => incentivePlans.id, restrict),
    period: date("period", { mode: "string" }).notNull(),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, restrict),
    amount: money("amount").notNull(),
    currency: mysqlEnum("currency", companyCurrencies).notNull(),
    details: json("details").$type<IncentiveDetails>().notNull(),
    status: mysqlEnum("status", ["approved", "cancelled"])
      .notNull()
      .default("approved"),
    cancelReason: text("cancelReason"),
    /** The approved month of salaries that paid it. */
    payrollRunId: varchar("payrollRunId", { length: 36 }).references(
      (): AnyMySqlColumn => payrollRuns.id,
      restrict
    ),
    /** The approval date, which decides the payroll file it goes into. */
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("incentive_results_plan_period_idx").on(table.planId, table.period),
    index("incentive_results_tenant_created_idx").on(
      table.tenantId,
      table.createdAt
    ),
  ]
);

/**
 * Visits a representative suggests for a cycle. They become planned visits only when a
 * manager approves them, so reports and routes never count a suggestion.
 */
export const visitProposals = mysqlTable(
  "visitProposals",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    cyclePlanId: varchar("cyclePlanId", { length: 36 })
      .notNull()
      .references(() => cyclePlans.id, restrict),
    repUserId: int("repUserId")
      .notNull()
      .references(() => users.id, restrict),
    status: mysqlEnum("status", ["draft", "submitted", "returned", "approved"])
      .notNull()
      .default("draft"),
    submittedAt: timestamp("submittedAt"),
    decidedAt: timestamp("decidedAt"),
    decidedBy: int("decidedBy").references(() => users.id, restrict),
    /** What the manager asked to change. */
    decisionNote: text("decisionNote"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("visit_proposals_tenant_status_idx").on(table.tenantId, table.status),
    index("visit_proposals_tenant_rep_cycle_idx").on(
      table.tenantId,
      table.repUserId,
      table.cyclePlanId
    ),
  ]
);

export const visitProposalLines = mysqlTable(
  "visitProposalLines",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    proposalId: varchar("proposalId", { length: 36 })
      .notNull()
      .references(() => visitProposals.id, restrict),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => accounts.id, restrict),
    plannedStartAt: timestamp("plannedStartAt").notNull(),
    priority: mysqlEnum("priority", ["critical", "high", "normal", "low"])
      .notNull()
      .default("normal"),
    objective: text("objective"),
    /** The application's database user cannot delete rows. */
    removedAt: timestamp("removedAt"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("visit_proposal_lines_proposal_idx").on(
      table.tenantId,
      table.proposalId
    ),
  ]
);

/** One private calendar address for each person. Only the hash of its secret is stored. */
export const calendarFeeds = mysqlTable(
  "calendarFeeds",
  {
    userId: int("userId")
      .primaryKey()
      .references(() => users.id, restrict),
    tenantId: tenantRef(),
    /** Empty after the person turned the address off. */
    tokenHash: varchar("tokenHash", { length: 64 }),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [uniqueIndex("calendar_feeds_token_unique").on(table.tokenHash)]
);

export const suppliers = mysqlTable(
  "suppliers",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    name: varchar("name", { length: 255 }).notNull(),
    contactName: varchar("contactName", { length: 160 }),
    phone: varchar("phone", { length: 64 }),
    email: varchar("email", { length: 320 }),
    address: text("address"),
    taxNumber: varchar("taxNumber", { length: 30 }),
    /** Days from the invoice date until it has to be paid. */
    paymentDays: int("paymentDays").notNull().default(30),
    status: mysqlEnum("status", ["active", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("suppliers_tenant_name_unique").on(table.tenantId, table.name),
  ]
);

export const supplierInvoices = mysqlTable(
  "supplierInvoices",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    supplierId: varchar("supplierId", { length: 36 })
      .notNull()
      .references(() => suppliers.id, restrict),
    /** The number printed on the supplier's own invoice. */
    reference: varchar("reference", { length: 120 }).notNull(),
    invoiceDate: date("invoiceDate", { mode: "string" }).notNull(),
    dueDate: date("dueDate", { mode: "string" }).notNull(),
    currency: mysqlEnum("currency", companyCurrencies).notNull(),
    netTotal: money("netTotal").notNull(),
    taxTotal: money("taxTotal").notNull(),
    total: money("total").notNull(),
    status: mysqlEnum("status", ["recorded", "voided"])
      .notNull()
      .default("recorded"),
    voidReason: text("voidReason"),
    voidedAt: timestamp("voidedAt"),
    requestId: varchar("requestId", { length: 36 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("supplier_invoices_request_unique").on(
      table.tenantId,
      table.requestId
    ),
    index("supplier_invoices_tenant_supplier_idx").on(
      table.tenantId,
      table.supplierId
    ),
  ]
);

/** Goods received on a purchase order, or a service charged to an expense account. */
export const supplierInvoiceLines = mysqlTable(
  "supplierInvoiceLines",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    invoiceId: varchar("invoiceId", { length: 36 })
      .notNull()
      .references(() => supplierInvoices.id, restrict),
    purchaseOrderId: varchar("purchaseOrderId", { length: 36 }).references(
      () => purchaseOrders.id,
      restrict
    ),
    expenseAccountId: varchar("expenseAccountId", { length: 36 }).references(
      (): AnyMySqlColumn => ledgerAccounts.id,
      restrict
    ),
    description: varchar("description", { length: 255 }).notNull(),
    quantity: int("quantity").notNull(),
    unitCost: money("unitCost").notNull(),
    taxRate: decimal("taxRate", { precision: 5, scale: 2 }).notNull(),
    netAmount: money("netAmount").notNull(),
    taxAmount: money("taxAmount").notNull(),
  },
  table => [
    index("supplier_invoice_lines_invoice_idx").on(table.invoiceId),
    index("supplier_invoice_lines_order_idx").on(table.purchaseOrderId),
  ]
);

/**
 * Append-only, like salesPayments. Without an invoice it is money paid in advance; using
 * that money later adds two "advance" rows that cancel out, one of them on the invoice.
 */
export const supplierPayments = mysqlTable(
  "supplierPayments",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    supplierId: varchar("supplierId", { length: 36 })
      .notNull()
      .references(() => suppliers.id, restrict),
    invoiceId: varchar("invoiceId", { length: 36 }).references(
      () => supplierInvoices.id,
      restrict
    ),
    amount: money("amount").notNull(),
    currency: mysqlEnum("currency", companyCurrencies).notNull(),
    method: mysqlEnum("method", [
      "cash",
      "cheque",
      "bank_transfer",
      "other",
      "advance",
    ]).notNull(),
    moneyAccountId: varchar("moneyAccountId", { length: 36 }).references(
      (): AnyMySqlColumn => ledgerAccounts.id,
      restrict
    ),
    reference: varchar("reference", { length: 160 }),
    paidOn: date("paidOn", { mode: "string" }).notNull(),
    reversesPaymentId: varchar("reversesPaymentId", { length: 36 }),
    requestId: varchar("requestId", { length: 36 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("supplier_payments_request_unique").on(
      table.tenantId,
      table.requestId
    ),
    uniqueIndex("supplier_payments_reverses_unique").on(
      table.reversesPaymentId
    ),
    index("supplier_payments_tenant_supplier_idx").on(
      table.tenantId,
      table.supplierId
    ),
    index("supplier_payments_invoice_idx").on(table.invoiceId),
  ]
);

export const chequeStatuses = [
  "held",
  "deposited",
  "cleared",
  "returned",
  "cancelled",
] as const;

/** One cheque from a customer or to a supplier, tied to the payment it was given for. */
export const cheques = mysqlTable(
  "cheques",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    direction: mysqlEnum("direction", ["received", "issued"]).notNull(),
    number: varchar("number", { length: 160 }),
    bankName: varchar("bankName", { length: 160 }),
    dueDate: date("dueDate", { mode: "string" }).notNull(),
    amount: money("amount").notNull(),
    currency: mysqlEnum("currency", companyCurrencies).notNull(),
    status: mysqlEnum("status", chequeStatuses).notNull().default("held"),
    salesPaymentId: varchar("salesPaymentId", { length: 36 }).references(
      () => salesPayments.id,
      restrict
    ),
    supplierPaymentId: varchar("supplierPaymentId", { length: 36 }).references(
      () => supplierPayments.id,
      restrict
    ),
    /** The bank account it was cleared in. */
    moneyAccountId: varchar("moneyAccountId", { length: 36 }).references(
      (): AnyMySqlColumn => ledgerAccounts.id,
      restrict
    ),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("cheques_sales_payment_unique").on(table.salesPaymentId),
    uniqueIndex("cheques_supplier_payment_unique").on(table.supplierPaymentId),
    index("cheques_tenant_status_due_idx").on(
      table.tenantId,
      table.status,
      table.dueDate
    ),
  ]
);

/** Every step of a cheque. Money moves in the books when it clears or its clearing is undone. */
export const chequeEvents = mysqlTable(
  "chequeEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    chequeId: varchar("chequeId", { length: 36 })
      .notNull()
      .references(() => cheques.id, restrict),
    event: mysqlEnum("event", [
      "deposited",
      "cleared",
      "uncleared",
      "returned",
      "cancelled",
    ]).notNull(),
    moneyAccountId: varchar("moneyAccountId", { length: 36 }).references(
      (): AnyMySqlColumn => ledgerAccounts.id,
      restrict
    ),
    note: varchar("note", { length: 500 }),
    occurredOn: date("occurredOn", { mode: "string" }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("cheque_events_tenant_cheque_idx").on(table.tenantId, table.chequeId),
  ]
);

/**
 * What the company's stock of one product is worth now, at moving average cost. The name
 * is the exact one in the stock ledger; the company lock keeps one row for each.
 */
export const productCosts = mysqlTable(
  "productCosts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    productName: varchar("productName", { length: 255 }).notNull(),
    quantity: money("quantity").notNull().default("0.00"),
    value: money("value").notNull().default("0.00"),
    /** Empty until the first cost is known. */
    unitCost: decimal("unitCost", { precision: 14, scale: 4 }),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  },
  table => [
    index("product_costs_tenant_product_idx").on(
      table.tenantId,
      table.productName
    ),
  ]
);

/** The value of one stock ledger row. It is written once and never recalculated. */
export const stockValues = mysqlTable(
  "stockValues",
  {
    ledgerEntryId: varchar("ledgerEntryId", { length: 36 })
      .primaryKey()
      .references(() => inventoryStockLedger.id, restrict),
    tenantId: tenantRef(),
    /** Negative when stock goes out. */
    value: money("value").notNull(),
    /** The built-in account on the other side of the stock account. */
    counterAccount: varchar("counterAccount", { length: 32 }).notNull(),
    journalEntryId: varchar("journalEntryId", { length: 36 }).references(
      (): AnyMySqlColumn => journalEntries.id,
      restrict
    ),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    index("stock_values_tenant_journal_idx").on(
      table.tenantId,
      table.journalEntryId
    ),
  ]
);

/** A cost set by a person: the first cost of a product, or a correction of its average. */
export const costChanges = mysqlTable(
  "costChanges",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    productName: varchar("productName", { length: 255 }).notNull(),
    unitCost: decimal("unitCost", { precision: 14, scale: 4 }).notNull(),
    /** How much the value of the stock on hand changed. */
    difference: money("difference").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("cost_changes_tenant_product_idx").on(
      table.tenantId,
      table.productName
    ),
  ]
);

/** The chart of accounts. Cash boxes and bank accounts are the ones with a money kind. */
export const ledgerAccounts = mysqlTable(
  "ledgerAccounts",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    code: varchar("code", { length: 16 }).notNull(),
    name: varchar("name", { length: 160 }).notNull(),
    type: mysqlEnum("type", ledgerAccountTypes).notNull(),
    /** Set for the accounts the system posts to or starts with. */
    systemKey: varchar("systemKey", { length: 32 }),
    moneyKind: mysqlEnum("moneyKind", ["cash", "bank"]),
    bankAccountNumber: varchar("bankAccountNumber", { length: 64 }),
    status: mysqlEnum("status", ["active", "archived"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("ledger_accounts_tenant_code_unique").on(
      table.tenantId,
      table.code
    ),
    uniqueIndex("ledger_accounts_tenant_key_unique").on(
      table.tenantId,
      table.systemKey
    ),
  ]
);

/**
 * Entries are never edited: a mistake is corrected by an opposite entry. Those made from
 * another record name it, and the unique index stops one record being entered twice.
 */
export const journalEntries = mysqlTable(
  "journalEntries",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    entryNumber: int("entryNumber").notNull(),
    entryDate: date("entryDate", { mode: "string" }).notNull(),
    sourceType: varchar("sourceType", { length: 32 }).notNull(),
    sourceId: varchar("sourceId", { length: 36 }).notNull(),
    description: varchar("description", { length: 500 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    /** Empty when the system made the entry from another record. */
    createdBy: int("createdBy").references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("journal_entries_tenant_number_unique").on(
      table.tenantId,
      table.entryNumber
    ),
    uniqueIndex("journal_entries_source_unique").on(
      table.tenantId,
      table.sourceType,
      table.sourceId
    ),
    index("journal_entries_tenant_date_idx").on(
      table.tenantId,
      table.entryDate
    ),
  ]
);

export const journalLines = mysqlTable(
  "journalLines",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    entryId: varchar("entryId", { length: 36 })
      .notNull()
      .references(() => journalEntries.id, restrict),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => ledgerAccounts.id, restrict),
    debit: money("debit").notNull().default("0.00"),
    credit: money("credit").notNull().default("0.00"),
    /** On tax lines: the rate and the amount it was charged on, for the tax report. */
    taxRate: decimal("taxRate", { precision: 5, scale: 2 }),
    taxBase: money("taxBase"),
    /** The bank statement line this was matched with; the only field that changes. */
    statementLineId: varchar("statementLineId", { length: 36 }).references(
      (): AnyMySqlColumn => bankStatementLines.id,
      restrict
    ),
  },
  table => [
    index("journal_lines_entry_idx").on(table.entryId),
    index("journal_lines_tenant_account_idx").on(
      table.tenantId,
      table.accountId
    ),
    index("journal_lines_statement_idx").on(table.statementLineId),
  ]
);

export const bankStatementLines = mysqlTable(
  "bankStatementLines",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    accountId: varchar("accountId", { length: 36 })
      .notNull()
      .references(() => ledgerAccounts.id, restrict),
    lineDate: date("lineDate", { mode: "string" }).notNull(),
    description: varchar("description", { length: 500 }).notNull(),
    reference: varchar("reference", { length: 160 }),
    /** Positive when money came in. */
    amount: money("amount").notNull(),
    status: mysqlEnum("status", ["open", "matched"]).notNull().default("open"),
    /** Stops the same line being added again by a second file for the same days. */
    fingerprint: varchar("fingerprint", { length: 64 }).notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    uniqueIndex("bank_statement_lines_fingerprint_unique").on(
      table.accountId,
      table.fingerprint
    ),
    index("bank_statement_lines_tenant_status_idx").on(
      table.tenantId,
      table.accountId,
      table.status
    ),
  ]
);

export const accountingSettings = mysqlTable("accountingSettings", {
  tenantId: tenantRef().primaryKey(),
  /** Entries can no longer be dated on or before this day. */
  closedThrough: date("closedThrough", { mode: "string" }),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
});

/** What payroll needs to know about an employee, besides the salary. */
export const payrollProfiles = mysqlTable(
  "payrollProfiles",
  {
    userId: int("userId")
      .primaryKey()
      .references(() => users.id, restrict),
    tenantId: tenantRef(),
    startDate: date("startDate", { mode: "string" }).notNull(),
    /** The last day worked; empty while the person is employed. */
    lastDay: date("lastDay", { mode: "string" }),
    nationalId: varchar("nationalId", { length: 32 }),
    insuranceNumber: varchar("insuranceNumber", { length: 32 }),
    bankAccount: varchar("bankAccount", { length: 64 }),
    /** What was paid this year before the company started using this screen. */
    opening: json("opening").$type<OpeningTax>(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [index("payroll_profiles_tenant_idx").on(table.tenantId)]
);

/** A salary applies from its month until the next row of the same person. */
export const employeeSalaries = mysqlTable(
  "employeeSalaries",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, restrict),
    fromMonth: date("fromMonth", { mode: "string" }).notNull(),
    terms: json("terms").$type<SalaryTerms>().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("employee_salaries_month_unique").on(
      table.userId,
      table.fromMonth
    ),
    index("employee_salaries_tenant_idx").on(table.tenantId),
  ]
);

/** Overtime, absence, deductions and additions of one person in one month. */
export const payrollAdjustments = mysqlTable(
  "payrollAdjustments",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    userId: int("userId")
      .notNull()
      .references(() => users.id, restrict),
    month: date("month", { mode: "string" }).notNull(),
    entries: json("entries").$type<Adjustments>().notNull(),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("payroll_adjustments_month_unique").on(
      table.userId,
      table.month
    ),
    index("payroll_adjustments_tenant_month_idx").on(
      table.tenantId,
      table.month
    ),
  ]
);

/** An approved month of salaries. A cancelled one stays as a record. */
export const payrollRuns = mysqlTable(
  "payrollRuns",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    month: date("month", { mode: "string" }).notNull(),
    status: mysqlEnum("status", ["approved", "cancelled"])
      .notNull()
      .default("approved"),
    cancelReason: text("cancelReason"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("payroll_runs_tenant_month_idx").on(table.tenantId, table.month),
  ]
);

/** One payslip, copied in full, so later salary changes never alter it. */
export const payrollItems = mysqlTable(
  "payrollItems",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    runId: varchar("runId", { length: 36 })
      .notNull()
      .references(() => payrollRuns.id, restrict),
    userId: int("userId")
      .notNull()
      .references(() => users.id, restrict),
    net: money("net").notNull(),
    details: json("details").$type<PayDetails>().notNull(),
  },
  table => [
    uniqueIndex("payroll_items_run_user_unique").on(table.runId, table.userId),
    index("payroll_items_tenant_user_idx").on(table.tenantId, table.userId),
  ]
);

/** One distributor's sales of one month. A newer file replaces the older one. */
export const distributorFiles = mysqlTable(
  "distributorFiles",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    distributorId: varchar("distributorId", { length: 36 })
      .notNull()
      .references(() => accounts.id, restrict),
    month: date("month", { mode: "string" }).notNull(),
    fileName: varchar("fileName", { length: 255 }).notNull(),
    currency: mysqlEnum("currency", companyCurrencies).notNull(),
    status: mysqlEnum("status", ["active", "replaced", "cancelled"])
      .notNull()
      .default("active"),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
  },
  table => [
    index("distributor_files_tenant_month_idx").on(table.tenantId, table.month),
  ]
);

/**
 * A customer, area or product as one distributor writes it, and what it is in this
 * company. Linking it once applies to every file, past and future.
 */
export const distributorNames = mysqlTable(
  "distributorNames",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    distributorId: varchar("distributorId", { length: 36 })
      .notNull()
      .references(() => accounts.id, restrict),
    kind: mysqlEnum("kind", ["customer", "area", "product"]).notNull(),
    /** Of the code, or of the name when there is none. */
    nameHash: varchar("nameHash", { length: 64 }).notNull(),
    code: varchar("code", { length: 64 }),
    name: varchar("name", { length: 255 }).notNull(),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      restrict
    ),
    territoryId: varchar("territoryId", { length: 36 }).references(
      () => territories.id,
      restrict
    ),
    productId: varchar("productId", { length: 36 }).references(
      () => products.id,
      restrict
    ),
  },
  table => [
    uniqueIndex("distributor_names_unique").on(
      table.distributorId,
      table.kind,
      table.nameHash
    ),
    index("distributor_names_tenant_idx").on(table.tenantId, table.kind),
  ]
);

export const distributorSalesRows = mysqlTable(
  "distributorSalesRows",
  {
    id: int("id").autoincrement().primaryKey(),
    tenantId: tenantRef(),
    fileId: varchar("fileId", { length: 36 })
      .notNull()
      .references(() => distributorFiles.id, restrict),
    customerNameId: varchar("customerNameId", { length: 36 }).references(
      () => distributorNames.id,
      restrict
    ),
    areaNameId: varchar("areaNameId", { length: 36 }).references(
      () => distributorNames.id,
      restrict
    ),
    productNameId: varchar("productNameId", { length: 36 })
      .notNull()
      .references(() => distributorNames.id, restrict),
    quantity: money("quantity").notNull(),
    /** Units given free with the sale. */
    freeQuantity: money("freeQuantity").notNull(),
    value: money("value"),
  },
  table => [index("distributor_sales_rows_file_idx").on(table.fileId)]
);

/** Serial numbers that differ only in capital letters are different packs. */
const exactText = customType<{ data: string; config: { length: number } }>({
  dataType: config =>
    `varchar(${config?.length}) CHARACTER SET utf8mb4 COLLATE utf8mb4_bin`,
});

/** What a company needs to number its cartons and to write files for the drug authority. */
export const traceSettings = mysqlTable("traceSettings", {
  tenantId: tenantRef().primaryKey(),
  /** The GS1 company prefix; empty for a company that makes no carton labels. */
  companyPrefix: varchar("companyPrefix", { length: 12 }),
  /** Prefixes of suppliers and customers, needed to split their codes in files. */
  otherPrefixes: json("otherPrefixes").$type<string[]>().notNull(),
  lastCarton: int("lastCarton").notNull().default(0),
  updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
  updatedBy: int("updatedBy")
    .notNull()
    .references(() => users.id, restrict),
});

/** The international code (GTIN) of a product. */
export const traceProducts = mysqlTable(
  "traceProducts",
  {
    productId: varchar("productId", { length: 36 })
      .primaryKey()
      .references(() => products.id, restrict),
    tenantId: tenantRef(),
    /** Empty after the code was taken off the product. */
    gtin: varchar("gtin", { length: 14 }),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("trace_products_gtin_unique").on(table.tenantId, table.gtin),
  ]
);

/** The GS1 location number (GLN) of a warehouse or a customer; one of the two is set. */
export const traceLocations = mysqlTable(
  "traceLocations",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    siteId: varchar("siteId", { length: 36 }).references(
      () => inventorySites.id,
      restrict
    ),
    accountId: varchar("accountId", { length: 36 }).references(
      () => accounts.id,
      restrict
    ),
    gln: varchar("gln", { length: 13 }),
    updatedAt: timestamp("updatedAt").defaultNow().onUpdateNow().notNull(),
    updatedBy: int("updatedBy")
      .notNull()
      .references(() => users.id, restrict),
  },
  table => [
    uniqueIndex("trace_locations_site_unique").on(table.siteId),
    uniqueIndex("trace_locations_account_unique").on(table.accountId),
    index("trace_locations_tenant_idx").on(table.tenantId),
  ]
);

/** A carton or pallet and its SSCC. What is inside points to it. */
export const traceContainers = mysqlTable(
  "traceContainers",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    sscc: varchar("sscc", { length: 18 }).notNull(),
    parentId: varchar("parentId", { length: 36 }),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("trace_containers_sscc_unique").on(table.tenantId, table.sscc),
    index("trace_containers_parent_idx").on(table.parentId),
  ]
);

export const tracePackStatuses = [
  "expected",
  "in_stock",
  "in_transit",
  "shipped",
  "damaged",
  "removed",
  "cancelled",
] as const;

/** One pack with its own serial number, and where it is now. */
export const tracePacks = mysqlTable(
  "tracePacks",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    productId: varchar("productId", { length: 36 })
      .notNull()
      .references(() => products.id, restrict),
    gtin: varchar("gtin", { length: 14 }).notNull(),
    serial: exactText("serial", { length: 20 }).notNull(),
    lotNumber: varchar("lotNumber", { length: 20 }).notNull(),
    expiryDate: date("expiryDate", { mode: "string" }).notNull(),
    status: mysqlEnum("status", tracePackStatuses).notNull(),
    /** The warehouse it is in, or is on its way to. */
    siteId: varchar("siteId", { length: 36 }).references(
      () => inventorySites.id,
      restrict
    ),
    containerId: varchar("containerId", { length: 36 }).references(
      () => traceContainers.id,
      restrict
    ),
    /** The last invoice it left with. */
    invoiceId: varchar("invoiceId", { length: 36 }).references(
      () => salesInvoices.id,
      restrict
    ),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
  },
  table => [
    uniqueIndex("trace_packs_serial_unique").on(
      table.tenantId,
      table.gtin,
      table.serial
    ),
    index("trace_packs_lot_idx").on(
      table.tenantId,
      table.productId,
      table.lotNumber
    ),
    index("trace_packs_status_idx").on(table.tenantId, table.status),
  ]
);

export const traceEventKinds = [
  "registered",
  "commissioning",
  "packing",
  "unpacking",
  "receiving",
  "shipping",
  "return",
  "removal",
] as const;

/** Something that happened to packs. Rows are only marked as reported or cancelled later. */
export const traceEvents = mysqlTable(
  "traceEvents",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    eventNumber: int("eventNumber").notNull(),
    kind: mysqlEnum("kind", traceEventKinds).notNull(),
    siteId: varchar("siteId", { length: 36 })
      .notNull()
      .references(() => inventorySites.id, restrict),
    /** Where a shipment goes: another warehouse, or the customer of the invoice. */
    toSiteId: varchar("toSiteId", { length: 36 }).references(
      () => inventorySites.id,
      restrict
    ),
    invoiceId: varchar("invoiceId", { length: 36 }).references(
      () => salesInvoices.id,
      restrict
    ),
    /** Commissioning only. */
    manufacturedOn: date("manufacturedOn", { mode: "string" }),
    imported: boolean("imported").notNull().default(false),
    /** Returns only. */
    damaged: boolean("damaged").notNull().default(false),
    reason: text("reason"),
    packCount: int("packCount").notNull(),
    occurredAt: timestamp("occurredAt").notNull(),
    createdBy: createdByRef(),
    reportedAt: timestamp("reportedAt"),
    reportedBy: int("reportedBy").references(() => users.id, restrict),
    cancelledAt: timestamp("cancelledAt"),
  },
  table => [
    uniqueIndex("trace_events_number_unique").on(
      table.tenantId,
      table.eventNumber
    ),
    index("trace_events_invoice_idx").on(table.invoiceId),
  ]
);

/** The packs and cartons of an event, with the carton each was put in or taken out of. */
export const traceEventItems = mysqlTable(
  "traceEventItems",
  {
    id: bigint("id", { mode: "number" }).primaryKey().autoincrement(),
    tenantId: tenantRef(),
    eventId: varchar("eventId", { length: 36 })
      .notNull()
      .references(() => traceEvents.id, restrict),
    packId: varchar("packId", { length: 36 }).references(
      () => tracePacks.id,
      restrict
    ),
    containerId: varchar("containerId", { length: 36 }).references(
      () => traceContainers.id,
      restrict
    ),
    parentId: varchar("parentId", { length: 36 }).references(
      () => traceContainers.id,
      restrict
    ),
    /** False for what only moved along inside a scanned carton. */
    scanned: boolean("scanned").notNull(),
  },
  table => [index("trace_event_items_event_idx").on(table.eventId)]
);

/** A batch the company calls back. It can't be sold or shipped until it is closed. */
export const traceRecalls = mysqlTable(
  "traceRecalls",
  {
    id: tenantRecordId("id").primaryKey(),
    tenantId: tenantRef(),
    productId: varchar("productId", { length: 36 })
      .notNull()
      .references(() => products.id, restrict),
    lotNumber: varchar("lotNumber", { length: 128 }).notNull(),
    reason: text("reason").notNull(),
    createdAt: timestamp("createdAt").defaultNow().notNull(),
    createdBy: createdByRef(),
    closedAt: timestamp("closedAt"),
    closedBy: int("closedBy").references(() => users.id, restrict),
  },
  table => [index("trace_recalls_tenant_idx").on(table.tenantId)]
);
