import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "npm:@base44/sdk@0.8.54")
      return {
        url: "data:text/javascript,export const createClientFromRequest = () => globalThis.leaseClauseClient;",
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});

// Founder decision 4 (2026-12-22): one lease payment clause that is true for
// direct payment and for payment through the licensed partner, and a notice to
// owners and tenants whenever a property moves between the two.
const payout = (await import("../base44/functions/stage2Payout/entry.ts")).default;
const { PAYMENT_CONSENT } = await import("../base44/shared/stage2Payout.ts");
const { buildLeaseTerms, LEASE_TEMPLATE_VERSION, PAYMENT_CLAUSE } = await import("../base44/shared/leaseTemplate.ts");
const { computeSplit, STAGE } = await import("../base44/shared/r7.ts");

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();
const SAME = ["SIM-ACCOUNT-A", "Mmiliki wa mfano"];
const OTHER = ["SIM-ACCOUNT-B", "Joint Owner Demo"];

test("the lease carries one payment clause covering both ways, under a new template version", () => {
  assert.equal(LEASE_TEMPLATE_VERSION, "lease-2026.3-draft");
  const terms = buildLeaseTerms({ rent_amount: 300000, start_date: "2026-12-22", end_date: "2027-12-21", unit_ref: "SIM", notice_days: 30, due_day: 1 });
  assert.equal(terms.template_version, "lease-2026.3-draft");
  const en = terms.clauses.map((c) => c.en).join(" ");
  const sw = terms.clauses.map((c) => c.sw).join(" ");
  assert.ok(terms.clauses.some((c) => c.en === PAYMENT_CLAUSE.en && c.sw === PAYMENT_CLAUSE.sw));
  assert.doesNotMatch(en, /Money moves directly between the parties/, "the Stage 1-only wording is gone");
  for (const words of [/directly to the landlord/, /licensed payment partner/, /from the landlord's share/, /pays the agreed rent and nothing more/, /deposit reaches the landlord in full/, /IBMT never holds the money/, /told when it changes/])
    assert.match(en, words);
  for (const words of [/moja kwa moja kwa mmiliki/, /mshirika wa malipo mwenye leseni/, /kutoka sehemu ya mmiliki/, /bila nyongeza/, /haishikilii fedha/])
    assert.match(sw, words);
  assert.match(en, /recorded when the partner confirms it/, "the rent-records clause covers partner payments");
  assert.doesNotMatch(sw, /tenancy/i);
});

test("a split never charges the tenant more than rent plus deposit, and takes every deduction from the landlord's share", () => {
  let checked = 0;
  const rates = { council_fee_type: "percentage", council_fee_rate: 0.05, partner_charge_rate: 0.01, commission_share: 0.5, commission_cap: 200000, service_fee_rate: 0.02, tax_rate: 0.1 };
  for (const stage of [STAGE.stage1, STAGE.stage2, STAGE.stage3])
    for (const rent of [1, 999, 150000, 300000, 1234567])
      for (const months of [1, 3, 12])
        for (const deposit of [0, 300000])
          for (const newTenancy of [true, false])
            for (const hasAgent of [true, false]) {
              let split;
              try {
                split = computeSplit({ rent_total: rent * months, months, deposit_amount: deposit, new_tenancy: newTenancy, has_agent: hasAgent, stage, rates });
              } catch (err) {
                assert.equal(err.code || err.error_code || "SPLIT_SHORTFALL", "SPLIT_SHORTFALL");
                continue;
              }
              const expectedDeposit = newTenancy ? deposit : 0;
              assert.equal(split.tenant_pays, rent * months + expectedDeposit, `${stage} ${rent}x${months}`);
              checked += 1;
              if (!split.runs) continue;
              assert.equal(split.lines.reduce((sum, l) => sum + l.amount, 0), split.rent_total, "deductions come out of the rent, not on top");
              assert.ok(!split.lines.some((l) => /deposit/.test(l.key)), "no deduction from a deposit");
            }
  assert.ok(checked > 300, `only ${checked} splits checked`);
});

/**
 * One property in a partner council with two verified owners and an account
 * both approved long ago: rent goes through the partner. Unit u1 has a current
 * tenant T1 and an ended tenancy (T-old); unit u9 belongs to another property.
 */
function fixture({ rentStage = "partner", withdrawn = false } = {}) {
  const rows = {
    Council: [{ id: "c", rent_stage: rentStage }],
    Property: [{ id: "p", landlord_id: "A", council_id: "c" }],
    RentalUnit: [{ id: "u1", property_id: "p", unit_ref: "IBMT-UNIT-SIM-1" }, { id: "u9", property_id: "other", unit_ref: "IBMT-UNIT-SIM-9" }],
    Tenancy: [
      { id: "t1", unit_id: "u1", tenant_id: "T1", status: "active" },
      { id: "t0", unit_id: "u1", tenant_id: "T-old", status: "ended" },
      { id: "t9", unit_id: "u9", tenant_id: "T9", status: "active" },
    ],
    User: [{ id: "A" }, { id: "B" }],
    PolicyRule: [{ id: "policy", payout_cooling_off_hours: 24, mobile_wallet_limit: 100000 }],
    PayoutAccountChange: [
      { id: "roster", property_id: "p", record_kind: "verified_roster", created_date: ago(20),
        owners: [{ owner_id: "A", contact_phone: "0712345678" }, { owner_id: "B", contact_phone: "0752345678" }] },
      { id: "old", property_id: "p", record_kind: "nomination", roster_id: "roster", consent: true, account_type: "bank",
        provider: "SIM Bank", account_number: "SIM-ACCOUNT-A", account_name: "Mmiliki wa mfano", name_check: "matched",
        status: "cooling_off", cooling_off_ends_at: ago(9), created_date: ago(10) },
      { id: "va", property_id: "p", record_kind: "owner_approval", old_account_id: "old", owner_id: "A", created_date: ago(10) },
      { id: "vb", property_id: "p", record_kind: "owner_approval", old_account_id: "old", owner_id: "B", created_date: ago(10) },
      ...(withdrawn ? [{ id: "w", property_id: "p", record_kind: "consent_withdrawal", withdrawn_by: "B", created_date: ago(5) }] : []),
    ],
    Consent: [], Notification: [], OtpChallenge: [],
  };
  let n = 0;
  const is = (row, query) => Object.entries(query).every(([k, v]) => (row[k] ?? null) === (v ?? null));
  const db = new Proxy({}, { get: (_, name) => ({
    get: async (id) => {
      const row = (rows[name] || []).find((r) => r.id === id);
      if (!row) throw Object.assign(Error("Not found"), { status: 404 });
      return structuredClone(row);
    },
    filter: async (query = {}, sort, limit = 100, skip = 0) =>
      structuredClone((rows[name] || []).filter((r) => is(r, query))
        .sort((x, y) => String(y.created_date).localeCompare(String(x.created_date))).slice(skip, skip + limit)),
    create: async (data) => {
      const row = { ...data, id: "new" + ++n, created_date: new Date(Date.now() + n).toISOString() };
      (rows[name] ||= []).push(row);
      return structuredClone(row);
    },
    update: async (id, change) => Object.assign(rows[name].find((r) => r.id === id), change),
    updateMany: async (query, change) => {
      const hits = (rows[name] || []).filter((r) => is(r, query));
      hits.forEach((r) => Object.assign(r, change.$set));
      return { updated: hits.length };
    },
  }) });
  let user = { id: "A", role: "user" };
  globalThis.leaseClauseClient = { entities: db, asServiceRole: { entities: db }, auth: { me: async () => user } };
  const call = async (who, input) => {
    user = { id: who, role: "user" };
    const res = await payout(new Request("https://simulation.test", { method: "POST", body: JSON.stringify({ property_id: "p", ...input }) }));
    return { status: res.status, ...(await res.json()) };
  };
  const agree = { consent: true, consent_text_version: PAYMENT_CONSENT.version, consent_language: "en" };
  return {
    rows, call,
    notices: () => rows.Notification.filter((r) => r.kind === "payment_way_changed"),
    nominate: (who, account_number, account_name) =>
      call(who, { action: "nominate", account_type: "bank", provider: "SIM Bank", account_number, account_name, ...agree }),
    approve: async (who, id) => {
      const otp = await call(who, { action: "requestOtp", id });
      return call(who, { action: "approve", id, challenge_id: otp.challenge_id, code: otp.simulation_code, ...agree });
    },
  };
}

test("a withdrawal tells both owners and the current tenant, at once, that rent now goes direct", async () => {
  const f = fixture();
  assert.equal((await f.call("B", { action: "withdraw", acknowledged: true })).status, 200);
  const notices = f.notices();
  assert.deepEqual(notices.map((r) => r.subject_id).sort(), ["A", "B", "T1"], "not the ended tenancy, not another property's tenant");
  const tenant = notices.find((r) => r.subject_id === "T1");
  assert.equal(tenant.data.way, "direct");
  assert.match(tenant.body.en, /^From now, rent for unit IBMT-UNIT-SIM-1 is paid directly to the landlord/);
  assert.match(tenant.body.sw, /^Kuanzia sasa, kodi ya uniti IBMT-UNIT-SIM-1 inalipwa moja kwa moja/);
  for (const r of notices) {
    const text = JSON.stringify(r);
    assert.doesNotMatch(text, /withdr|consent|SIM-ACCOUNT|0712|0752/i, "says how rent is paid, not why, and no account or phone");
  }
  // A second withdrawal changes nothing: rent already goes direct.
  await f.call("A", { action: "withdraw", acknowledged: true });
  assert.equal(f.notices().length, 3);
});

test("consent restored on the same account: everyone is told rent goes through the partner from now", async () => {
  const f = fixture({ withdrawn: true });
  const { id } = await f.nominate("A", ...SAME);
  await f.approve("A", id);
  assert.equal(f.notices().length, 0, "nothing changes until every owner agrees");
  await f.approve("B", id);
  const notices = f.notices();
  assert.deepEqual(notices.map((r) => r.subject_id).sort(), ["A", "B", "T1"]);
  const tenant = notices.find((r) => r.subject_id === "T1");
  assert.equal(tenant.data.way, "partner");
  assert.match(tenant.body.en, /^From now, rent for unit IBMT-UNIT-SIM-1 is paid through the licensed payment partner/);
  assert.match(tenant.body.en, /pays the agreed rent and nothing more/);
});

test("consent restored on a different account: the notice gives the time the waiting period ends, in EAT", async () => {
  const f = fixture({ withdrawn: true });
  const { id } = await f.nominate("A", ...OTHER);
  await f.approve("A", id);
  await f.approve("B", id);
  const tenant = f.notices().find((r) => r.subject_id === "T1");
  const endsAt = f.rows.PayoutAccountChange.find((r) => r.id === id).cooling_off_ends_at;
  assert.equal(tenant.data.effective_at, endsAt);
  const eat = new Date(Date.parse(endsAt) + 3 * 3600000).toISOString().slice(0, 16).replace("T", " ");
  assert.ok(tenant.body.en.startsWith(`From ${eat} EAT, rent for unit`), tenant.body.en);
  assert.ok(tenant.body.sw.startsWith(`Kuanzia ${eat} EAT, kodi ya uniti`), tenant.body.sw);
});

test("changing the account while rent already goes through the partner sends tenants no notice", async () => {
  const f = fixture();
  const { id } = await f.nominate("A", ...OTHER);
  await f.approve("A", id);
  await f.approve("B", id);
  assert.equal(f.notices().length, 0);
});

test("in a council without partner payments nothing changes, so no notice is sent", async () => {
  const f = fixture({ rentStage: "record_only" });
  await f.call("B", { action: "withdraw", acknowledged: true });
  assert.equal(f.notices().length, 0);
});
