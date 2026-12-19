import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync, statSync } from "node:fs";
import { join } from "node:path";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "npm:@base44/sdk@0.8.54")
      return { url: "data:text/javascript,export const createClientFromRequest = () => globalThis.stage2TestClient;", shortCircuit: true };
    return next(specifier, context);
  },
});

const fn = async (name) => (await import(`../base44/functions/${name}/entry.ts`)).default;
const decideRegistration = await fn("decideRegistration");
const tenantSelfRegister = await fn("tenantSelfRegister");
const tenantIntake = await fn("tenantIntake");
const registrationQueue = await fn("registrationQueue");
const simPayment = await fn("simPayment");

// Fixes from the carried-over triage, docs/STAGE2_CARRYOVER_TRIAGE.md (2026-12-18).
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const fits = (value, rule) => {
  if (rule && typeof rule === "object" && !Array.isArray(rule)) {
    if ("$in" in rule) return rule.$in.includes(value);
    if ("$gte" in rule || "$lt" in rule)
      return value != null && (!("$gte" in rule) || value >= rule.$gte) && (!("$lt" in rule) || value < rule.$lt);
  }
  return rule === null ? value == null : value === rule;
};
const matches = (row, query) => Object.entries(query).every(([k, v]) => fits(row[k], v));
const order = (rows, sort) => {
  if (!sort) return rows;
  const desc = sort.startsWith("-");
  const field = desc ? sort.slice(1) : sort;
  return [...rows].sort((a, b) => (a[field] === b[field] ? 0 : (a[field] > b[field]) === desc ? -1 : 1));
};

function world(records) {
  let sequence = 0;
  const entity = (name) => ({
    get: async (id) => {
      await sleep(0);
      const row = (records[name] ||= []).find((r) => r.id === id);
      if (!row) throw Object.assign(Error("Not found"), { status: 404 });
      return structuredClone(row);
    },
    list: async () => structuredClone(records[name] || []),
    filter: async (query = {}, sort, limit = 100, skip = 0) => {
      await sleep(0);
      const rows = (records[name] ||= []).filter((r) => matches(r, query)).map((r) => structuredClone(r));
      if (sort && typeof sort === "object") return { items: order(rows, sort.sort).slice(0, sort.limit || 50) };
      return order(rows, sort).slice(skip, skip + limit);
    },
    create: async (data) => {
      await sleep(0);
      const row = { ...data, id: `${name}-${String(++sequence).padStart(4, "0")}`, created_date: new Date().toISOString() };
      (records[name] ||= []).push(row);
      return structuredClone(row);
    },
    bulkCreate: async (rows) => {
      for (const data of rows) (records[name] ||= []).push({ ...data, id: `${name}-${String(++sequence).padStart(4, "0")}` });
      return rows;
    },
    update: async (id, data) => {
      await sleep(0);
      const row = records[name].find((r) => r.id === id);
      Object.assign(row, structuredClone(data));
      return structuredClone(row);
    },
    updateMany: async (query, change) => {
      const hits = (records[name] ||= []).filter((r) => matches(r, query));
      for (const row of hits) Object.assign(row, change.$set);
      return { success: true, updated: hits.length };
    },
  });
  const entities = new Proxy({}, { get: (_, name) => entity(name) });
  const call = async (handler, user, body) => {
    globalThis.stage2TestClient = { auth: { me: async () => structuredClone(user) }, entities, asServiceRole: { entities } };
    const res = await handler(new Request("http://local/fn", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  return { records, call };
}

const ADMIN = { id: "A", role: "admin", full_name: "SIM Admin", data: {} };
const pending = (id, extra = {}) => ({
  id, case_ref: `SIM-CASE-${id}`, unit_id: `unit-${id}`, landlord_id: `L-${id}`, ward: "SIM ward", council_id: "c", status: "submitted", ...extra,
});
const unit = (id) => ({ id: `unit-${id}`, landlord_id: `L-${id}`, ward: "SIM ward", council_id: "c", unit_ref: `SIM-U-${id}` });
const approve = (w, caseId) => w.call(decideRegistration, ADMIN, { case_id: caseId, decision: "approved", reason: "Synthetic evidence checked" });

test("two approvals at the same moment get two different certificate numbers", async () => {
  const w = world({ VerificationCase: [pending("v1"), pending("v2")], RentalUnit: [unit("v1"), unit("v2")], AuditLog: [] });
  const [a, b] = await Promise.all([approve(w, "v1"), approve(w, "v2")]);
  assert.deepEqual([a.status, b.status], [200, 200], JSON.stringify([a.body, b.body]));
  assert.notEqual(a.body.certificate_no, b.body.certificate_no);
  const stored = w.records.VerificationCase.map((r) => r.certificate_no).sort();
  assert.deepEqual(stored, [a.body.certificate_no, b.body.certificate_no].sort());
  assert.equal(w.records.AuditLog.filter((r) => r.action === "certificate_issued").length, 2);
});

test("a number already issued is never issued again, even after its case is gone", async () => {
  const w = world({
    VerificationCase: [pending("v1"), { ...pending("old"), status: "approved", certificate_no: "IBMT-CERT-2026-01004" }],
    RentalUnit: [unit("v1")],
    // 01005 was issued, printed, and its case later removed.
    AuditLog: [{ id: "x", action: "certificate_issued", subject_type: "VerificationCase", subject_ref: "IBMT-CERT-2026-01005" }],
  });
  const res = await approve(w, "v1");
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(res.body.certificate_no, "IBMT-CERT-2026-01006");
});

test("the same registration decided twice at once issues one certificate", async () => {
  const w = world({ VerificationCase: [pending("v1")], RentalUnit: [unit("v1")], AuditLog: [] });
  const results = await Promise.all([approve(w, "v1"), approve(w, "v1")]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 409], JSON.stringify(results.map((r) => r.body)));
  assert.equal(w.records.AuditLog.filter((r) => r.action === "certificate_issued").length, 1);
  assert.equal(w.records.VerificationCase[0].decision_lock, null);
});

test("the public tenant join link is refused while its switch is off, and stores nothing", async () => {
  for (const settings of [[], [{ id: "m", tenant_module: true }]]) {
    const w = world({ ModuleSettings: settings, RentalUnit: [{ id: "u", tenant_link_code: "code-123456789" }], TenantSelfRegistration: [] });
    for (const action of ["open", "submit"]) {
      const res = await w.call(tenantSelfRegister, null, { action, code: "code-123456789", full_name: "SIM Tenant", nida_number: "1".repeat(20), rent_amount: 1 });
      assert.deepEqual([res.status, res.body.code], [403, "MODULE_OFF"]);
    }
    assert.equal(w.records.TenantSelfRegistration.length, 0);
  }
  assert.match(read("src/pages/rent/TenantJoin.jsx"), /MODULE_OFF[\s\S]*ParkedNotice/);
  assert.match(read("src/pages/rent/Join.jsx"), /joinLinksOn && <ShareLinks/);
});

test("Pangisha records a tenant without a NIDA number, and ignores one sent anyway", async () => {
  const landlord = { id: "L", role: "user", full_name: "SIM Landlord", data: { ibmt_role: "landlord" } };
  const w = world({ RentalUnit: [{ id: "u", landlord_id: "L", unit_ref: "SIM-U" }], TenantIntake: [], Council: [], User: [] });
  const res = await w.call(tenantIntake, landlord, { action: "create", unit_id: "u", tenant_name: "SIM Tenant", tenant_phone: "0712000001", nida_number: "1".repeat(20) });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(w.records.TenantIntake.length, 1);
  assert.equal("nida_number" in w.records.TenantIntake[0], false);
  assert.equal(JSON.stringify(res.body).includes("1".repeat(20)), false);
  const page = read("src/pages/rent/Pangisha.jsx");
  assert.doesNotMatch(page, /nida_number: form\.nida_number|value=\{form\.nida_number\}/);
  assert.doesNotMatch(read("base44/entities/TenantIntake.jsonc"), /"required": \[[^\]]*"nida_number"/);
});

test("nobody can write an agent mandate straight into the database", () => {
  const rules = JSON.parse(read("base44/entities/Mandate.jsonc").replace(/^\s*\/\/.*$/gm, "")).rls;
  assert.equal(rules.create, false);
  assert.equal(rules.update, false);
  assert.match(read("base44/functions/agentMandate/entry.ts"), /asServiceRole\.entities\.Mandate\.create\(/);
  assert.doesNotMatch(read("base44/functions/agentMandate/entry.ts"), /base44\.entities\.Mandate\.(create|update)\(/);
});

test("no QR code is drawn by an outside service", () => {
  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (statSync(path).isDirectory()) walk(path);
      else if (/\.(jsx?|tsx?)$/.test(name) && /https:\/\/api\.qrserver\.com/.test(readFileSync(path, "utf8"))) hits.push(path);
    }
  };
  walk(new URL("../src", import.meta.url).pathname.replace(/^\/([A-Z]:)/, "$1"));
  assert.deepEqual(hits, []);
  assert.ok(JSON.parse(read("package.json")).dependencies.qrcode);
});

test("a succeeded payment with no ledger raises one alert; recent or posted payments raise none", async () => {
  const old = new Date(Date.now() - 10 * 60000).toISOString();
  const now = new Date().toISOString();
  const w = world({
    SimPayment: [
      { id: "p1", reference: "SIM-1", state: "succeeded", succeeded_at: old, created_date: old },
      { id: "p2", reference: "SIM-2", state: "succeeded", succeeded_at: old, created_date: old },
      { id: "p3", reference: "SIM-3", state: "succeeded", succeeded_at: now, created_date: now },
    ],
    LedgerEntry: [{ id: "e", payment_id: "p2" }],
    PaymentAlert: [],
    RoleGrant: [],
  });
  for (let i = 0; i < 2; i++) {
    const res = await w.call(simPayment, ADMIN, { action: "alerts" });
    assert.equal(res.status, 200, JSON.stringify(res.body));
  }
  const raised = w.records.PaymentAlert.filter((a) => a.kind === "ledger_missing");
  assert.deepEqual(raised.map((a) => a.payment_id), ["p1"]);
  const strings = read("src/lib/serverText.js");
  assert.ok(strings.includes(raised[0].detail), "the alert detail needs its Swahili text");
  assert.match(read("src/lib/money.js"), /ledger_missing: \{ en: .*, sw: /);
});

test("an officer's queue read is logged once per landlord per day, and in the audit log", async () => {
  const officer = { id: "O", role: "user", full_name: "SIM Officer", data: {} };
  const w = world({
    RoleGrant: [{ id: "g", subject_id: "O", status: "active", ibmt_role: "mtaa_officer", council_id: "c", ward_ids: ["SIM ward"] }],
    VerificationCase: [pending("v1"), pending("v2"), pending("far", { ward: "Other ward" })],
    AccessLog: [],
    AuditLog: [],
  });
  for (let i = 0; i < 2; i++) {
    const res = await w.call(registrationQueue, officer, {});
    assert.equal(res.status, 200, JSON.stringify(res.body));
    assert.equal(res.body.items.length, 2);
  }
  assert.deepEqual(w.records.AccessLog.map((r) => r.subject_id).sort(), ["L-v1", "L-v2"]);
  for (const row of w.records.AccessLog) {
    assert.equal(row.actor_org, "SIM ward");
    assert.equal(row.record_type, "VerificationCase");
    assert.equal("actor_id" in row, false, "the landlord's view does not name the officer");
  }
  const audit = w.records.AuditLog.filter((r) => r.action === "registration_queue_read");
  assert.equal(audit.length, 2);
  assert.equal(audit[0].actor_id, "O");
});

test("the access history reads in one language, names the office and groups one queue view", async () => {
  const { groupAccessHistory } = await import("../src/lib/accessHistory.js");
  const at = "2026-12-19T05:27:51.000Z";
  const rows = [
    ...["REG-1", "REG-2", "REG-3"].map((ref) => ({ actor_role: "mtaa_officer", actor_org: "SIMULATION - Test Ward", purpose: "Registration verification", record_type: "VerificationCase", record_reference: ref, occurred_at: at })),
    { actor_role: "mtaa_officer", actor_org: "Mtaa office: SIMULATION - Test Ward", purpose: "Registration verification", record_type: "VerificationCase", record_reference: "REG-4", occurred_at: at },
  ];
  const sw = groupAccessHistory(rows, "sw");
  assert.equal(sw.length, 1, "one office, one day, one purpose is one line");
  assert.deepEqual(sw[0].references, ["REG-1", "REG-2", "REG-3", "REG-4"]);
  assert.deepEqual([sw[0].role, sw[0].office, sw[0].purpose, sw[0].record], ["Afisa wa Mtaa", "SIMULATION - Test Ward", "Kukagua usajili wa nyumba", "Usajili"]);
  const shown = JSON.stringify(sw.map(({ role, office, purpose, record }) => [role, office, purpose, record]));
  for (const raw of ["mtaa_officer", "VerificationCase", "Registration verification", "Mtaa office"]) assert.equal(shown.includes(raw), false, raw);
  const en = groupAccessHistory(rows, "en")[0];
  assert.deepEqual([en.role, en.purpose, en.record], ["Ward officer", "Checking a property registration", "Registrations"]);
  const page = read("src/components/privacy/AccessHistory.jsx");
  assert.doesNotMatch(page, /\{row\.(actor_role|purpose|record_type)\}/);
});

test("a lease names people, never the first part of their email address", async () => {
  const { leasePartyName } = await import("../base44/shared/leaseTemplate.ts");
  assert.equal(leasePartyName({ full_name: "lukinga1002+ibmt-tenant", email: "lukinga1002+ibmt-tenant@gmail.com" }), "");
  assert.equal(leasePartyName({ full_name: "Asha Juma", email: "asha@example.test" }), "Asha Juma");
  assert.equal(leasePartyName({ full_name: "asha", email: "asha@example.test" }), "");

  const leaseSignature = await fn("leaseSignature");
  const tenant = { id: "T", role: "user", full_name: "lukinga1002+ibmt-tenant", email: "lukinga1002+ibmt-tenant@gmail.com", data: { ibmt_role: "tenant" } };
  const seed = () => world({
    Lease: [{ id: "lease", claim_code: "abcdef1234", landlord_id: "L", unit_id: "u", unit_ref: "SIM-U", ward: "SIM ward", rent_amount: 500000, status: "draft", terms: {} }],
    RentalUnit: [{ id: "u", landlord_name: "SIM Test Landlord" }],
    User: [{ id: "L", full_name: "lukinga1002+ibmt-landlord", email: "lukinga1002+ibmt-landlord@gmail.com" }],
    Tenancy: [], RoleGrant: [],
  });
  const refused = seed();
  const none = await refused.call(leaseSignature, tenant, { action: "claim", code: "abcdef1234" });
  assert.deepEqual([none.status, none.body.code], [422, "NAME_REQUIRED"]);
  assert.equal(refused.records.Lease[0].tenant_id, undefined, "nothing is bound without a name");

  const w = seed();
  const res = await w.call(leaseSignature, tenant, { action: "claim", code: "abcdef1234", full_name: "  SIM   Test Tenant " });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const text = JSON.stringify(w.records.Lease[0].terms);
  assert.match(text, /SIM Test Landlord/);
  assert.match(text, /SIM Test Tenant/);
  assert.doesNotMatch(text, /lukinga1002/);
  for (const lang of ["en", "sw"]) {
    const strings = JSON.parse(read(`src/i18n/${lang}.json`));
    assert.ok(strings.errors.NAME_REQUIRED && strings.myLeases.fullName && strings.errors.fields.full_name, lang);
  }
});

test("the top bar shows one language switch at every width", () => {
  const bar = read("src/components/shell/TopBar.jsx");
  assert.match(bar, /hidden sm:block">\s*<LanguageSwitch \/>/);
  assert.match(bar, /sm:hidden">\s*<LanguageSwitch \/>/);
  assert.doesNotMatch(bar, /lg:hidden">\s*<LanguageSwitch/);
});
