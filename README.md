# PharmaFlow CRM/ERP

PharmaFlow is a self-hosted, multi-tenant CRM/ERP platform for pharmaceutical and field-sales organizations. It combines CRM, rep field workflows, consent-gated GPS, ERP/HR, marketing and CLM, AI-assisted operations, BI, compliance evidence, inventory, documents, coaching, and integrations in one MySQL-backed application.

## Start here

Read the **[Project Handoff / Context](./PROJECT_HANDOFF.md)** before making changes. It contains the verified project status, technology stack, important file structure, implemented features, remaining gaps, non-negotiable constraints, known issues, local validation evidence, and instructions for another AI or developer continuing the work.

## Core references

- [Setup and usage guide](./SETUP_AND_USAGE_AR.md) — local development, Docker Compose, environment configuration, deployment, roles, and operational safeguards.
- [Detailed application status report](./APP_STATUS_REPORT.md) — implemented modules, test evidence, production gates, and roadmap items.
- [Full system review](./FULL_SYSTEM_REVIEW_AR.md) — Arabic feature checklist, evidence boundary, and staging-only requirements.
- [QA and security assessment](./QA_SECURITY_ASSESSMENT_AR.md) — local QA, SAST, dependency, headers, SSRF, and explicit limitations.
- [Staging activation checklist](./STAGING_ACTIVATION_CHECKLIST_AR.md) — copy-paste procedures for benchmark, DAST, NTP, backup/restore, distributed rate limiting, and mobile testing.
- [Operational validation runbooks](./OPERATIONAL_VALIDATION_RUNBOOKS.md) — procedures that must be executed and evidenced on staging.
- [Dependency security monitoring](./DEPENDENCY_SECURITY_MONITORING_AR.md) — follow-up plan for the transitive ExcelJS/uuid advisory.
- [Android/iOS device E2E harness](./mobile/DEVICE_E2E_HARNESS.md) — physical-device and emulator protocol; not executed in the current Linux sandbox.

## Technology and constraints

The application uses React 19, TypeScript, Vite, Tailwind CSS 4, Node.js, Express, tRPC, Drizzle ORM, and MySQL 8.4. Geospatial calculations are MySQL-compatible and use Haversine logic; OSRM is self-hosted and optional for route optimization. Deployment is designed for Docker Compose behind Nginx on a self-managed VPS.

MySQL is mandatory: do not substitute PostgreSQL or PostGIS. Tenant isolation, role gates, immutable regulated evidence, consent- and shift-scoped GPS, self-hosted deployment, and Arabic/English RTL support are core requirements. Do not commit secrets, use production data in tests, fabricate staging evidence, or add hard-delete paths to regulated records and ledgers.

## Local commands

```bash
corepack enable
pnpm install
pnpm dev

# Validation
pnpm check
pnpm test
pnpm test:e2e
pnpm build
pnpm test:security # throwaway database only
```

A development MySQL 8.4 database and required environment variables must be configured before starting the backend. Review the setup guide before running migrations. Never apply migrations to production without reviewing the generated SQL and taking a verified backup.

## Current local evidence

The latest synchronization-observability release passed `pnpm check`, **46 Vitest files / 113 tests**, and **9 Playwright tests**. The local browser suite includes an authenticated ephemeral tenant/user fixture and an offline visit submission/replay scenario. Real staging benchmark, NTP, backup/restore, DAST, distributed rate-limit, Android, and iOS evidence remains pending and must not be inferred from local tests.

## Repository workflow

Before a feature or bug fix, inspect `PROJECT_HANDOFF.md` and `todo.md`, add a specific unchecked task, and review existing components and procedures before reimplementing them. Add Vitest coverage for new logic and Playwright coverage for important user journeys. After validation, mark the task complete, save a checkpoint, and push the verified branch to GitHub.
