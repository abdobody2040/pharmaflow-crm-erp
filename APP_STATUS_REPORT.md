# PharmaFlow CRM/ERP — Current Application Status Report

**Repository:** `abdobody2040/pharmaflow-crm-erp`  
**Branch:** `main`  
**Latest pushed commit:** `1bd656e`  
**Deployment model:** Self-hosted Docker Compose on a VPS  
**Database constraint:** MySQL 8.4 only  
**Assessment basis:** Source code, schema, local test suites, local browser execution, and project runbooks. No staging-only result is presented as completed.

## Executive summary

PharmaFlow is currently a substantial, multi-tenant CRM/ERP foundation for pharmaceutical and field-sales organizations. The application includes the principal CRM, field-rep, GPS, ERP/HR, marketing, AI, BI, compliance, inventory, document, coaching, and integration workflows requested across the project prompts. The latest local release adds visible network-state notifications and synchronization observability: queued web and mobile mutations now track attempts, last-attempt time, and failure reason, while the authenticated browser suite proves a visit can be submitted during a simulated outage and replayed after connectivity returns.

The project is **feature-complete within the documented MVP and local-evidence boundary**, but it is not yet production-operationally certified. The remaining high-priority work is environmental rather than a missing dashboard screen: a real staging deployment with representative MySQL data, backup/restore evidence, NTP evidence, authenticated DAST, distributed rate-limit testing, and Android/iOS device execution is still required. Several advanced product capabilities also remain intentionally outside the current MVP.

## Verified project facts

| Area | Current state |
|---|---|
| Backend stack | Node.js, Express, tRPC, Drizzle ORM |
| Frontend stack | React 19 with a shared dashboard shell and Arabic/English localization |
| Database | MySQL 8.4; 63 schema table definitions detected in `drizzle/schema.ts` |
| Authentication | Self-hosted JWT with password-based local authentication and role-aware procedures |
| Roles | `super_admin`, `admin`, `manager`, `rep`, `hr`, and `exec` workflows are represented in the application |
| Tenant isolation | Tenant-scoped procedures and database predicates through the tenant-scope helpers |
| Web routes | 29 operational routes are listed in `e2e/all-routes.smoke.spec.ts` |
| Automated unit/procedure tests | 46 Vitest files and 113 tests passed in the latest release |
| Browser tests | 9 Playwright tests passed in the latest full local run |
| Source control | Local `main` is synchronized with `github/main` at commit `1bd656e` |
| Open TODO items | None; all current ledger items are marked complete, with device execution explicitly described as staging-dependent |

## What has been built

### 1. Multi-tenant foundation and administration

The system has a tenant-aware MySQL schema, plan/billing-tier metadata, tenant lifecycle states, user and employee records, role-based access control, super-admin tenant provisioning, first-admin bootstrap flows, and tenant status/plan management. Backend procedures are tenant-scoped and use validation and role gates rather than relying on UI hiding. The deployment model is self-hosted and uses Docker Compose with environment-variable templating, MySQL, the application server, and Nginx.

### 2. CRM and Customer 360

The CRM covers accounts such as doctors, pharmacies, hospitals, distributors, and organizations; contacts; territories; cycle plans; planned visits; and opportunities. It includes account detail screens, territory management, cycle planning, and a Kanban-style opportunity pipeline. Customer 360 now aggregates account sources and affiliations in a unified tenant-scoped view. The major remaining CRM limitation is not core functionality but future product depth, such as more advanced account hierarchies and enterprise CRM automation.

### 3. Rep workspace and offline synchronization

The responsive web rep workspace provides daily call planning, HCP/account lookup, visit capture, sample inventory, approved-content access, shift controls, and synchronization status. Visit writes use the immutable backend evidence path. The browser queue protects unsent visits in local storage and now records `syncAttempts`, `lastAttemptAt`, and `lastFailureReason` for each queued item. The mobile implementation has a SQLite queue with compatible metadata and non-destructive schema upgrades.

The latest Playwright scenario performs a real UI visit submission while the browser is forced offline, verifies that the visit is queued, restores the network, invokes retry, and verifies successful replay through a locally controlled tRPC response. This is meaningful local browser evidence, but it is not equivalent to a real mobile radio transition, OS background execution, or a staging server replay.

### 4. GPS, shifts, geofencing, and routing

GPS tracking is consent-gated and shift-scoped. The design supports a 60-second active-shift cadence and a shorter near-stop cadence, with immediate stop behavior. The backend handles location ingestion, territory and HCP proximity checks, mileage accumulation, idle detection, geofence transitions, and automatic attendance from accepted GPS events. The administrator workspace includes tracking and route views. Routing uses self-hosted OSRM with a Haversine fallback when OSRM is unavailable, and the mobile path includes a maps hand-off contract.

The system deliberately uses MySQL-compatible geospatial calculations rather than PostgreSQL/PostGIS. Real-world GPS accuracy, battery impact, background permission behavior, tile-service capacity, and route latency still require staging/device validation.

### 5. ERP and HR

The HR module includes employee records, department and territory metadata, GPS/geofence-backed attendance, leave requests and approvals, expense submission and reimbursement lifecycle, receipt metadata and secure storage references, and authorized CSV/XLSX payroll export. Lifecycle changes are status-based, and local tests cover authorization, tenant isolation, attendance outcomes, workflow transitions, and export shapes.

### 6. Marketing and CLM

Marketing includes campaigns, audience segmentation based on CRM attributes, approved-content/CLM records, review and approval controls, delivery staging boundaries for email/SMS/WhatsApp configuration, mobile content browsing/presentation, and immutable content-usage evidence. Live provider delivery still depends on customer-supplied credentials, provider configuration, consent policy, deliverability setup, and operational monitoring.

### 7. AI gateway, analytics, and BI

The AI layer contains a tenant/task policy gateway with hosted adapters for OpenAI, Anthropic, and Gemini, plus an optional self-hosted local-model route. Customer-supplied keys are expected; sensitive tenants are designed to fail closed rather than silently fall back to a hosted provider when local-model policy is required. Call-note structuring produces reviewable drafts rather than directly mutating regulated records. Next-best-action ranking is evidence-oriented and tenant-scoped.

Conversational analytics is bounded by an allow-listed semantic query approach rather than unrestricted natural-language SQL execution. Anomaly monitoring covers sample distribution, expense outliers, and territory/GPS exceptions with deduplication and manager review controls. BI provides role-aware rep, manager, fleet, and executive views, together with governed PDF/XLSX export paths.

### 8. Compliance and audit

Regulated workflows are designed around append-only or status-only behavior. The implementation includes immutable visit evidence, sample transactions and chain-of-custody reporting, credential-confirmed two-component electronic signatures, record-binding hashes, server timestamps, reason-for-change evidence, access reviews, controlled workflow-change records, and audit review screens. Local tests prove important code paths, including positive e-signature evidence and hash binding.

This is a **Part 11-style engineering orientation**, not a regulatory certification. Formal IQ/OQ/PQ execution, validated procedures, site-specific SOPs, training records, electronic-record controls, NTP evidence, and backup/restore qualification must be completed by the operating organization.

### 9. Documents, inventory, coaching, and integrations

The general warehouse module has tenant-scoped sites, reorder levels, and an append-only stock ledger using compensating transactions rather than edits/deletes. The document register is separate from CLM and supports document numbers, versions, previous-version links, file references, retention metadata, and status lifecycle. Coaching supports manager ride-alongs, scorecards, completion, and rep acknowledgement.

The integration gateway provides versioned API-key records with hash-only storage, role-gated management, HTTPS and credential validation, outbound webhook dispatch evidence, HMAC handling, and SSRF protections covering private/reserved IPv4 and IPv6 ranges, DNS resolution checks, redirect restrictions, and baseline DNS-rebinding defenses. OAuth, webhook retry/dead-letter handling, key rotation workflows, and richer connector lifecycle management remain roadmap items.

### 10. Localization and UX

Arabic and English are supported through a shared language context, RTL-aware layout behavior, locale-aware number/date helpers, profile-menu language switching, login loading/error feedback, and tenant-customizable terminology. Major operational routes have local browser coverage for Arabic/English and RTL behavior. Remaining localization work is primarily acceptance and terminology review against each customer’s real vocabulary rather than a missing localization framework.

## Security and quality status

| Control | Local result | What it does not prove |
|---|---|---|
| TypeScript | `pnpm check` passed | Does not prove runtime behavior under production infrastructure |
| Business and isolation tests | 46 files / 113 tests passed | Does not replace property/fuzz testing or production data-volume testing |
| Browser smoke and authenticated E2E | 9 Playwright tests passed | Does not cover real mobile OS behavior or production TLS/proxy topology |
| SAST | Semgrep OWASP scan previously returned zero findings on tracked files | Does not replace DAST, penetration testing, or manual threat modeling |
| Dependency audit | No high/critical production findings; one documented moderate transitive `uuid` advisory remains through ExcelJS | The advisory still needs periodic review and a compatible upstream remediation |
| Response security | CSP, HSTS, nosniff, frame denial, referrer and permissions policies were locally checked | Does not prove correct deployment of every proxy and TLS setting |
| Authentication | Local JWT flow, role gates, and unauthorized-path tests exist | Does not prove secret rotation, account recovery, brute-force controls, or incident response readiness |
| Webhook SSRF | Private-range, DNS, redirect, and transport checks are covered locally | Does not replace an external adversarial test of the deployed network |
| Rate limiting | Local unit regression and Nginx configuration exist | Distributed shared-store behavior across multiple instances is not proven |

## What is missing or still deferred

### Production-gating work

The following items are required before making an operational production claim:

| Priority | Required work | Acceptance evidence |
|---|---|---|
| P0 | Deploy disposable staging with dedicated MySQL and TLS/reverse proxy | Stable environment, isolated tenant data, deployment logs, rollback procedure |
| P0 | Benchmark realistic accounts, visits, GPS points, Customer 360, BI, exports, and inventory queries | Measured p50/p95 latency, throughput, `EXPLAIN` output, and index decisions |
| P0 | Execute NTP and backup/restore validation | `chrony`/`timedatectl` evidence, encrypted dump, checksum, independent restore, row/sample verification |
| P0 | Run authenticated DAST and remediate findings | Findings report, severity classification, fixes, and retest evidence |
| P0 | Test rate limiting across multiple application instances | Shared-store configuration and aggregate `429` evidence |
| P0 | Execute Android and iOS offline/GPS scenarios | Device/emulator artifacts, permission results, background/foreground behavior, queue replay, and server/audit IDs |
| P1 | Test real customer-provider integrations | Customer keys, consent/legal review, delivery callbacks, failure handling, monitoring, and credential rotation |
| P1 | Run formal compliance qualification | Approved IQ/OQ/PQ protocol, SOPs, training, signatures, deviations, and release approval |

### Product-roadmap items

These are intentionally not presented as defects in the current MVP, but they are likely future requirements for a more mature commercial product: FEFO and cycle-count inventory controls; formal reconciliation and expiry workflows; document legal hold, malware/virus scanning, and richer retention enforcement; OAuth connector flows; API-key rotation and webhook retry/dead-letter queues; advanced marketing consent and provider management; richer fleet maintenance scheduling and telematics; deeper forecasting; more complete procurement; and more sophisticated CRM automation.

### Documentation item to reconcile

The current `FULL_SYSTEM_REVIEW_AR.md` predates the latest synchronization-observability release and still reports **45 Vitest files / 109 tests** and **7 Playwright tests**. The repository’s latest verified release reports **46 Vitest files / 113 tests** and **9 Playwright tests**. This is a documentation consistency gap, not an application runtime defect, and should be corrected in the next documentation-only commit.

## Recommended next steps

First, create a disposable staging VPS with dedicated MySQL, TLS, Nginx, and a controlled tenant dataset. Execute the existing `STAGING_ACTIVATION_CHECKLIST_AR.md` in order, beginning with backup/restore and NTP because later compliance evidence depends on them.

Second, reconcile `FULL_SYSTEM_REVIEW_AR.md`, `QA_SECURITY_ASSESSMENT_AR.md`, and the setup guide with the latest counts and the new queue metadata. The latest release should be described as **46/113 Vitest and 9 Playwright**, with Android/iOS physical execution still marked as deferred.

Third, after staging is available, run the P0 benchmark, authenticated DAST, multi-instance rate-limit test, and Android/iOS offline replay. Do not enable customer production traffic until the resulting evidence is reviewed and the remaining moderate dependency advisory has an explicit risk decision.

## References

[1] [Full system review](./FULL_SYSTEM_REVIEW_AR.md) — module checklist, local evidence, and staging boundary.

[2] [QA and security assessment](./QA_SECURITY_ASSESSMENT_AR.md) — local test, SAST, dependency, header, and SSRF evidence.

[3] [Setup and usage guide](./SETUP_AND_USAGE_AR.md) — local operation, Docker Compose, deployment, roles, and safeguards.

[4] [Staging activation checklist](./STAGING_ACTIVATION_CHECKLIST_AR.md) — copy-paste staging procedures and acceptance criteria.

[5] [Android/iOS device E2E harness](./mobile/DEVICE_E2E_HARNESS.md) — device-only offline, GPS, permission, and replay protocol.

[6] [Dependency monitoring plan](./DEPENDENCY_SECURITY_MONITORING_AR.md) — periodic handling of the transitive ExcelJS/uuid advisory.
