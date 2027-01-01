// Attacks a production build and expects every attack to fail.
// Uses a throwaway database only: it creates companies, employees and invoices that cannot be deleted.
// Run after `pnpm build`, with the migrations applied: DATABASE_URL=... pnpm test:security
import assert from "node:assert/strict";
import { createHash, createHmac, randomBytes, randomUUID, scryptSync } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { createServer as createHttpServer } from "node:http";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, before, test } from "node:test";
import ExcelJS from "exceljs";
import { SignJWT } from "jose";
import mysql from "mysql2/promise";
import superjson from "superjson";
import { openMailbox } from "./mailbox.mjs";

const PORT = 4311;
const BASE = `http://127.0.0.1:${PORT}`;
const SECRET = randomBytes(32).toString("hex");
const run = randomBytes(3).toString("hex");
const PW = "Throwaway-Pass-2026";
const rootEmail = `root-${run}@example.com`;
const database = mysql.createPool({ uri: process.env.DATABASE_URL, timezone: "Z" });
const children = [];
const uploads = mkdtempSync(path.join(tmpdir(), "pharmaflow-uploads-"));
let mailbox;

const campaignMessages = [];
const campaignServer = createHttpServer(async (request, response) => {
  let body = "";
  for await (const chunk of request) body += chunk;
  campaignMessages.push(JSON.parse(body));
  response.end(JSON.stringify({ id: "sent" }));
});

async function startServer(port, env = {}) {
  const child = spawn("node", ["dist/index.js"], {
    env: {
      PATH: process.env.PATH, NODE_ENV: "production", PORT: String(port), DATABASE_URL: process.env.DATABASE_URL,
      JWT_SECRET: SECRET, APP_URL: BASE, MAIL_FROM: "test@example.com",
      SECRETS_KEY: SECRET, WEBHOOK_SIGNING_KEY: SECRET, SMTP_URL: `smtp://127.0.0.1:${mailbox.port}`,
      STORAGE_DIR: uploads,
      MARKETING_EMAIL_WEBHOOK_URL: `http://127.0.0.1:${campaignServer.address().port}/campaigns`, MARKETING_EMAIL_WEBHOOK_TOKEN: "x", ...env,
    },
    stdio: ["ignore", "ignore", "ignore"],
  });
  children.push(child);
  for (let i = 0; i < 100; i++) {
    try {
      await fetch(`http://127.0.0.1:${port}/`);
      return;
    } catch {
      await new Promise(done => setTimeout(done, 100));
    }
  }
  throw new Error("The server did not start. Run pnpm build first.");
}

// Behind Nginx the last forwarded address is the visitor, so each call can act as a new one.
const ip = () => `198.51.${Math.floor(Math.random() * 250)}.${Math.floor(Math.random() * 250)}`;

async function call(kind, proc, input, token, options = {}) {
  const payload = JSON.stringify(superjson.serialize(input));
  const url = `${options.base ?? BASE}/api/trpc/${proc}${kind === "query" && input !== undefined ? `?input=${encodeURIComponent(payload)}` : ""}`;
  const response = await fetch(url, {
    method: kind === "query" ? "GET" : "POST",
    headers: {
      "content-type": "application/json",
      "x-forwarded-for": options.ip ?? ip(),
      ...(token ? { authorization: `Bearer ${token}` } : {}),
    },
    body: kind === "query" ? undefined : payload,
  });
  const text = await response.text();
  let body;
  try { body = JSON.parse(text); } catch { body = {}; }
  return {
    status: response.status,
    text,
    data: body.result ? superjson.deserialize(body.result.data) : undefined,
    error: body.error?.json?.message,
  };
}
const q = (proc, input, token, o) => call("query", proc, input, token, o);
const m = (proc, input, token, o) => call("mutation", proc, input, token, o);
const must = async promise => {
  const result = await promise;
  assert.equal(result.status, 200, result.text);
  return result.data;
};
const login = async (email, password, tenantSlug) =>
  (await must(m("auth.localLogin", { email, password, tenantSlug, returnToken: true }))).token;

const A = {}, B = {};
let root;

async function company(target, name) {
  const slug = `${name}-${run}`;
  await must(m("platform.provisionTenant", {
    legalName: name, displayName: name, slug, planTier: "starter", region: "EG",
    adminName: "Admin", adminEmail: "admin@example.com", adminPassword: PW,
  }, root));
  target.slug = slug;
  target.admin = await login("admin@example.com", PW, slug);
  target.ids = {};
  for (const role of ["manager", "rep", "hr", "exec"]) {
    target.ids[role] = (await must(m("directory.create", { name: role, email: `${role}@example.com`, role, password: PW }, target.admin))).id;
    target[role] = await login(`${role}@example.com`, PW, slug);
  }
  target.account = (await must(m("crm.accounts.create", { accountType: "pharmacy", name: "Pharmacy" }, target.admin))).id;
  target.product = (await must(m("sales.products.create", { code: "P1", name: "Drug", unitPrice: 100, taxRate: 14 }, target.admin))).id;
  target.site = (await must(m("inventory.sites.create", { name: "Main", code: "MAIN" }, target.admin))).id;
  await must(m("inventory.ledger.record", {
    siteId: target.site, productName: "Drug", lotNumber: "L1", expiryDate: new Date("2030-01-01"),
    transactionType: "receipt", quantityDelta: 1000, reason: "opening", occurredAt: new Date(),
  }, target.admin));
}

before(async () => {
  mailbox = await openMailbox();
  await new Promise(done => campaignServer.listen(0, "127.0.0.1", done));
  await startServer(PORT);
  const salt = randomBytes(16).toString("base64url");
  await database.execute(
    "INSERT INTO users (openId, name, email, passwordHash, loginMethod, role, status) VALUES (?, 'Root', ?, ?, 'local_jwt', 'super_admin', 'active')",
    [`local:${rootEmail}`, rootEmail, `scrypt$${salt}$${scryptSync(PW, salt, 64).toString("base64url")}`]
  );
  root = await login(rootEmail, PW);
  await company(A, "alpha");
  await company(B, "beta");
});
after(async () => {
  children.forEach(child => child.kill());
  mailbox?.close();
  campaignServer.close();
  rmSync(uploads, { recursive: true });
  await database.end();
});

const order = (who, extra = {}) => m("sales.orders.create", {
  requestId: randomUUID(),
  accountId: A.account, lines: [{ productId: A.product, quantity: 10, discountPercent: 0, ...extra }],
}, who);
const invoice = async who => {
  const created = await must(order(who));
  return must(m("sales.invoices.issue", { orderId: created.id, siteId: A.site, dueDate: "2030-01-01" }, A.admin));
};

test("01 forged, unsigned and expired tokens are refused", async () => {
  const encode = value => Buffer.from(JSON.stringify(value)).toString("base64url");
  const claims = { sub: "1", tenantId: null, role: "super_admin", iss: "pharmaflow-self-hosted", aud: "pharmaflow-web" };
  const sign = (key, exp) => new SignJWT({ tenantId: null, role: "super_admin" }).setProtectedHeader({ alg: "HS256" })
    .setSubject("1").setIssuer(claims.iss).setAudience(claims.aud).setIssuedAt().setExpirationTime(exp).sign(new TextEncoder().encode(key));
  const tokens = [
    `${encode({ alg: "none" })}.${encode({ ...claims, exp: 4e9 })}.`,
    await sign("x".repeat(40), "1h"),
    await sign(SECRET, Math.floor(Date.now() / 1000) - 60),
  ];
  for (const token of tokens) assert.equal((await q("platform.listTenants", undefined, token)).status, 401);
  assert.equal((await q("platform.listTenants", undefined, root)).status, 200);
});
test("01 changing the password ends older sessions", async () => {
  await must(m("directory.create", { name: "Leaver", email: "leaver@example.com", role: "rep", password: PW }, A.admin));
  const stolen = await login("leaver@example.com", PW, A.slug);
  await must(m("auth.changePassword", { currentPassword: PW, newPassword: `${PW}-new` }, stolen));
  assert.equal((await q("sales.orders.list", undefined, stolen)).status, 401);
});
test("01 signing out ends the token on the server", async () => {
  await must(m("directory.create", { name: "Logout", email: "logout@example.com", role: "rep", password: PW }, A.admin));
  const token = await login("logout@example.com", PW, A.slug);
  await must(m("auth.logout", undefined, token));
  assert.equal((await q("sales.orders.list", undefined, token)).status, 401);
});
test("01 suspending an employee ends their token at once", async () => {
  const { id } = await must(m("directory.create", { name: "Stopped", email: "stopped@example.com", role: "rep", password: PW }, A.admin));
  const token = await login("stopped@example.com", PW, A.slug);
  await must(m("directory.changeStatus", { userId: id, status: "suspended", reason: "left company" }, A.admin));
  assert.notEqual((await q("sales.orders.list", undefined, token)).status, 200);
});

test("02 no response contains a password hash", async () => {
  const consent = await must(m("rep.shift.consent", { policyVersion: "v1", retentionDays: 30 }, A.rep));
  const shift = await must(m("rep.shift.start", { consentId: consent.id }, A.rep));
  await must(m("rep.location", {
    clientMutationId: randomUUID(), shiftId: shift.id, latitude: "30.1", longitude: "31.2", nearPlannedStop: false, capturedAt: new Date(),
  }, A.rep));
  const leaks = [];
  for (const proc of ["tracking.live", "directory.list", "hr.employees.list"]) {
    const result = await q(proc, undefined, A.manager);
    assert.equal(result.status, 200, `${proc}: ${result.text}`);
    if (/scrypt\$|passwordHash/.test(result.text)) leaks.push(proc);
  }
  assert.deepEqual(leaks, []);
});
test("02 short and repeated passwords are refused", async () => {
  const attempt = password => m("directory.create", { name: "Weak", email: `${randomUUID()}@example.com`, role: "rep", password }, A.admin);
  assert.equal((await attempt("short")).status, 400);
  assert.equal((await attempt("aaaaaaaaaaaaaa")).status, 400, "aaaaaaaaaaaaaa was accepted");
});

test("05 admin procedures refuse visitors and representatives", async () => {
  const admin = [
    ["mutation", "platform.setFeatures"], ["query", "platform.listTenants"], ["query", "directory.list"], ["query", "hr.employees.list"], ["query", "integrations.apiKeys.list"],
    ["query", "compliance.audit.list"], ["query", "ai.policy.get"], ["query", "analytics.alerts.list"], ["query", "marketing.segments.list"],
    ["query", "tracking.live"], ["query", "compliance.accessReviews.list"],
  ];
  for (const [kind, proc] of admin) {
    assert.equal((await call(kind, proc)).status, 401, `${proc} without login`);
    assert.equal((await call(kind, proc, undefined, A.rep)).status, 403, `${proc} as rep`);
  }
  assert.equal((await q("platform.listTenants", undefined, A.admin)).status, 403);
});
test("05 one company cannot read or change another", async () => {
  const sold = await invoice(A.rep);
  assert.equal((await q("sales.invoices.get", { id: sold.id }, B.admin)).status, 404);
  assert.notEqual((await q("crm.account360", { accountId: A.account }, B.admin)).status, 200);
  assert.notEqual((await m("directory.resetPassword", { userId: A.ids.rep, password: PW }, B.admin)).status, 200);
  assert.notEqual((await m("sales.products.update", { id: A.product, unitPrice: 1, taxRate: 0, status: "active" }, B.admin)).status, 200);
  assert.notEqual((await m("sales.payments.record", { requestId: randomUUID(), invoiceId: sold.id, amount: 1, method: "cash" }, B.admin)).status, 200);
});

test("05 suppliers and accounts stay inside one company and away from representatives", async () => {
  const supplier = await must(m("suppliers.create", { name: "Supplier", paymentDays: 30 }, A.admin));
  const { money, charge } = await must(q("suppliers.accounts", undefined, A.admin));
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Africa/Cairo" }).format(new Date());
  const spend = { requestId: randomUUID(), kind: "paid", moneyAccountId: money[0].id, accountId: charge[0].id, amount: 5, date: today, description: "Paper" };
  for (const proc of ["suppliers.list", "costing.stock", "accounting.overview", "accounting.accounts.list", "accounting.cheques.list"])
    assert.equal((await q(proc, undefined, A.rep)).status, 403, `${proc} as rep`);
  assert.equal((await m("accounting.money.record", spend, A.rep)).status, 403);
  assert.notEqual((await q("suppliers.get", { id: supplier.id }, B.admin)).status, 200);
  assert.notEqual((await m("suppliers.update", { id: supplier.id, name: "Mine", paymentDays: 1, status: "active" }, B.admin)).status, 200);
  assert.notEqual((await m("suppliers.payments.record", { requestId: randomUUID(), supplierId: supplier.id, amount: 1, method: "cash", paidOn: today }, B.admin)).status, 200);
  assert.notEqual((await m("accounting.money.record", spend, B.admin)).status, 200, "another company's accounts were used");
  const entry = await must(m("accounting.money.record", spend, A.admin));
  assert.match((await m("accounting.entries.reverse", { id: entry.id, date: today, reason: "Not mine" }, B.admin)).error, /Correct this/);
});

test("05 serial codes stay inside one company and away from representatives", async () => {
  await must(m("traceability.setup.saveGtin", { productId: A.product, gtin: "6221234000015" }, A.admin));
  const batch = { productId: A.product, siteId: A.site, lotNumber: "T1", expiryDate: "2030-01-01", manufacturedOn: "2026-12-01", quantity: 2 };
  assert.equal((await m("traceability.lists.generate", batch, A.rep)).status, 403);
  assert.notEqual((await m("traceability.lists.generate", batch, B.admin)).status, 200, "another company's product was used");
  await must(m("traceability.lists.generate", batch, A.admin));
  const [list] = await must(q("traceability.lists.list", undefined, A.admin));
  const [pack] = await must(q("traceability.lists.codes", { id: list.id }, A.admin));
  await must(q("traceability.lookup", { code: pack.written }, A.admin));
  for (const [proc, input] of [["lists.codes", { id: list.id }], ["reports.csv", { ids: [list.id] }], ["reports.xml", { id: list.id }], ["lookup", { code: pack.written }]]) {
    assert.notEqual((await q(`traceability.${proc}`, input, B.admin)).status, 200, `${proc} opened another company's codes`);
  }
});

test("05 tax details, client secrets and signing keys stay inside one company", async () => {
  const address = { governorate: "Cairo", city: "Nasr", street: "Abbas", buildingNumber: "1" };
  const settings = {
    environment: "preprod", registrationNumber: "123456789", legalName: "Alpha", activityCode: "2100", branchCode: "0",
    ...address, clientId: "client", clientSecret: "very-secret-value",
  };
  assert.equal((await m("eInvoicing.settings.save", settings, A.manager)).status, 403);
  await must(m("eInvoicing.settings.save", settings, A.admin));
  assert.ok(!(await q("eInvoicing.settings.get", undefined, A.admin)).text.includes("very-secret-value"));
  const [[stored]] = await database.execute(
    "SELECT clientSecretEncrypted FROM eInvoiceSettings s JOIN tenants t ON t.id = s.tenantId WHERE t.slug = ?", [A.slug]);
  assert.ok(!stored.clientSecretEncrypted.includes("very-secret-value"));

  const customer = { accountId: A.account, receiverType: "B", registrationId: "987654321", legalName: "Pharmacy", country: "EG", ...address };
  const code = { productId: A.product, itemType: "GS1", itemCode: "6221234567890", unitType: "BOX", taxSubtype: "V009" };
  for (const [proc, input] of [["customers", customer], ["products", code]]) {
    assert.equal((await m(`eInvoicing.${proc}.save`, input, A.rep)).status, 403);
    assert.equal((await m(`eInvoicing.${proc}.save`, input, B.admin)).status, 404);
    await must(m(`eInvoicing.${proc}.save`, input, A.manager));
  }
  const sold = await invoice(A.rep);
  assert.equal((await m("eInvoicing.documents.prepare", { invoiceId: sold.id }, A.rep)).status, 403);
  const waiting = await must(m("eInvoicing.documents.prepare", { invoiceId: sold.id }, A.manager));
  assert.equal((await m("eInvoicing.documents.prepare", { invoiceId: sold.id }, A.manager)).status, 409, "the same invoice was prepared twice");

  await must(m("eInvoicing.settings.save", { ...settings, registrationNumber: "111111111" }, B.admin));
  assert.equal((await m("eInvoicing.documents.prepare", { invoiceId: sold.id }, B.admin)).status, 404);
  assert.notEqual((await m("eInvoicing.documents.withdraw", { id: waiting.id }, B.admin)).status, 200);
  assert.equal((await m("eInvoicing.documents.refresh", { id: waiting.id }, B.admin)).status, 404);

  const signer = (path, key, body) => fetch(`${BASE}/api/e-invoicing/signer/${path}`, {
    method: body ? "POST" : "GET",
    headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...(key ? { authorization: `Bearer ${key}` } : {}) },
    body: body && JSON.stringify(body),
  });
  const keyOf = async who => (await must(m("eInvoicing.settings.issueSignerKey", undefined, who))).key;
  const oldKey = await keyOf(A.admin);
  const keyA = await keyOf(A.admin);
  const keyB = await keyOf(B.admin);
  for (const key of [undefined, A.admin, `pfsign_${"a".repeat(43)}`, oldKey])
    assert.equal((await signer("pending", key)).status, 401);
  assert.equal((await (await signer("pending", keyA)).json()).documents.length, 1);
  assert.equal((await (await signer("pending", keyB)).json()).documents.length, 0);
  const forged = { id: waiting.id, signature: "AAAA" };
  assert.equal((await signer("signatures", keyB, forged)).status, 409);
  assert.equal((await signer("signatures", keyA, forged)).status, 422, "a forged signature was accepted");
  // Closing the feature stops the screens and the signing program alike.
  const features = value => database.execute("UPDATE tenants SET features = ? WHERE slug = ?", [value, A.slug]);
  await features(JSON.stringify(["inventory", "sales"]));
  assert.equal((await signer("pending", keyA)).status, 401);
  assert.equal((await q("eInvoicing.documents.list", undefined, A.admin)).status, 403);
  await features(null);
  await must(m("eInvoicing.documents.withdraw", { id: waiting.id }, A.manager));
});

test("05 visit plans are approved by a manager of the same company only", async () => {
  const cycle = await must(m("crm.plans.create", { name: "Cycle", startDate: new Date("2030-01-01"), endDate: new Date("2030-01-31") }, A.admin));
  const visit = { cyclePlanId: cycle.id, accountId: A.account, plannedStartAt: new Date("2030-01-05T10:00:00Z") };
  assert.notEqual((await m("crm.plans.proposals.addVisit", { ...visit, accountId: B.account }, A.rep)).status, 200);
  assert.notEqual((await m("crm.plans.proposals.addVisit", visit, B.rep)).status, 200);
  const { proposalId } = await must(m("crm.plans.proposals.addVisit", visit, A.rep));
  await must(m("crm.plans.proposals.submit", { id: proposalId }, A.rep));
  const approve = who => m("crm.plans.proposals.decide", { id: proposalId, approve: true }, who);
  assert.equal((await approve(A.rep)).status, 403);
  assert.notEqual((await approve(B.manager)).status, 200);
  assert.equal((await must(q("crm.plans.proposals.list", undefined, B.manager))).length, 0);
  // Two clicks at the same moment must not plan the visits twice.
  const answers = await Promise.all([approve(A.manager), approve(A.admin)]);
  assert.deepEqual(answers.map(answer => answer.status).sort(), [200, 400]);
  assert.equal((await must(q("crm.plans.visits", { cyclePlanId: cycle.id }, A.manager))).length, 1);
});
test("05 a calendar address stops working with its owner's account", async () => {
  const { id } = await must(m("directory.create", { name: "Calendar", email: "calendar@example.com", role: "rep", password: PW }, A.admin));
  const { path } = await must(m("rep.calendar.create", undefined, await login("calendar@example.com", PW, A.slug)));
  const status = async file => (await fetch(`${BASE}${file}`)).status;
  assert.equal(await status(path), 200);
  assert.equal(await status(`/api/calendar/${"A".repeat(43)}.ics`), 404);
  await must(m("directory.changeStatus", { userId: id, status: "suspended", reason: "left company" }, A.admin));
  assert.equal(await status(path), 404);
});

test("06 a representative cannot invent samples or raise their own stock of them", async () => {
  const hand = quantity => m("rep.syncVisit", {
    clientMutationId: randomUUID(), accountName: "Clinic", objective: "visit", productsDiscussed: ["Drug"], occurredAt: new Date(),
    accountId: A.account, samples: [{ productName: "Sample", lotNumber: "S1", expiryDate: "2030-01-01", quantity }],
  }, A.rep);
  assert.equal((await hand(-500)).status, 400, "a negative quantity was accepted");
  assert.equal((await hand(5)).status, 400, "samples the representative does not hold were accepted");
  const allocate = { requestId: randomUUID(), repUserId: 1, siteId: randomUUID(), productName: "Sample", quantity: 5 };
  assert.equal((await m("samples.allocate", allocate, A.rep)).status, 403);
  assert.equal((await m("samples.setLimit", { productName: "", maxQuantity: 9999, periodDays: 30 }, A.rep)).status, 403);
  assert.equal((await m("samples.setSignatureRequired", { required: false }, A.manager)).status, 403);
});
test("06 oversized text is refused by validation", async () => {
  const result = await m("rep.syncVisit", {
    clientMutationId: randomUUID(), accountName: "x".repeat(50_000), objective: "ok", productsDiscussed: ["a"], occurredAt: new Date(),
  }, A.rep);
  assert.equal(result.status, 400);
});
test("06 a representative cannot correct someone else's visit", async () => {
  const visit = { accountName: "Clinic", objective: "visit", productsDiscussed: ["Drug"], occurredAt: new Date() };
  const theirs = await must(m("compliance.visits.create", visit, B.rep));
  const result = await m("compliance.visits.create", { ...visit, supersedesId: theirs.id, reasonForChange: "changing someone else's" }, A.rep);
  assert.notEqual(result.status, 200);
});

test("07 SQL injection in sign-in and search changes nothing", async () => {
  assert.notEqual((await m("auth.localLogin", { email: "a@b.co", password: "' OR '1'='1", tenantSlug: A.slug })).status, 200);
  const found = await must(q("rep.hcpLookup", { query: "' OR 1=1 -- " }, A.rep));
  assert.equal(found.length, 0);
  const injected = await must(q("inventory.ledger.list", { productName: "x' UNION SELECT * FROM users -- " }, A.rep));
  assert.equal(injected.length, 0);
});

const signInWithCookie = async (email, password) => {
  const response = await fetch(`${BASE}/api/trpc/auth.localLogin`, {
    method: "POST", headers: { "content-type": "application/json", origin: BASE, "x-forwarded-for": ip(), "x-forwarded-proto": "https" },
    body: JSON.stringify(superjson.serialize({ email, password, tenantSlug: A.slug })),
  });
  return { header: response.headers.get("set-cookie"), text: await response.text() };
};
test("04 the browser session is a protected cookie and the token never reaches page scripts", async () => {
  const first = await signInWithCookie("manager@example.com", PW);
  for (const flag of [/HttpOnly/, /Secure/, /SameSite=Strict/, /Max-Age=28800/]) assert.match(first.header, flag);
  assert.doesNotMatch(first.text, /eyJ/);
  const response = await fetch(`${BASE}/api/trpc/directory.list`, { headers: { cookie: first.header.split(";")[0], "x-forwarded-for": ip() } });
  assert.equal(response.status, 200);
});

test("10 a form on another site cannot use the session cookie", async () => {
  const cookie = (await signInWithCookie("manager@example.com", PW)).header.split(";")[0];
  const post = origin => {
    const form = new FormData();
    form.set("0", JSON.stringify({ json: null }));
    return fetch(`${BASE}/api/trpc/auth.logout`, { method: "POST", headers: { cookie, origin, "x-forwarded-for": ip() }, body: form });
  };
  assert.equal((await post("https://evil.example")).status, 403);
  assert.equal((await post("null")).status, 403);
  assert.equal((await fetch(`${BASE}/api/trpc/directory.list`, { headers: { cookie, "x-forwarded-for": ip() } })).status, 200);
});

test("11 an HTML file that claims to be a PNG is refused", async () => {
  const fake = Buffer.from("<html><script>alert(1)</script></html>").toString("base64");
  const result = await m("hr.expenses.submit", {
    category: "meals", amount: 10, currency: "EGP", expenseDate: "2026-12-01", receiptDataUrl: `data:image/png;base64,${fake}`,
  }, A.rep);
  assert.equal(result.status, 400, `the content was not checked; the request reached storage: ${result.error}`);
});
test("11 uploaded files open only for the people who may see the record", async () => {
  const open = (url, token) => fetch(BASE + url, { headers: { "x-forwarded-for": ip(), ...(token && { authorization: `Bearer ${token}` }) } });
  const picture = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), randomBytes(2000)]);
  const { receiptUrl } = await must(m("hr.expenses.submit", {
    category: "meals", amount: 10, expenseDate: "2026-12-01", receiptDataUrl: `data:image/png;base64,${picture.toString("base64")}`,
  }, A.rep));
  const mine = await open(receiptUrl, A.rep);
  assert.equal(mine.status, 200);
  assert.equal(mine.headers.get("content-type"), "image/png");
  assert.match(mine.headers.get("cache-control"), /no-store/);
  assert.deepEqual(Buffer.from(await mine.arrayBuffer()), picture);
  assert.equal((await open(receiptUrl, A.manager)).status, 200);
  assert.equal((await open(receiptUrl)).status, 401);
  assert.equal((await open(receiptUrl, B.admin)).status, 403);
  assert.equal((await open(receiptUrl, A.exec)).status, 403, "a colleague opened someone else's receipt");

  const details = { title: "Policy", retentionDate: new Date("2035-01-01") };
  const document = (fileName, content) => m("documents.register", {
    ...details, documentNumber: `D-${randomUUID()}`, fileName, fileBase64: Buffer.from(content).toString("base64"),
  }, A.hr);
  await must(document("policy.pdf", "%PDF-1.4 text"));
  await must(document("policy.docx", "PK\x03\x04 text"));
  for (const [name, content] of [["page.html", "<script>alert(1)</script>"], ["policy.pdf", "<script>alert(1)</script>"], ["constructor", "x"]])
    assert.equal((await document(name, content)).status, 400, `${name} was accepted`);
  const files = Object.fromEntries((await must(q("documents.list", undefined, A.hr))).map(row => [row.fileName, row.fileUrl]));
  assert.equal((await open(files["policy.pdf"], A.exec)).status, 200);
  assert.match((await open(files["policy.docx"], A.hr)).headers.get("content-disposition"), /^attachment/);
  assert.equal((await open(files["policy.pdf"], A.rep)).status, 403, "a representative opened a company document");

  const tenant = receiptUrl.split("/")[2];
  for (const [path, status] of [
    [`/manus-storage/${tenant}/clm/missing.pdf`, 404],
    [`/manus-storage/${tenant}/clm/`, 404],
    [`/manus-storage/${tenant}/clm/..%2f..%2f..%2f..%2fetc%2fpasswd`, 403],
    [`/manus-storage/${tenant}/other/file.pdf`, 403],
    [`/manus-storage/tenants/${tenant}/ai-dictation/note.webm`, 403],
  ]) assert.equal((await open(path, A.admin)).status, status, path);
});

test("13 no other site is allowed by CORS", async () => {
  const response = await fetch(`${BASE}/api/trpc/auth.me`, { headers: { origin: "https://evil.example", "x-forwarded-for": ip() } });
  assert.equal(response.headers.get("access-control-allow-origin"), null);
  assert.equal(response.headers.get("access-control-allow-credentials"), null);
});
test("14 pages and API responses carry the security headers", async () => {
  for (const url of ["/", "/api/trpc/auth.me"]) {
    const { headers } = await fetch(BASE + url, { headers: { "x-forwarded-for": ip() } });
    assert.match(headers.get("content-security-policy"), /script-src 'self'(;|$)/);
    assert.match(headers.get("strict-transport-security"), /max-age=31536000/);
    assert.equal(headers.get("x-frame-options"), "DENY");
    assert.equal(headers.get("x-content-type-options"), "nosniff");
    assert.ok(headers.get("referrer-policy"));
    assert.equal(headers.get("x-powered-by"), null);
  }
});
test("19 sensitive files are not served", async () => {
  for (const file of ["/.env", "/.git/config", "/.git/HEAD", "/package.json", "/backups/", "/../.env", "/%2e%2e/.env", "/assets/index.js.map"]) {
    const response = await fetch(BASE + file);
    assert.match(await response.text(), /<title>PharmaFlow/, `${file} returned something other than the app page`);
  }
});
test("16 development tools are not published", async () => {
  const debug = await (await fetch(`${BASE}/__manus__/debug-collector.js`)).text();
  assert.doesNotMatch(debug, /networkRequests/, "the debug collector is published in production");
  assert.doesNotMatch(await (await fetch(BASE)).text(), /id="manus-runtime"/, "the development runtime is in the production page");
});

test("15 password guessing from one address stops", async () => {
  const from = "203.0.113.77";
  let allowed = 0;
  for (let i = 0; i < 40; i++) {
    const result = await m("auth.localLogin", { email: "exec@example.com", password: `guess-${i}`, tenantSlug: A.slug }, undefined, { ip: from });
    if (result.status !== 429) allowed++;
  }
  assert.ok(allowed <= 10, `${allowed} of 40 guesses were checked`);
});
test("15 a batch of guesses in one request does not pass the limit", async () => {
  const count = 200;
  const body = Object.fromEntries(Array.from({ length: count }, (_, i) =>
    [i, superjson.serialize({ email: "exec@example.com", password: i === count - 1 ? PW : `guess-${i}`, tenantSlug: A.slug })]));
  const response = await fetch(`${BASE}/api/trpc/${Array(count).fill("auth.localLogin").join(",")}?batch=1`, {
    method: "POST", headers: { "content-type": "application/json", "x-forwarded-for": "203.0.113.78" }, body: JSON.stringify(body),
  });
  const results = await response.json();
  const checked = Array.isArray(results) ? results.filter(r => r.result || r.error?.json?.data?.code === "UNAUTHORIZED").length : 0;
  assert.ok(checked <= 10, `one HTTP request checked ${checked} passwords, used ${300 - Number(response.headers.get("ratelimit-remaining"))} of the limit, and found the right one: ${Boolean(results.at?.(-1)?.result)}`);
});
test("15 guessing one account from many addresses stops", async () => {
  let allowed = 0;
  for (let i = 0; i < 30; i++)
    if ((await m("auth.localLogin", { email: "hr@example.com", password: `guess-${i}`, tenantSlug: A.slug })).status !== 429) allowed++;
  assert.ok(allowed <= 15, `${allowed} of 30 guesses on one account were checked`);
});

test("15 one office address does not share a limit, and only real sessions get their own", async () => {
  const ask = token => fetch(`${BASE}/api/trpc/auth.me`, { headers: { "x-forwarded-for": "203.0.113.90", ...(token && { authorization: `Bearer ${token}` }) } });
  const status = [];
  for (let i = 0; i < 301; i++) status.push((await ask(i % 2 ? `invented-${i}` : undefined)).status);
  assert.deepEqual([status[299], status[300]], [200, 429]);
  assert.equal((await ask(A.rep)).status, 200);
  assert.equal((await ask(`${A.rep.slice(0, -4)}AAAA`)).status, 429);
  const left = async token => Number((await ask(token)).headers.get("ratelimit-remaining"));
  const manager = await left(A.manager);
  await left(A.rep);
  assert.equal(await left(A.manager), manager - 1);
});

test("16 a database error does not show SQL", async () => {
  const site = { name: "Dup", code: `D${run}` };
  await must(m("inventory.sites.create", site, A.admin));
  const result = await m("inventory.sites.create", site, A.admin);
  assert.doesNotMatch(result.text, /insert into|select .* from|params:/i, result.error?.slice(0, 200));
});
test("16 broken JSON does not return a stack trace", async () => {
  const response = await fetch(`${BASE}/api/trpc/auth.localLogin`, { method: "POST", headers: { "content-type": "application/json" }, body: "{bad" });
  assert.doesNotMatch(await response.text(), /at .*\(.*:\d+:\d+\)|node_modules/);
});

test("18 the server refuses to start without its settings", async () => {
  const child = spawn("node", ["dist/index.js"], { env: { PATH: process.env.PATH, NODE_ENV: "production", PORT: "4099" }, stdio: "ignore" });
  const exited = await Promise.race([new Promise(done => child.on("exit", done)), new Promise(done => setTimeout(() => done("running"), 5000))]);
  child.kill();
  assert.notEqual(exited, "running", "it started without JWT_SECRET and DATABASE_URL");
});

test("23 prices and tax come from the server", async () => {
  const created = await must(order(A.rep, { unitPrice: 0.01, taxRate: 0, netAmount: 0 }));
  assert.equal(created.total, "1140.00");
});
test("23 negative quantities and discounts above 100% are refused", async () => {
  assert.equal((await order(A.rep, { quantity: -5 })).status, 400);
  assert.equal((await order(A.rep, { discountPercent: 150 })).status, 400);
});
test("23 a representative cannot give more than 10%", async () => {
  const result = await order(A.rep, { discountPercent: 100 });
  assert.notEqual(result.status, 200, `accepted with total ${result.data?.total}`);
  assert.notEqual((await order(A.rep, { discountPercent: 10.01 })).status, 200);
  assert.equal((await order(A.rep, { discountPercent: 10 })).status, 200);
  assert.equal((await order(A.manager, { discountPercent: 50 })).status, 200);
});
test("23 a repeated payment request is saved once", async () => {
  const sold = await invoice(A.rep);
  const payment = { requestId: randomUUID(), invoiceId: sold.id, amount: 100, method: "cash", reference: "R-1" };
  await Promise.all([m("sales.payments.record", payment, A.rep), m("sales.payments.record", payment, A.rep)]);
  const { payments } = await must(q("sales.invoices.get", { id: sold.id }, A.rep));
  assert.equal(payments.length, 1, `${payments.length} payments were saved`);
  assert.equal((await m("sales.payments.record", { ...payment, amount: 200 }, A.rep)).status, 409);
});
test("23 simultaneous payments cannot exceed the invoice", async () => {
  const sold = await invoice(A.rep);
  const results = await Promise.all(Array.from({ length: 5 }, () => m("sales.payments.record", { requestId: randomUUID(), invoiceId: sold.id, amount: 1140, method: "cash" }, A.rep)));
  assert.equal(results.filter(r => r.status === 200).length, 1);
});

test("24 a refused sign-in is audited", async () => {
  await m("auth.localLogin", { email: "rep@example.com", password: "wrong-password", tenantSlug: A.slug });
  const events = await must(q("compliance.audit.list", { limit: 500 }, A.admin));
  assert.ok(events.some(event => /login|auth/i.test(event.eventType)), "no sign-in event of any kind is recorded");
});
test("24 the audit log holds no passwords", async () => {
  const result = await q("compliance.audit.list", { limit: 500 }, A.admin);
  assert.doesNotMatch(result.text, new RegExp(`scrypt\\$|${PW}`));
});

test("25 managers cannot approve their own expenses", async () => {
  const { id } = await must(m("hr.expenses.submit", { category: "travel", amount: 5000, currency: "EGP", expenseDate: "2026-12-01" }, A.manager));
  const approved = await m("hr.expenses.review", { id, status: "approved" }, A.manager);
  const paid = await m("hr.expenses.reimburse", { id }, A.manager);
  assert.notEqual(approved.status, 200, `approved his own expense, and reimbursing it returned ${paid.status}`);
});
test("25 HR cannot take over an executive's account", async () => {
  const reset = await m("directory.resetPassword", { userId: A.ids.exec, password: `${PW}-taken` }, A.hr);
  const token = reset.status === 200 ? await login("exec@example.com", `${PW}-taken`, A.slug) : undefined;
  assert.equal(token, undefined, "HR reset an executive's password and signed in as them");
});

test("03 a reset link works once, only for a confirmed email, and ends older sessions", async () => {
  const email = `forgetful-${run}@example.com`;
  await must(m("directory.create", { name: "Forgetful", email, role: "rep", password: PW }, A.admin));
  const session = await login(email, PW, A.slug);
  const request = () => must(m("auth.requestPasswordReset", { email, tenantSlug: A.slug }));
  const nobody = await m("auth.requestPasswordReset", { email: "nobody@example.com", tenantSlug: A.slug });
  const unconfirmed = await m("auth.requestPasswordReset", { email, tenantSlug: A.slug });
  assert.equal(nobody.text, unconfirmed.text);
  await new Promise(done => setTimeout(done, 500));
  assert.equal(mailbox.count(), 0, "a reset link went to an address nobody confirmed");

  await must(m("auth.requestEmailVerification", undefined, session));
  const confirmation = await mailbox.linkToken(0);
  assert.equal((await m("auth.verifyEmail", { token: confirmation }, A.hr)).status, 400, "someone else confirmed the email");
  assert.equal((await m("auth.resetPassword", { token: confirmation, newPassword: `${PW}-x` })).status, 400);
  await must(m("auth.verifyEmail", { token: confirmation }, session));
  assert.equal((await m("auth.verifyEmail", { token: confirmation }, session)).status, 400);

  await request();
  const replaced = await mailbox.linkToken(1);
  await request();
  const token = await mailbox.linkToken(2);
  const reset = value => m("auth.resetPassword", { token: value, newPassword: `${PW}-reset` });
  assert.equal((await reset(replaced)).status, 400, "an older link still worked");
  const [[stored]] = await database.execute("SELECT COUNT(*) AS found FROM accountTokens WHERE tokenHash = ?", [token]);
  assert.equal(stored.found, 0, "the token is stored in plain text");
  const results = await Promise.all([reset(token), reset(token)]);
  assert.deepEqual(results.map(result => result.status).sort(), [200, 400]);
  assert.equal((await q("sales.orders.list", undefined, session)).status, 401);
  await login(email, `${PW}-reset`, A.slug);
});
test("03 an expired link is refused", async () => {
  const token = randomBytes(32).toString("base64url");
  const [[user]] = await database.execute("SELECT id, email FROM users WHERE email = ?", [rootEmail]);
  await database.execute(
    "INSERT INTO accountTokens (id, userId, purpose, email, tokenHash, expiresAt) VALUES (?, ?, 'password_reset', ?, ?, NOW() - INTERVAL 1 MINUTE)",
    [randomUUID(), user.id, user.email, createHash("sha256").update(token).digest("hex")]
  );
  assert.equal((await m("auth.resetPassword", { token, newPassword: `${PW}-late` })).status, 400);
});
test("incentives: a representative sees only their own, and other companies see nothing", async () => {
  const goalId = randomUUID();
  const terms = extra => ({
    name: "Monthly", credit: "seller", goalCap: 150, repUserIds: null,
    goals: [{ id: goalId, measure: "net_sales", productId: null, target: 1000, weight: 100, minimum: 0 }],
    rule: { method: "levels", bonus: 500, levels: [{ from: 80, percent: 100 }] }, ...extra,
  });
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1)).toISOString().slice(0, 10);
  const create = (who, extra) => m("incentives.plans.create", { id: randomUUID(), period: "month", firstPeriod: month, terms: terms(extra) }, who);
  const { id: planId } = await must(create(A.admin));
  const key = { planId, period: month };
  assert.equal((await create(B.admin, { repUserIds: [A.ids.rep] })).status, 400);
  assert.equal((await create(B.admin, { goals: [{ ...terms().goals[0], productId: A.product }] })).status, 400);

  for (const who of [A.rep, A.hr]) {
    assert.equal((await q("incentives.plans.list", undefined, who)).status, 403);
    assert.equal((await q("incentives.results.period", key, who)).status, 403);
  }
  for (const who of [A.rep, A.hr, A.exec]) {
    assert.equal((await create(who)).status, 403);
    assert.equal((await m("incentives.results.approve", { ...key, total: 0 }, who)).status, 403);
    assert.equal((await m("incentives.results.setTargets", { ...key, repUserId: A.ids.rep, targets: [{ goalId, target: 1 }] }, who)).status, 403);
  }
  assert.deepEqual((await must(q("incentives.plans.list", undefined, B.admin))), []);
  assert.equal((await q("incentives.results.period", key, B.admin)).status, 404);
  assert.equal((await m("incentives.plans.update", { id: planId, terms: terms() }, B.admin)).status, 404);
  assert.equal((await m("incentives.plans.stop", { id: planId, lastPeriod: month }, B.admin)).status, 404);
  assert.equal((await m("incentives.results.approve", { ...key, total: 0 }, B.admin)).status, 404);
  assert.equal((await m("incentives.results.setTargets", { ...key, repUserId: B.ids.rep, targets: [{ goalId, target: 1 }] }, A.admin)).status, 400);
  assert.equal((await m("incentives.results.cancelApproval", { ...key, reason: "not mine" }, A.manager)).status, 403);

  const total = (await must(q("incentives.results.period", key, A.manager))).rows.reduce((sum, row) => sum + row.details.amount, 0);
  const approvals = await Promise.all([1, 2].map(() => m("incentives.results.approve", { ...key, total }, A.manager)));
  assert.deepEqual(approvals.map(result => result.status).sort(), [200, 400], "a period was approved twice");
});
test("salaries: only administrators and HR see them, and only inside their company", async () => {
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const salary = (userId, basic = 10_000) => ({
    userId, startDate: "2020-01-01", lastDay: null, nationalId: null, insuranceNumber: null, bankAccount: null, opening: null,
    fromMonth: month, terms: { basic, allowances: [], insurance: "standard", insuredWage: 10_000, tax: "standard" },
  });
  const entries = { dayOvertime: 0, nightOvertime: 0, absentDays: 0, penaltyDays: 0, loan: 0, additions: [], deductions: [] };
  await must(m("payroll.saveEmployee", salary(A.ids.rep), A.hr));
  await must(m("payroll.saveEmployee", salary(A.ids.hr), A.admin));
  assert.equal((await m("payroll.saveEmployee", salary(A.ids.hr, 90_000), A.hr)).status, 403, "HR raised their own salary");
  assert.equal((await m("payroll.adjust", { userId: A.ids.hr, month, entries }, A.hr)).status, 403);
  assert.equal((await m("payroll.saveEmployee", salary(A.ids.rep), B.admin)).status, 404);
  assert.equal((await m("payroll.adjust", { userId: A.ids.rep, month, entries }, B.admin)).status, 404);

  for (const who of [A.rep, A.manager, A.exec]) {
    assert.equal((await q("payroll.month", { month }, who)).status, 403);
    assert.equal((await q("payroll.employees", undefined, who)).status, 403);
    assert.equal((await m("payroll.saveEmployee", salary(A.ids.rep), who)).status, 403);
    assert.equal((await m("payroll.export", { month, arabic: false }, who)).status, 403);
  }
  const { rows } = await must(q("payroll.month", { month }, A.hr));
  const net = Math.round(rows.reduce((sum, row) => sum + row.details.net, 0) * 100) / 100;
  assert.equal((await m("payroll.approve", { month, net }, A.hr)).status, 403, "HR approved the salaries they prepared");
  const approvals = await Promise.all([1, 2].map(() => m("payroll.approve", { month, net }, A.admin)));
  assert.deepEqual(approvals.map(result => result.status).sort(), [200, 400], "a month was approved twice");

  // The month reaches the books once, as a balanced total without names.
  const salaryEntries = async who => {
    await must(q("accounting.overview", undefined, who));
    const [lines] = await database.execute(
      "SELECT e.sourceType, e.description, a.systemKey, l.debit - l.credit AS amount FROM journalEntries e JOIN journalLines l ON l.entryId = e.id JOIN ledgerAccounts a ON a.id = l.accountId WHERE e.sourceType LIKE 'payroll%' AND e.tenantId = (SELECT tenantId FROM users WHERE id = ?)",
      [who === A.admin ? A.ids.rep : B.ids.rep]);
    return lines;
  };
  await Promise.all([1, 2].map(() => q("accounting.overview", undefined, A.admin)));
  const posted = await salaryEntries(A.admin);
  const inBooks = name => Number(posted.filter(line => line.systemKey === name).map(line => line.amount));
  assert.equal(inBooks("salariesOwed"), -net);
  assert.equal(Math.round(posted.reduce((sum, line) => sum + Number(line.amount) * 100, 0)), 0);
  assert.deepEqual([...new Set(posted.map(line => line.description))], [`Salaries · ${month.slice(0, 7)}`]);
  assert.deepEqual(await salaryEntries(B.admin), []);

  const [slip] = await must(q("payroll.mine", undefined, A.rep));
  await must(q("payroll.slip", { id: slip.id }, A.rep));
  for (const who of [A.manager, A.exec, B.admin])
    assert.equal((await q("payroll.slip", { id: slip.id }, who)).status, 404);
  assert.deepEqual((await must(q("payroll.month", { month }, B.admin))).rows, []);
  assert.equal((await m("payroll.cancel", { month, reason: "not mine" }, B.admin)).status, 400);
  const log = JSON.stringify(await must(q("compliance.audit.list", { entityType: "payroll" }, A.exec)));
  assert.ok(log.includes("payroll.approved") && !log.includes("10000"), "the audit log shows a salary");

  await must(m("payroll.cancel", { month, reason: "correction" }, A.admin));
  const undone = await salaryEntries(A.admin);
  assert.ok(undone.some(line => line.sourceType === "payroll_cancelled"));
  for (const key of new Set(undone.map(line => line.systemKey)))
    assert.equal(Math.round(undone.filter(line => line.systemKey === key).reduce((sum, line) => sum + Number(line.amount) * 100, 0)), 0, key);
});
test("distributor sales: other companies' files, names and customers stay out of reach", async () => {
  const now = new Date();
  const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0, 10);
  const distributorId = (await must(m("crm.accounts.create", { accountType: "distributor", name: "Distributor" }, A.admin))).id;
  const row = { product: { code: null, name: "Unknown drug" }, customer: { code: null, name: "Unknown" }, area: null, quantity: 5, freeQuantity: 0, value: null };
  const file = extra => ({ id: randomUUID(), distributorId, month, fileName: "a.xlsx", replace: false, rows: [row], ...extra });
  for (const who of [A.rep, A.hr, A.exec])
    assert.equal((await m("distributorSales.files.upload", file(), who)).status, 403);
  assert.equal((await m("distributorSales.files.upload", file(), B.admin)).status, 404);
  assert.equal((await m("distributorSales.files.upload", file({ distributorId: A.account }), A.admin)).status, 404);
  const uploads = await Promise.all([1, 2].map(() => m("distributorSales.files.upload", file(), A.manager)));
  assert.deepEqual(uploads.map(result => result.status).sort(), [200, 409], "a month has two files of one distributor");
  const { id } = uploads.find(result => result.status === 200).data;
  assert.equal((await m("distributorSales.files.upload", file({ id }), B.admin)).status, 404);
  assert.equal((await m("distributorSales.files.cancel", { id, reason: "not mine" }, B.admin)).status, 404);

  const [name] = (await must(q("distributorSales.names.list", { kind: "customer", linked: false }, A.admin))).rows;
  assert.equal((await m("distributorSales.names.link", { id: name.id, targetId: B.account }, A.admin)).status, 404);
  assert.equal((await m("distributorSales.names.link", { id: name.id, targetId: B.account }, B.admin)).status, 404);
  assert.deepEqual(await must(q("distributorSales.files.list", undefined, B.admin)), []);
  assert.equal((await must(q("distributorSales.compare", { month, distributorId }, B.admin))).hasFiles, false);
  assert.equal((await must(q("distributorSales.compare", { month, distributorId: null }, A.rep))).totals.units, 0, "a representative saw sales outside their territory");
  assert.equal((await q("distributorSales.compare", { month, distributorId: null }, A.hr)).status, 403);
});
test("21 the signing key can change without signing anyone out", async () => {
  const next = randomBytes(32).toString("hex");
  await startServer(PORT + 1, { JWT_SECRET: next, JWT_SECRET_PREVIOUS: SECRET });
  await startServer(PORT + 2, { JWT_SECRET: next });
  const status = async (port, token) => (await q("sales.orders.list", undefined, token, { base: `http://127.0.0.1:${port}` })).status;
  assert.equal(await status(PORT + 1, A.rep), 200);
  assert.equal(await status(PORT + 2, A.rep), 401, "a leaked key still worked after it was dropped");
});
test("24 simultaneous events keep the audit chain in one line, and each hash can be recalculated", async () => {
  await Promise.all(Array.from({ length: 20 }, (_, i) =>
    must(m("crm.accounts.create", { accountType: "pharmacy", name: `Chain ${i}` }, A.admin))));
  const [events] = await database.execute(
    "SELECT e.previousHash, e.eventHash FROM auditEvents e JOIN tenants t ON t.id = e.tenantId WHERE t.slug = ?", [A.slug]);
  const next = new Map(events.map(event => [event.previousHash, event.eventHash]));
  assert.equal(next.size, events.length, "two events follow the same event");
  let steps = 0;
  for (let hash = next.get(null); hash; hash = next.get(hash)) steps++;
  assert.equal(steps, events.length, "the chain is broken");
  const [[event]] = await database.execute(
    "SELECT * FROM auditEvents WHERE eventType = 'employee.password_changed' ORDER BY createdAt DESC LIMIT 1");
  const { tenantId, actorUserId, entityType, entityId, eventType, operation, oldValue, newValue, reason, createdAt, previousHash } = event;
  const text = JSON.stringify({ tenantId, actorUserId, entityType, entityId, eventType, operation, oldValue, newValue, reason, createdAt: createdAt.toISOString(), previousHash });
  assert.equal(createHash("sha256").update(text).digest("hex"), event.eventHash);
});

/** What an authenticator app does (RFC 6238). `ahead` moves to the next 30 seconds, because a code works once. */
function appCode(secret, ahead = 0) {
  const bits = [...secret].map(letter => "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567".indexOf(letter).toString(2).padStart(5, "0")).join("");
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30_000) + ahead));
  const hash = createHmac("sha1", Buffer.from(bits.match(/.{8}/g).map(byte => parseInt(byte, 2)))).update(counter).digest();
  return String((hash.readUInt32BE(hash[19] & 15) & 0x7fffffff) % 1_000_000).padStart(6, "0");
}
async function employee(name, role = "rep", who = A) {
  const email = `${name}@example.com`;
  const { id } = await must(m("directory.create", { name, email, role, password: PW }, who.admin));
  const password = () => must(m("auth.localLogin", { email, password: PW, tenantSlug: who.slug, returnToken: true }));
  return { id, email, password, token: (await password()).token };
}
async function twoStep(person) {
  const { secret } = await must(m("auth.twoStep.start", { password: PW }, person.token));
  const done = await must(m("auth.twoStep.confirm", { code: appCode(secret, -1), returnToken: true }, person.token));
  return { secret, ...done };
}

test("28 a password alone does not open an account with two-step sign-in", async () => {
  const person = await employee("two-step");
  assert.equal((await m("auth.twoStep.start", { password: "wrong-password-1" }, person.token)).status, 400);
  const { secret, token, recoveryCodes } = await twoStep(person);
  assert.equal((await q("sales.orders.list", undefined, person.token)).status, 401, "a session from before still worked");
  assert.equal((await q("sales.orders.list", undefined, token)).status, 200);
  const [[stored]] = await database.execute("SELECT * FROM userTwoStep WHERE userId = ?", [person.id]);
  assert.ok(!JSON.stringify(stored).includes(secret), "the secret is stored in plain text");
  assert.ok(!JSON.stringify(stored).includes(recoveryCodes[0]), "a recovery code is stored in plain text");
  assert.equal((await q("auth.twoStep.status", undefined, token)).text.includes(secret), false);

  const first = await person.password();
  assert.equal(first.token, null);
  assert.equal(first.user, null);
  assert.equal((await q("sales.orders.list", undefined, first.secondStep)).status, 401, "the half-finished sign-in opened data");
  const finish = (code, secondStep = first.secondStep) => m("auth.finishLogin", { secondStep, code, returnToken: true });
  assert.equal((await finish("000000")).status, 400);
  assert.equal((await finish(appCode(secret, -1))).status, 400, "the code from the setup worked again");
  assert.notEqual((await finish(appCode(secret, 1), token)).status, 200, "a session token passed as the first step");
  const code = appCode(secret, 0);
  const both = await Promise.all([finish(code), finish(code)]);
  assert.deepEqual(both.map(result => result.status).sort(), [200, 400], "one code signed in twice");
  const recovery = await Promise.all([finish(recoveryCodes[0]), finish(recoveryCodes[0])]);
  assert.deepEqual(recovery.map(result => result.status).sort(), [200, 400], "one recovery code signed in twice");
});
test("28 codes cannot be guessed from many addresses", async () => {
  const person = await employee("guessed");
  await twoStep(person);
  const { secondStep } = await person.password();
  const answers = [];
  for (let i = 0; i < 12; i++) answers.push((await m("auth.finishLogin", { secondStep, code: "000000" })).status);
  assert.equal(answers.at(-1), 429);
});
test("28 the company's rule closes everything until two-step sign-in is set up", async () => {
  const C = {};
  await company(C, "gamma");
  assert.equal((await m("company.setTwoStepPolicy", { twoStepPolicy: "everyone" }, C.manager)).status, 403);
  await must(m("company.setTwoStepPolicy", { twoStepPolicy: "managers" }, C.admin));
  assert.equal((await q("crm.accounts.list", undefined, C.rep)).status, 200);
  for (const who of [C.admin, C.manager, C.hr, C.exec])
    assert.equal((await q("crm.accounts.list", undefined, who)).status, 401, "a role under the rule still had access");
  await must(m("company.setTwoStepPolicy", { twoStepPolicy: "everyone" }, (await twoStep({ token: C.admin })).token));
  assert.equal((await q("crm.accounts.list", undefined, C.rep)).status, 401);
  assert.equal((await q("crm.accounts.list", undefined, (await twoStep({ token: C.rep })).token)).status, 200);
});
test("28 only those in charge may turn off someone's two-step sign-in", async () => {
  const person = await employee("lost-phone");
  await twoStep(person);
  const reset = (userId, who) => m("directory.resetTwoStep", { userId }, who);
  for (const who of [A.rep, A.manager, A.exec]) assert.equal((await reset(person.id, who)).status, 403);
  assert.notEqual((await reset(person.id, B.admin)).status, 200, "another company turned it off");
  const boss = await employee("second-admin", "admin");
  await twoStep(boss);
  assert.equal((await reset(boss.id, A.hr)).status, 403, "HR opened an administrator's account");
  await must(reset(person.id, A.hr));
  assert.ok((await person.password()).token);
  const [[tenant]] = await database.execute("SELECT id FROM tenants WHERE slug = ?", [A.slug]);
  const operator = who => m("platform.resetAdminTwoStep", { tenantId: tenant.id, email: boss.email }, who);
  assert.equal((await operator(A.admin)).status, 403);
  await must(operator(root));
  assert.ok((await boss.password()).token);
});

const contact = async (who, name, extra = {}) => {
  const accountId = (await must(m("crm.accounts.create", { accountType: "hcp", name: `Dr ${name}` }, who.admin))).id;
  const email = `${name}@patients.example`;
  const { id } = await must(m("crm.contacts.create", { accountId, firstName: name, lastName: "Person", email, ...extra }, who.admin));
  return { id, accountId, email };
};
const consent = (contactId, decision, occurredAt = new Date(), who = A.rep) =>
  m("marketing.consent.record", { contactId, channels: ["email"], decision, source: "in_person", occurredAt }, who);
const day = 86_400_000;

test("29 marketing messages go only to people who agreed, and the link stops them", async () => {
  const yes = await contact(A, "yes"), no = await contact(A, "no"), later = await contact(A, "later"), silent = await contact(A, "silent");
  const campaign = async () => {
    const { id } = await must(m("marketing.campaigns.create", { name: "News", channel: "email", subject: "News", messageBody: "Hello" }, A.manager));
    await must(m("marketing.campaigns.review", { id, status: "approved" }, A.manager));
    return id;
  };
  const first = await campaign();
  const queue = id => m("marketing.campaigns.queue", { id }, A.manager);
  const send = async id => {
    campaignMessages.length = 0;
    const result = await must(m("marketing.campaigns.dispatch", { id }, A.manager));
    return { ...result, to: campaignMessages.map(message => message.recipient).sort() };
  };
  assert.equal((await queue(first)).status, 412, "a campaign without a named sender was queued");
  assert.equal((await m("privacy.settings.save", { senderName: "X", contactAddress: "x", officerName: "", licenceNumber: "" }, A.manager)).status, 403);
  await must(m("privacy.settings.save", { senderName: "Alpha Pharma", contactAddress: "privacy@alpha.example", officerName: "", licenceNumber: "" }, A.admin));
  assert.equal((await queue(first)).status, 412, "nobody agreed, but messages were queued");

  for (const person of [yes, no, later]) await must(consent(person.id, "granted", new Date(Date.now() - 3 * day)));
  await must(consent(no.id, "withdrawn", new Date(Date.now() - day)));
  // An older paper form typed in afterwards does not undo the refusal.
  await must(consent(no.id, "granted", new Date(Date.now() - 2 * day)));
  assert.equal((await consent(yes.id, "granted", new Date(Date.now() + day))).status, 400);
  assert.notEqual((await consent(yes.id, "withdrawn", new Date(), B.rep)).status, 200, "another company changed a decision");
  assert.equal((await must(queue(first))).queued, 2);
  // Changing their mind between queueing and sending counts.
  await must(consent(later.id, "withdrawn"));
  const sent = await send(first);
  assert.deepEqual(sent.to, [yes.email]);
  assert.equal(sent.skipped, 1);

  const { messageBody, headers } = campaignMessages[0];
  assert.match(messageBody, /Alpha Pharma/);
  assert.match(messageBody, /privacy@alpha\.example/);
  const token = messageBody.match(/\/unsubscribe\/([\w-]{32})/)[1];
  const [[stored]] = await database.execute("SELECT COUNT(*) AS found FROM campaignDeliveries WHERE optOutTokenHash = ?", [token]);
  assert.equal(stored.found, 0, "the link is stored in plain text");
  const view = await q("privacy.optOut.view", { token });
  assert.equal(view.data.stopped, false);
  assert.ok(!view.text.includes(yes.email), "the public page shows who got the message");
  assert.equal((await q("privacy.optOut.view", { token: "x".repeat(32) })).status, 404);
  const oneClick = headers["List-Unsubscribe"].slice(1, -1);
  assert.equal((await fetch(oneClick)).ok && (await q("privacy.optOut.view", { token })).data.stopped, false, "opening the link was enough");
  assert.equal((await fetch(oneClick, { method: "POST", body: "List-Unsubscribe=One-Click" })).status, 200);
  assert.equal((await q("privacy.optOut.view", { token })).data.stopped, true);
  assert.equal((await queue(await campaign())).status, 412, "a stopped address was queued again");
  assert.ok(silent.id);
});
test("29 recorded decisions cannot be changed or deleted, even in the database", async () => {
  await assert.rejects(database.execute("UPDATE messageConsents SET decision = 'granted'"));
  await assert.rejects(database.execute("DELETE FROM messageConsents"));
});
test("30 a person's data can be copied and erased by their own company's administrator only", async () => {
  const person = await contact(A, "erase-me", { phone: "01001234567" });
  await must(consent(person.id, "granted"));
  const target = { kind: "contact", id: person.id };
  const copy = who => m("privacy.people.export", { ...target, language: "ar" }, who);
  for (const who of [A.rep, A.manager, A.hr]) assert.equal((await copy(who)).status, 403);
  assert.equal((await copy(B.admin)).status, 404);
  assert.ok((await must(copy(A.admin))).content.length > 1000);
  for (const proc of ["requests.list", "settings.get"]) assert.equal((await q(`privacy.${proc}`, undefined, A.rep)).status, 403);
  assert.equal((await q("privacy.breaches.list", undefined, A.manager)).status, 403);

  const request = (who, extra = {}) => m("privacy.requests.create", {
    requestType: "erasure", personName: "erase-me Person", person: target, receivedOn: "2026-01-04", ...extra }, who);
  assert.equal((await request(B.admin)).status, 404, "another company's person was linked");
  const { id, dueOn } = await must(request(A.manager));
  assert.equal(dueOn, "2026-01-12", "six working days, without Friday and Saturday");
  const erase = who => m("privacy.requests.erase", { id }, who);
  assert.equal((await erase(A.manager)).status, 403);
  assert.equal((await erase(B.admin)).status, 404);
  await must(erase(A.admin));
  assert.equal((await erase(A.admin)).status, 409);
  const [[left]] = await database.execute("SELECT * FROM contacts WHERE id = ?", [person.id]);
  assert.doesNotMatch(JSON.stringify(left), /erase-me|01001234567/);
  const [trail] = await database.execute("SELECT oldValue, newValue, reason FROM auditEvents WHERE entityId IN (?, ?)", [person.id, id]);
  assert.doesNotMatch(JSON.stringify(trail), /erase-me@|01001234567/, "the audit trail kept what was erased");
  assert.ok(!(await q("crm.contacts.list", undefined, A.admin)).text.includes(person.id));
  assert.notEqual((await consent(person.id, "granted")).status, 200);
});
test("30 erasing a customer empties the notes about them too", async () => {
  const person = await contact(A, "indebted");
  await must(m("sales.credit.followUp", { accountId: person.accountId, channel: "call", note: "His brother pays on 01009998887", promisedDate: null, nextFollowUpOn: "2030-01-01" }, A.manager));
  const { id } = await must(m("privacy.requests.create", {
    requestType: "erasure", personName: "Dr indebted", person: { kind: "account", id: person.accountId }, receivedOn: "2026-01-04" }, A.admin));
  await must(m("privacy.requests.erase", { id }, A.admin));
  const [notes] = await database.execute("SELECT note FROM collectionFollowUps WHERE accountId = ?", [person.accountId]);
  assert.equal(notes.length, 1);
  const [trail] = await database.execute("SELECT oldValue, newValue, reason FROM auditEvents WHERE entityId = ?", [person.accountId]);
  assert.doesNotMatch(JSON.stringify([notes, trail]), /01009998887|indebted@/);
});
test("30 a customer's name in distributor files is copied and erased too", async () => {
  const person = await contact(A, "resold");
  const fileId = randomUUID(), customer = randomUUID(), product = randomUUID();
  const [[{ tenantId }]] = await database.execute("SELECT tenantId FROM accounts WHERE id = ?", [person.accountId]);
  const addName = (id, kind, name, accountId) => database.execute(
    "INSERT INTO distributorNames (id, tenantId, distributorId, kind, nameHash, code, name, accountId) VALUES (?, ?, ?, ?, ?, 'C-77', ?, ?)",
    [id, tenantId, A.account, kind, id, name, accountId]);
  await addName(customer, "customer", "Dr Resold Spelled Differently", person.accountId);
  await addName(product, "product", "Resold Tablets", null);
  await database.execute("INSERT INTO distributorFiles (id, tenantId, distributorId, month, fileName, currency, createdBy) VALUES (?, ?, ?, '2026-01-01', 'a.xlsx', 'EGP', (SELECT MIN(id) FROM users))", [fileId, tenantId, A.account]);
  await database.execute("INSERT INTO distributorSalesRows (tenantId, fileId, customerNameId, productNameId, quantity, freeQuantity) VALUES (?, ?, ?, ?, 12, 0)", [tenantId, fileId, customer, product]);
  const copy = await must(m("privacy.people.export", { kind: "account", id: person.accountId, language: "en" }, A.admin));
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Buffer.from(copy.content, "base64"));
  const cells = JSON.stringify(workbook.worksheets[0].getSheetValues());
  assert.match(cells, /Dr Resold Spelled Differently - C-77/);
  assert.match(cells, /Resold Tablets \(12\)/);
  const { id } = await must(m("privacy.requests.create", {
    requestType: "erasure", personName: "Dr resold", person: { kind: "account", id: person.accountId }, receivedOn: "2026-01-04" }, A.admin));
  await must(m("privacy.requests.erase", { id }, A.admin));
  const [[left]] = await database.execute("SELECT name, code, accountId FROM distributorNames WHERE id = ?", [customer]);
  assert.deepEqual({ ...left }, { name: "—", code: null, accountId: person.accountId });
});
test("31 locations disappear when the agreed time is over", async () => {
  const add = async ago => {
    const { id: consentId } = await must(m("rep.shift.consent", { policyVersion: "v1", retentionDays: 30 }, B.rep));
    const shift = await must(m("rep.shift.start", { consentId }, B.rep));
    const { id } = await must(m("rep.location", {
      clientMutationId: randomUUID(), shiftId: shift.id, latitude: "30.1", longitude: "31.2", nearPlannedStop: false, capturedAt: new Date(),
    }, B.rep));
    await database.execute("UPDATE repLocationEvents SET capturedAt = NOW() - INTERVAL ? DAY WHERE id = ?", [ago, id]);
    await must(m("rep.shift.stop", { shiftId: shift.id, endedAt: new Date() }, B.rep));
    return id;
  };
  const old = await add(31), recent = await add(29);
  // The cleanup runs when the server starts.
  await startServer(PORT + 3);
  const latitude = async id => (await database.execute("SELECT latitude FROM repLocationEvents WHERE id = ?", [id]))[0][0].latitude;
  for (let i = 0; i < 50 && (await latitude(old)) !== null; i++) await new Promise(done => setTimeout(done, 100));
  assert.equal(await latitude(old), null);
  assert.notEqual(await latitude(recent), null);
});

const allScopes = ["crm.read", "crm.write", "products.read", "products.write", "inventory.read", "orders.read", "orders.write", "invoices.read", "payments.write"];
const issueKey = async (admin, scopes = allScopes, extra = {}) =>
  must(m("integrations.apiKeys.issue", { label: "Shop", scopes, ...extra }, admin));
async function api(key, method, path, body) {
  const response = await fetch(`${BASE}/api/v1${path}`, {
    method,
    headers: { "content-type": "application/json", "x-forwarded-for": ip(), ...(key && { authorization: `Bearer ${key}` }) },
    body: typeof body === "string" ? body : body && JSON.stringify(body),
  });
  return { status: response.status, body: await response.json() };
}

test("30 a connected system works by the same rules as a person", async () => {
  const { id: keyId, apiKey, keyPrefix } = await issueKey(A.admin);
  assert.equal((await api(apiKey, "GET", "/company")).body.name, "alpha");

  const externalId = `C-${run}`;
  const added = await api(apiKey, "POST", "/customers", { name: "API Pharmacy", type: "pharmacy", externalId, phone: "0100", email: "a@example.com" });
  assert.equal(added.status, 201, JSON.stringify(added.body));
  assert.equal((await api(apiKey, "POST", "/customers", { name: "Again", type: "pharmacy", externalId })).status, 409);
  const changed = await api(apiKey, "PATCH", `/customers/${added.body.id}`, { phone: null, tier: "a" });
  assert.deepEqual([changed.body.phone, changed.body.tier, changed.body.email, changed.body.externalId], [null, "a", "a@example.com", externalId]);
  // Saving the customer's form keeps the number of the other system.
  await must(m("crm.accounts.update", { id: added.body.id, accountType: "pharmacy", name: "API Pharmacy 2", tier: "a", status: "active" }, A.admin));
  const found = await api(apiKey, "GET", `/customers?externalId=${externalId}`);
  assert.deepEqual(found.body.data.map(row => [row.name, row.externalId]), [["API Pharmacy 2", externalId]]);

  const wanted = { reference: `SHOP-${run}`, customerExternalId: externalId, lines: [{ productCode: "p1", quantity: 2 }] };
  const first = await api(apiKey, "POST", "/orders", wanted);
  const repeated = await api(apiKey, "POST", "/orders", wanted);
  assert.deepEqual([first.status, repeated.status], [201, 200], JSON.stringify(first.body));
  assert.equal(repeated.body.id, first.body.id);
  assert.deepEqual([first.body.total, first.body.note], [228, wanted.reference]);
  assert.equal((await api(apiKey, "POST", "/orders", { ...wanted, customerExternalId: undefined, customerId: A.account })).status, 409);

  const before = new Date(Date.now() - 1000).toISOString();
  const bill = await must(m("sales.invoices.issue", { orderId: first.body.id, siteId: A.site, dueDate: "2030-01-01" }, A.admin));
  const pay = { reference: `PAY-${run}`, invoiceId: bill.id, amount: 100.5, method: "bank_transfer" };
  const paid = await Promise.all([api(apiKey, "POST", "/payments", pay), api(apiKey, "POST", "/payments", pay)]);
  assert.equal(paid[0].body.id, paid[1].body.id, JSON.stringify(paid));
  assert.equal((await api(apiKey, "POST", "/payments", { ...pay, amount: 1 })).status, 409);
  assert.equal((await api(apiKey, "POST", "/payments", { ...pay, reference: "more", amount: 500 })).status, 400);
  const shown = (await api(apiKey, "GET", `/invoices/${bill.id}`)).body;
  assert.deepEqual([shown.paid, shown.outstanding, shown.dueDate, shown.lines.length], [100.5, 127.5, "2030-01-01", 1]);
  const recent = await api(apiKey, "GET", `/invoices?changedSince=${before}`);
  assert.ok(recent.body.data.some(row => row.id === bill.id));
  assert.equal((await api(apiKey, "GET", "/invoices?changedSince=2100-01-01T00:00:00Z")).body.data.length, 0);
  assert.equal((await api(apiKey, "POST", `/orders/${first.body.id}/cancel`)).status, 400);

  const stock = (await api(apiKey, "GET", "/stock?productCode=P1")).body.data;
  assert.deepEqual(stock.map(row => [row.lotNumber, row.expiryDate, row.warehouseId]), [["L1", "2030-01-01", A.site]]);
  for (const path of ["/products", "/orders", "/payments", "/returns", "/warehouses"])
    assert.equal((await api(apiKey, "GET", path)).status, 200, path);

  const seen = new Set();
  let cursor = null;
  do {
    const { body } = await api(apiKey, "GET", `/customers?limit=1${cursor ? `&cursor=${cursor}` : ""}`);
    for (const row of body.data) assert.ok(!seen.has(row.id) && seen.add(row.id));
    cursor = body.nextCursor;
  } while (cursor);
  assert.equal(seen.size, (await must(q("crm.accounts.list", undefined, A.admin))).length);

  const [[trail]] = await database.execute("SELECT reason FROM auditEvents WHERE entityId = ? AND eventType = 'sales_order.submitted'", [first.body.id]);
  assert.match(trail.reason, new RegExp(keyPrefix));
  // A cheque the bank sends back brings the debt back, and the other system can read both.
  const cheque = await api(apiKey, "POST", "/payments", { reference: `CHQ-${run}`, invoiceId: bill.id, amount: 27.5, method: "cheque", cheque: { dueDate: "2030-02-01", bankName: "CIB" } });
  assert.equal(cheque.status, 201, JSON.stringify(cheque.body));
  const [[saved]] = await database.execute("SELECT id, DATE_FORMAT(dueDate, '%Y-%m-%d') AS due FROM cheques WHERE salesPaymentId = ?", [cheque.body.id]);
  assert.equal(saved.due, "2030-02-01");
  await must(m("accounting.cheques.change", { id: saved.id, event: "returned", date: "2026-12-31" }, A.admin));
  const back = (await api(apiKey, "GET", `/payments?invoiceId=${bill.id}`)).body.data.find(row => row.reversesPaymentId === cheque.body.id);
  assert.equal(back.amount, -27.5);
  const [told] = await database.execute("SELECT id FROM auditEvents WHERE entityId = ? AND eventType = 'sales_payment.reversed'", [back.id]);
  assert.equal(told.length, 1);

  // A machine cannot do a second sign-in step, so the company's rule for people does not stop it.
  const [[{ tenantId }]] = await database.execute("SELECT tenantId FROM accounts WHERE id = ?", [A.account]);
  await database.execute("UPDATE tenants SET twoStepPolicy = 'everyone' WHERE id = ?", [tenantId]);
  const strict = await api(apiKey, "PATCH", `/customers/${added.body.id}`, { tier: "b" });
  await database.execute("UPDATE tenants SET twoStepPolicy = 'optional' WHERE id = ?", [tenantId]);
  assert.equal(strict.status, 200, JSON.stringify(strict.body));
  const limits = await Promise.all([1, 2].map(async () => (await fetch(`${BASE}/api/v1/company`, { headers: { authorization: `Bearer ${apiKey}`, "x-forwarded-for": ip() } })).headers.get("ratelimit-remaining")));
  assert.notEqual(limits[0], limits[1], "two addresses with one key had separate limits");

  await must(m("integrations.apiKeys.revoke", { id: keyId, reason: "finished" }, A.admin));
  assert.equal((await api(apiKey, "GET", "/company")).status, 401);
});

test("30 a key opens only its permissions, its company and its features", async () => {
  const { apiKey: reader } = await issueKey(A.admin, ["crm.read"]);
  const { apiKey: other } = await issueKey(B.admin);
  for (const key of [undefined, "pf_v1_wrong", `${reader.slice(0, -4)}AAAA`, A.admin])
    assert.equal((await api(key, "GET", "/customers")).status, 401);
  assert.equal((await q("crm.accounts.list", undefined, reader)).status, 401, "a key opened the screens' API");
  for (const [method, path] of [["GET", "/orders"], ["GET", "/invoices"], ["POST", "/customers"], ["POST", "/orders"]])
    assert.equal((await api(reader, method, path, method === "POST" ? {} : undefined)).status, 403, path);

  const sold = await invoice(A.admin);
  assert.equal((await api(other, "GET", `/customers/${A.account}`)).status, 404);
  assert.equal((await api(other, "PATCH", `/customers/${A.account}`, { name: "Taken" })).status, 404);
  assert.equal((await api(other, "PATCH", `/products/${A.product}`, { unitPrice: 1 })).status, 404);
  assert.equal((await api(other, "GET", `/invoices/${sold.id}`)).status, 404);
  assert.equal((await api(other, "POST", "/payments", { reference: "x", invoiceId: sold.id, amount: 1, method: "cash" })).status, 404);
  assert.equal((await api(other, "POST", "/orders", { reference: "x", customerId: B.account, lines: [{ productId: A.product, quantity: 1 }] })).status, 400);
  assert.equal((await api(other, "GET", `/stock?warehouseId=${A.site}`)).body.data.length, 0);

  for (const body of ["{", { name: "X1", type: "pharmacy", role: "admin" }, { name: "X1", type: "nothing" }])
    assert.equal((await api(other, "POST", "/customers", body)).status, 400);
  assert.equal((await api(other, "GET", "/customers?limit=100000")).status, 400);
  assert.equal((await api(other, "GET", "/customers?cursor=%27%20OR%201=1")).status, 400);
  assert.equal((await api(other, "GET", "/nothing")).status, 404);

  const { id: old, apiKey: expired } = await issueKey(B.admin, ["crm.read"], { expiresAt: new Date(Date.now() + 60_000) });
  await database.execute("UPDATE integrationApiKeys SET expiresAt = '2020-01-01' WHERE id = ?", [old]);
  assert.equal((await api(expired, "GET", "/customers")).status, 401);

  const [[{ tenantId }]] = await database.execute("SELECT tenantId FROM accounts WHERE id = ?", [B.account]);
  await must(m("platform.setFeatures", { tenantId, features: ["integrations"] }, root));
  assert.equal((await api(other, "GET", "/orders")).status, 403);
  assert.equal((await api(other, "GET", "/customers")).status, 200);
  await must(m("platform.setFeatures", { tenantId, features: ["inventory", "sales"] }, root));
  assert.equal((await api(other, "GET", "/customers")).status, 403);
});

test("30 messages wait for their address, and only administrators see the secret", async () => {
  // Added directly, so the test does not depend on finding a real address on the internet.
  const webhook = { id: randomUUID() };
  await database.execute(
    `INSERT INTO webhookEndpoints (id, tenantId, name, endpointUrl, eventTypes, createdBy)
     SELECT ?, tenantId, 'Books', 'https://books.invalid/hook', '["customer.created"]', createdBy FROM accounts WHERE id = ?`,
    [webhook.id, A.account]
  );
  for (const endpointUrl of ["http://example.com/hook", "https://127.0.0.1/hook", "https://[::1]/hook", "https://localhost/hook"])
    assert.equal((await m("integrations.webhooks.register", { name: "Inside", endpointUrl, eventTypes: ["customer.created"] }, A.admin)).status, 400, endpointUrl);
  assert.match((await must(m("integrations.webhooks.secret", { id: webhook.id }, A.admin))).secret, /^whsec_/);
  assert.equal((await m("integrations.webhooks.secret", { id: webhook.id }, A.manager)).status, 403);
  assert.notEqual((await m("integrations.webhooks.secret", { id: webhook.id }, B.admin)).status, 200);
  const messages = async () => (await database.execute("SELECT deliveryStatus FROM webhookDeliveryLogs WHERE endpointId = ?", [webhook.id]))[0].map(row => row.deliveryStatus);
  const add = (name, admin) => must(m("crm.accounts.create", { accountType: "pharmacy", name }, admin));
  await add("Announced", A.admin);
  await add("Another company", B.admin);
  assert.deepEqual(await messages(), ["pending"]);
  await must(m("integrations.webhooks.setStatus", { id: webhook.id, status: "revoked", reason: "finished" }, A.admin));
  await add("Unannounced", A.admin);
  assert.deepEqual(await messages(), ["failed"]);
});
