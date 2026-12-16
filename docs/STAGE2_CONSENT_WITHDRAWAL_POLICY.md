# Payment consent withdrawal: simulation behaviour and open policy question

**Status:** the simulation release keeps the conservative behaviour below. The open question must be decided, with a Tanzanian data-protection lawyer and the licensed payment partner, before any real-money operation.

## What the simulation does (implemented and tested)

1. **Withdrawing consent:**
   - It is never a single click. The owner first sees a versioned disclosure (`stage2-withdrawal-1`) and confirms it.
   - The withdrawal record stores the disclosure version, who withdrew, and the language the disclosure was shown in.
2. **New payments** for the property are recorded as **Stage 1**: no payment partner, and no council fee collected through IBMT.
3. **Payments already started** under consent are completed. If the tenant's money arrives after the withdrawal, the settlement is recorded and the landlord's share is **held** (`held_account`, reason `payment_consent_withdrawn`). An alert is raised. Nothing is dropped.
4. **Outstanding holds** (`held_limit`, `held_account`) **stay held** while consent is withdrawn: `releaseHeld` refuses with `ACCOUNT_REQUIRED`.
5. **Consent is restored only through the recorded flow:** the owner nominates an account with the consent box ticked, which writes a new `Consent` record and a nomination.
   - **Every verified owner must then approve that new nomination.** Each co-owner reads the same wording and ticks their own box, and that is recorded as their own consent. Until then consent stays withdrawn. Nominations from before the withdrawal ended with it.
   - Renewing the same account needs no new waiting period. A different account always waits, even after a withdrawal.
   - Changed 2026-12-16. Before, one owner's nomination brought the old account back at once and released held money to it, even if the other owner was the one who withdrew. Withdrawing first also skipped the waiting period for a new account. Tests: `tests/stage2-consent-renewal.test.mjs`.
   - A held share is released only to an account that is then eligible: approved by every verified owner, name check matched or reviewed, and past cooling-off.
   - Each held share is released **once** (conditional update on its held state).
6. **A reversed payment's held share is never released;** the hold is cancelled.

## The open policy question (for real money)

After an owner withdraws consent to *future* payment processing, what should happen to money **already collected under the earlier consent** and still held?

- **Option A, current simulation behaviour:** keep holding until the owner consents again.
  - Most protective of the consent choice.
  - But the landlord's own rent stays with the partner, possibly indefinitely.
- **Option B:** release to the account that was approved and eligible at the time of withdrawal, without new consent. This rests on the argument that withdrawal does not undo processing that was lawful before it (PDPA, Cap. 44) and that paying out collected rent completes the original transaction.
  - Needs: confirmation that the lawful basis for completing the transaction is contract, not consent; and the partner's agreement on holding periods.
- **Option C:** release only to a newly confirmed destination chosen by the owner after withdrawal, via a narrow "release my held money" consent that covers only that act.

**Also to decide:**
- the maximum holding period
- what the owner is told, and how often, while money is held
- what happens to held money if the owner never responds (unclaimed-funds rules)

**Not decided in code.** Option A stays until the founder records a decision.

## A second open question: consent as a condition of the lease

In a Stage 2 council area, an owner who has never consented cannot start a lease, because no payout account can be approved without consent. An owner who consented and then **withdrew** can start one, and it runs as Stage 1. The rule is stricter on the person who never agreed, and consent that is needed to start a lease may not count as freely given (PDPA, Cap. 44).

The simulation keeps the rule, because loosening it would weaken the owner-approval control (P-08). **To decide, with a Tanzanian data-protection lawyer:** whether an owner may refuse and still start a lease as Stage 1, or whether the lawful basis is something other than consent.

## Payment consent wording

The words are in `PAYMENT_CONSENT` (`base44/shared/stage2Payout.ts`). The server sends them to the screen and refuses a nomination that does not name the current version. The Swahili needs review by a native speaker.

### stage2-payments-1 (until 2026-12-16)

- SW: Ninakubali malipo kupitia IBMT (majaribio), toleo la 1.
- EN: I consent to payments through IBMT (simulation), version 1.

Replaced because it did not say what is used, who receives it, or that it can be withdrawn. Consents recorded under it are synthetic and stay in force in the simulation. For real data, owners would have to be asked again.

### stage2-payments-2 (current)

**SW**

- Kinachotumika: jina, aina ya akaunti, mtoa huduma na namba ya akaunti unayoweka hapa, namba yako ya simu iliyothibitishwa na mkaguzi, pamoja na kiasi na tarehe ya kila malipo ya kodi ya jengo hili.
- Sababu: kugawanya kila malipo ya kodi na kutuma sehemu yako kwenye akaunti hii.
- Wanaopokea: mshirika wa malipo anapata taarifa za akaunti na kiasi. Halmashauri inapata kiasi na tarehe ya ada ya jengo hili, kamwe si taarifa za akaunti yako. Wamiliki wote waliothibitishwa wa jengo hili wanaona taarifa za akaunti. Wakaguzi wa IBMT wanaona jina na tarakimu 4 za mwisho.
- Haya ni majaribio: hakuna mshirika aliyeunganishwa na hakuna fedha zinazohamishwa. Weka taarifa za kubuni pekee.
- Unaweza kuondoa idhini wakati wowote kwenye ukurasa huu. Baada ya hapo malipo mapya yanarekodiwa tu, na kiasi kinachoshikiliwa kinabaki hadi utoe idhini tena.
- Idhini hii ni tofauti na idhini nyingine zote. Kama hukubali, usipendekeze akaunti. Katika halmashauri ya Hatua 2, mkataba hauwezi kuanza bila akaunti iliyoidhinishwa na wamiliki wote.
- Muda wa kuhifadhi: katika majaribio haya, hadi rekodi za majaribio zifutwe. Muda wa matumizi halisi bado haujawekwa.

**EN**

- What is used: the name, account type, provider and account number you enter here, your phone number checked by the reviewer, and the amount and date of each rent payment for this property.
- Why: to split each rent payment and send your share to this account.
- Who receives it: the payment partner gets the account details and amounts. The council gets the fee amount and date for this property, never your account details. Every verified owner of this property can see the account details. IBMT reviewers see the name and the last 4 digits.
- This is a simulation: no partner is connected and no money moves. Enter made-up details only.
- You can withdraw at any time on this page. New payments are then recorded only, and money still held stays held until you consent again.
- This consent is separate from every other one. If you do not agree, do not nominate an account. In a Stage 2 council area, a lease cannot start without an account approved by every owner.
- How long it is kept: in this simulation, until the test records are deleted. The period for real use has not been set.
