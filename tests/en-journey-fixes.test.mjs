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

// Defects found on the English journey at 375 px, 2026-12-21/22 (docs/STAGE2_REVIEW_PACKAGE.md).
const registerUnit = (await import("../base44/functions/registerUnit/entry.ts")).default;
const payout = (await import("../base44/functions/stage2Payout/entry.ts")).default;
const queue = (await import("../base44/functions/registrationQueue/entry.ts")).default;
const { personNameOf } = await import("../base44/shared/personName.ts");
const { maskName, publicCertificateView } = await import("../base44/shared/registration.ts");
const { leasePartyName } = await import("../base44/shared/leaseTemplate.ts");
const browser = await import("../src/lib/personName.js");

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");
const json = (path) => JSON.parse(read(path));
const WARD = "SIMULATION - Test Ward";
const COUNCIL = { id: "sim", name: "SIMULATION - Test Council", region: "SIM region", district: "SIM district" };

function world(user, records = {}) {
  records.Council ||= [COUNCIL];
  let n = 0;
  const match = (row, q) => Object.entries(q).every(([k, v]) => (v && typeof v === "object" && "$in" in v ? v.$in.includes(row[k]) : v && typeof v === "object" ? true : row[k] === v));
  const entity = (name) => ({
    get: async (id) => {
      const row = (records[name] ||= []).find((r) => r.id === id);
      if (!row) throw Object.assign(Error("Not found"), { status: 404 });
      return { ...row };
    },
    filter: async (q = {}, sort, limit = 100, skip = 0) => {
      const rows = (records[name] ||= []).filter((r) => match(r, q)).map((r) => ({ ...r }));
      return sort && typeof sort === "object" ? { items: rows } : rows.slice(skip, skip + limit);
    },
    list: async () => [...(records[name] ||= [])],
    count: async (q = {}) => (records[name] ||= []).filter((r) => match(r, q)).length,
    create: async (data) => {
      const row = { ...data, id: `${name}-${++n}`, created_date: new Date(Date.now() + n).toISOString() };
      (records[name] ||= []).push(row);
      return { ...row };
    },
    update: async (id, data) => Object.assign((records[name] ||= []).find((r) => r.id === id), data),
    updateMany: async (q, change) => {
      const hits = (records[name] ||= []).filter((r) => Object.entries(q).every(([k, v]) => (v === null ? r[k] == null : r[k] === v)));
      for (const row of hits) Object.assign(row, change.$set);
      return { updated: hits.length };
    },
    bulkCreate: async (rows) => { for (const r of rows) (records[name] ||= []).push({ ...r, id: `${name}-${++n}` }); return rows; },
  });
  const entities = new Proxy({}, { get: (_, name) => entity(name) });
  const app = { auth: { me: async () => user }, entities, asServiceRole: { entities } };
  return {
    records,
    call: async (fn, body) => {
      globalThis.stage2TestClient = app;
      const res = await fn(new Request("http://local/fn", { method: "POST", body: JSON.stringify(body) }));
      return { status: res.status, body: await res.json() };
    },
  };
}

const registration = (over = {}) => ({
  channel: "self", council_id: "sim", region: COUNCIL.region, district: COUNCIL.district, ward: WARD, mtaa: "SIM street",
  address: "SIM house 10, SIM street", rent_amount: 400000, evidence: [{ kind: "title_deed", uri: "private/sim" }],
  consent: { core: true, council_sharing: true, language: "en", text_version: "wizard-consent-3" }, ...over,
});
const emailNamed = { id: "L", role: "user", full_name: "sim+ibmt-landlord", email: "sim+ibmt-landlord@example.test", data: { ibmt_role: "landlord" } };

test("an email address or its first part is never taken as a person's name", () => {
  for (const name of [personNameOf, browser.personNameOf]) {
    assert.equal(name("sim+ibmt-landlord", "sim+ibmt-landlord@example.test"), "");
    assert.equal(name("someone@example.test"), "");
    assert.equal(name("simlandlord", "simlandlord@example.test"), "", "the bare first part of the email is not a name");
    assert.equal(name("Al"), "", "too short to be a full name");
    assert.equal(name("  Amina   Juma  "), "Amina Juma");
  }
  assert.equal(leasePartyName({ full_name: "sim+ibmt-landlord", email: "sim+ibmt-landlord@example.test" }), "");
});

test("the public certificate check masks one-word names and shows no email-like name at all", () => {
  assert.equal(maskName("sim+ibmt-landlord"), "—", "the defect seen on IBMT-CERT-2026-01006");
  assert.equal(maskName("Amina"), "A••••");
  assert.equal(maskName("Amina Juma Said"), "Amina J••• S•••");
  assert.equal(maskName(""), "—");
  const view = publicCertificateView({ certificate_no: "C", landlord_name: "sim+ibmt-landlord", address: "secret", rent_amount: 1 });
  assert.equal(view.landlord_display, "—");
  assert.ok(!("address" in view) && !("rent_amount" in view));
});

test("registration needs a real name: the email name is refused and nothing is written", async () => {
  const { records, call } = world(emailNamed);
  const res = await call(registerUnit, registration());
  assert.equal(res.status, 422, JSON.stringify(res.body));
  assert.equal(res.body.code, "NAME_REQUIRED");
  assert.equal((records.RentalUnit || []).length + (records.VerificationCase || []).length + (records.Consent || []).length, 0);
});

test("registration records the typed name and a ticked council-sharing box as a grant", async () => {
  const { records, call } = world(emailNamed, {
    // The landlord had withdrawn sharing earlier, as on the English journey.
    Consent: [{ id: "old", subject_id: "L", purpose: "council_sharing", granted: false, withdrawn_at: "2026-11-12T08:00:00.000Z", created_date: "2026-11-12T08:00:00.000Z", version: "consent-2026.1" }],
  });
  const res = await call(registerUnit, registration({ landlord_name: "SIM Test Landlord" }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.equal(records.RentalUnit[0].landlord_name, "SIM Test Landlord");
  assert.equal(records.VerificationCase[0].landlord_name, "SIM Test Landlord");
  assert.deepEqual(res.body.consent_received, { core: true, council_sharing: true });
  const sharing = records.Consent.filter((r) => r.purpose === "council_sharing").sort((a, b) => (a.created_date < b.created_date ? 1 : -1))[0];
  assert.equal(sharing.granted, true);
  assert.equal(sharing.language, "en");
  assert.equal(sharing.version, "wizard-consent-3");
});

test("an unticked box is reported back as off, so the landlord sees what was recorded", async () => {
  const { call } = world({ ...emailNamed, full_name: "SIM Test Landlord" });
  const res = await call(registerUnit, registration({ consent: { core: true, council_sharing: false, language: "en", text_version: "wizard-consent-3" } }));
  assert.equal(res.status, 200, JSON.stringify(res.body));
  assert.deepEqual(res.body.consent_received, { core: true, council_sharing: false });
});

test("the officer queue does not show an email name as the landlord", async () => {
  const officer = { id: "A", role: "admin", full_name: "SIM Admin", data: {} };
  const { call } = world(officer, {
    VerificationCase: [{ id: "case", case_ref: "R", unit_id: "u", landlord_id: "L", landlord_name: "sim+ibmt-landlord", channel: "self", status: "submitted", ward: WARD, council_id: "sim", district: COUNCIL.district, created_date: "2026-12-21T06:47:00.000Z" }],
  });
  const res = await call(queue, {});
  assert.equal(res.status, 200, JSON.stringify(res.body));
  const rows = res.body.cases || res.body.items || res.body.queue || [];
  assert.ok(rows.length, JSON.stringify(res.body).slice(0, 300));
  assert.equal(rows[0].landlord_name, null);
});

test("a reviewer links units picked from a list, and only verified units", async () => {
  const admin = { id: "A", role: "admin", full_name: "SIM Admin", email: "admin@example.test", data: {} };
  const unit = (id, over = {}) => ({ id, unit_ref: `IBMT-UNIT-${id}`, landlord_id: "L", landlord_name: "sim+ibmt-landlord", council_id: "sim", district: "D", ward: WARD, mtaa: "M", address: "secret", rent_amount: 1, verification_status: "verified", ...over });
  const { records, call } = world(admin, { RentalUnit: [unit("u1"), unit("u2", { verification_status: "pending" }), unit("u3", { property_id: "p" })], Property: [], PayoutAccountChange: [] });
  const list = await call(payout, { action: "unlinkedUnits" });
  assert.equal(list.status, 200, JSON.stringify(list.body));
  assert.deepEqual(list.body.units.map((u) => u.id), ["u1"], "only verified units not yet in a building");
  assert.equal(list.body.units[0].owner, null, "no email name");
  assert.ok(!("address" in list.body.units[0]) && !("rent_amount" in list.body.units[0]));

  const refused = await call(payout, { action: "prepareProperty", name: "SIM building", unit_ids: ["u2"] });
  assert.equal(refused.body.code, "UNIT_NOT_VERIFIED");
  const missing = await call(payout, { action: "prepareProperty", name: "SIM building", unit_ids: ["nope"] });
  assert.equal(missing.body.code, "UNIT_NOT_VERIFIED");
  assert.equal(records.Property.length, 0);

  const linked = await call(payout, { action: "prepareProperty", name: "SIM building", unit_ids: ["u1"] });
  assert.equal(linked.status, 200, JSON.stringify(linked.body));
  assert.equal(records.RentalUnit[0].property_id, linked.body.property_id);

  const landlord = { id: "L", role: "user", full_name: "SIM Landlord", data: { ibmt_role: "landlord" } };
  const { call: asLandlord } = world(landlord, { RentalUnit: [unit("u1")] });
  assert.equal((await asLandlord(payout, { action: "unlinkedUnits" })).status, 403);
});

test("the screens: name field, consent shown back, unit picker, roster saved message, wording fixes", () => {
  const wizard = read("src/components/rent/registration/RegistrationWizard.jsx");
  assert.match(wizard, /wizard\.yourName/);
  assert.match(wizard, /setConsent\(\(prior\) => \(\{ \.\.\.prior, council_sharing: checked \}\)\)/, "the tick is applied to the latest state");
  assert.match(wizard, /wizard\.summary\.consentSharing/);
  assert.match(wizard, /consent_received/);
  assert.match(wizard, /CONSENT_TEXT_VERSION = 'wizard-consent-3'/, "the sharing wording changed, so its version did");

  const panel = read("src/components/money/Stage2PayoutPanel.jsx");
  assert.doesNotMatch(panel, /split\(";"\)/, "no typed record ids");
  assert.match(panel, /unlinkedUnits/);
  assert.match(panel, /payout\.doneRoster/);

  for (const lang of ["en", "sw"]) {
    const t = json(`src/i18n/${lang}.json`);
    assert.doesNotMatch(t.wizard.consentSharing, /council\} council|halmashauri ya \{council\}/i, `${lang}: no doubled "council"`);
    for (const key of ["yourName", "nameHint", "sharingRecordedOn", "sharingRecordedOff"]) assert.ok(t.wizard[key], `${lang}.wizard.${key}`);
    for (const key of ["owner", "consentCore", "consentSharing", "yes", "no"]) assert.ok(t.wizard.summary[key], `${lang}.wizard.summary.${key}`);
    for (const key of ["doneRoster", "unlinkedTitle", "unlinkedHint", "unlinkedEmpty", "unlinkedLoad"]) assert.ok(t.payout[key], `${lang}.payout.${key}`);
    assert.ok(t.errors.NAME_REQUIRED && t.wardVerify.nameMissing);
  }
  // The page promised a wait for every new account; the wait is for a changed account (PAYMENTS_RISKS P-08).
  assert.match(json("src/i18n/en.json").payoutsPage.lede, /changed account waits/);
});

test("a role change never erases the language the person chose", () => {
  const context = read("src/api/IBMTContext.jsx");
  const setRole = context.slice(context.indexOf("const setRole = useCallback"), context.indexOf("const setTheme"));
  assert.doesNotMatch(setRole, /clearLang/);
});

test("the reviewer's owner list labels an owner by name, never by the email name", async () => {
  const admin = { id: "A", role: "admin", full_name: "SIM Admin", email: "admin@example.test", data: {} };
  const users = [admin, { id: "L", full_name: "sim+ibmt-landlord", email: "sim+ibmt-landlord@example.test" }, { id: "C", full_name: "SIM Co Owner", email: "co@example.test" }];
  const { call } = world(admin, { User: users, Property: [{ id: "p", landlord_id: "L" }], PayoutAccountChange: [], PolicyRule: [] });
  const read = await call(payout, { action: "read", property_id: "p" });
  assert.equal(read.status, 200, JSON.stringify(read.body));
  assert.deepEqual(read.body.reviewer_owners, [{ owner_id: "L", name: null, email: "sim+ibmt-landlord@example.test" }]);
  const found = await call(payout, { action: "findOwner", property_id: "p", email: "co@example.test" });
  assert.equal(found.body.owner.name, "SIM Co Owner");

  const roster = readFileSync(new URL("../src/components/money/OwnerRoster.jsx", import.meta.url), "utf8");
  assert.match(roster, /payout\.ownerPhoneUnnamed/);
  assert.doesNotMatch(roster, /owner\.name \|\| owner\.email/, "the email is a hint, never the label");
  for (const lang of ["en", "sw"]) assert.ok(json(`src/i18n/${lang}.json`).payout.ownerPhoneUnnamed);
});
