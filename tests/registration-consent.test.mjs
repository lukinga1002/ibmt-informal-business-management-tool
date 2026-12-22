import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), "utf8");

test("only the landlord themself changes their consent log; a helper's tick stays on the case", () => {
  const source = read("base44/functions/registerUnit/entry.ts");
  const guard = source.indexOf("if (landlordId === user.id)");
  assert.ok(guard > 0);
  assert.ok(source.indexOf("recordRegistrationConsent(", guard) > guard);
  assert.ok(source.indexOf("recordRegistrationConsent(") < source.indexOf("RentalUnit.create("), "consent is recorded before any data is stored");
  const register = read("base44/functions/landlordRegister/entry.ts");
  assert.ok(register.indexOf("recordRegistrationConsent(svc.Consent, user.id") < register.indexOf("svc.Property.create("));
});

test("both registration forms start the council box at the current choice and say that unticking withdraws", () => {
  const join = read("src/pages/rent/Join.jsx");
  const wizard = read("src/components/rent/registration/RegistrationWizard.jsx");
  assert.match(join, /useCouncilSharingChoice\(setConsent\)/);
  assert.match(wizard, /useCouncilSharingChoice\(setConsent, \{ enabled: channel === 'self' \}\)/, "a helper's own choice never prefills someone else's form");
  for (const form of [join, wizard]) assert.match(form, /join\.consent\.sharingCurrent/);
  // The wording changed, so its version did too.
  assert.match(join, /CONSENT_TEXT_VERSION = 'join-consent-2'/);
  // wizard-consent-3: the council-sharing line no longer doubles "council" (English journey, 2026-12-21).
  assert.match(wizard, /CONSENT_TEXT_VERSION = 'wizard-consent-3'/);
  for (const lang of ["en", "sw"]) {
    assert.ok(JSON.parse(read(`src/i18n/${lang}.json`)).join.consent.sharingCurrent.length > 40);
  }
});
