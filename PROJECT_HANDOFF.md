# PharmaFlow CRM/ERP — Project Handoff / Context

> هذا الملف هو نقطة البداية لأي محرك AI أو مطوّر سيكمل المشروع. اقرأه أولاً، ثم راجع الملفات المشار إليها عند الحاجة. لا تفترض نتائج staging أو الأجهزة الفعلية؛ اسأل قبل تغيير القيود أو نطاق المنتج.

**آخر تحديث:** 25 أغسطس 2026  
**المستودع:** `https://github.com/abdobody2040/pharmaflow-crm-erp`  
**الفرع:** `main`  
**آخر commit منشور موثق:** `1bd656e`  
**حالة الشجرة عند آخر تحقق:** متزامنة مع `github/main`

## 1. اسم المشروع ونبذة سريعة

**الاسم:** PharmaFlow CRM/ERP.

**الفكرة:** منصة SaaS ذاتية الاستضافة ومتعددة العملاء لشركات الأدوية وفرق المبيعات الميدانية. تجمع CRM وعمليات المندوبين وGPS وERP/HR والتسويق والامتثال والتحليلات في نظام واحد، مع عزل صارم بين الشركات، بهدف تسجيل الزيارات والعينات والعمليات المنظمة بشكل قابل للتدقيق.

**الجمهور المستهدف:** شركات الأدوية، الموزعون، فرق field sales، المديرون، الموارد البشرية، مسؤولو الامتثال، ومديرو العمليات والتنفيذيون. التصميم قابل لإعادة البيع لكل عميل ضمن tenant مستقل.

## 2. الحالة الحالية

- **الحالة:** النظام في مرحلة MVP متقدمة ومبني فعلياً، مع تشغيل محلي ونسخة مرفوعة إلى GitHub. ليس معتمداً بعد كإصدار production-operational لأن إثباتات staging والأجهزة الفعلية لم تُنفّذ.
- **التقدير العملي:** الميزات الأساسية المطلوبة في نطاق الـ MVP منفذة؛ لا تستخدم نسبة مئوية لأنها لا تعكس الفرق بين feature-complete محلياً وproduction-qualified.
- **آخر تطوير:** أضيفت إشعارات حالة الاتصال والمزامنة بالعربية والإنجليزية، وسجل محاولات المزامنة لكل عنصر queue، ووقت آخر محاولة، وسبب آخر فشل. أُضيف أيضاً اختبار Playwright يرسل زيارة أثناء انقطاع الشبكة ثم يعيد مزامنتها بعد عودة الاتصال، مع metadata متوافق لقائمة SQLite المحمولة.
- **آخر تحقق:** `pnpm check` ناجح، و`pnpm test` ناجح بعدد **46 ملف Vitest / 113 اختباراً**، و`pnpm exec playwright test` ناجح بعدد **9 اختبارات**.
- **المعلّق فعلياً:** تنفيذ benchmark وDAST وNTP وbackup/restore وdistributed rate-limit proof على staging حقيقي، وتشغيل Android/iOS على emulator/device حقيقي. هذه البنود موثقة لكنها غير منفذة ولا يجوز اختلاق نتائج لها.

## 3. الستاك التقني

| الطبقة        | التقنية                                                                                    |
| ------------- | ------------------------------------------------------------------------------------------ |
| Frontend      | React 19، TypeScript، Vite، Tailwind CSS 4، shadcn/ui، Wouter                              |
| Backend       | Node.js، Express، tRPC 11، TypeScript                                                      |
| ORM/schema    | Drizzle ORM                                                                                |
| Database      | MySQL 8.4 فقط؛ لا تستخدم PostgreSQL أو PostGIS                                             |
| Auth          | JWT محلي، كلمات مرور عبر `scrypt`، session cookie، fallback OAuth الخاص بالبيئة عند الحاجة |
| Reverse proxy | Nginx مع headers أمنية وrate limiting وbody/time limits                                    |
| Geospatial    | Haversine/MySQL-compatible calculations؛ OSRM ذاتي الاستضافة لتحسين المسارات               |
| Mobile        | React Native/Expo scaffolding مع SQLite offline queue وGPS/shift contracts                 |
| AI            | OpenAI وAnthropic وGemini بمفاتيح العميل، ومسار local vLLM اختياري بسياسات tenant          |
| Testing       | Vitest، Playwright، TypeScript check، Prettier، Semgrep محلياً                             |
| Storage       | S3-compatible storage references للملفات؛ لا تخزن file bytes داخل MySQL                    |
| Deployment    | Docker Compose ذاتي الاستضافة على VPS، خلف Nginx، مع environment templating                |

### أوامر التشغيل المحلي

```bash
git clone https://github.com/abdobody2040/pharmaflow-crm-erp.git
cd pharmaflow-crm-erp
corepack enable
pnpm install

# بعد توفير MySQL 8.4 وبيئة تطوير منفصلة
export DATABASE_URL='mysql://user:password@127.0.0.1:3306/pharmaflow?allowPublicKeyRetrieval=true'
export JWT_SECRET='random-secret-at-least-32-characters'
export APP_URL='http://localhost:3000'
export OSRM_BASE_URL='http://127.0.0.1:5000'

pnpm drizzle-kit migrate
pnpm dev
```

### أوامر التحقق

```bash
pnpm check
pnpm test
pnpm test:e2e
pnpm build
pnpm audit --prod --audit-level=high
```

لا تشغّل migrations على قاعدة إنتاجية قبل مراجعة SQL وأخذ backup. لا تضع `.env` أو JWT/API keys في Git.

## 4. بنية الملفات المهمة

```text
pharmaflow-crm-erp/
├── client/
│   └── src/
│       ├── App.tsx                 # routes وlayout العام
│       ├── index.css               # design tokens وRTL styling
│       ├── components/
│       │   └── DashboardLayout.tsx # shell، sidebar، profile menu، language switch
│       ├── contexts/
│       │   └── LanguageContext.tsx # Arabic/English وRTL
│       ├── lib/
│       │   ├── trpc.ts             # tRPC client
│       │   └── syncConnection.ts   # تصنيف الاتصال وmetadata للمزامنة
│       └── pages/                  # CRM، Rep، HR، BI، AI، Compliance وغيرها
├── mobile/
│   ├── App.tsx                     # mobile rep entry point
│   ├── src/offline.ts              # SQLite queue وattempt/failure metadata
│   └── DEVICE_E2E_HARNESS.md       # Android/iOS protocol، غير منفذ حالياً
├── server/
│   ├── _core/                      # auth، context، tRPC، server bootstrap
│   ├── db.ts                       # database helpers
│   ├── routers.ts                  # router aggregation
│   ├── routers/                    # feature procedures
│   └── *.test.ts                   # Vitest/procedure/security tests
├── drizzle/
│   ├── schema.ts                   # 63 table definitions حالياً
│   └── migrations/                 # MySQL migrations
├── e2e/
│   ├── auth.fixture.ts             # ephemeral tenant/user authenticated fixture
│   ├── all-routes.smoke.spec.ts    # operational route smoke test
│   └── connectivity.authenticated.spec.ts # offline visit + replay test
├── deploy/                         # env template وCompose deployment files
├── FULL_SYSTEM_REVIEW_AR.md        # التقرير العربي الشامل؛ يحتاج تحديث الأرقام الأخيرة
├── QA_SECURITY_ASSESSMENT_AR.md    # QA/security evidence وحدودها
├── APP_STATUS_REPORT.md             # التقرير التفصيلي الأحدث للحالة
├── SETUP_AND_USAGE_AR.md            # دليل الإعداد والتشغيل
├── STAGING_ACTIVATION_CHECKLIST_AR.md
├── OPERATIONAL_VALIDATION_RUNBOOKS.md
├── DEPENDENCY_SECURITY_MONITORING_AR.md
└── todo.md                         # سجل العمل؛ لا توجد بنود مفتوحة حالياً بعد handoff task
```

## 5. الميزات الموجودة فعلياً

### Multi-tenancy and administration

Tenant-aware MySQL schema، plan/billing tier، tenant lifecycle، users/employees، roles، super-admin provisioning، first-admin bootstrap، status/plan management، وtenant predicates عبر `resolveTenantScope()`.

### CRM and Customer 360

Accounts/HCPs/doctors/pharmacies/hospitals/distributors، contacts، territories، cycle plans، planned visits، opportunities، Kanban pipeline، account detail، affiliations، وCustomer 360 يجمع المصادر في tenant واحد.

### Rep, offline, GPS, and routing

Daily call plan، HCP lookup، visit capture، sample checkout، approved-content presentation، shift/consent controls، GPS location ingestion، territory/HCP proximity، geofencing، mileage، idle detection، automatic GPS attendance، OSRM optimization، Haversine fallback، وmaps hand-off. الويب يحفظ الزيارات غير المرسلة في queue؛ كل عنصر يحتفظ بعدد المحاولات ووقت آخر محاولة وسبب الفشل. مسار Playwright يثبت outage/replay محلياً.

### ERP/HR

Employee records، department/territory، attendance، leave requests/approvals، expenses/reimbursement، receipt metadata/storage references، وCSV/XLSX payroll export.

### Marketing and CLM

Campaigns، CRM-attribute audience segmentation، approved-content library، review/approval، email/SMS/WhatsApp configuration boundaries، mobile presentation، وimmutable usage evidence. Live delivery يحتاج مفاتيح العميل ومراجعة consent/operations.

### AI, analytics, and BI

Provider gateway لـ OpenAI/Anthropic/Gemini وlocal model، tenant/task policy، sensitive-tenant fail-closed behavior، call-note structuring كمسودة قابلة للمراجعة، next-best-action، semantic conversational analytics، anomaly detection مع deduplication/review lifecycle، وrole-aware BI dashboards مع PDF/XLSX exports.

### Compliance and audit

Append-only/status-only regulated records، audit trail، reason-for-change، credential-confirmed two-component e-signature، record-binding hash، server timestamps، access review، change-control evidence، sample chain-of-custody، وIQ/OQ/PQ-oriented documentation. هذا تصميم Part 11-style وليس شهادة تنظيمية.

### Warehouse, documents, coaching, integrations, localization

Warehouse sites/reorder levels/append-only stock ledger، document register مع versioning/retention، ride-along وmanager scorecards وacknowledgement، versioned hash-only API keys، webhook SSRF protections وHMAC/dispatch evidence، Arabic/English dictionaries، RTL layout، locale number/date helpers، terminology management، profile language switch، وlogin loading/error feedback.

## 6. الميزات الناقصة أو المطلوبة لاحقاً

### Production/staging gates — مطلوبة قبل ادعاء الجاهزية التشغيلية

| الأولوية | المطلوب                                                                  | الحالة                                                          |
| -------- | ------------------------------------------------------------------------ | --------------------------------------------------------------- |
| P0       | MySQL benchmark واقعي مع accounts/visits/GPS وقياس p50/p95 و`EXPLAIN`    | مؤجل؛ لا توجد dataset staging                                   |
| P0       | NTP وbackup/restore كاملان مع checksum وrestore مستقل                    | مؤجل؛ runbook فقط                                               |
| P0       | Authenticated DAST وretest                                               | مؤجل؛ لا يوجد scanner/staging معتمد                             |
| P0       | Distributed rate limiting عبر أكثر من instance وshared store             | مؤجل؛ يوجد unit/Nginx evidence فقط                              |
| P0       | Browser E2E على topology إنتاجية مع TLS/reverse proxy                    | مؤجل؛ المحلي ناجح                                               |
| P0       | Android/iOS emulator/device: permissions، background GPS، offline replay | مؤجل؛ لا Android SDK/emulator ولا macOS/Xcode في البيئة الحالية |
| P1       | تشغيل provider integrations الحقيقية ومراقبة callbacks/failures/rotation | يحتاج مفاتيح وبيئة العميل                                       |
| P1       | IQ/OQ/PQ رسمي، SOPs، training، deviations، release approval              | يحتاج جهة التشغيل والحوكمة التنظيمية                            |

### Product roadmap — خارج MVP الحالي

FEFO وcycle count/reconciliation للمخزون، legal hold وvirus scanning للمستندات، OAuth connector flows، API-key rotation، webhook retry/dead-letter، marketing consent/provider management الأعمق، telematics/fleet maintenance الأوسع، forecasting/procurement المتقدم، وCRM automation أعمق.

## 7. القيود والمتطلبات غير القابلة للتغيير

1. **MySQL فقط.** لا تستبدلها بـ PostgreSQL أو PostGIS.
2. **Self-hosted.** لا تضف SaaS auth/hosting خارجي كحل افتراضي.
3. **Tenant isolation إلزامي.** كل query/procedure يجب أن يمر عبر tenant scope ولا يعرض بيانات cross-tenant.
4. **Immutability.** لا تضف hard delete للسجلات المنظمة أو ledger؛ استخدم insert-only evidence أو status/compensating transaction.
5. **GPS consent/shift scoped.** لا تجمع الموقع 24/7؛ يبدأ فقط بعد consent وStart Shift ويتوقف فوراً عند Stop.
6. **Compliance evidence.** لا تعدل visit/sample/signature evidence مباشرة ولا تسمح بمسار يتجاوز audit/reason-for-change.
7. **No fabricated evidence.** لا تكتب latency أو DAST أو NTP أو device results تقديرية.
8. **Secrets.** استخدم environment/secrets management ولا تحفظ مفاتيح العملاء في Git أو logs.
9. **UI language.** حافظ على Arabic/English وRTL، واستخدم `LanguageContext` وlocale helpers بدلاً من نصوص متناثرة.
10. **No fake reviews/testimonials.** لا تضف customer reviews أو ratings أو testimonials مصطنعة.

## 8. المشاكل المعروفة

- `FULL_SYSTEM_REVIEW_AR.md` أقدم من آخر release ويذكر 45/109 Vitest و7 Playwright؛ الأرقام الصحيحة لآخر release هي 46/113 و9، ويجب عمل documentation-only reconciliation.
- الاختبار المحمول الحقيقي غير منفذ بسبب غياب Android SDK/emulator وmacOS/Xcode/iOS simulator. لا تعتبر mobile scaffolding أو browser simulation بديلاً عن ذلك.
- benchmark الإنتاجي و`EXPLAIN` وthroughput غير مقاسة على dataset واقعية.
- DAST/pentest وdistributed rate-limit proof غير منفذين.
- يوجد moderate transitive `uuid@8.3.2` advisory داخل ExcelJS؛ لا توجد high/critical production findings في آخر audit، وتوجد خطة متابعة في `DEPENDENCY_SECURITY_MONITORING_AR.md`.
- OSRM وtile service وlocal AI وprovider delivery اختيارية وتحتاج services/credentials من المشغل أو العميل.
- `APP_STATUS_REPORT.md` تقرير حالة تفصيلي، لكنه لا يستبدل runbooks ولا موافقة تشغيلية أو تنظيمية.

## 9. تعليمات لأي AI سيكمل المشروع

> اقرأ هذا الملف و`APP_STATUS_REPORT.md` و`FULL_SYSTEM_REVIEW_AR.md` قبل تعديل الكود. إذا تعارضت أرقام التقرير القديم مع آخر commit أو test output، استخدم آخر test output الموثق ولا تفترض.

ابدأ بفحص `git status`, `git log -3`, و`todo.md`. قبل أي feature جديدة، أضف بنداً غير مكتمل إلى `todo.md`. افحص المكونات الموجودة قبل إعادة بنائها، خصوصاً `DashboardLayout` و`LanguageContext` وhelpers المزامنة. أضف اختبارات Vitest لكل منطق جديد واختبار Playwright عندما تكون الوظيفة واجهة/رحلة مستخدم.

في تغييرات schema، حدّث `drizzle/schema.ts`، ولّد migration، راجع SQL، ثم طبّقه على MySQL المخصص فقط. لا تستخدم destructive SQL. في ملفات المستخدم، لا تضع secrets أو بيانات production. عند تغييرات الويب، شغّل `pnpm check`, `pnpm test`, ثم `pnpm test:e2e`، وحدّث الوثائق والأرقام من النتائج الفعلية. لا تنفذ staging أو device claims دون بيئة وأدلة حقيقية.

## 10. مراجع المشروع

- [`APP_STATUS_REPORT.md`](./APP_STATUS_REPORT.md)
- [`FULL_SYSTEM_REVIEW_AR.md`](./FULL_SYSTEM_REVIEW_AR.md)
- [`QA_SECURITY_ASSESSMENT_AR.md`](./QA_SECURITY_ASSESSMENT_AR.md)
- [`SETUP_AND_USAGE_AR.md`](./SETUP_AND_USAGE_AR.md)
- [`STAGING_ACTIVATION_CHECKLIST_AR.md`](./STAGING_ACTIVATION_CHECKLIST_AR.md)
- [`OPERATIONAL_VALIDATION_RUNBOOKS.md`](./OPERATIONAL_VALIDATION_RUNBOOKS.md)
- [`DEPENDENCY_SECURITY_MONITORING_AR.md`](./DEPENDENCY_SECURITY_MONITORING_AR.md)
- [`mobile/DEVICE_E2E_HARNESS.md`](./mobile/DEVICE_E2E_HARNESS.md)
