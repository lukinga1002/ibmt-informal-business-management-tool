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

const recordArchive = (await import("../base44/functions/recordArchive/entry.ts")).default;
const stage2Payout = (await import("../base44/functions/stage2Payout/entry.ts")).default;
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

// Archiving a duplicate property left by a test run (founder decision, 2026-12-19).
const ADMIN = { id: "A", role: "admin", full_name: "SIM Admin", data: {} };
const LANDLORD = { id: "L", role: "user", full_name: "SIM Test Landlord", data: {} };
const prop = (id, extra = {}) => ({ id, property_ref: "SIM-PROP-reg-sim004", landlord_id: "L", name: "SIM-004", council_id: "c", district: "d", ward: "w", created_date: "2026-11-12T10:20:12Z", ...extra });
const unitOf = (id, propertyId) => ({ id, property_id: propertyId, landlord_id: "L", unit_ref: "IBMT-UNIT-2026-94777020", unit_name: "SIM-004-A", council_id: "c", district: "d", ward: "w", status: "registered" });
const twins = (extra = {}) => ({
  Property: [prop("keep"), prop("dup")],
  RentalUnit: [unitOf("u-keep", "keep"), unitOf("u-dup", "dup")],
  AuditLog: [],
  ...extra,
});
const REASON = "Duplicate left by the race test at 726bf02";

test("only the platform admin can archive a property", async () => {
  const w = world(twins());
  const res = await w.call(recordArchive, LANDLORD, { action: "archive", property_id: "dup", reason: REASON });
  assert.equal(res.status, 403);
  assert.equal(w.records.Property.find((p) => p.id === "dup").archived_at, undefined);
});

test("a record with no live twin is not a duplicate and is never archived", async () => {
  const w = world(twins({ Property: [prop("dup")] }));
  const res = await w.call(recordArchive, ADMIN, { action: "archive", property_id: "dup", reason: REASON });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "NOT_A_DUPLICATE");
  assert.equal(w.records.AuditLog.length, 0);
});

test("a property something still points at is never archived", async () => {
  const w = world(twins({ Lease: [{ id: "lease-1", unit_id: "u-dup" }] }));
  const res = await w.call(recordArchive, ADMIN, { action: "archive", property_id: "dup", reason: REASON });
  assert.equal(res.status, 409);
  assert.equal(res.body.code, "RECORD_IN_USE");
  assert.deepEqual(res.body.links, { Lease: 1 });
  assert.equal(w.records.RentalUnit.find((u) => u.id === "u-dup").archived_at, undefined);
});

test("archiving needs a reason and preview changes nothing", async () => {
  const w = world(twins());
  const short = await w.call(recordArchive, ADMIN, { action: "archive", property_id: "dup", reason: "dup" });
  assert.equal(short.status, 422);
  const look = await w.call(recordArchive, ADMIN, { action: "preview", property_id: "dup" });
  assert.equal(look.status, 200);
  assert.equal(look.body.live_twin.id, "keep");
  assert.deepEqual(look.body.blocking_links, {});
  assert.equal(w.records.AuditLog.length, 0);
});

test("archive hides the duplicate and its units, keeps every row, and restore undoes it", async () => {
  const w = world(twins());
  const res = await w.call(recordArchive, ADMIN, { action: "archive", property_id: "dup", reason: REASON });
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const dup = w.records.Property.find((p) => p.id === "dup");
  assert.ok(dup.archived_at);
  assert.equal(dup.archived_by, "A");
  assert.equal(dup.archived_reason, REASON);
  assert.ok(w.records.RentalUnit.find((u) => u.id === "u-dup").archived_at);
  assert.equal(w.records.Property.find((p) => p.id === "keep").archived_at, undefined);
  assert.equal(w.records.RentalUnit.find((u) => u.id === "u-keep").archived_at, undefined);
  assert.equal(w.records.Property.length, 2, "nothing is deleted");
  assert.deepEqual(w.records.AuditLog.map((r) => r.action).sort(), ["property.archived", "unit.archived"]);

  // The payout picker offers only the live record.
  const picker = await w.call(stage2Payout, LANDLORD, { action: "properties" });
  assert.deepEqual(picker.body.properties.map((p) => p.id), ["keep"]);

  // Archiving the remaining record would leave none: refused.
  const last = await w.call(recordArchive, ADMIN, { action: "archive", property_id: "keep", reason: REASON });
  assert.equal(last.body.code, "NOT_A_DUPLICATE");

  const back = await w.call(recordArchive, ADMIN, { action: "restore", property_id: "dup", reason: "Restored to check the undo works" });
  assert.equal(back.status, 200);
  assert.equal(w.records.Property.find((p) => p.id === "dup").archived_at, null);
  assert.equal(w.records.RentalUnit.find((u) => u.id === "u-dup").archived_at, null);
  assert.equal(w.records.AuditLog.filter((r) => r.action.endsWith(".restored")).length, 2);
});

test("archived records are left out of working lists and never take new units or payments", () => {
  for (const path of [
    "base44/functions/landlordRegister/entry.ts",
    "base44/functions/publicCheck/entry.ts",
    "base44/functions/rentPayment/entry.ts",
    "base44/functions/councilDesk/entry.ts",
    "base44/functions/landlordOverview/entry.ts",
    "base44/functions/stage2Payout/entry.ts",
    "src/api/platform.js",
    "src/pages/rent/Pangisha.jsx",
    "src/pages/rent/landlord/Listings.jsx",
    "src/pages/rent/landlord/Mandates.jsx",
  ]) assert.match(read(path), /!\w+\.archived_at/, path);
  for (const entity of ["Property", "RentalUnit"]) {
    const schema = JSON.parse(read(`base44/entities/${entity}.jsonc`));
    for (const field of ["archived_at", "archived_by", "archived_reason"])
      assert.deepEqual(schema.properties[field].rls, { create: false, update: false }, `${entity}.${field}`);
  }
});
