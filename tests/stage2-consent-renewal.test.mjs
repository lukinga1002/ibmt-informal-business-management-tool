import test from "node:test";
import assert from "node:assert/strict";
import { registerHooks } from "node:module";
registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "npm:@base44/sdk@0.8.54")
      return {
        url: "data:text/javascript,export const createClientFromRequest = () => globalThis.renewalClient;",
        shortCircuit: true,
      };
    return next(specifier, context);
  },
});
const payout = (await import("../base44/functions/stage2Payout/entry.ts")).default;
const { PAYMENT_CONSENT } = await import("../base44/shared/stage2Payout.ts");

const DAY = 86400000;
const ago = (days) => new Date(Date.now() - days * DAY).toISOString();

/**
 * Two owners. Account OLD was approved by both and is past its waiting period.
 * B then withdrew consent, and one payout is held.
 */
function fixture() {
  const rows = {
    Property: [{ id: "p", landlord_id: "A" }],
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
      { id: "w", property_id: "p", record_kind: "consent_withdrawal", withdrawn_by: "B", created_date: ago(5) },
    ],
    Consent: [], Notification: [], OtpChallenge: [],
    SimPayment: [{ id: "pay", state: "succeeded", payout_state: "held_account" }],
    SimSettlement: [{ id: "s", property_id: "p", payment_id: "pay", landlord_amount: 475000, landlord_state: "held_account" }],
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
  globalThis.renewalClient = { entities: db, asServiceRole: { entities: db }, auth: { me: async () => user } };
  const call = async (who, input) => {
    user = { id: who, role: who === "admin" ? "admin" : "user" };
    const res = await payout(new Request("https://simulation.test", { method: "POST", body: JSON.stringify({ property_id: "p", ...input }) }));
    return { status: res.status, ...(await res.json()) };
  };
  const agree = { consent: true, consent_text_version: PAYMENT_CONSENT.version, consent_language: "en" };
  return {
    rows, call, agree,
    nominate: (who, account_number, account_name) =>
      call(who, { action: "nominate", account_type: "bank", provider: "SIM Bank", account_number, account_name, ...agree }),
    approve: async (who, id, extra = agree) => {
      const otp = await call(who, { action: "requestOtp", id });
      return call(who, { action: "approve", id, challenge_id: otp.challenge_id, code: otp.simulation_code, ...extra });
    },
  };
}
const SAME = ["SIM-ACCOUNT-A", "Mmiliki wa mfano"];
const OTHER = ["SIM-ACCOUNT-B", "Joint Owner Demo"];

test("one owner's nomination does not undo a withdrawal or release held money", async () => {
  const f = fixture();
  const { id } = await f.nominate("A", ...SAME);
  let view = await f.call("A", { action: "read" });
  assert.equal(view.consent_state, "withdrawn");
  assert.equal(view.consent_renewing, true);
  assert.equal((await f.call("A", { action: "releaseHeld" })).status, 409);
  await f.approve("A", id);
  assert.equal((await f.call("A", { action: "releaseHeld" })).status, 409, "the owner who withdrew has not agreed");
  assert.equal(f.rows.SimSettlement[0].landlord_state, "held_account");
});

test("the same account is usable again as soon as every owner agrees, and releases once", async () => {
  const f = fixture();
  const { id } = await f.nominate("A", ...SAME);
  await f.approve("A", id);
  assert.equal((await f.approve("B", id)).all_approved, true);
  const view = await f.call("B", { action: "read" });
  assert.equal(view.consent_state, "given");
  assert.equal(view.consent_renewing, false);
  const burst = await Promise.all([1, 2, 3, 4].map(() => f.call("A", { action: "releaseHeld" })));
  assert.equal(burst.reduce((sum, r) => sum + r.released, 0), 1);
  assert.equal(f.rows.SimSettlement[0].released_to, id);
});

test("withdrawing first does not skip the waiting period for a different account", async () => {
  const f = fixture();
  const { id } = await f.nominate("A", ...OTHER);
  await f.approve("A", id);
  await f.approve("B", id);
  const row = f.rows.PayoutAccountChange.find((r) => r.id === id);
  assert.ok(Date.parse(row.cooling_off_ends_at) > Date.now() + 23 * 3600000);
  assert.equal((await f.call("A", { action: "releaseHeld" })).status, 409);
  assert.equal((await f.call("A", { action: "read" })).consent_state, "withdrawn");
});

test("a second nomination made before the first took effect still waits", async () => {
  const f = fixture();
  f.rows.PayoutAccountChange = f.rows.PayoutAccountChange.filter((r) => r.id === "roster");
  const first = await f.nominate("A", ...SAME);
  const second = await f.nominate("A", ...OTHER);
  for (const who of ["A", "B"]) await f.approve(who, first.id);
  for (const who of ["A", "B"]) await f.approve(who, second.id);
  const view = await f.call("A", { action: "read" });
  assert.equal(view.records.find((r) => r.id === first.id).effective, true);
  assert.equal(view.records.find((r) => r.id === second.id).effective, false);
});

test("a co-owner's approval is recorded as their own consent", async () => {
  const f = fixture();
  const { id } = await f.nominate("A", ...SAME);
  assert.equal((await f.approve("B", id, {})).code, "CONSENT_REQUIRED");
  assert.equal((await f.approve("B", id, { consent: true, consent_text_version: "old" })).code, "CONSENT_OUTDATED");
  assert.equal(f.rows.Consent.filter((r) => r.subject_id === "B").length, 0);
  assert.equal((await f.approve("B", id)).status, 200);
  const mine = f.rows.Consent.filter((r) => r.subject_id === "B");
  assert.equal(mine.length, 1);
  assert.deepEqual([mine[0].granted, mine[0].version, mine[0].language], [true, PAYMENT_CONSENT.version, "en"]);
  // The owner who nominated already agreed in the same step.
  assert.equal((await f.approve("A", id, {})).status, 200);
  assert.equal(f.rows.Consent.filter((r) => r.subject_id === "A").length, 1);
});

test("a renewal can be withdrawn again before it takes effect", async () => {
  const f = fixture();
  const { id } = await f.nominate("A", ...SAME);
  await new Promise((r) => setTimeout(r, 20));
  await f.call("B", { action: "withdraw", acknowledged: true });
  const view = await f.call("A", { action: "read" });
  assert.equal(view.consent_renewing, false);
  await f.approve("A", id);
  await f.approve("B", id);
  assert.equal((await f.call("A", { action: "releaseHeld" })).status, 409);
});

test("the same account cannot be nominated twice while one is open, and a new one can follow a withdrawal", async () => {
  const f = fixture();
  assert.equal((await f.nominate("A", ...SAME)).status, 200);
  assert.equal((await f.nominate("A", ...SAME)).code, "ALREADY_NOMINATED");
  assert.equal((await f.nominate("B", ...SAME)).code, "ALREADY_NOMINATED");
  assert.equal((await f.nominate("B", ...OTHER)).status, 200);
  assert.equal(f.rows.Consent.length, 2, "a refused nomination records no consent");
  await new Promise((r) => setTimeout(r, 20));
  await f.call("B", { action: "withdraw", acknowledged: true });
  assert.equal((await f.nominate("A", ...SAME)).status, 200);
});
