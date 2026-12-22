# Stage 2 simulation: review package (PR #3)

Prepared 2026-12-21 for the independent reviewer. It covers Spec A (release blockers) and Spec B
(language). **Status: not ready to merge.** The open blockers are listed in section 6. Nothing here
has been merged, published to the live address, or run with real money. Real payment providers stay
disconnected.

The exact commit under review, and the test, lint and build results on that commit, are in the PR
description. This file cannot name its own commit.

## 1. What the release is

A **simulation-only** Stage 2 for IBMT Rent. Every screen is labelled "Simulation / Majaribio", the
data is synthetic, and the "partner" is a mock. Main parts:

- Payout accounts per property. Every verified owner approves with a one-time code. A new account
  waits through a cooling-off period, and a server-held name check runs.
- Mock partner callbacks: signature check, status query, idempotent credit, append-only double-entry
  ledger.
- Landlord shares held at a mobile-wallet limit, or after consent is withdrawn. They are released
  only to an eligible account, once each.
- Council fee settlement, daily SIM- bills, a monthly invoice and three-way reconciliation.
- Reversals are recorded. A reversal after payout opens an unrecovered-payout exception; nothing is
  deducted.
- Privileged roles come only from an admin-granted `RoleGrant`, and screens take their role from the
  server (`whoami`).
- Every release screen in single-language EN or SW, with consent text versioned and the acceptance
  language recorded.

Stage 3 (tax split) stays off. Councils default to `rent_stage: "record"` (Stage 1). Stage 2 applies
only where an admin sets a council to `partner`.

## 2. Deployment steps (test app first; production only after section 6 is clear)

Done for each build on the separate private test app (`…f75963`). Production (`…f356be2b`) was last
deployed 2026-11-11 and has **not** been changed by this work.

1. Check out the exact reviewed commit in a clean clone. Run `npm ci`.
2. Run the gates: `RELEASE_GATE=1 node --test tests/*.test.mjs`, `npx eslint .` and `npm run build`.
   All must pass, with none skipped.
3. Check the build targets the intended app: `grep -rl <other app id> dist` must find nothing.
4. Deploy: `npx base44 deploy -y --build --app-id <target app id>`. This syncs entities (schemas and
   access rules), 49 functions and the site.
   - Check for `exit=0` and that every function is listed.
   - A deploy that loses the network part-way leaves entities synced but some functions old. Run it
     again until it completes (seen once on 2026-12-18).
5. **Role migration, straight after the deploy** (section 3). Until it is done, officials and other
   privileged users see "not permitted". This fails closed.
6. Leave every council at `rent_stage: "record"` unless a pilot is approved. Keep
   `tenant_join_module` off (it collects NIDA with no consent step).
7. Smoke checks, signed in as each role:
   - The landlord home and payouts load.
   - An official sees their own council's queue only.
   - The public certificate check works.
   - The language switch persists after a reload.
   - Nothing scrolls sideways at 375 px.

**New in this release, by type:**

- **Entities, new:** CouncilFeeApproval, CouncilSettlementTerms, RoleGrant, SimCouncilBill,
  SimCouncilInvoice, SimRecoveryException, SimSettlement and SimSettlementAdjustment.
- **Entities, changed:** about 40, mostly access rules. Server-only fields are marked
  `rls: {create:false, update:false}`. Property and RentalUnit gain `archived_at`, `archived_by` and
  `archived_reason`.
- **Functions, new:** councilSettlementTerms, recordArchive, registrationQueue, roleGrant,
  stage2Council, stage2Payout and whoami.
- **Secrets:** none. No function reads an environment variable. The mock partner signs with an
  in-app synthetic key.

## 3. Role migration

Before this release, functions trusted `user.data.ibmt_role`, which a user can rewrite themselves.
The hosted test found this was CRITICAL (`734d6fd`). The fix is that a privileged role now comes
only from an active `RoleGrant`:

- Who needs one: council_official, mtaa_officer, the district, regional and TRA roles,
  ward_reporter, agent, operator and super_admin.
- Landlord, tenant and consumer stay self-service.

The migration is never automatic:

1. An admin opens the roles screen on `/rent/sim` and runs "old profile roles". This is a dry run
   (`roleGrant migrateProfiles`) that lists every profile claiming a privileged role without a grant.
2. The admin checks each person against an offline record, such as the council's letter. They then
   grant only the users they name, with a reason. Each grant writes an audit entry.
3. Anyone not granted keeps self-service access only.

On the test app, two officials were migrated (one per test council). The admin's own account is
`admin` on the platform and needs no grant.

**Known limit:** one admin can grant a role. A second approver is not built. That is acceptable for
the test app only.

## 4. Rollback plan

- **Site and functions:** redeploy the previous reviewed commit with the same command. Functions and
  the site are replaced as a whole.
- **Entities:** new fields and entities are additive. Old code ignores them, and nothing is dropped
  on rollback.
  - The tightened access rules go back to the old ones on redeploy. That reopens the direct-write
    paths closed here. So **do not roll production back past `734d6fd`** (self-assigned roles)
    without taking the app private first.
- **Data written by the new code stays** after a rollback: RoleGrant rows, Sim* records, archived
  flags and consent rows. It is synthetic on the test app.
  - On production, Stage 2 writes nothing while councils stay on `record`.
  - An archived property can be restored with "Rudisha" (Restore) before rolling back. Rolling back
    without restoring would show both copies again.
- **Undo a single admin action:** each of these can be undone and is audited: Restore for an archive,
  revoke for a role grant, a new revision for council terms.
- **Rehearsal:** done on the test app by redeploying earlier commits several times during
  2026-11-11 to 2026-12-19. Not rehearsed on production.

## 5. Evidence matrix

"Tests" means `RELEASE_GATE=1 node --test`; each regression test failed on the code before its fix.
"Live" means the test app in the built-in browser. The founder signed in and pressed every sign,
approve, save and submit button, and entered every code. Details are in the files named.

### Spec A

| Requirement | Code | Tests | Live evidence | Status |
|---|---|---|---|---|
| No admin signs for another party | `df9a8f9` | `stage2-release-blockers`: admin can neither request a code nor sign | Landlord screen has no control to sign for the tenant; each party signed in their own account (JOURNEY 12-16, 12-18) | **PASS** |
| Tenant reaches signing without editing profile roles | `df9a8f9` | claiming gives a role-less profile the tenant role; never overwrites a role | Tenant with no tenant role opened and signed IBMT-LSE-2026-000002 (JOURNEY 12-16) | **PASS** |
| Screen permissions from the server-trusted role and jurisdiction | `734d6fd`, `da664f1`, `adb985c` | `whoami` returns only the trusted role; screens never read the profile role; self-made official 403 | Self-made official 403; landlord on the officer page "not permitted"; official 2 sees only their ward's queue; no "not permitted" flash while loading (JOURNEY 12-18) | **PASS** |
| Full journey, registration to settlement, **SW at 375 px** | many | journey tests | SIM-009: register, certificate 01004, lease 000003, payout account, name review, tenant sign, payment 000013, settlement and ledger, all at 375 px in SW (JOURNEY 12-18) | **PASS** |
| Full journey, registration to settlement, **EN at 375 px** | same; fixes in `en-journey-fixes` | `en-journey-fixes` (9) | SIM-010: register, certificate 01006, lease 000005, building link, owner list, payout account, name review, tenant sign, payment 000014, settlement and ledger, all in EN (section 10). Registration was submitted at about 650 px; every later step at 375 px | **PASS** with seven defects found and fixed; live re-check of the fixes in section 10 |
| Bank release and consent restore | `6b69ec7`, consent-renewal fixes | `stage2-consent-renewal` | SIM-002, two owners: release refused until both consent; five simultaneous releases gave 2 for 2 holds, then 0 (JOURNEY 12-16) | **PASS** |
| Unrecovered reversals recorded and reconciled as exceptions | `dbea4e2` | reversal after payout opens one exception; held share cancels instead; nothing can mark one resolved | One exception, TZS 475,000, for payment 000004; second press 0; reconcile: open exceptions = ledger receivable (JOURNEY 12-16) | **PASS** |
| Conservative withdrawal behaviour kept | `6b69ec7` | late callback held; holds stay held; release 409 | Withdrawal then late callback held with an alert; release refused (PR round 3) | **PASS** (policy question in CONSENT_WITHDRAWAL_POLICY stays open) |
| Carried-over findings B1–B4, S1, S2 | `8ad3694`, `7bebe44` | `carryover-fixes` | B1, B2, B4, S2 live (CARRYOVER_TRIAGE) | **PASS**; B3 and S1 tests only |
| Duplicate SIM-004 left by the race test | `ad59d8c` | `record-archive` (6) | Archived by the founder as admin; shown once to the landlord (CARRYOVER_TRIAGE) | **PASS** |
| Tests, lint and build on the final commit | — | see PR description | — | see PR description |
| Phone and desktop checks on the final commit | — | `payout-mobile-layout` | Landlord (15 screens), tenant (12), ward officer (6) and admin (6) × EN/SW × 375/1440 px, all clean (section 9) | **PASS** |
| Independent review of the exact version | — | — | — | **OPEN** |

### Spec B

| Requirement | Code | Tests | Live evidence | Status |
|---|---|---|---|---|
| EN screens English only, SW screens Swahili only | `50fab07`, `cd3cd1b`, `3d03a92`, `dbea4e2` | `i18n` scanner, budget 0 under `RELEASE_GATE`; `server-text` | 16 landlord screens, 0 leaks in each language (I18N_REVIEW 12-16); later screens checked by role | **PASS**. The December note about English server text on the admin page does not reproduce on the final build (section 9) |
| Error codes translated | `50fab07` | every backend error code has a message in both languages | SW error messages seen live (e.g. `PAYMENT_ALREADY_OPEN`) | **PASS** |
| Language remembered across reloads | `5f79f41` | `i18n-documents`; `en-journey-fixes` (a role change keeps the choice) | Grant in EN, withdrawal in SW, persisted after reload. EN held across admin → tenant sign-ins on the EN journey; it was lost once when the browser pane's site storage was wiped, which no app can survive (section 10) | **PASS** |
| Consent wording versioned; acceptance language recorded | `3d03a92`, `0a7e3b6` | consent rows appended with their language, never edited; no browser writes | Versions `stage2-payments-2`, `stage2-withdrawal-1` used live | **PASS** in data. Stored language **not shown on any screen**, so it was not read back live |
| Both languages tested, including on mobile | — | — | SW journey at 375 px (JOURNEY 12-18); EN journey at 375 px (section 10); all four roles' screens in EN and SW at 375 and 1440 px (section 9) | **PASS** |
| Native Swahili review | — | — | `docs/i18n/sw-review.csv`, 1,508 strings, 287 marked legal or money first | **OPEN** |
| Signed leases and accepted consents keep their wording | `11dedfc` and earlier | lease clauses render from the stored lease; consent rows append-only | Lease 000003 kept `lease-2026.1-draft` clauses after the template changed (JOURNEY 12-18) | **PASS** |

## 6. Blocker report: what stops a merge today

**Engineering, still to run:**

1. ~~A complete EN journey at 375 px~~: done (section 10). Its seven fixes are deployed to the test
   app; the live re-check of each fix is recorded in section 10.
2. ~~Phone and desktop checks on the final code~~: done for all four roles (section 9).
3. Independent review of the exact commit. After that, any fixes, then the gates again.

**Founder, partner or lawyer decisions (not code):**

4. ~~The lease's Stage 1 payment wording on a Stage 2 council~~. **Decided by the founder
   2026-12-22: one clause covering both ways** (template `lease-2026.3-draft`, `PAYMENT_CLAUSE` in
   `base44/shared/leaseTemplate.ts`). It says rent is paid either directly or, where the landlord
   enrolled the property, through a licensed partner that deducts the council fee, its charge and
   any agent's commission from the landlord's share; the tenant pays the agreed rent and nothing
   more; a deposit reaches the landlord in full; IBMT never holds the money; both parties are told
   when the way changes. Each promise is enforced and tested (`tests/lease-payment-clause.test.mjs`):
   the split never charges the tenant more than rent plus deposit, and a notice
   (`notifyPaymentWayChange`) goes to every verified owner and current tenant when a withdrawal
   sends rent direct (at once) or when restored consent sends it through the partner (at the end
   of any waiting period, time in EAT). The notice says how rent is paid, not why, and carries no
   account details. Leases signed earlier keep `lease-2026.2-draft`. **Still open:** the partner's
   name (once contracted), the lawyer's review of the wording (item 9), the native Swahili review,
   and one gap: if an admin switches a whole council back from partner payments, no notice is sent.
   The founder's first choice was "told *before* it changes"; the clause says "when", because a
   consent withdrawal must take effect at once and cannot wait for a notice.
5. Whether a lease shows both languages or only the one chosen.
6. Whether a registration may be approved without an ownership document (`/rent/join` asks for none).
7. Money held after a consent withdrawal: options A, B or C in `STAGE2_CONSENT_WITHDRAWAL_POLICY.md`.
   Simulation keeps A.
8. Recovering a reversal after payout: `STAGE2_REVERSAL_RECOVERY.md`. Recording only today.
9. A native Swahili review, and a lawyer to confirm the consent and lease wording.
10. Agent licence screens collect the agent's own NIDA. Confirm that this is needed, or remove it.
11. The certificate header "Jamhuri ya Muungano wa Tanzania" needs written authority, or replacing.
14. A platform admin can approve or reject a registration in **any** ward (`servesWard` in
    `base44/shared/verification.ts`). The EN journey used the ward officer, as intended. Keep the
    override (support cover), or restrict decisions to the ward's own officer.
15. A building's **first** payout account starts once every owner approves it and its name is
    checked; the cooling-off wait applies to a **changed** account (PAYMENTS_RISKS P-08, account change
    or SIM swap). Should the first account also wait? The page wording now says which applies.

**Repository:**

12. **PR #2 conflicts with this PR** in four files (`TenantIntake.jsonc`, `tenantIntake/entry.ts`,
    `Pangisha.jsx`, `TenantJoin.jsx`). It also still collects the tenant's NIDA, which B2 removed here.
    Decide the order. If PR #2 lands, re-apply B2 to it.
13. The repository is public. It shows the app ids and the function code. Make it private before any
    real data.

## 7. Known limits accepted for the simulation

- The host's limit of 140 reads a minute returns a plain 500.
- `BILLING_BUSY` and `REGISTRATION_IN_PROGRESS` need a manual retry.
- Some fields are written directly by the owner, but nothing in the money path reads them:
  Permit, Listing and SecurityDeposit.
- The ward is free text, so a misspelt ward fails closed.
- Roles are granted by one admin.
- A `ledger_missing` alert clears only when the partner repeats its message.
- The `/login` page is Base44-hosted and English-only.
- The portfolio shows only the 8 newest units.
- Local `base44 dev` forwards some calls to the hosted app, so the guards are proven on hosted only.
- Synthetic test records keep their evidence. That includes old NIDA-format values in early records,
  the altered `succeeded_at` on 000008, extra nominations and the archived SIM-004 copy.

## 8. PDPA notes (Cap. 44)

- **Personal data touched:**
  - Landlord and owner names, phones and emails.
  - Tenant names and phones.
  - Payout account numbers, which are masked everywhere except to the owner.
  - Property addresses.
  - Payment, settlement and ledger records. These are **sensitive** (financial).
  - Officials' identities in access logs.
  - All test records are synthetic.
- **Lawful basis and consent:**
  - Registration and council sharing: separate, unbundled ticks.
  - Payment processing through the partner: its own versioned consent, given by every owner and
    withdrawable.
  - Each consent is stored as an append-only row with its purpose, version, language and time.
- **Minimisation:**
  - The tenant join link and the Pangisha NIDA field are switched off or removed (B2).
  - Officials' queues omit phones, consent records and file locations.
  - The public certificate shows no address, meter or rent.
  - The agent's NIDA is still collected (item 10).
- **Security:**
  - Server-side roles.
  - Hashed and salted codes with attempt locks.
  - Access rules on every money entity.
  - Audit entries for grants, archives and decisions.
  - Officials' reads of the queue are logged and shown to the landlord.
  - Still needed before real data: two-person role grants and MFA for admins.
- **Retention:** no periods are set yet. That is a decision for the founder and lawyer, as is a
  "delete my account and data" flow for real users. Archiving deletes nothing.
- **Cross-border transfer:**
  - The app is hosted on Base44, outside Tanzania. That is acceptable for synthetic data only.
  - Real money needs a backend hosted in Tanzania (P-11), or a lawful transfer basis (s.31–32).
  - QR codes are now drawn in the browser (B4), so no lookup goes abroad.
- **Non-code duties before any real data:**
  - Register with the PDPC as controller and processor.
  - Appoint a data protection officer.
  - Set up a breach-notification process.
  - Publish a privacy notice at collection.
  - Sign data processing agreements with the partner and with Base44.

This is engineering guidance, not legal advice. Items 4–11 and the retention and transfer questions
need the PDPC or a Tanzanian data-protection lawyer.

## 9. Live check on the final code (2026-12-21)

**Setup:**
- Test app, bundle `index-BWVKg_fI.js`, built from `ad59d8c`. Every later commit changes `docs/` only.
- Account: SIM Test Landlord, signed in by the founder. Read-only: nothing was saved or submitted.
- Viewport emulation in the built-in browser.

**Method:**
- Each screen was opened inside the app and checked once loading had finished.
- Sideways scrolling: the page width compared with the window width.
- Wrong language: every visible text item tested for common words of the language **not** selected.
  - Skipped: form inputs, signed-document text marked with its own `lang`, and synthetic record values
    (addresses, references, emails).

**Screens (15):**
- landlord home, portfolio, tenancies, money, leases, new lease, tax, mandates, listings, cases;
- payouts, register, Pangisha, migrate and the privacy centre.

| Language and width | Sideways scrolling | Wrong-language text | "Not permitted" |
|---|---|---|---|
| SW, 375 × 812 | 0 of 15 | 0 (one hit, "consent-2026.1", is a version label by design) | 0 |
| EN, 375 × 812 | 0 of 15 | 0 | 0 |
| EN, 1440 × 900 | 0 of 15 | 0 | 0 |
| SW, 1440 × 900 | 0 of 15 | 0 (same version label) | 0 |

**Language choice after a reload:**
- Switched to EN and reloaded: `<html lang="en">`, English tab title and English page.
- Switched back to SW and reloaded: `sw`, Swahili title and page.

**Observed:**
- One `429` from the host during about 60 page opens in quick succession. This is the host read
  limit in section 7. The page then loaded normally.

### Tenant (2026-12-21, same build)

**Account:** SIM Test Tenant ("Mpangaji"), signed in by the founder. Read-only, same method.

**Screens (12):**
- Tenant module, 6 screens: `/rent/tenant`, `find`, `lease`, `pay`, `register` and `cases`. The
  module is parked, so most show "Huduma hii haipatikani kwa sasa" / "not available", as intended.
- My leases.
- The tenant's three leases: IBMT-LSE-2026-000001, -000002 and -000003. Each was confirmed to show
  its own reference.
- The privacy centre and the data-rights page.

| Language and width | Sideways scrolling | Wrong-language text | "Not permitted" |
|---|---|---|---|
| SW, 375 × 812 | 0 of 12 | 0 | 0 |
| EN, 375 × 812 | 0 of 12 | 0 | 0 |
| EN, 1440 × 900 | 0 of 12 | 0 | 0 |
| SW, 1440 × 900 | 0 of 12 | 0 | 0 |

The stored lease clauses carry their own `lang` and are kept as signed. They were left out of the
language test on purpose (section 5, Spec B).

### Ward officer, Official 2 (2026-12-21, same build)

**Account:** Official 2, a ward or mtaa officer for SIMULATION - Test Ward, signed in by the founder.
Read-only, same method. Nothing was decided.

**Screens (6):**
- the ward home and the verification queue (2 waiting; it loaded in each round);
- assisted registration;
- the privacy centre and the data-rights page;
- `/rent/council`, which is for council officials only. It showed "not permitted" in every round,
  which is the expected refusal for a ward officer.

| Language and width | Sideways scrolling | Wrong-language text | "Not permitted" |
|---|---|---|---|
| SW, 375 × 812 | 0 of 6 | 0 (one hit, "SIM Test Landlord", is a person's name in the record) | only `/rent/council`, as expected |
| EN, 375 × 812 | 0 of 6 | 0 | only `/rent/council`, as expected |
| EN, 1440 × 900 | 0 of 6 | 0 | only `/rent/council`, as expected |
| SW, 1440 × 900 | 0 of 6 | 0 (same name) | only `/rent/council`, as expected |

The header shows the jurisdiction from the server grant in both languages: "Eneo la mamlaka" /
"Jurisdiction: SIMULATION - Test Ward".

Each opening of the queue is a logged read (S2), so these checks added access-log entries that the
landlord sees under "who opened my records". That is intended.

### Platform admin (2026-12-21, same build)

**Account:** the founder's admin account, signed in by the founder. Read-only, same method. Nothing
was pressed apart from the language switch.

**Screens (6):**
- the simulation page `/rent/sim` (about 900 text items: payments, ledger, settlements, bills,
  alerts, terms, the archive panel);
- the roles page;
- leases, and lease IBMT-LSE-2026-000003;
- the privacy centre and the data-rights page.

| Language and width | Sideways scrolling | Wrong-language text | "Not permitted" |
|---|---|---|---|
| SW, 375 × 812 | 0 of 6 | 0 (one hit, see below) | 0 |
| EN, 375 × 812 | 0 of 6 | 0 | 0 |
| EN, 1440 × 900 | 0 of 6 | 0 | 0 |
| SW, 1440 × 900 | 0 of 6 | 0 (same hit) | 0 |

**The one hit** was "QA: reversal of a fictional settled payment". It is in the ledger's "Sababu"
(reason) column: a reason an admin typed for a November test reversal, kept as written by design.

**A broader English-word check** on `/rent/sim` in SW (common function words plus "alert", "held",
"check", "test", "failed" and similar) found **0** English text items. The December note that alert
details and self-test names were English on this page does not reproduce on this build.

**Not covered:** the full EN journey (section 6, item 1).

## 10. English journey at 375 px (2026-12-21 to 22)

The same journey as the Swahili run, in English, on the test app only, with synthetic records. The
founder chose English and the pane's Mobile view (375 px), signed in to each account and pressed
every save, sign, approve, accept, start and partner-result button, and entered every code.

| Step | Who | Record | Result |
|---|---|---|---|
| 1. Register SIM-010 | landlord | IBMT-REG-2026-62681331, unit IBMT-UNIT-2026-62675118 | Saved; English only. Submitted at about 650 px (the Mobile view was not yet set) |
| 2. Ward decision | Official 2 (mtaa officer, SIMULATION - Test Ward) | certificate IBMT-CERT-2026-01006 | Approved with a written reason; public check shows VALID with no address, meter or rent |
| 3. Lease | landlord | IBMT-LSE-2026-000005, template lease-2026.2-draft | TZS 400,000 monthly, deposit 1 month held by the landlord, 2027-01-01 to 2027-12-31; landlord signed by code |
| 4. Building and owners | admin | property SIM-PROP-EXISTING-… for SIM-010 | Linked; landlord sole owner, made-up phone; owner list verified |
| 5. Payout account | landlord, then admin | mobile money, made-up number ending 0010 | Nominated with consent `stage2-payments-2`; approved by code; name mismatch reviewed by the admin with a reason; "In use" |
| 6. Tenant | tenant | lease 000005 | Claimed with the single-use code, signed by code; tenancy started |
| 7. Payment | admin | IBMT-SIM-2026-000014 | 6 months, TZS 2,400,000: council 72,000 (3%), partner 48,000 (2%), landlord 2,280,000; tenant paid exactly the rent. Partner success → Succeeded |
| 8. Settlement | — | ledger | Debits = credits (13,755,000 each, 68 entries). Landlord share **held** at the mobile-money limit ("add a bank account"): the conservative withdrawal behaviour. No new alert |

Every screen in steps 2–8 was English only with no sideways scrolling at 375 px. Several presses
did not reach the server the first time; each was checked in the function log and pressed again, and
nothing was saved twice.

**Defects found and fixed (one build; tests in `tests/en-journey-fixes.test.mjs`):**

1. **Council-sharing tick not recorded.** After registration the privacy page still showed sharing
   withdrawn (12 Nov 2026), while the required consent showed a new English row: the server received
   "not ticked". The cause could not be proven from the logs. Fix: the form applies each tick to the
   latest state, the last step shows both choices before sending, and the result says what was
   recorded ("Council sharing recorded: on/off"). The server records a grant when it receives a tick
   (test).
2. **Email name on the public certificate.** The check page showed the landlord account's
   email name in full as "Registered owner": one-word names were not masked. PDPA s.5(c). Fix: one-word names are
   masked, other words reduced to an initial, and an email address or its first part is never shown.
   This applies to certificates already issued, because masking happens when the page is read.
3. **Email name used as a person's name** in the officer queue and the lease parties. Fix: registration
   asks for the full name as on the ID and refuses an email name (`NAME_REQUIRED`); the queue shows
   "Name not given" for old records; new leases never print an email name. Lease 000005 is signed, so
   its wording stays as signed.
4. **Language choice.** EN held across the admin → tenant sign-ins. It was lost once at 12:53 UTC,
   when the browser pane's site storage was wiped and the founder signed in again; with no saved
   choice the app falls back to Swahili, as designed. The earlier note blaming sign-in was wrong. A
   real latent bug was found on the way: a role change erased the chosen language (demo mode only).
   Fixed.
5. **"Test Council council"** in the English sharing line (Swahili had the same doubling). Fixed in
   both; wording version `wizard-consent-3`.
6. **Building link asked for internal record ids.** Fix: the admin ticks verified units from a list
   (unit reference, ward, mtaa, owner name only); units that cannot be grouped with the first ticked
   one are disabled. The server now also refuses unverified units (`UNIT_NOT_VERIFIED`).
7. **No "saved" message after the owner list was verified.** Fixed.

**Checked, not a defect:** the payout account went straight to "In use". Cooling-off applies to a
changed account, not a building's first account (`coolingOffHours`); no control was skipped. The page
said "a new account waits", which was wrong; the wording now matches. Decision 15 asks whether the
first account should wait too.

**Live re-check of the fixes on the test app (fix commit `7bc9122`, deployed 2026-12-22):**

| Fix | Live result | Status |
|---|---|---|
| 2. Certificate name | `/cert/IBMT-CERT-2026-01006` shows "Registered owner —", still VALID, no address, meter or rent; EN at 375 px, no sideways scroll | **PASS** |
| 4. Language | EN kept through two full page loads (certificate page, payouts page) | **PASS** |
| 6. Unit picker | Admin payouts page shows the list in EN at 375 px; the link button stays disabled until units are ticked; server answered 200 with no unlinked verified units, which is correct today | **PASS** (see the SIM-012 row below) |
| 8. Payout wording | The page now says a changed account waits, and when the first account is used | **PASS** |
| 3. Name required | The name field starts empty (no email name). An email name or an email address keeps "Continue" disabled; "SIM Test Landlord" enables it | **PASS** |
| 5. Wording | "I agree that SIMULATION - Test Council may see these details for follow-up." | **PASS** |
| 1. Consent tick | **SIM-011** (IBMT-REG-2026-03149826): the founder reported ticking both boxes, but the browser sent sharing = false; the result said "Council sharing recorded: off" and the privacy page stayed withdrawn. The new result line made the loss visible. **SIM-012** (IBMT-REG-2026-32898628), with a click recorder: one trusted click on each box, both registered; the summary showed "Council may see these details: Yes"; the request carried `council_sharing: true`, `language: en`, `wizard-consent-3`; the result said "recorded: on"; the privacy page shows sharing "On · wizard-consent-3" | **PASS** on SIM-012. Why the SIM-011 tick did not reach the form is not proven (no recorder was running); the summary and result lines now show the person what will be and what was recorded |
| 3. Queue name | Official 2's queue shows SIM-012 as "SIM Test Landlord" and the older SIM-010 record as "Name not given" (it held the email name) | **PASS** |
| 2. Certificate name, new record | Official 2 approved SIM-012 with a reason (the first Save press sent nothing; the second, with a click recorder, did); certificate **IBMT-CERT-2026-01007**; public check shows "Registered owner SIM T••• L•••••••", no address or rent; EN at 375 px | **PASS** |
| 6. Unit picker, new unit | As admin: SIM-012 listed ("IBMT-UNIT-2026-32889510 · SIMULATION - Test Ward · SIMULATION Mtaa · SIM Test Landlord"); the unapproved SIM-011 not listed; ticked and named by Claude, linked by the founder; the new building appeared in the property list and the picker emptied | **PASS** |
| 7. Roster saved message | Owner list for the SIM-012 building (sole owner, made-up phone) verified by the founder: "Owner list verified. The owners can now nominate and approve a payout account." | **PASS** |

All seven fixes pass live. **New small finding** from this re-check: on the admin owner-list screen
the phone label reads "Verified phone for" followed by the account's email name. Only platform
admins see this screen, and they see the owner's email address by design (to confirm the right
account), but the label should use the person's name. **Fixed in `84a4e8e`** (test in
`en-journey-fixes`; the server returns a real name or none for the owner list and the co-owner
lookup). Live on the SIM-012 building as admin at 375 px: EN "Verified phone for this owner (no name
on the account)", SW "Simu iliyothibitishwa ya mmiliki huyu (akaunti haina jina)", the email shown
only as a hint below; no sideways scroll. **PASS**.

