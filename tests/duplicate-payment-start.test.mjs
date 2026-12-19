import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "npm:@base44/sdk@0.8.54")
      return { url: "data:text/javascript,export const createClientFromRequest = () => globalThis.stage2TestClient;", shortCircuit: true };
    return next(specifier, context);
  },
});

const simPayment = (await import("../base44/functions/simPayment/entry.ts")).default;
const { MOCK_PARTNER, hmacHex } = await import("../base44/shared/r7.ts");

// Found live on 2026-12-18: two presses of "start" made IBMT-SIM-2026-000011 and -000012
// for the same tenancy. docs/STAGE2_JOURNEY_2026-12-16.md.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const matches = (row, query) =>
  Object.entries(query).every(([k, v]) => {
    if (v && typeof v === "object" && "$in" in v) return v.$in.includes(row[k]);
    return v === null ? row[k] == null : row[k] === v;
  });

function world() {
  const past = new Date(Date.now() - 60000).toISOString();
  const records = {
    User: [{ id: "A", role: "admin", full_name: "SIM Admin", email: "admin@example.test", data: {} }],
    Property: [{ id: "prop", landlord_id: "L" }],
    Tenancy: [{ id: "ten", unit_id: "unit", unit_ref: "SIM-U", ward: "SIM ward", landlord_id: "L", tenant_id: "T", status: "active", rent_amount: 120000 }],
    RentalUnit: [{ id: "unit", council_id: "c", property_id: "prop", landlord_id: "L", tenant_id: "T" }],
    Council: [{ id: "c", rent_stage: "partner", council_fee_type: "percent", council_fee_rate: 0.03, council_fee_fixed_amount: 0, council_fee_status: "proposed", fee_revision_id: "rev" }],
    CouncilSettlementTerms: [{ id: "rev", council_id: "c", council_fee_type: "percent", council_fee_rate: 0.03, council_fee_fixed_amount: 0, ibmt_fee_basis: "share_of_rent", ibmt_fee_rate: 0.015, ibmt_contract_status: "draft" }],
    PolicyRule: [{ id: "policy", effective_from: "2026-01-01", partner_charge_rate: 0.02, partner_rebate_rate: 0.0075, payout_cooling_off_hours: 24, commission_cap: 1 }],
    PayoutAccountChange: [
      { id: "roster", property_id: "prop", record_kind: "verified_roster", owners: [{ owner_id: "L" }], created_date: past },
      { id: "nom", property_id: "prop", record_kind: "nomination", roster_id: "roster", account_type: "bank", account_number: "SIM-ACCOUNT-A", status: "cooling_off", cooling_off_ends_at: past, consent: true, name_check: "matched", created_date: past },
      { id: "vote", property_id: "prop", record_kind: "owner_approval", old_account_id: "nom", owner_id: "L", created_date: past },
    ],
    Mandate: [], Consent: [], Notification: [], SimPayment: [], LedgerEntry: [], SimSettlement: [], PaymentAlert: [],
  };
  let sequence = 0;
  const entity = (name) => ({
    get: async (id) => {
      await sleep(0);
      const row = (records[name] ||= []).find((r) => r.id === id);
      if (!row) throw Object.assign(Error("Not found"), { status: 404 });
      return structuredClone(row);
    },
    filter: async (query = {}, sort, limit = 100, skip = 0) => {
      await sleep(0);
      const rows = (records[name] ||= []).filter((r) => matches(r, query)).map((r) => structuredClone(r));
      return sort && typeof sort === "object" ? { items: rows.slice(0, sort.limit || 50) } : rows.slice(skip, skip + limit);
    },
    create: async (data) => {
      await sleep(0);
      const row = { ...data, id: `${name}-${String(++sequence).padStart(4, "0")}`, created_date: new Date().toISOString() };
      (records[name] ||= []).push(row);
      return structuredClone(row);
    },
    bulkCreate: async (rows) => {
      for (const data of rows) records[name].push({ ...data, id: `${name}-${String(++sequence).padStart(4, "0")}` });
      return rows;
    },
    update: async (id, data) => {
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
  const admin = async (body) => {
    globalThis.stage2TestClient = { auth: { me: async () => structuredClone(records.User[0]) }, entities, asServiceRole: { entities } };
    const res = await simPayment(new Request("http://local/fn", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  return { records, admin };
}

const rent = { action: "initiate", tenancy_id: "ten", monthly_rent: 120000, rent_total: 120000, months: 1, deposit_amount: 0 };
const open = (records) => records.SimPayment.filter((p) => ["initiated", "pending"].includes(p.state));

test("a second start for the same tenancy is refused while the first is open, and names it", async () => {
  const w = world();
  const first = await w.admin({ ...rent, idempotency_key: "k1" });
  assert.equal(first.status, 200, JSON.stringify(first.body));
  const second = await w.admin({ ...rent, idempotency_key: "k2" });
  assert.deepEqual([second.status, second.body.code, second.body.fields], [409, "PAYMENT_ALREADY_OPEN", { reference: first.body.payment.reference }]);
  assert.equal(w.records.SimPayment.length, 1);
});

test("the same key sent twice returns the first payment and creates nothing", async () => {
  const w = world();
  const first = await w.admin({ ...rent, idempotency_key: "same" });
  const again = await w.admin({ ...rent, idempotency_key: "same" });
  assert.equal(again.status, 200);
  assert.equal(again.body.duplicate, true);
  assert.equal(again.body.payment.id, first.body.payment.id);
  assert.equal(w.records.SimPayment.length, 1);
});

test("two starts at the same moment leave exactly one open payment", async () => {
  const w = world();
  const results = await Promise.all([w.admin({ ...rent, idempotency_key: "a" }), w.admin({ ...rent, idempotency_key: "b" })]);
  const statuses = results.map((r) => r.status).sort();
  assert.deepEqual(statuses, [200, 409], JSON.stringify(results.map((r) => r.body)));
  assert.equal(open(w.records).length, 1);
  const kept = results.find((r) => r.status === 200).body.payment;
  assert.equal(open(w.records)[0].id, kept.id);
  for (const closed of w.records.SimPayment.filter((p) => p.state === "failed")) {
    assert.equal(closed.failure_reason, "duplicate_start");
    assert.equal(closed.state_history.at(-1).to, "failed");
  }
  assert.equal(w.records.LedgerEntry.length, 0);
});

test("once the open payment is closed, the next start goes through", async () => {
  const w = world();
  const first = await w.admin({ ...rent, idempotency_key: "k1" });
  const notify = await w.admin({ action: "partnerNotify", payment_id: first.body.payment.id, outcome: "succeeded" });
  assert.equal(notify.status, 200, JSON.stringify(notify.body));
  const next = await w.admin({ ...rent, idempotency_key: "k2" });
  assert.equal(next.status, 200, JSON.stringify(next.body));
  assert.equal(w.records.SimPayment.length, 2);
});

test("the start button sends one key per form and shows the started reference", () => {
  const page = readFileSync(new URL("../src/pages/rent/sim/Engine.jsx", import.meta.url), "utf8");
  assert.doesNotMatch(page, /idempotency_key:\s*newKey\(/, "a fresh key per press lets a second press create a second payment");
  assert.match(page, /attempt\.current\.key/);
  assert.match(page, /split\.started/);
  for (const lang of ["en", "sw"]) {
    const strings = JSON.parse(readFileSync(new URL(`../src/i18n/${lang}.json`, import.meta.url), "utf8"));
    for (const key of [strings.errors.PAYMENT_ALREADY_OPEN, strings.split.started, strings.split.alreadyStarted, strings.payments.duplicateStart])
      assert.ok(typeof key === "string" && key.length > 10, `${lang} string missing`);
    assert.match(strings.errors.PAYMENT_ALREADY_OPEN, /\{reference\}/);
  }
});

// Found live on 2026-12-18: "partner reports failure" on IBMT-SIM-2026-000012 was refused,
// because the mock status check answered "succeeded" for any reference not ending in 9.

test("the mock partner can report a failure on an unpaid payment, which frees the tenancy", async () => {
  const w = world();
  const first = await w.admin({ ...rent, idempotency_key: "k1" });
  const status = await w.admin({ action: "status", payment_id: first.body.payment.id });
  assert.equal(status.body.provider_check.status, "pending", "nothing reported yet: the partner says pending, not succeeded");
  const failed = await w.admin({ action: "partnerNotify", payment_id: first.body.payment.id, outcome: "failed" });
  assert.equal(failed.status, 200, JSON.stringify(failed.body));
  assert.equal(w.records.SimPayment[0].state, "failed");
  assert.equal(w.records.PaymentAlert.length, 0);
  assert.equal(w.records.LedgerEntry.length, 0);
  const next = await w.admin({ ...rent, idempotency_key: "k2" });
  assert.equal(next.status, 200, JSON.stringify(next.body));
});

test("a signed success the mock partner never reported is refused and goes to the alert queue", async () => {
  const w = world();
  const first = await w.admin({ ...rent, idempotency_key: "k1" });
  const id = first.body.payment.id;
  const provider_reference = "SIM-FORGED-1";
  const signature = await hmacHex(MOCK_PARTNER.secret, `${provider_reference}|${id}|120000|succeeded`);
  const forged = await w.admin({ action: "callback", payment_id: id, provider_reference, amount: 120000, status: "succeeded", signature });
  assert.deepEqual([forged.status, forged.body.code], [409, "STATUS_MISMATCH"]);
  assert.equal(w.records.SimPayment[0].state, "initiated");
  assert.equal(w.records.LedgerEntry.length, 0);
  assert.equal(w.records.PaymentAlert[0].kind, "status_mismatch");
});

test("a reported outcome is final: a later contrary report is refused and the first record kept", async () => {
  const w = world();
  const first = await w.admin({ ...rent, idempotency_key: "k1" });
  const id = first.body.payment.id;
  assert.equal((await w.admin({ action: "partnerNotify", payment_id: id, outcome: "succeeded" })).status, 200);
  const before = w.records.SimPayment[0].provider_status_check;
  const contrary = await w.admin({ action: "partnerNotify", payment_id: id, outcome: "failed" });
  assert.equal(contrary.status, 409);
  assert.equal(w.records.SimPayment[0].mock_partner_outcome, "succeeded");
  assert.equal(w.records.SimPayment[0].state, "succeeded");
  assert.deepEqual(w.records.SimPayment[0].provider_status_check, before, "the check that confirmed the success is kept");
});

test("a reference ending in 9 is still declined, so a success report for it raises the mismatch alert", async () => {
  const w = world();
  const first = await w.admin({ ...rent, idempotency_key: "k1" });
  const res = await w.admin({ action: "partnerNotify", payment_id: first.body.payment.id, outcome: "succeeded", provider_reference: "SIM-ENDS-IN-9" });
  assert.deepEqual([res.status, res.body.code], [409, "STATUS_MISMATCH"]);
  assert.equal(w.records.PaymentAlert[0].kind, "status_mismatch");
  assert.equal(w.records.LedgerEntry.length, 0);
});

test("the start refusal sits next to the start button", () => {
  const page = readFileSync(new URL("../src/pages/rent/sim/Engine.jsx", import.meta.url), "utf8");
  assert.ok(page.indexOf("errorText(error)") > page.indexOf("<SplitPanel"), "the error renders after the form, not above the page");
});
