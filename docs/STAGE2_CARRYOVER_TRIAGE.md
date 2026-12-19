# Stage 2 carried-over findings: triage (2026-12-18, at `a81ae85`)

Each item was re-checked in the code before it was sorted. "Blocks" means it should be fixed before the
simulation is merged or published. "Known limit" means it is written into the release notes and fixed later.

## Blocks the release

| # | Finding | Evidence | Proposed fix |
|---|---|---|---|
| B1 | Certificate numbers come from a count of approved registrations. Two approvals at once get the same number, and a reopened registration lowers the count, so a number already printed can be issued again to another property. `verifyCertificate` then shows the wrong property. | `base44/shared/verification.ts:78-79`, `registration.ts:51` | Reserve the number with the existing `reserveSerials` (as payments and leases do) and refuse a clash; test both cases. |
| B2 | The public tenant join link (`/rent/tenant/join/:code`) saves a 20-digit NIDA number without sign-in, consent or a privacy notice, and no switch turns it off. The landlord's "Pangisha" form also records a tenant's NIDA (third-party data). PDPA s.5(c) minimisation, s.22-23 notice. | `tenantSelfRegister/entry.ts:51-57`, `TenantJoin.jsx:132-139`, `tenantIntake/entry.ts:54` | Founder decision (privacy trade-off). Recommended: switch both off for Stage 2 behind the tenant module flag, which is already off. |
| B3 | A landlord can write a Mandate record directly (database rule allows `landlord_id = me`), so they can mark an agent "active" without the licence check. An active mandate adds agent commission to the payment split. | `Mandate.jsonc:156-158`, `paymentFacts.ts:25-30`, `agentMandate/entry.ts:125` | Database rule: create/update by admin only; the function writes with the service role after its checks; test that a direct write is refused. |
| B4 | QR images are drawn by `api.qrserver.com`, so every lease and certificate verification link is sent to a third party abroad (PDPA s.31). | `LeaseQr.jsx:13`, `certificate/Own.jsx:68`, `receiptPdf.js:4` | Draw the QR in the browser with a local library; no outside request. |

## Small, fix now

| # | Finding | Proposed fix |
|---|---|---|
| S1 | A payment interrupted after it turns "succeeded" but before the ledger is written is completed by the next callback or status check, but nothing flags it in the meantime. | The alerts view lists succeeded payments with no ledger entries. |
| S2 | Officials' views of the registration queue (landlords' personal data) are not written to the AccessLog. | Log each queue read: who, which ward, when, how many records. |

## Closed by earlier work

| Finding | Closed by |
|---|---|
| Commission charged on two unpaid payments for one tenancy | `8db4b9b`: only one open payment per tenancy. |
| English-only landlord registration messages | Every error code it returns has a Swahili translation (checked against `src/i18n/sw.json`). |

## Known limits for this release (documented, fixed later)

| Finding | Why it can wait |
|---|---|
| Direct owner writes on Permit, Listing, SecurityDeposit | No payment or split reads them; permits are switched off. Fix when those modules return. |
| Ward is free text | A misspelt ward reaches no officer (fails closed), it is never shown to the wrong one. Replace with a ward list. |
| Plain 500 when a host read limit is hit | Wording only; no data is changed. |
| Roles granted by one admin (no second approver) | Test app only; needed before real data. (Whether every grant is audit-logged was not re-checked in this triage.) |
| District council Swahili wording | Goes to the native Swahili review. |

## Founder or lawyer decisions (not code)

- Public repository: it shows the app id and function code (not re-scanned for secrets in this triage). Make it private before real data.
- Hosting location, retention periods and consent wording (PDPA s.28, s.31-32).
- The three lease questions: Stage 1 payment wording, bilingual lease, approval without ownership documents.

## Status (2026-12-18)

B1-B4, S1 and S2 are fixed in `8ad3694` (9 new tests, each failing on the previous code; 205/205, lint and
build clean) and deployed to the test app (bundle `index-DAcXbFOD.js`, 48 functions, no production id in `dist`).

Live checks, landlord account and signed out:

| Fix | Live result |
|---|---|
| B2 join link | `/rent/tenant/join/<code>`: `tenantSelfRegister` 403, page shows "Huduma hii haipatikani kwa sasa"; no NIDA text. |
| B2 Pangisha | Form fields: unit, tenant name, phone, rent, start date, notes; no NIDA. |
| B4 QR | Signed lease IBMT-LSE-2026-000003: QR is a `data:image/png` drawn in the page; 0 requests to api.qrserver.com. |
| B1 certificate | 2026-12-19, official 2, SW at 375 px: approval of IBMT-REG-2026-73151518 (unit IBMT-UNIT-2026-94777026) saved by the founder, `decideRegistration` 200, notice "Cheti IBMT-CERT-2026-01005 kimetolewa…". "Zote" lists five approved cases with five different numbers, 01001-01005. |
| S2 queue read | Same session: `registrationQueue` 200 with logging on; the queue showed all three cases. |
| S2 landlord side | SIM Test Landlord, `/privacy`, SW at 375 px: "Nani alifungua kumbukumbu zangu" lists 7 entries: 3 at 08:27:51 (the three waiting cases) and 4 at 08:29:11 (approved cases first shown under "Zote"). No officer name or id shown. **Defect:** each entry shows raw English and codes on the Swahili screen ("mtaa_officer", "Registration verification", "VerificationCase") and leaves out the office and the case reference. |

Not yet checked live: B3 (needs a direct-write attempt), S1 (needs an
unposted payment; covered by tests), S2 checked live; its display defect was fixed in `7bebe44` (see below).

New known limit: a `ledger_missing` alert is resolved only by the partner repeating its success message; the
screens no longer offer that button on succeeded payments. Acceptable for the simulation.

### Access history display, live (2026-12-19, `7bebe44`, bundle `index-LveFWcIn.js`)

SIM Test Landlord, `/privacy`, SW at 375 px: the seven entries now read as one line, "Afisa wa Mtaa ·
SIMULATION - Test Ward", "Kukagua usajili wa nyumba", "Usajili (7): IBMT-REG-2026-71091610, … na 3 zaidi".
No raw codes or English on the screen; no officer named; no overflow. English labels are covered by tests.

### Cosmetic fixes, live (2026-12-19, `11dedfc`, bundle `index-_Niy-8xl.js`)

| Item | Result |
|---|---|
| Language switch twice at about 650 px | SIM Test Landlord, SW: one visible switch at 375, 650 and 1024 px; no sideways scroll. **PASS** |
| Lease parties by email prefix | Tenant lease-opening form (seen at 650 px) now asks "Jina lako kamili*" with the hint "Kama lilivyo kwenye kitambulisho chako…". Landlord name comes from the checked registration. The full claim (tenant opens draft IBMT-LSE-2026-000004 and sees both names in clause 1) is covered by tests; live check still to do. Signed leases 000001-000003 keep their original wording by design. |
| Duplicate SIM-004 in the building list | Not a code defect: a second property record left by an earlier test run and kept as evidence. Founder decision: keep, or archive it. |
| No language switch on `/login` | Base44-hosted page; not changeable from app code. Known limit. |

### Duplicate SIM-004: evidence recorded before archiving (2026-12-19)

Founder decision (2026-12-19): archive the duplicate. Archiving hides it from working lists; nothing is
deleted, the audit log records who and why, and Restore undoes it. Recorded here first, from the race-test
read-back at `726bf02` (SIM Test Landlord, 2026-11-12):

| Record | Property id | Unit id | Unit ref | Unit created (UTC) | Outcome |
|---|---|---|---|---|---|
| Original | `6af592dc979d72db1f13bc11` | `6af592dc1e927120c0eaba9b` | IBMT-UNIT-2026-94777020 | 2026-11-12 10:20:12.746 | Stays live |
| Duplicate | `6af592dcd2cc16bb2ed37a78` | `6af592dc122c797c01e22d58` | IBMT-UNIT-2026-94777020 | 2026-11-12 10:20:12.842 | To archive |

Both: name "SIM-004", reference `SIM-PROP-reg-sim004-mwdecowy-race`, unit "SIM-004-A", rent 180,000 TZS,
status registered, unverified, owner `6af552eac386ecee59489547` (SIM Test Landlord). This pair is the evidence
that the race check FAILED at `726bf02`; the retest at `b18100b` passed (see the race row above).

The tool (`recordArchive`, admin only) refuses unless a live record with the same reference and owner remains
and nothing binds a person or moves money through the duplicate (lease, tenancy, rent payment, listing,
mandate, intake, viewing, payout roster, settlement, recovery exception, open registration check).

**Result (2026-12-19, test app, live bundle `index-BWVKg_fI.js` from `ad59d8c`):**

| Step | Who | Evidence |
|---|---|---|
| Read-only check of the duplicate `…2ed37a78` | Agent, signed in as the founder's admin account at `/rent/sim` | Live twin with the same reference and owner found; no blocking links; Archive enabled |
| Reason entered | Agent | "Duplicate left by the race test at 726bf02; original 6af592dc979d72db1f13bc11 stays live" |
| Archive pressed | Founder (admin) | Notice "Imehifadhiwa kando. Hakuna kilichofutwa." |
| Re-check of the duplicate | Agent | Stored "Ilihifadhiwa kando: 19 Des 2026, 14:11" (EAT) with the reason above; Restore ("Rudisha") now offered |
| Read-only check of the original `…f13bc11` | Agent | Not archived; guard refuses it: "Hakuna pacha hai: hii si nakala na haiwezi kuhifadhiwa kando." |
| Landlord payout picker (`/rent/landlord/payouts`) | Agent, signed in as SIM Test Landlord | 9 buildings; SIM-004 listed once, option value `6af592dc979d72db1f13bc11` (the original) |
| Landlord unit picker (`/rent/landlord/mandates`, all 14 units) | Agent, signed in as SIM Test Landlord | IBMT-UNIT-2026-94777020 listed once, value `6af592dc1e927120c0eaba9b` (the original unit); duplicate unit `…01e22d58` absent |

Nothing was deleted. Server audit entries `property.archived` and `unit.archived` are written by the
function (actor role `platform_admin`); they were not read back through the UI. The portfolio register
(`/rent/landlord/portfolio`) shows only the 8 newest units, so SIM-004-A falls outside it either way; the
mandate picker above loads up to 50 units and is the complete check.
