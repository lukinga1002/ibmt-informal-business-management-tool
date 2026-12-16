import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "npm:@base44/sdk@0.8.54")
      return {
        url: "data:text/javascript,export const createClientFromRequest = () => globalThis.stage2TestClient;",
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});

const simPayment = (await import("../base44/functions/simPayment/entry.ts")).default;
const payout = (await import("../base44/functions/stage2Payout/entry.ts")).default;
const lease = (await import("../base44/functions/leaseSignature/entry.ts")).default;

// Defects found in the live two-party journey, docs/STAGE2_JOURNEY_2026-12-16.md.
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const matches = (row, query) =>
  Object.entries(query).every(([k, v]) => {
    if (v && typeof v === "object" && "$in" in v) return v.$in.includes(row[k]);
    return v === null ? row[k] == null : row[k] === v;
  });

function world({ nominated = true, agent = false } = {}) {
  const past = new Date(Date.now() - 60000).toISOString();
  const records = {
    User: [
      { id: "L", role: "user", full_name: "SIM Landlord", email: "landlord@example.test", data: { phone: "0700000101" } },
      { id: "T", role: "user", full_name: "SIM Tenant", email: "tenant@example.test", data: { phone: "0700000102" } },
      { id: "J", role: "user", full_name: "SIM Joint", email: "joint@example.test", data: {} },
      { id: "A", role: "admin", full_name: "SIM Admin", email: "admin@example.test", data: {} },
    ],
    Property: [{ id: "prop", landlord_id: "L" }],
    Tenancy: [{ id: "ten", unit_id: "unit", unit_ref: "SIM-U", ward: "SIM ward", landlord_id: "L", tenant_id: "T", status: "active", rent_amount: 120000 }],
    Lease: [{ id: "LE", unit_id: "unit", unit_ref: "SIM-U", tenancy_id: "ten", landlord_id: "L", tenant_id: "T", status: "awaiting_signature", signatures: [{ party: "landlord", signed_at: past }], rent_amount: 120000, terms: {} }],
    RentalUnit: [{ id: "unit", council_id: "c", property_id: "prop", landlord_id: "L", tenant_id: "T" }],
    Council: [{ id: "c", rent_stage: "partner", council_fee_type: "percent", council_fee_rate: 0.03, council_fee_fixed_amount: 0, council_fee_status: "proposed", fee_revision_id: "rev" }],
    CouncilSettlementTerms: [{ id: "rev", council_id: "c", council_fee_type: "percent", council_fee_rate: 0.03, council_fee_fixed_amount: 0, ibmt_fee_basis: "share_of_rent", ibmt_fee_rate: 0.015, ibmt_contract_status: "draft" }],
    PolicyRule: [{ id: "policy", effective_from: "2026-01-01", partner_charge_rate: 0.02, partner_rebate_rate: 0.0075, payout_cooling_off_hours: 24, commission_cap: 1 }],
    PayoutAccountChange: [{ id: "roster", property_id: "prop", record_kind: "verified_roster", owners: [{ owner_id: "L", contact_phone: "0700000001" }], created_date: past }],
    Mandate: agent ? [{ id: "m", unit_id: "unit", agent_id: "G", status: "active" }] : [],
    Consent: [], Notification: [], OtpChallenge: [], SimPayment: [], LedgerEntry: [], SimSettlement: [], PaymentAlert: [],
  };
  if (nominated)
    records.PayoutAccountChange.push(
      { id: "nom", property_id: "prop", record_kind: "nomination", roster_id: "roster", account_type: "bank", account_number: "SIM-ACCOUNT-A", status: "cooling_off", cooling_off_ends_at: past, consent: true, name_check: "matched", created_date: past },
      { id: "vote", property_id: "prop", record_kind: "owner_approval", old_account_id: "nom", owner_id: "L", created_date: past },
    );
  const on = {};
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
      const row = { ...data, id: `${name}-${++sequence}`, created_date: new Date().toISOString() };
      (records[name] ||= []).push(row);
      return structuredClone(row);
    },
    bulkCreate: async (rows) => {
      await sleep(on.writeMs || 0);
      for (const data of rows) records[name].push({ ...data, id: `${name}-${++sequence}` });
      return rows;
    },
    update: async (id, data) => {
      if (on.update) await on.update(name, id, data);
      const row = records[name].find((r) => r.id === id);
      Object.assign(row, structuredClone(data));
      return structuredClone(row);
    },
    updateMany: async (query, change) => {
      const hits = (records[name] ||= []).filter((r) => matches(r, query));
      for (const row of hits) Object.assign(row, change.$set);
      if (hits.length && on.updateMany) on.updateMany(name, change.$set);
      return { success: true, updated: hits.length };
    },
  });
  const entities = new Proxy({}, { get: (_, name) => entity(name) });
  const as = (id) => async (handler, body) => {
    globalThis.stage2TestClient = {
      auth: { me: async () => structuredClone(records.User.find((u) => u.id === id)) },
      entities,
      asServiceRole: { entities },
    };
    const res = await handler(new Request("http://local/fn", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  return { records, as, on };
}

const rent = { tenancy_id: "ten", monthly_rent: 120000, rent_total: 120000, months: 1, deposit_amount: 0 };
// The short claim taken while crediting is bookkeeping, not part of the payment.
const facts = ({ settling_lock, settling_lock_at, ...row }) => row;
const credited = (records) => records.LedgerEntry.filter((l) => l.account === "landlord_payable").reduce((s, l) => s + l.amount, 0);

test("a success message landing while the first is still crediting does not credit twice", async () => {
  const w = world();
  const admin = w.as("A");
  const started = await admin(simPayment, { action: "initiate", ...rent });
  assert.equal(started.status, 200, JSON.stringify(started.body));
  const notify = { action: "partnerNotify", payment_id: started.body.payment.id, outcome: "succeeded" };
  let second;
  w.on.writeMs = 600; // a slow write, so the second message reads the ledger while it is still empty
  // The second message arrives after the state is claimed, before the ledger is written.
  w.on.updateMany = (name, set) => {
    if (name === "SimPayment" && set.state === "succeeded" && !second) second = admin(simPayment, notify);
  };
  const first = await admin(simPayment, notify);
  const other = await second;
  assert.ok([first, other].every((r) => r.status === 200 || r.body.code === "CLAIM_BUSY"), JSON.stringify([first.body, other.body]));
  assert.equal(credited(w.records), 114000);
  assert.equal(w.records.LedgerEntry.length, 6);
  assert.equal(w.records.SimSettlement.length, 1);
});

test("a repeated success message leaves the payment's success time and history alone", async () => {
  const w = world();
  const admin = w.as("A");
  const { body } = await admin(simPayment, { action: "initiate", ...rent });
  const notify = { action: "partnerNotify", payment_id: body.payment.id, outcome: "succeeded" };
  const first = await admin(simPayment, notify);
  assert.equal(first.body.payment.payout_state, "settled", "the answer carries the settlement result");
  const before = structuredClone(w.records.SimPayment[0]);
  await sleep(10);
  const again = await admin(simPayment, notify);
  assert.equal(again.status, 200);
  assert.equal(again.body.credits_written, 0);
  assert.deepEqual(facts(w.records.SimPayment[0]), facts(before));

  const otherReference = await admin(simPayment, { ...notify, provider_reference: "SIM-SECOND-PAYMENT" });
  assert.equal(otherReference.status, 409, "a second provider reference on a paid payment goes to review");
  assert.equal(w.records.PaymentAlert.length, 1);
  assert.deepEqual(facts(w.records.SimPayment[0]), facts(before));
});

test("an interrupted credit is completed by the repeat, with the original success time", async () => {
  const w = world();
  const admin = w.as("A");
  const { body } = await admin(simPayment, { action: "initiate", ...rent });
  Object.assign(w.records.SimPayment[0], { state: "succeeded", succeeded_at: "2026-12-16T11:54:27.738Z", provider_reference: "SIM-REF" });
  const retry = await admin(simPayment, { action: "partnerNotify", payment_id: body.payment.id, outcome: "succeeded" });
  assert.equal(retry.body.credits_written, 6);
  assert.equal(w.records.SimPayment[0].succeeded_at, "2026-12-16T11:54:27.738Z");
  assert.equal(w.records.SimSettlement[0].settled_at, "2026-12-16T11:54:27.738Z");
});

test("commission follows the signed mandate, whatever the browser ticks", async () => {
  const none = await world().as("A")(simPayment, { action: "quote", ...rent, new_tenancy: true, with_agent: true });
  assert.equal(none.status, 200, JSON.stringify(none.body));
  assert.equal(none.body.split.agent_commission, 0);
  assert.equal(none.body.split.landlord_remainder, 114000);

  // The landlord can edit agent_id on their own unit, so it is not evidence.
  const claimed = world();
  claimed.records.RentalUnit[0].agent_id = "G";
  assert.equal((await claimed.as("A")(simPayment, { action: "quote", ...rent })).body.split.agent_commission, 0);

  const six = { ...rent, months: 6, rent_total: 720000 };
  const w = world({ agent: true });
  const due = await w.as("A")(simPayment, { action: "quote", ...six, new_tenancy: false });
  assert.equal(due.body.split.agent_commission, 120000, "unticking a box cannot skip the agent");
  w.records.SimPayment.push({ id: "old", tenancy_id: "ten", state: "succeeded" });
  const later = await w.as("A")(simPayment, { action: "quote", ...six, new_tenancy: true });
  assert.equal(later.body.split.agent_commission, 0, "commission is due on the first payment only");
});

test("a renewal earns no commission", async () => {
  const w = world({ agent: true });
  w.records.Tenancy.push({ id: "earlier", unit_id: "unit", status: "ended" });
  const res = await w.as("A")(simPayment, { action: "quote", ...rent, months: 6, rent_total: 720000 });
  assert.equal(res.body.split.agent_commission, 0);
});

test("refusals carry their own code and amount, never a bare 500", async () => {
  const w = world({ agent: true });
  const admin = w.as("A");
  const short = await admin(simPayment, { action: "quote", ...rent });
  assert.deepEqual([short.status, short.body.code, short.body.fields], [422, "SPLIT_SHORTFALL", { shortfall: 6000 }]);
  const wrong = await admin(simPayment, { action: "quote", ...rent, rent_total: 100000 });
  assert.deepEqual([wrong.status, wrong.body.code], [422, "RENT_MISMATCH"]);
  const part = await admin(simPayment, { action: "quote", rent_total: 1.5, monthly_rent: 1, months: 1 });
  assert.deepEqual([part.status, part.body.code], [422, "WHOLE_AMOUNTS"]);
  w.records.Tenancy[0].status = "pending";
  const early = await admin(simPayment, { action: "initiate", ...rent });
  assert.deepEqual([early.status, early.body.code], [409, "TENANCY_NOT_ACTIVE"]);
  const missing = await admin(simPayment, { action: "quote", ...rent, tenancy_id: "nope" });
  assert.deepEqual([missing.status, missing.body.code], [404, "NOT_FOUND"]);
});

test("the admin picks a tenancy from a list without names; nobody else gets the list", async () => {
  const w = world();
  w.records.Tenancy.push({ id: "waiting", unit_id: "unit", status: "pending" });
  const list = await w.as("A")(simPayment, { action: "tenancies" });
  assert.deepEqual(list.body.tenancies, [{ id: "ten", unit_ref: "SIM-U", ward: "SIM ward", rent_amount: 120000, start_date: null, end_date: null }]);
  assert.equal((await w.as("L")(simPayment, { action: "tenancies" })).status, 403);
});

test("consent is 'not given' until an owner gives it, and nothing runs as Stage 2 before that", async () => {
  const w = world({ nominated: false });
  const read = await w.as("L")(payout, { action: "read", property_id: "prop" });
  assert.equal(read.body.consent_state, "not_given");
  assert.equal(read.body.consent, false);
  const quote = await w.as("A")(simPayment, { action: "quote", ...rent });
  assert.equal(quote.body.split.stage, "stage1_record_only");
  // Never consenting must not become a way round the owners' approval.
  w.records.Tenancy[0].status = "pending";
  const tenant = w.as("T");
  const code = await tenant(lease, { action: "request", lease_id: "LE" });
  const signed = await tenant(lease, { action: "sign", lease_id: "LE", challenge_id: code.body.challenge_id, code: code.body.otp.code });
  assert.equal(signed.body.code, "PAYOUT_ACCOUNT_REQUIRED");
});

test("consent is recorded against the wording the server showed", async () => {
  const w = world({ nominated: false });
  const owner = w.as("L");
  const { body } = await owner(payout, { action: "read", property_id: "prop" });
  const shown = body.consent_disclosure;
  assert.equal(shown.sw.length, shown.en.length);
  assert.ok(shown.en.length >= 5);
  const form = { action: "nominate", property_id: "prop", account_type: "bank", provider: "SIMULATION Bank", account_number: "SIM-ACCOUNT-A", account_name: "Mmiliki wa mfano", consent: true, consent_language: "sw" };
  for (const stale of [undefined, "stage2-payments-1"]) {
    const res = await owner(payout, { ...form, consent_text_version: stale });
    assert.deepEqual([res.status, res.body.code], [409, "CONSENT_OUTDATED"]);
  }
  assert.equal(w.records.Consent.length, 0);
  assert.equal((await owner(payout, { ...form, consent_text_version: shown.version })).status, 200);
  assert.equal(w.records.Consent[0].version, shown.version);
  assert.equal(w.records.Consent[0].language, "sw");
  const given = await owner(payout, { action: "read", property_id: "prop" });
  assert.equal(given.body.consent_state, "given");
  await sleep(5);
  await owner(payout, { action: "withdraw", property_id: "prop", acknowledged: true, language: "sw" });
  w.records.PayoutAccountChange.sort((a, b) => b.created_date.localeCompare(a.created_date));
  assert.equal((await owner(payout, { action: "read", property_id: "prop" })).body.consent_state, "withdrawn");
});

test("the reviewer finds owners by exact email; owners and strangers cannot look people up", async () => {
  const w = world({ nominated: false });
  const admin = w.as("A");
  const read = await admin(payout, { action: "read", property_id: "prop" });
  assert.deepEqual(read.body.reviewer_owners, [{ owner_id: "L", name: "SIM Landlord", email: "landlord@example.test" }]);
  const found = await admin(payout, { action: "findOwner", property_id: "prop", email: " Joint@Example.test " });
  assert.deepEqual(found.body.owner, { owner_id: "J", name: "SIM Joint", email: "joint@example.test" });
  assert.equal((await admin(payout, { action: "findOwner", property_id: "prop", email: "joint" })).status, 404);
  assert.equal((await w.as("L")(payout, { action: "findOwner", property_id: "prop", email: "joint@example.test" })).status, 403);
  assert.equal((await w.as("L")(payout, { action: "read", property_id: "prop" })).body.reviewer_owners, undefined);
});

async function signAsTenant(w) {
  const tenant = w.as("T");
  const code = await tenant(lease, { action: "request", lease_id: "LE" });
  return tenant(lease, { action: "sign", lease_id: "LE", challenge_id: code.body.challenge_id, code: code.body.otp.code });
}

test("a failed activation is shown as not started and either party can retry it", async () => {
  const w = world();
  w.records.Tenancy[0].status = "pending";
  w.on.update = (name) => { if (name === "Tenancy") throw Error("storage down"); };
  const signed = await signAsTenant(w);
  assert.equal(signed.status, 200);
  assert.equal(signed.body.status, "signed", "the signature itself is kept");
  assert.equal(signed.body.tenancy_status, "pending");
  assert.equal(signed.body.can_activate, true);
  const landlord = w.as("L");
  const failed = await landlord(lease, { action: "activate", lease_id: "LE" });
  assert.deepEqual([failed.status, failed.body.code], [409, "TENANCY_NOT_STARTED"]);
  const asAdmin = await w.as("A")(lease, { action: "activate", lease_id: "LE" });
  assert.equal(asAdmin.status, 403, "only a party starts the tenancy");
  w.on.update = null;
  const retried = await landlord(lease, { action: "activate", lease_id: "LE" });
  assert.equal(retried.body.tenancy_status, "active");
  assert.equal(retried.body.can_activate, false);
  assert.equal(w.records.RentalUnit[0].occupancy, "occupied");
});

test("a missing tenancy record is created, not reported as started", async () => {
  const w = world();
  w.records.Tenancy.length = 0;
  w.records.Lease[0].tenancy_id = null;
  const signed = await signAsTenant(w);
  assert.equal(signed.body.tenancy_status, "active");
  assert.equal(w.records.Tenancy.length, 1);
  assert.equal(w.records.Tenancy[0].tenant_id, "T");
  assert.equal(w.records.Lease[0].tenancy_id, w.records.Tenancy[0].id);
});

test("activation never takes over another tenant's active tenancy or restarts an ended one", async () => {
  for (const change of [{ status: "active", tenant_id: "J" }, { status: "ended" }]) {
    const w = world();
    Object.assign(w.records.Tenancy[0], change);
    const before = structuredClone(w.records.Tenancy[0]);
    const signed = await signAsTenant(w);
    assert.equal(signed.status, 200);
    assert.notEqual(signed.body.tenancy_status, "active");
    assert.deepEqual(w.records.Tenancy[0], before);
  }
});

test("an unsigned lease cannot be activated", async () => {
  const w = world();
  w.records.Tenancy[0].status = "pending";
  const res = await w.as("L")(lease, { action: "activate", lease_id: "LE" });
  assert.deepEqual([res.status, res.body.code], [409, "BAD_STATE"]);
  assert.equal(w.records.Tenancy[0].status, "pending");
});

test("changed consent words need a new version", async () => {
  const { PAYMENT_CONSENT } = await import("../base44/shared/stage2Payout.ts");
  // If this fails because the wording changed: give it a new version, copy the old
  // text to docs/STAGE2_CONSENT_WITHDRAWAL_POLICY.md, then add its digest here.
  const digests = { "stage2-payments-2": "d963b903d543cbe1" };
  const digest = createHash("sha256").update(JSON.stringify([PAYMENT_CONSENT.sw, PAYMENT_CONSENT.en])).digest("hex").slice(0, 16);
  assert.equal(digest, digests[PAYMENT_CONSENT.version]);
  const kept = readFileSync(new URL("../docs/STAGE2_CONSENT_WITHDRAWAL_POLICY.md", import.meta.url), "utf8");
  for (const line of [...PAYMENT_CONSENT.sw, ...PAYMENT_CONSENT.en]) assert.ok(kept.includes(line), line);
});
