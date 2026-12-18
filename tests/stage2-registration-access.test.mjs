import test from "node:test";
import assert from "node:assert/strict";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { registerHooks } from "node:module";

registerHooks({
  resolve(specifier, context, next) {
    if (specifier === "npm:@base44/sdk@0.8.54")
      return { url: "data:text/javascript,export const createClientFromRequest = () => globalThis.stage2TestClient;", shortCircuit: true };
    return next(specifier, context);
  },
});

const load = async (name) => {
  const url = new URL(`../base44/functions/${name}/entry.ts`, import.meta.url);
  return existsSync(url) ? (await import(url)).default : async () => Response.json({ code: "MISSING_FUNCTION" }, { status: 404 });
};
const queue = await load("registrationQueue");
const decide = await load("decideRegistration");
const decideOld = await load("decideOwnership");
const registerUnit = await load("registerUnit");
const roleGrant = await load("roleGrant");
const verifyCertificate = await load("verifyCertificate");

const entityDir = new URL("../base44/entities/", import.meta.url);
const entityNames = readdirSync(entityDir).filter((f) => f.endsWith(".jsonc")).map((f) => f.slice(0, -6));
const schema = (name) => JSON.parse(readFileSync(new URL(`${name}.jsonc`, entityDir), "utf8").replace(/^\s*\/\/.*$/gm, ""));
const rules = Object.fromEntries(entityNames.map((name) => [name, schema(name).rls || {}]));

/** The platform's access rules, with the user's own (self-editable) profile filling the templates. */
const pathOf = (object, path) => path.split(".").reduce((value, key) => value?.[key], object);
function fill(value, user) {
  if (typeof value !== "string") return value;
  const whole = value.match(/^\{\{user\.([^}]+)\}\}$/);
  return whole ? pathOf(user, whole[1]) : value;
}
function allowed(rule, row, user) {
  if (rule === undefined || rule === true) return true;
  if (!rule) return false;
  return Object.entries(rule).every(([key, expected]) => {
    if (key === "$or") return expected.some((r) => allowed(r, row, user));
    if (key === "$and") return expected.every((r) => allowed(r, row, user));
    if (key === "user_condition") return Object.entries(expected).every(([k, v]) => pathOf(user, k) === v);
    const actual = key.startsWith("data.") ? row[key.slice(5)] : row[key];
    if (expected && typeof expected === "object" && "$in" in expected) {
      const list = fill(expected.$in, user);
      return Array.isArray(list) && list.map((v) => fill(v, user)).includes(actual);
    }
    const wanted = fill(expected, user);
    return wanted !== undefined && actual === wanted;
  });
}

const SIM = { id: "sim", name: "SIM council", code: "SIM-TEST", region: "SIM region", district: "SIM district" };
const OTHER = { id: "other", name: "Other council", region: "SIM region", district: "Other district" };
const WARD = "SIMULATION - Test Ward";
const caseRow = (over = {}) => ({
  id: "case", case_ref: "REG-1", unit_id: "unit", unit_ref: "IBMT-UNIT-1", landlord_id: "L", landlord_name: "SIM Landlord",
  landlord_phone: "0700000001", channel: "self", status: "submitted", ward: WARD, council_id: "sim", district: SIM.district,
  consent: { core: true }, evidence: [{ kind: "title_deed", uri: "private/secret-file" }], created_by_id: "service", ...over,
});

function world(user, records = {}) {
  records.Council ||= [SIM, OTHER];
  for (const name of ["RoleGrant", "VerificationCase", "RentalUnit", "OwnershipEvidence", "AuditLog", "User", "AccessLog"]) records[name] ||= [];
  const query = (row, q) => Object.entries(q).every(([k, v]) => (v && typeof v === "object" && "$in" in v ? v.$in.includes(row[k]) : v && typeof v === "object" ? true : row[k] === v));
  const entity = (name, scoped) => {
    const may = (op, row) => !scoped || allowed(rules[name]?.[op], row, user);
    const refuse = () => { throw Object.assign(Error("Permission denied"), { status: 403 }); };
    const pages = (rows) => Object.assign(rows, { items: rows });
    const find = (id) => { const row = (records[name] || []).find((r) => r.id === id); if (!row || !may("read", row)) throw Object.assign(Error("Not found"), { status: 404 }); return row; };
    return {
      get: async (id) => ({ ...find(id) }),
      filter: async (q = {}) => pages((records[name] || []).filter((r) => query(r, q) && may("read", r)).map((r) => ({ ...r }))),
      list: async () => pages((records[name] || []).filter((r) => may("read", r))),
      count: async (q = {}) => (records[name] || []).filter((r) => query(r, q) && may("read", r)).length,
      create: async (data) => {
        const row = { ...data, id: `${name}-${(records[name] ||= []).length + 1}`, created_by_id: scoped ? user.id : "service", created_date: "2026-12-16T08:00:00.000Z" };
        if (!may("create", row)) refuse();
        records[name].push(row);
        return row;
      },
      update: async (id, data) => { const row = find(id); if (!may("update", row)) refuse(); return Object.assign(row, data); },
      // As hosted: atomic per record, and `field: null` matches a missing field (shared/recordClaim.ts).
      updateMany: async (q, change) => {
        const hits = (records[name] || []).filter((r) => may("update", r) && Object.entries(q).every(([k, v]) => (v === null ? r[k] == null : query(r, { [k]: v }))));
        for (const row of hits) Object.assign(row, change.$set);
        return { updated: hits.length };
      },
      bulkCreate: async (rows) => {
        for (const data of rows) {
          const row = { ...data, id: `${name}-${(records[name] ||= []).length + 1}`, created_by_id: scoped ? user.id : "service", created_date: "2026-12-16T08:00:00.000Z" };
          if (!may("create", row)) refuse();
          records[name].push(row);
        }
        return rows;
      },
    };
  };
  const handles = (scoped) => new Proxy({}, { get: (_, name) => entity(name, scoped) });
  const app = { auth: { me: async () => user }, entities: handles(true), asServiceRole: { entities: handles(false) } };
  return { app, records, call: async (fn, body) => {
    globalThis.stage2TestClient = app;
    const res = await fn(new Request("http://local/fn", { method: "POST", body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
  } };
}

const GRANTED = ["council_official", "mtaa_officer", "district_commissioner", "regional_commissioner", "district_official", "tra_admin", "ward_reporter", "agent", "operator", "super_admin"];
const pretender = (role) => ({ id: "X", role: "user", full_name: "SIM Pretender", data: { ibmt_role: role, council_id: "sim", ward_ids: [WARD], district: SIM.district, region: SIM.region, business_id: "B" } });
const officer = { id: "M", role: "user", full_name: "SIM Officer", data: {} };
const grant = { id: "g", subject_id: "M", ibmt_role: "mtaa_officer", council_id: "sim", ward_ids: [WARD], status: "active" };
const admin = { id: "A", role: "admin", full_name: "SIM Admin", data: {} };

// A user can rewrite their whole profile (proved on hosted, 2026-11-12), so no
// access rule may trust anything in it.
test("no access rule, on a record or a field, trusts the self-editable profile", () => {
  for (const name of entityNames) {
    const text = JSON.stringify([rules[name], Object.values(schema(name).properties).map((p) => p?.rls || null)]);
    assert.doesNotMatch(text, /user\.data\.|"data\.ibmt_role"/, name);
  }
});

test("writing any official role into your own profile opens no one else's record", () => {
  const row = { id: "r", created_by_id: "L", landlord_id: "L", tenant_id: "T", agent_id: "AG", subject_id: "L", council_id: "sim", ward: WARD, district: SIM.district, region: SIM.region, status: "submitted" };
  // Reference data anyone signed in may read; it holds nothing about a person.
  const reference = ["Council", "ModuleSettings", "PolicyRule", "PolicyVersion", "RetentionPolicy", "TaxRule"];
  for (const role of GRANTED) for (const name of entityNames) {
    for (const op of ["read", "update", "delete"]) {
      if (name === "User" || (op === "read" && reference.includes(name))) continue;
      assert.equal(allowed(rules[name][op], row, pretender(role)), false, `${role} ${op} ${name}`);
    }
  }
});

test("nobody can write their own registration decision or certificate", async () => {
  for (const user of [{ id: "L", role: "user", data: { ibmt_role: "landlord" } }, pretender("mtaa_officer")]) {
    const { app, records, call } = world(user, { VerificationCase: [caseRow()], RentalUnit: [{ id: "unit", landlord_id: "L", ward: WARD, council_id: "sim" }] });
    const forged = { status: "approved", certificate_no: "IBMT-CERT-FORGED", landlord_id: user.id };
    await assert.rejects(app.entities.VerificationCase.create(forged));
    await assert.rejects(app.entities.VerificationCase.update("case", forged));
    await assert.rejects(app.entities.OwnershipEvidence.create({ unit_id: "unit", status: "approved", landlord_id: user.id }));
    await assert.rejects(app.entities.RentalUnit.update("unit", { agent_id: user.id }));
    assert.equal(records.VerificationCase.some((row) => row.certificate_no), false);
    const check = await call(verifyCertificate, { certificate_no: "IBMT-CERT-FORGED" });
    assert.doesNotMatch(JSON.stringify(check.body), /"status":"approved"|"valid":true/);
  }
});

test("the queue reaches a granted officer for their own ward and council only", async () => {
  const records = () => ({
    RoleGrant: [grant],
    VerificationCase: [
      caseRow(),
      caseRow({ id: "samename", council_id: "other" }),
      caseRow({ id: "otherward", ward: "Another ward" }),
      caseRow({ id: "queried", status: "queried" }),
    ],
  });
  const own = await world(officer, records()).call(queue, { action: "cases", status: "submitted" });
  assert.equal(own.status, 200);
  assert.deepEqual(own.body.items.map((row) => row.id), ["case"]);
  for (const secret of ["0700000001", "secret-file", "consent"]) assert.equal(JSON.stringify(own.body).includes(secret), false, secret);
  const all = await world(officer, records()).call(queue, { action: "cases", status: "all" });
  assert.deepEqual(all.body.items.map((row) => row.id), ["case", "queried"]);

  for (const user of [pretender("mtaa_officer"), pretender("council_official"), { id: "L", role: "user", data: { ibmt_role: "landlord" } }])
    for (const action of ["cases", "evidence"])
      assert.equal((await world(user, records()).call(queue, { action })).status, 403);
  const noCouncil = { ...records(), RoleGrant: [{ ...grant, council_id: null }] };
  assert.equal((await world(officer, noCouncil).call(queue, { action: "cases" })).status, 403);
  const revoked = { ...records(), RoleGrant: [{ ...grant, status: "revoked" }] };
  assert.equal((await world(officer, revoked).call(queue, { action: "cases" })).status, 403);
});

test("the evidence queue names the kind of document, never where it is stored", async () => {
  const unit = { id: "unit", unit_ref: "IBMT-UNIT-1", ward: WARD, council_id: "sim", rent_amount: 500000, landlord_id: "L" };
  const doc = { id: "doc", unit_id: "unit", ward: WARD, council_id: "sim", status: "submitted", evidence_kind: "title_deed", evidence_uri: "private/secret-file", created_date: "2026-12-16T08:00:00.000Z" };
  const res = await world(officer, { RoleGrant: [grant], RentalUnit: [unit], OwnershipEvidence: [doc, { ...doc, id: "elsewhere", council_id: "other" }] }).call(queue, { action: "evidence" });
  assert.deepEqual(res.body.items.map((row) => row.id), ["doc"]);
  assert.equal(JSON.stringify(res.body).includes("secret-file"), false);
});

test("an officer decides in their own ward and council, and never their own property", async () => {
  const body = { case_id: "case", decision: "approved", reason: "SIM documents reviewed" };
  const units = () => [{ id: "unit", landlord_id: "L", ward: WARD, council_id: "sim" }];
  const elsewhere = world(officer, { RoleGrant: [grant], VerificationCase: [caseRow({ council_id: "other" })], RentalUnit: units() });
  assert.equal((await elsewhere.call(decide, body)).body.code, "JURISDICTION", "same ward name, different council");
  const own = world(officer, { RoleGrant: [grant], VerificationCase: [caseRow({ landlord_id: "M" })], RentalUnit: units() });
  assert.equal((await own.call(decide, body)).body.code, "SELF_DECISION");
  assert.equal(own.records.VerificationCase[0].status, "submitted");
  const fake = world(pretender("mtaa_officer"), { VerificationCase: [caseRow()], RentalUnit: units() });
  assert.equal((await fake.call(decide, body)).status, 403);
  assert.equal((await fake.call(decideOld, { id: "unit", decision: "approved", reason: body.reason })).status, 403);
  const right = world(officer, { RoleGrant: [grant], VerificationCase: [caseRow()], RentalUnit: units() });
  const done = await right.call(decide, body);
  assert.equal(done.status, 200, JSON.stringify(done.body));
  assert.equal(right.records.VerificationCase[0].status, "approved");
  assert.equal(right.records.RentalUnit[0].verification_status, "verified");
});

test("the older wizard registers only where the council, region, district and ward agree", async () => {
  const landlord = { id: "L", role: "user", full_name: "SIM Landlord", data: { ibmt_role: "landlord" } };
  const body = (over = {}) => ({
    channel: "self", council_id: "sim", region: SIM.region, district: SIM.district, ward: WARD, mtaa: "SIM street", address: "SIM house 1, SIM street", rent_amount: 500000,
    evidence: [{ kind: "title_deed", uri: "private/sim" }], consent: { core: true, language: "sw", text_version: "wizard-consent-1" }, ...over,
  });
  for (const [over, code] of [
    [{ council_id: "missing" }, "COUNCIL_UNKNOWN"],
    [{ council_id: "" }, "COUNCIL_UNKNOWN"],
    [{ district: "Kinondoni" }, "JURISDICTION_MISMATCH"],
    [{ region: "" }, "JURISDICTION_MISMATCH"],
    [{ ward: "Sinza" }, "JURISDICTION_MISMATCH"],
  ]) {
    const { records, call } = world(landlord);
    const res = await call(registerUnit, body(over));
    assert.equal(res.body.code, code, JSON.stringify(over));
    assert.equal(records.RentalUnit.length + records.VerificationCase.length, 0);
  }
  // Under the platform's own rules, the registration is written and the landlord can still read it.
  const { app, records, call } = world(landlord);
  const res = await call(registerUnit, body());
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(records.VerificationCase[0].status, "submitted");
  assert.equal(records.VerificationCase[0].consent.language, "sw");
  assert.equal((await app.entities.VerificationCase.filter({})).length, 1);
  assert.equal((await app.entities.RentalUnit.filter({})).length, 1);
});

test("a ward officer role needs a council as well as wards", async () => {
  const { records, call } = world(admin, { User: [{ id: "M", email: "m@sim.test", data: {} }] });
  const base = { action: "grant", email: "m@sim.test", ibmt_role: "mtaa_officer", ward_ids: [WARD], reason: "SIM officer for the test ward" };
  assert.equal((await call(roleGrant, base)).status, 422);
  assert.equal(records.RoleGrant.length, 0);
  const ok = await call(roleGrant, { ...base, council_id: "sim" });
  assert.equal(ok.status, 200, JSON.stringify(ok.body));
});

test("screens read official queues through functions, and both forms use the councils this app holds", () => {
  const src = (p) => readFileSync(new URL(`../src/${p}`, import.meta.url), "utf8");
  assert.doesNotMatch(src("pages/rent/ward/Verification.jsx"), /entities\.VerificationCase/);
  assert.match(src("api/platform.js"), /approve: 'approved', query: 'queried', reject: 'rejected'/);
  for (const form of ["pages/rent/Join.jsx", "components/rent/registration/RegistrationWizard.jsx", "components/rent/join/JoinProfile.jsx"]) {
    assert.doesNotMatch(src(form), /PILOT_COUNCILS/, form);
  }
  for (const form of ["pages/rent/Join.jsx", "components/rent/registration/RegistrationWizard.jsx"]) assert.match(src(form), /useCouncilChoices\(\)/, form);
});
