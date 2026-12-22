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
const payout = (await import("../base44/functions/stage2Payout/entry.ts")).default;
const { buildLeaseTerms, LEASE_TEMPLATE_VERSION } = await import("../base44/shared/leaseTemplate.ts");
const { MOCK_PARTNER, hmacHex } = await import("../base44/shared/r7.ts");

// Eleven small defects from the Swahili journey, 2026-12-18 (docs/STAGE2_JOURNEY_2026-12-16.md).
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const matches = (row, query) =>
  Object.entries(query).every(([k, v]) => {
    if (v && typeof v === "object" && "$in" in v) return v.$in.includes(row[k]);
    return v === null ? row[k] == null : row[k] === v;
  });

function world({ accountType = "bank", limit } = {}) {
  const past = new Date(Date.now() - 60000).toISOString();
  const records = {
    User: [{ id: "A", role: "admin", full_name: "SIM Admin", email: "admin@example.test", data: {} }, { id: "L", role: "user", full_name: "SIM Landlord", email: "landlord@example.test", data: {} }],
    Property: [{ id: "prop", landlord_id: "L" }],
    Tenancy: [{ id: "ten", unit_id: "unit", unit_ref: "SIM-U", ward: "SIM ward", landlord_id: "L", tenant_id: "T", status: "active", rent_amount: 120000 }],
    RentalUnit: [{ id: "unit", council_id: "c", property_id: "prop", landlord_id: "L", tenant_id: "T" }],
    Council: [{ id: "c", rent_stage: "partner", council_fee_type: "percent", council_fee_rate: 0.03, council_fee_fixed_amount: 0, council_fee_status: "proposed", fee_revision_id: "rev" }],
    CouncilSettlementTerms: [{ id: "rev", council_id: "c", council_fee_type: "percent", council_fee_rate: 0.03, council_fee_fixed_amount: 0, ibmt_fee_basis: "share_of_rent", ibmt_fee_rate: 0.015, ibmt_contract_status: "draft" }],
    PolicyRule: [{ id: "policy", effective_from: "2026-01-01", partner_charge_rate: 0.02, partner_rebate_rate: 0.0075, payout_cooling_off_hours: 24, commission_cap: 1, ...(limit ? { mobile_wallet_limit: limit } : {}) }],
    PayoutAccountChange: [
      { id: "roster", property_id: "prop", record_kind: "verified_roster", owners: [{ owner_id: "L" }], created_date: past },
      { id: "nom", property_id: "prop", record_kind: "nomination", roster_id: "roster", account_type: accountType, account_number: "SIM-ACCOUNT-A", status: "cooling_off", cooling_off_ends_at: past, consent: true, name_check: "matched", created_date: past },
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
  const as = (userId, handler) => async (body) => {
    globalThis.stage2TestClient = { auth: { me: async () => structuredClone(records.User.find((u) => u.id === userId)) }, entities, asServiceRole: { entities } };
    const res = await handler(new Request("http://local/fn", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  };
  return { records, admin: as("A", simPayment), payoutAs: (id) => as(id, payout) };
}

const rent = { action: "initiate", tenancy_id: "ten", monthly_rent: 120000, rent_total: 120000, months: 1, deposit_amount: 0 };
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

async function paid(w) {
  const started = await w.admin({ ...rent, idempotency_key: "k1" });
  const done = await w.admin({ action: "partnerNotify", payment_id: started.body.payment.id, outcome: "succeeded" });
  assert.equal(done.status, 200, JSON.stringify(done.body));
}

test("a share held at the mobile-money limit records why and goes to the alert queue", async () => {
  const w = world({ accountType: "mobile_money", limit: 100000 });
  await paid(w);
  assert.equal(w.records.SimSettlement[0].landlord_state, "held_limit");
  assert.equal(w.records.SimSettlement[0].held_reason, "mobile_wallet_limit");
  const alert = w.records.PaymentAlert.find((a) => a.kind === "payout_held");
  assert.ok(alert, "a held share is raised for review");
  assert.deepEqual([alert.observed.amount, alert.observed.limit], [114000, 100000]);
});

test("a share paid to a bank account raises no held alert", async () => {
  const w = world();
  await paid(w);
  assert.equal(w.records.SimSettlement[0].landlord_state, "settled");
  assert.equal(w.records.SimSettlement[0].held_reason, null);
  assert.equal(w.records.PaymentAlert.length, 0);
});

test("the payout screen learns whether the reader is an owner, and the wallet limit", async () => {
  const w = world({ accountType: "mobile_money", limit: 100000 });
  const owner = await w.payoutAs("L")({ action: "read", property_id: "prop" });
  const reviewer = await w.payoutAs("A")({ action: "read", property_id: "prop" });
  assert.equal(owner.status, 200, JSON.stringify(owner.body));
  assert.deepEqual([owner.body.i_am_owner, reviewer.body.i_am_owner], [true, false]);
  assert.equal(owner.body.mobile_wallet_limit, 100000);
});

test("the payout screen: consent before nominating, a wait shown only while it runs, the code step for owners only", () => {
  const panel = read("src/components/money/Stage2PayoutPanel.jsx");
  assert.match(panel, /disabled=\{busy \|\| !data\.roster_id \|\| !form\.consent\}/);
  assert.match(panel, /Date\.parse\(r\.cooling_off_ends_at\) > Date\.now\(\)/);
  assert.match(panel, /!data\.i_am_owner \? null/);
  assert.match(panel, /payout\.doneReviewed/);
  assert.match(panel, /payout\.walletLimitNote/);
});

test("the partner buttons are gone from a finished payment", () => {
  assert.match(read("src/components/sim/PaymentTable.jsx"), /!\['succeeded', 'failed', 'reversed'\]\.includes\(payment\.state\)/);
});

test("a workspace waits for the role instead of flashing 'not permitted'", () => {
  const guard = read("src/components/gates/WorkspaceGuard.jsx");
  assert.ok(guard.indexOf("sessionState === 'loading'") > 0 && guard.indexOf("sessionState === 'loading'") < guard.indexOf("permissionTitle"));
  assert.match(read("src/components/shell/TopBar.jsx"), /sessionState === 'loading' \? t\('common\.loading'\)/);
});

test("a parked screen never shows its raw flag name", () => {
  assert.doesNotMatch(read("src/components/gates/ParkedNotice.jsx"), />\{flag\}</);
});

test("the decision reason box has a label, and the saved lease asks the landlord to sign next", () => {
  assert.match(read("src/pages/rent/ward/Verification.jsx"), /htmlFor=\{`reason-\$\{record\.id\}`\}/);
  assert.match(read("src/pages/rent/landlord/LeaseNew.jsx"), /leaseNew\.signNextTitle/);
});

test("Swahili lease clauses say upangaji, under a new template version", () => {
  const terms = buildLeaseTerms({ rent_amount: 500000, start_date: "2026-12-18", end_date: "2027-12-17", unit_ref: "SIM", notice_days: 30, due_day: 1 });
  const sw = terms.clauses.map((c) => c.sw).join(" ");
  assert.doesNotMatch(sw, /tenancy/i);
  assert.match(sw, /upangaji/);
  assert.notEqual(LEASE_TEMPLATE_VERSION, "lease-2026.1-draft", "changed wording needs a new version; signed leases keep theirs");
});

test("every new string exists in both languages", () => {
  for (const lang of ["en", "sw"]) {
    const s = JSON.parse(read(`src/i18n/${lang}.json`));
    for (const v of [s.payout.doneReviewed, s.payout.walletLimitNote, s.payout.walletNoLimitNote, s.wardVerify.reasonLabel, s.leaseNew.signNextTitle, s.leaseNew.signNextBody, s.leaseNew.openAndSign])
      assert.ok(typeof v === "string" && v.length > 5, `${lang} string missing`);
  }
});
