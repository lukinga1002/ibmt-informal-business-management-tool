# Stage 2 two-party journey: live evidence, 2026-12-16

Synthetic test app only, build `f208997`. Each account was signed in by the founder. Signing and approval codes were entered by the founder. No provider is connected and no money moved. Times are EAT.

| Step | Account | Result |
| --- | --- | --- |
| Lease IBMT-LSE-2026-000002, landlord signature | Landlord | Signed 12 Nov 2026, 14:46 (earlier build). No control to sign for the tenant |
| Tenant opens the lease and the signing box | Tenant, no tenant role on the profile | Reached without a role change |
| Tenant signs before a payout account exists | Tenant | Refused, `PAYOUT_ACCOUNT_REQUIRED`. Lease still "not signed yet" after reload |
| Owner list verified for SIM-007 | Admin | Saved, one owner |
| Payout account nominated, with consent, and approved by code | Landlord | Synthetic bank account, name matched, approvals 1 of 1, effective |
| Tenant signs again | Tenant | Signed 16 Dec 2026, 14:47. Lease "Signed" |
| Tenancy active | Admin | Confirmed: payment `initiate` refuses any tenancy that is not active, and it was accepted. Unit shows occupied |
| Payment IBMT-SIM-2026-000008 started | Admin | TZS 120,000 = council 3,600 + partner 2,400 + landlord 114,000. No ledger lines yet |
| Mock partner reports success | Admin | 6 ledger lines. Register total went from 6,000,000 to 6,240,000 on each side. `payout_state: settled` |
| Same success message sent twice in parallel, after the first had completed | Admin | `credits_written: 0` both times, still 42 entries |

## Defects found

1. A repeated success message rewrites `succeeded_at` on the payment (11:54:27 UTC became 11:54:48 UTC). No money effect, but the settled time no longer matches the state history.
2. `activateTenancy` (leaseSignature) returns `true` when no tenancy is found, and its failure is not shown on the lease.
3. The payout screen says "Payment consent: given" before any consent is recorded. "Never withdrawn" is treated as "given".
4. The payment consent line does not say what is shared, with whom, or that it can be withdrawn.
5. Agent commission follows a tick box that is on by default, not the unit's agent. This unit has none.
6. A split refusal (shortfall) reaches the screen only as "Something went wrong".
7. The admin types raw user IDs to verify owners and a raw tenancy ID to start a payment.

## Fixes

Tests: `tests/stage2-journey-defects.test.mjs`. Each one failed on the old code first.

| Defect | Fix |
| --- | --- |
| 1 | A repeated message records nothing. A different provider reference on a paid payment is refused and raises an alert |
| 2 | "Started" comes from the tenancy record. A missing record is created. A failure is shown on the lease, and either party can retry. Another tenant's active tenancy is never taken over, and an ended one is never restarted |
| 3 | Three states: given, withdrawn, not given. With no consent in force, a payment is record-only |
| 4 | Full wording in both languages, sent by the server and recorded by version (`STAGE2_CONSENT_WITHDRAWAL_POLICY.md`) |
| 5 | For a registered tenancy, commission follows the signed mandate and is due on the first payment of a new tenancy only. The browser cannot add or skip it |
| 6 | Refusals carry their own code, message and amount |
| 7 | Tenancies are picked from a list. Owners are pre-filled or found by exact email; phones are still typed from the documents |

**Also found and fixed: double credit.** The payment's state was claimed before the ledger was written. A second success message arriving in between read an empty ledger and credited the landlord again: 228,000 instead of 114,000 in the test. Checking and writing now happen under one claim. The live check above sent its repeats after the first had finished, so it did not show this.

**Known limit:** two unpaid payments started on the same new tenancy would each carry the commission, because only a succeeded payment counts as the first.

Payment 000008 keeps its altered success time as evidence of defect 1.

## Live check of the fixes (build 1409b6b, test app, admin account)

| Check | Result |
| --- | --- |
| Ten success messages 0.25 s apart on payment 000010 | One set of entries: ledger 6,240,000 to 6,480,000 each side, 42 to 48 entries. At least one message got `CLAIM_BUSY`. Later requests hit the host's limit of 140 reads a minute and returned 500 |
| Two more repeats after it settled | Ledger and `succeeded_at` (12:18:16.400 UTC) unchanged. The response that was read shows 0 credits written |
| Payment 000009, whose mock reference ends in 9 | The mock partner answers "failed" for those on purpose. All 8 success messages refused, nothing credited, 8 alerts raised |
| Tenancy picked from the list | Rent, council, "not the first payment" and "no agent" all come from the records |
| One month with an agent, estimate only | "The deductions are TZS 6,000 more than the rent" |
| Consent status | SIM-007 given, SIM-002 withdrawn, SIM-005 not given |
| Co-owner lookup | Unknown email refused, known account added, phones left empty. Nothing saved |
| Lease 000002 | Shows the tenancy as started, from the tenancy record |
| Swahili; payout and simulation pages at 375 px | New text fully Swahili, no sideways scrolling |

Tested in code only, not live: a tenancy that fails to start and its retry button, commission on a unit that has an agent, a second provider reference on a paid payment, and a nomination under the new consent wording.

**Open:** reaching the host's read limit returns a plain 500. A payment interrupted after its state changed but before its ledger was written shows as succeeded with no entries until the partner repeats the message.

## Consent renewal and held payouts on SIM-002 (build 8035c04, test app)

Two owners, consent withdrawn, two payouts of TZS 475,000 held. The founder signed in as each owner and gave each consent and approval.

| Step | Result |
| --- | --- |
| Landlord nominates and approves SIM-ACCOUNT-A | Consent "waiting", approvals 1 of 2 |
| Landlord requests release | Refused, 409: approve an eligible account first |
| Joint owner ticks their own consent and approves | Consent "given", account in use at once (same account, so no new waiting period) |
| Five release requests at the same moment | Released 0, 1, 1, 0, 0: two in total for two holds |
| Two more, one after the other | Released 0 and 0 |

The landlord's nomination was sent three times because the page did not confirm it. The two extras have no approvals and stay as evidence. The page now confirms each step, and an identical open nomination is refused.

## Council billing, reversal exception and old roles (admin, SIMULATION - Test Council)

| Step | Build | Result |
| --- | --- | --- |
| Reconcile before billing | bfdcc83 | Partner 67,200, ledger 67,200, SIM-GePG 60,000: difference, alert raised |
| Daily bill for 2026-12-16, requested twice | bfdcc83 | One bill, TZS 7,200 (3,600 for each of 000008 and 000010) |
| Invoice for 2026-12, requested twice | bfdcc83 | One invoice, TZS 6,660 (1,080 + 1,080, and 4,500 for a November settlement billed after the November invoice) |
| Reconcile after billing | bfdcc83 | All three 67,200, matched |
| Record earlier reversals, pressed twice | dbea4e2 | One exception of TZS 475,000 for payment 000004, then 0. Nothing deducted |
| Reconcile with recovery | dbea4e2 | All three 67,200; 1 open exception 475,000 = ledger receivable 475,000 |
| Ledger | dbea4e2 | 6,480,000 to 6,955,000 on each side, 48 to 50 entries |
| Old profile roles (list only) | dbea4e2 | None waiting. Active: two council officials, one per test council |
| Roles and simulation pages, Swahili, 375 px | dbea4e2 | No sideways scrolling. Roles page fully Swahili |

Invoice SIM-...-2026-12 was issued before the fix that names late bills, so its bill list leaves out the 2026-11-17 bill. Its lines and amount are right, and it is kept as evidence.

**Correction to earlier language results.** The release gate followed only imports written in single quotes and skipped 8 screen files. It now follows both. The council picker was the one file with untranslated text, and it is fixed. The gate still cannot see text the server sends.

Tests: `tests/stage2-admin-tasks.test.mjs` (5). Full suite on `dbea4e2`: 156 passed, 0 skipped, with `RELEASE_GATE=1`; lint and build clean.

## Not covered here

- Registration and verification were not repeated in this run; the unit was already verified.
- Phone width for this journey, and a complete run in each language (screens were mixed EN and SW).
- Giving, removing or migrating a role through the new screen. Only the lists were opened live.
- Swahili for text the server writes: alert details, self-test names and the stored result of an approval are still English on the admin simulation page.

## Registration and verification replay (2026-12-18, build 36c700e)

Test app only, synthetic accounts. The founder signed in to each account, ticked consent
and pressed every submit, grant and decision button.

| Step | Account | Result |
|---|---|---|
| Deploy `36c700e` | — | First run lost the network after the entities synced (18 functions and the site not deployed); second run deployed all 48 functions and the site, exit 0. 0 dist files contain the production app id. |
| Council choices | landlord | `/rent/join` and `/rent/landlord/register` offer only SIMULATION - Test Council and SIMULATION - Test Ward (before: Kinondoni and Ubungo, which do not exist in the test app). |
| Officer page, no role | landlord | `/rent/ward/verification` shows "Not permitted for your role". |
| Register | landlord | `landlordRegister` 200: property SIM-PROP-reg-e0465190-47d1-42ae-a614-5496fedae927, unit IBMT-UNIT-2026-94777027 (SIM Unit 8A, TZS 500,000, vacant), case IBMT-REG-2026-48590235 `submitted`. |
| Give ward officer role | admin | official2: Ward or mtaa officer, SIMULATION - Test Council, SIMULATION - Test Ward (replaces Other Test Council official). official1 unchanged. |
| Queue | official2 | `registrationQueue` 200: 4 cases, all SIMULATION - Test Ward in Test Council; reply carries no phone, consent record or file location. |
| Approve | official2 | `decideRegistration` 200: certificate IBMT-CERT-2026-01003 for IBMT-UNIT-2026-94777027; queue now 3 waiting. |
| Public check | official2 | `/cert/IBMT-CERT-2026-01003`: valid; ward, mtaa, district, unit, date, owner name shortened; no address, meter or rent. |

Open: the case was approved with no ownership document (the `/rent/join` form asks for none);
the stored consent language and wording version were not read back on screen; three older
synthetic cases (12 Nov) remain in the queue.

## Swahili journey at phone width (2026-12-18, builds 15955bc and 0a7e3b6)

Test app only, synthetic accounts, screen language SW, viewport 375 px unless noted. The founder
signed in to each account, ticked every consent and pressed every submit, sign, approve and
decision button.

| Step | Account | Result |
|---|---|---|
| Language switch on `/rent/join` | landlord | Missing on `/rent/join` and `/rent/tenant/join/:code` at any width. Fixed in `15955bc` (public top bar); SW switch then turned the whole form Swahili. |
| Register SIM-009 | landlord | `landlordRegister` 200: unit IBMT-UNIT-2026-94777028 (SIM Unit 9A, TZS 500,000), case IBMT-REG-2026-71091610. No overflow. |
| Consent check | landlord | Both boxes ticked, but `/privacy` still showed council sharing "withdrawn 12/11/2026": the ticks were stored on the case only. Fixed in `0a7e3b6` (one consent log). After the fix the council box opens unticked, matching the withdrawal. SIM-009's tick was not backfilled. |
| Approve | official2 | `decideRegistration` 200: IBMT-CERT-2026-01004; queue 4 → 3 after a few seconds. |
| Public certificate | official2 | `/cert/IBMT-CERT-2026-01004` "CHETI HALALI", no address, meter or rent. |
| Lease | landlord | IBMT-LSE-2026-000003 created (one lease, two createLease calls); landlord signed 15:39 on a second try from the lease page. |
| Owner list | admin | SIM-009 roster: landlord only, synthetic phone. |
| Payout account | landlord | Mobile money ****0001 nominated with consent `stage2-payments-2`, approved 1 of 1; name mismatch by design (not in the synthetic directory). |
| Name review | admin | Accepted with a reason; account "in use". |
| Tenant signs | tenant | Signed 15:50; lease "Imesainiwa". No payout refusal. |
| Payment | admin | Started twice by accident: IBMT-SIM-2026-000011 and -000012, both TZS 500,000 on the same tenancy (no confirmation after start; each press used a new idempotency key). |
| Partner success on 000011 | admin | Succeeded; council 15,000 + partner 10,000 + landlord 475,000. Six ledger lines; debits = credits = 7,955,000. Landlord share held at the mobile-wallet limit (`held_limit`), releasable to a bank account. 000012 left initiated as evidence. |

Findings from this run, not yet fixed: duplicate payment start (above); lease template says money
moves directly between the parties (Stage 1 wording) on a Stage 2 council; lease parties shown by
email prefix; "tenancy" untranslated in two Swahili clauses; lease preview and saved lease are
bilingual on the SW screen (policy question); save-lease screen does not prompt the landlord to
sign; ward and landlord pages flash "not permitted" while the role loads; decision reason box has
no label; nominate button enabled before consent is ticked; a zero-hour waiting period is shown
as an end time; the code-request button shows to a non-owner admin; no confirmation after the
name review; raw `TENANT_MODULE` code on the tenant home; the payout form does not warn that a
mobile-money share above the wallet limit will be held, and a `held_limit` settlement records no
reason and raises no alert; language switch shown twice at about 650 px.

### Duplicate payment and mock partner fixes, live (2026-12-18)

| Step | Build | Result |
|---|---|---|
| Start again on SIM-009's tenancy while 000012 is open | `8db4b9b` | 409 `PAYMENT_ALREADY_OPEN`; SW message names IBMT-SIM-2026-000012; no new payment. The message showed at the top of the page, far from the button (moved in `c0109a8`). |
| Partner reports failure on 000012 | `8db4b9b` | Refused 409 `STATUS_MISMATCH` and a status-mismatch alert: the mock status check said "succeeded" for every reference not ending in 9, so no unpaid payment could be failed. Alert kept as evidence. |
| Partner reports failure on 000012 | `c0109a8` | 200; 000012 "Imeshindikana"; no new alert; ledger unchanged (56 entries, 7,955,000 each side). |
| Start again | `c0109a8` | 200; IBMT-SIM-2026-000013 "Imeanzishwa"; green SW confirmation with the reference just under the start button. |
| Partner reports success on 000013 | `c0109a8` | 200; "Imefanikiwa"; council 15,000 + partner 10,000 + landlord 475,000; six new ledger lines (56 → 62), debits = credits = 8,955,000; landlord share held at the wallet limit; no new alert. Checked at 375 px, no overflow. |

Still open from this step: the partner buttons stay on a payment that has already succeeded (pressing them is refused and raises an alert).

### Eleven small fixes, live check as admin (2026-12-18, build `adb985c`, SW, 375 px)

| Check | Result |
|---|---|
| Partner buttons on finished payments 000011, 000012, 000013 | Gone; only "Kagua hali" remains. |
| SIM-009 payout panel | No waiting-period line; no code button for the admin; mobile-money note "…hadi TZS 100,000. Sehemu kubwa zaidi inazuiliwa…"; "Pendekeza akaunti" off while consent is unticked. No overflow. |
| Role loading | Header shows "Inapakia" until the session arrives, then the name and role; no "Mgeni wa umma", no "Hakuna ruhusa" seen while loading (admin). |

Still to check with the other accounts: the loading guard for a non-admin (official, landlord), the lease "sign next" notice and new Swahili clauses (landlord), the tenant home without the raw flag name (tenant), the decision reason label (official). The held-share reason and alert apply to settlements from this build on; 000011 and 000013 were held before it.
| Official 2, `/rent/ward/verification` | Spinner and "Inapakia" while the role loads, then the queue (3 waiting); no "Hakuna ruhusa", no "Mgeni wa umma". Opening "Amua" shows the reason box labelled "Sababu ya uamuzi wako" (linked label; save stays off until 10 characters). Closed with "Ghairi"; nothing saved. No overflow at 375 px. |
| Tenant, `/rent/tenant` | "Huduma hii haipatikani kwa sasa" with the note only; the raw `TENANT_MODULE` text is gone (the flag is kept as a data attribute). Header "Mpangaji"; no "not permitted" or "public guest" flash. No overflow. |
| Tenant, signed lease IBMT-LSE-2026-000003 | Still "Kiolezo lease-2026.1-draft" with its original clauses ("Tenancy inaanza…", "kumaliza tenancy…") and both signatures: the template change did not rewrite a signed lease, as Spec B requires. |
| Landlord, `/rent/landlord/lease/new` | Header "Mwenye nyumba"; no "not permitted" or "public guest" flash. Preview of a draft on IBMT-UNIT-2026-94777027 (TZS 500,000, 2027-01-01 to 2027-12-31) uses `lease-2026.2-draft`; SW clauses "Muda. Upangaji ni kuanzia…" and "…kumaliza upangaji huu…". The English clauses still follow on the SW screen (bilingual-lease policy question, open). |
| Landlord saves the draft | `createLease` 200: IBMT-LSE-2026-000004 (draft, unsigned, kept as a synthetic record). The saved screen shows "Hatua inayofuata: sahihi yako" and the button "Fungua mkataba na usaini". No overflow at 375 px. |

All eleven small fixes are now checked live with the account each one applies to.
