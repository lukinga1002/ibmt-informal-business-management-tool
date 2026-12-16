import { RuleError } from "./ruleError.ts";

/** Read all matching rows so a register's size cannot weaken a payment guard. */
export async function allRows(entity, filter = {}) {
  const rows = [];
  for (let skip = 0; ; skip += 100) {
    const page = await entity.filter(filter, "-created_date", 100, skip);
    const batch = Array.isArray(page) ? page : page.items || [];
    rows.push(...batch);
    if (batch.length < 100) return rows;
  }
}

/**
 * What withdrawing payment consent does, shown before the owner confirms and
 * recorded (by version) on the withdrawal.
 */
export const WITHDRAWAL_DISCLOSURE = {
  version: "stage2-withdrawal-1",
  sw: [
    "Malipo mapya ya kodi ya jengo hili yatarekodiwa kama Hatua 1: hayapiti kwa mshirika wa malipo, na ada ya halmashauri haikusanywi kupitia IBMT.",
    "Malipo yaliyoanza kabla ya kuondoa idhini yanakamilishwa; sehemu yako inashikiliwa.",
    "Kiasi kinachoshikiliwa hakipotei, lakini hakitolewi hadi utoe idhini tena kwa kupendekeza akaunti.",
    "Rekodi za idhini zinahifadhiwa kwa ukaguzi.",
  ],
  en: [
    "New rent payments for this property will be recorded as Stage 1: they do not go through the payment partner, and no council fee is collected through IBMT.",
    "Payments that started before you withdraw are completed; your share is held.",
    "Held amounts are not lost, but they are not released until you give consent again by nominating an account.",
    "Consent records are kept for audit.",
  ],
};

/**
 * The payment consent wording, shown before the owner ticks the box. The server
 * holds it so the version recorded is the version shown: a nomination that does
 * not name the current version is refused. Change the words, change the version,
 * and keep the old text in docs/STAGE2_CONSENT_WITHDRAWAL_POLICY.md.
 */
export const PAYMENT_CONSENT = {
  version: "stage2-payments-2",
  sw: [
    "Kinachotumika: jina, aina ya akaunti, mtoa huduma na namba ya akaunti unayoweka hapa, namba yako ya simu iliyothibitishwa na mkaguzi, pamoja na kiasi na tarehe ya kila malipo ya kodi ya jengo hili.",
    "Sababu: kugawanya kila malipo ya kodi na kutuma sehemu yako kwenye akaunti hii.",
    "Wanaopokea: mshirika wa malipo anapata taarifa za akaunti na kiasi. Halmashauri inapata kiasi na tarehe ya ada ya jengo hili, kamwe si taarifa za akaunti yako. Wamiliki wote waliothibitishwa wa jengo hili wanaona taarifa za akaunti. Wakaguzi wa IBMT wanaona jina na tarakimu 4 za mwisho.",
    "Haya ni majaribio: hakuna mshirika aliyeunganishwa na hakuna fedha zinazohamishwa. Weka taarifa za kubuni pekee.",
    "Unaweza kuondoa idhini wakati wowote kwenye ukurasa huu. Baada ya hapo malipo mapya yanarekodiwa tu, na kiasi kinachoshikiliwa kinabaki hadi utoe idhini tena.",
    "Idhini hii ni tofauti na idhini nyingine zote. Kama hukubali, usipendekeze akaunti. Katika halmashauri ya Hatua 2, mkataba hauwezi kuanza bila akaunti iliyoidhinishwa na wamiliki wote.",
    "Muda wa kuhifadhi: katika majaribio haya, hadi rekodi za majaribio zifutwe. Muda wa matumizi halisi bado haujawekwa.",
  ],
  en: [
    "What is used: the name, account type, provider and account number you enter here, your phone number checked by the reviewer, and the amount and date of each rent payment for this property.",
    "Why: to split each rent payment and send your share to this account.",
    "Who receives it: the payment partner gets the account details and amounts. The council gets the fee amount and date for this property, never your account details. Every verified owner of this property can see the account details. IBMT reviewers see the name and the last 4 digits.",
    "This is a simulation: no partner is connected and no money moves. Enter made-up details only.",
    "You can withdraw at any time on this page. New payments are then recorded only, and money still held stays held until you consent again.",
    "This consent is separate from every other one. If you do not agree, do not nominate an account. In a Stage 2 council area, a lease cannot start without an account approved by every owner.",
    "How long it is kept: in this simulation, until the test records are deleted. The period for real use has not been set.",
  ],
};

export function accountReady(account, roster, now = Date.now()) {
  if (
    !account ||
    !["cooling_off", "effective"].includes(account.status) ||
    !account.cooling_off_ends_at ||
    !roster ||
    account.roster_id !== roster.id ||
    !account.consent ||
    (account.name_check !== "matched" && account.name_check !== "reviewed")
  )
    return false;
  if (
    !roster.owners?.length ||
    !roster.owners.every((owner) =>
      account.approvals?.some((a) => a.owner_id === owner.owner_id),
    )
  )
    return false;
  return (
    !account.cooling_off_ends_at ||
    Date.parse(account.cooling_off_ends_at) <= now
  );
}

export function walletState(account, amount, limit) {
  if (!account) return "held_account";
  if (account.account_type === "bank") return "settled";
  return Number.isSafeInteger(limit) && limit > 0 && amount <= limit
    ? "settled"
    : "held_limit";
}

export async function payoutFor(db, propertyId) {
  const records = await allRows(db.PayoutAccountChange, {
    property_id: propertyId,
  });
  const roster = records.find((r) => r.record_kind === "verified_roster");
  const withdrawal = records.find(
    (r) => r.record_kind === "consent_withdrawal",
  );
  const nominations = records
    .filter((r) => r.record_kind === "nomination")
    .map((row) => ({
      ...row,
      approvals: records
        .filter(
          (v) =>
            v.record_kind === "owner_approval" && v.old_account_id === row.id,
        )
        .map((v) => ({ owner_id: v.owner_id })),
    }));
  const effective = nominations.find((r) => accountReady(r, roster));
  // Three states, because "never withdrawn" is not the same as "given".
  const latest = nominations[0];
  const consentState =
    withdrawal && !(latest?.created_date > withdrawal.created_date)
      ? "withdrawn"
      : latest?.consent === true
        ? "given"
        : "not_given";
  const consent = consentState === "given";
  return {
    roster,
    account: consent ? effective : null,
    consent,
    consent_state: consentState,
    pending: nominations.find((r) => !accountReady(r, roster)),
  };
}

export async function leasePayoutGuard(app, lease) {
  const db = app.asServiceRole.entities;
  const unit = await db.RentalUnit.get(lease.unit_id);
  if (!unit.council_id) return;
  const council = await db.Council.get(unit.council_id);
  if (council.rent_stage !== "partner") return;
  const payout = unit.property_id
    ? await payoutFor(db, unit.property_id)
    : null;
  // Only a recorded withdrawal lets a lease start as Stage 1. An owner who was
  // never asked still has to approve an account.
  if (payout?.consent_state === "withdrawn") return;
  if (!payout?.account)
    throw new RuleError(
      409,
      "PAYOUT_ACCOUNT_REQUIRED",
      "Approve a payout account before the lease can start",
    );
}
