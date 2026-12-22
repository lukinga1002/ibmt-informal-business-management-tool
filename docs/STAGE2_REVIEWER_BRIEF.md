# Stage 2 simulation: brief for the independent reviewer

Thank you for reviewing this. This page explains what to clear, where the evidence is, and what to
send back. It should take about a day: half reading code, half spot checks on the test app.

## What you are clearing

PR #3 (branch `stage2-sim`) adds a **simulation-only** Stage 2 to IBMT's rental register. Rent from
a tenant is split between the council fee, a partner charge, an agent's commission and the landlord.
The "partner" is a mock and the data is synthetic: **no real money moves, and no real payment
provider is connected.**

You are asked for a verdict on **one exact commit**: the one named under "Commit under review" in the
PR description. It adds only documents to the last code commit, `84a4e8e`. If the PR names a newer
commit when you start, review that one and tell us which commit you reviewed.

Two specifications define "done":

- **Spec A, release blockers.** Nobody signs for another party; tenants reach signing without editing
  their profile roles; screen permissions come from the server-trusted role and jurisdiction; the
  full journey works in English and Swahili at 375 px; bank release and consent restore work;
  unrecovered reversals are recorded and reconciled as exceptions; the cautious withdrawal behaviour
  is kept.
- **Spec B, language.** English screens show only English and Swahili screens only Swahili; error
  codes are translated; the language choice is remembered; consent wording is versioned and the
  acceptance language recorded; signed leases and accepted consents keep their wording.

## Ground rules

- Use the **test app only**. Do not open, deploy to or change production.
- Use **made-up data only**. Never enter a real name, phone, account number or ID.
- **Do not merge** the PR, change the repository's visibility, or turn on a real provider.
- The founder gives you test-app accounts with only the roles you need. Do not change roles yourself.
- Report what you find. Do not fix it in the branch: fixes come back to you for a re-check.

## Reading order (about 2 hours)

1. `docs/STAGE2_REVIEW_PACKAGE.md`: what the release is (section 1), the evidence matrix
   (section 5), the blocker report (section 6), the known limits (section 7), the PDPA notes
   (section 8), and the live runs (sections 9 and 10).
2. `docs/PAYMENTS_RISKS.md`: the risk register (P-01 to P-15). Each mitigation should be visible
   in the code.
3. `docs/STAGE2_CONSENT_WITHDRAWAL_POLICY.md` and `docs/STAGE2_REVERSAL_RECOVERY.md`: two policies
   that are still open decisions.

## Automated checks to re-run

```
npm ci
RELEASE_GATE=1 node --test tests/*.test.mjs   # expected: 224 pass, 0 fail
npx eslint .                                  # expected: 0 errors, 9 warnings
npm run build                                 # expected: passes
```

After the build, the production app id `6addd095d984bcd6f356be2b` must appear in no file under
`dist/`. Please confirm that the tests check behaviour, not just wording: several are regression
tests written to fail on the code before a fix.

## Where to look hardest, in order

| # | Area | Main files | Questions |
|---|---|---|---|
| 1 | Money path | `base44/functions/simPayment`, `base44/shared/stage2Settlement.ts`, `settlementRules.ts`, `paymentFacts.ts`, `councilFee.ts`, `moneyOps.ts`, `r7.ts` (mock partner signature) | Whole shillings only? Every movement a balanced double entry, never edited? Can one payment be credited twice (same key, replayed callback, two at once)? Is a callback's amount checked against what was expected? Is an unknown amount or reference sent to the alert queue? |
| 2 | Payout accounts | `base44/functions/stage2Payout`, `base44/shared/stage2Payout.ts`, `src/components/money/Stage2PayoutPanel.jsx`, `OwnerRoster.jsx` | Does every owner have to approve by code? Is a changed account held for the cooling-off period, and can that be skipped by withdrawing and nominating again? Are payouts above the mobile-money limit held? Can a landlord see or act on another property's account? |
| 3 | Access control | `base44/shared/trustedRole.ts`, `base44/functions/roleGrant`, `whoami`, `base44/entities/*.jsonc` (row rules), `base44/shared/verification.ts` | Is every privileged role read from a server-side grant, never from the user's editable profile? Do the row rules stop one user reading another's records? Is the admin override in `servesWard` acceptable (decision 14)? |
| 4 | Signing | `base44/functions/leaseSignature`, `createLease`, `src/components/rent/lease/LeaseSignPanel.jsx` | Can anyone, including an admin, sign for another party? Is a signing code single-use, limited in attempts, and tied to one party and one lease? |
| 5 | Personal data and consent | `base44/shared/consentLog.ts`, `base44/functions/privacyDesk`, `registerUnit`, `base44/shared/personName.ts`, `registration.ts` (`publicCertificateView`, `maskName`) | Is consent separate for each purpose, append-only, versioned and stored with its language? Does any public page show more than the ward, mtaa, unit number and a masked name? Can an email address appear anywhere as a person's name? |
| 6 | Language | `src/i18n/en.json`, `sw.json`, `src/lib/prefs.js`, `src/lib/r4.js` (error text), `tests/i18n.test.mjs`, `tests/i18n-documents.test.mjs` | Is any screen mixed-language? Does every server error code have text in both languages? |

## Spot checks on the test app

Test app: https://ibmt-stage2-test-synthetic-only-6ef75963.base44.app. Use a phone, or a desktop
browser at 375 px. Please do some checks on a **real phone**: twice during the founder's run, a press
did not register the first time (see "Things we are unsure about").

1. As a landlord, register a made-up house. Check that an email address is refused as your name, and
   that the result says whether council sharing was recorded on or off. Then check your privacy page.
2. As the ward officer, approve it with a reason. Open `/cert/<certificate number>` signed out:
   VALID, a masked name, and no address, meter or rent.
3. As a landlord, try to open the officer page or another landlord's lease. You should be refused.
4. Switch the language on any screen, reload, and sign out and back in. The choice should hold, and
   no screen should mix languages.
5. As admin on `/rent/sim`, start a simulated payment and report partner success. The ledger should
   balance, and a share above the mobile-money limit should be held, not paid.

## Things we are unsure about (please give an opinion)

- **Lost presses.** On one registration the founder ticked council sharing, but the browser sent
  "not ticked". On another, the first press of "Save decision" sent nothing. Both worked on the next
  try, with recorders running. It may be the browser pane used for testing, not the app. The form
  now shows the choice before sending and what was recorded afterwards.
- **First payout account.** A building's first account starts without the cooling-off wait, because
  there is no earlier account to protect. Only a changed account waits (decision 15).
- **Admin override.** A platform admin can decide registrations in any ward (decision 14).
- **Lease wording.** The lease still carries Stage 1 payment wording on a Stage 2 council
  (decision 4, treated as blocking).

## Already known; no need to report

The founder, lawyer and partner decisions listed in section 6 of the package; the public repository
(it will be made private before real data); the conflict with PR #2; the pending native Swahili
review; and the simulation limits in section 7. Do comment if you think one of these is worse than
the package says.

## What to send back

1. **Verdict on the exact commit:** cleared, cleared with conditions (list them), or not cleared.
2. **Findings, most severe first**, each with:
   - Severity: Critical (money lost or misdirected now), High (possible under realistic conditions:
     a race, a replay, an insider), Medium (weaker detection or audit), Low (hygiene).
   - Where: file and line, or screen and steps.
   - What goes wrong: a concrete scenario.
   - Suggested fix.
3. **What you checked and what you did not**, and why. A cleared review is not a penetration test,
   a legal opinion or a provider certification. Say so if any of those is needed before real money.

If we fix anything you report, the tests, lint, build and phone checks are re-run and you are asked
to clear the new commit. The PR is merged only after you clear an exact commit and every blocker in
section 6 of the package is resolved.
