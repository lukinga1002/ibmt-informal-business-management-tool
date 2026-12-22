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
const council = (await import("../base44/functions/stage2Council/entry.ts")).default;
const roleGrant = (await import("../base44/functions/roleGrant/entry.ts")).default;

const matches = (row, query) => Object.entries(query).every(([k, v]) => (v === null ? row[k] == null : row[k] === v));
function client(records, user) {
  let sequence = 0;
  const tick = () => new Promise((resolve) => setTimeout(resolve, Math.random() * 3));
  const entity = (name) => {
    const rows = () => (records[name] ||= []);
    const create = (data) => {
      const row = { ...structuredClone(data), id: `${name}-${++sequence}`, created_date: new Date().toISOString() };
      rows().push(row);
      return structuredClone(row);
    };
    return {
      get: async (id) => { await tick(); const row = rows().find((r) => r.id === id); if (!row) throw Object.assign(Error("Not found"), { status: 404 }); return structuredClone(row); },
      filter: async (query = {}, sort, limit = 100, skip = 0) => { await tick(); return structuredClone(rows().filter((r) => matches(r, query)).slice(skip, skip + limit)); },
      create: async (data) => { await tick(); return create(data); },
      bulkCreate: async (list) => { await tick(); return list.map(create); },
      update: async (id, data) => Object.assign(rows().find((r) => r.id === id), structuredClone(data)),
      updateMany: async (query, change) => { const hits = rows().filter((r) => matches(r, query)); for (const row of hits) Object.assign(row, change.$set); return { success: true, updated: hits.length }; },
    };
  };
  const entities = new Proxy({}, { get: (_, name) => entity(name) });
  globalThis.stage2TestClient = { auth: { me: async () => structuredClone(user) }, entities, asServiceRole: { entities } };
}
const call = async (handler, body) => {
  const res = await handler(new Request("http://local/fn", { method: "POST", body: JSON.stringify(body) }));
  return { status: res.status, body: await res.json() };
};
const admin = { id: "A", role: "admin", email: "admin@sim.test", data: {} };

test("recording earlier reversals at the same moment opens one exception and one ledger group", async () => {
  const records = {
    Council: [{ id: "c", name: "SIM" }],
    SimPayment: [{ id: "p", state: "reversed" }, { id: "q", state: "succeeded" }],
    SimSettlement: [
      { id: "s", payment_id: "p", council_id: "c", property_id: "x", landlord_amount: 475000, landlord_state: "settled", council_amount: 15000, settled_at: "2026-11-12T08:00:00.000Z", income: {} },
      { id: "t", payment_id: "q", council_id: "c", property_id: "x", landlord_amount: 475000, landlord_state: "settled", council_amount: 15000, settled_at: "2026-11-12T08:00:00.000Z", income: {} },
    ],
  };
  client(records, admin);
  const run = () => call(council, { action: "recordReversalExceptions", council_id: "c" });
  const answers = await Promise.all([run(), run(), run()]);
  for (const a of answers) assert.ok(a.status === 200 || a.body.code === "BILLING_BUSY", JSON.stringify(a));
  const again = await run();
  assert.deepEqual(again.body.results, [{ payment_id: "p", cancelled: 0, exceptions: 0 }]);
  assert.equal(records.SimRecoveryException.length, 1);
  assert.equal(records.SimRecoveryException[0].payment_id, "p", "a payment that was not reversed opens nothing");
  assert.equal(records.LedgerEntry.length, 2);
  assert.equal(records.SimSettlement[0].landlord_state, "settled", "nothing is taken back");
});

test("an invoice names the earlier bill a late line came from", async () => {
  const records = {
    Council: [{ id: "c", name: "SIM" }],
    SimSettlement: [{ id: "s", payment_id: "p", council_id: "c", council_amount: 15000, settled_at: "2026-11-12T08:00:00.000Z", income: { system_fee: 4500, contract_status: "signed" } }],
    LedgerEntry: [{ id: "l", payment_id: "p", account: "council_fee_payable", side: "credit", amount: 15000 }],
    SimCouncilBill: [
      { id: "late", council_id: "c", day: "2026-11-17", state: "settled", amount: 15000, lines: [{ source_id: "s", payment_id: "p", amount: 15000 }] },
      { id: "empty", council_id: "c", day: "2026-11-18", state: "settled", amount: 0, lines: [] },
    ],
  };
  client(records, admin);
  const { body } = await call(council, { action: "invoice", council_id: "c", month: "2026-12" });
  assert.equal(body.invoice.amount, 4500);
  assert.deepEqual(body.invoice.bill_ids, ["late"]);
});

const people = () => ({
  User: [admin, { id: "O", role: "user", full_name: "SIM Officer", email: "officer@sim.test", data: {} }],
  Council: [{ id: "C", name: "SIM Council" }],
  RoleGrant: [],
  AuditLog: [],
});
const why = "Checked the appointment letter";

test("an admin gives a role by account email, and the list shows names", async () => {
  const records = people();
  client(records, admin);
  const given = await call(roleGrant, { action: "grant", email: " Officer@sim.test ", ibmt_role: "council_official", council_id: "C", reason: why });
  assert.equal(given.status, 200);
  assert.equal(records.RoleGrant[0].subject_id, "O");
  const { body } = await call(roleGrant, { action: "list" });
  assert.equal(body.grants[0].name, "SIM Officer");
  assert.equal(body.grants[0].email, "officer@sim.test");
  assert.equal(body.grants[0].council_name, "SIM Council");
});

test("the email route keeps every refusal: own account, unknown account, missing area", async () => {
  const records = people();
  client(records, admin);
  const grant = (body) => call(roleGrant, { action: "grant", ibmt_role: "council_official", council_id: "C", reason: why, ...body });
  assert.equal((await grant({ email: "ADMIN@sim.test" })).body.code, "SELF_GRANT");
  assert.equal((await grant({ email: "nobody@sim.test" })).status, 404);
  // An unknown email never falls back to an id sent alongside it.
  assert.equal((await grant({ email: "nobody@sim.test", subject_id: "O" })).status, 404);
  assert.equal((await grant({ email: "officer@sim.test", ibmt_role: "district_commissioner" })).status, 422);
  assert.equal((await grant({ email: "officer@sim.test", ibmt_role: "regional_commissioner" })).status, 422);
  assert.equal(records.RoleGrant.length, 0);
  client(records, records.User[1]);
  assert.equal((await grant({ email: "officer@sim.test" })).status, 403);
});

test("every ledger account the payment engine posts to has a name in both languages", async () => {
  const { ACCOUNT_LABEL } = await import("../src/lib/money.js");
  const { ACCOUNT_BY_SPLIT_KEY } = await import("../base44/shared/r7.ts");
  const used = new Set(Object.values(ACCOUNT_BY_SPLIT_KEY));
  for (const file of ["r7.ts", "stage2Settlement.ts"])
    for (const m of readFileSync(new URL(`../base44/shared/${file}`, import.meta.url), "utf8").matchAll(/account: ?["']([a-z_]+)["']/g)) used.add(m[1]);
  assert.deepEqual([...used].filter((key) => !ACCOUNT_LABEL[key]?.en || !ACCOUNT_LABEL[key]?.sw), []);
});
