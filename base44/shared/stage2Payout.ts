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
  // Nominations made before a withdrawal ended with it. One owner's new
  // nomination used to bring the old account back at once, so held money could
  // go out before the owner who withdrew had agreed (found 2026-12-16).
  const open = nominations.filter(
    (r) => !withdrawal || r.created_date > withdrawal.created_date,
  );
  const effective = open.find((r) => accountReady(r, roster));
  // Three states, because "never withdrawn" is not the same as "given". After a
  // withdrawal, consent is back only when every owner has approved an account.
  const consentState = withdrawal
    ? effective
      ? "given"
      : "withdrawn"
    : nominations[0]?.consent === true
      ? "given"
      : "not_given";
  const consent = consentState === "given";
  return {
    roster,
    account: consent ? effective : null,
    consent,
    consent_state: consentState,
    // A new nomination exists, and owners still have to approve it.
    consent_renewing: consentState === "withdrawn" && open.length > 0,
    open,
    open_ids: open.map((r) => r.id),
    // The last destination money could go to, even if consent has since been
    // withdrawn or the owners changed: a new destination is compared with it.
    last_account:
      nominations.find(
        (r) => r.cooling_off_ends_at && Date.parse(r.cooling_off_ends_at) <= Date.now(),
      ) || null,
  };
}

/**
 * Hours a newly approved account waits. A different destination always waits,
 * including after a withdrawal: withdrawing and nominating again used to skip it.
 * Renewing consent for the same account changes no destination.
 */
export function coolingOffHours(row, current) {
  const last = current.last_account;
  if (!last || last.id === row.id) return 0;
  const same = ["account_type", "provider", "account_number"].every(
    (key) => last[key] === row[key],
  );
  return same && !current.consent ? 0 : row.cooling_off_hours;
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

/** A moment in East Africa Time, for a notice: "2026-12-22 16:40 EAT". */
function eatLabel(iso) {
  return `${new Date(Date.parse(iso) + 3 * 3600000).toISOString().slice(0, 16).replace("T", " ")} EAT`;
}

/**
 * Tells everyone on a property that the way rent is paid has changed: every
 * verified owner, and the tenant of every current tenancy on its units. The
 * lease promises this notice (PAYMENT_CLAUSE).
 *
 * The notice says only how rent is paid from when. It does not say why (a
 * tenant is not told that an owner withdrew consent) and carries no account
 * details. One notice per person per change: a repeat call sends nothing.
 */
export async function notifyPaymentWayChange(db, property, roster, { way, effectiveAt, changeId }) {
  // Only a council that runs partner payments moves rent between the two ways.
  const council = property.council_id ? await db.Council.get(property.council_id).catch(() => null) : null;
  if (council?.rent_stage !== "partner") return 0;
  const now = !effectiveAt || Date.parse(effectiveAt) <= Date.now() + 60000;
  const from = now ? { en: "From now", sw: "Kuanzia sasa" } : { en: `From ${eatLabel(effectiveAt)}`, sw: `Kuanzia ${eatLabel(effectiveAt)}` };
  const body = (place) =>
    way === "direct"
      ? {
          en: `${from.en}, rent for ${place.en} is paid directly to the landlord and recorded in IBMT. The payment partner takes no deductions. The lease and the agreed rent do not change.`,
          sw: `${from.sw}, kodi ya ${place.sw} inalipwa moja kwa moja kwa mmiliki na kurekodiwa katika IBMT. Mshirika wa malipo hakati chochote. Mkataba na kodi iliyokubaliwa havibadiliki.`,
        }
      : {
          en: `${from.en}, rent for ${place.en} is paid through the licensed payment partner. The partner deducts the council service fee, its charge and any agent's commission from the landlord's share. The tenant pays the agreed rent and nothing more. The lease does not change.`,
          sw: `${from.sw}, kodi ya ${place.sw} inalipwa kupitia mshirika wa malipo mwenye leseni. Mshirika anakata ada ya huduma ya halmashauri, gharama yake na kamisheni ya wakala (kama ipo) kutoka sehemu ya mmiliki. Mpangaji analipa kodi iliyokubaliwa tu, bila nyongeza. Mkataba haubadiliki.`,
        };
  const recipients = new Map();
  for (const o of roster?.owners || [])
    recipients.set(o.owner_id, { en: "this building", sw: "jengo hili", unit_ref: null });
  const units = await allRows(db.RentalUnit, { property_id: property.id });
  for (const unit of units) {
    const tenancies = await allRows(db.Tenancy, { unit_id: unit.id });
    for (const t of tenancies)
      if (["active", "notice_period"].includes(t.status) && t.tenant_id && !recipients.has(t.tenant_id))
        recipients.set(t.tenant_id, { en: `unit ${unit.unit_ref}`, sw: `uniti ${unit.unit_ref}`, unit_ref: unit.unit_ref });
  }
  let sent = 0;
  for (const [subjectId, place] of recipients) {
    const dedupe = `${changeId}:payment_way:${subjectId}`;
    if ((await allRows(db.Notification, { dedupe_key: dedupe })).length) continue;
    await db.Notification.create({
      subject_id: subjectId,
      kind: "payment_way_changed",
      channel: "in_app",
      sent_via: "in_app (simulation)",
      title: { en: "Change in how rent is paid", sw: "Mabadiliko ya njia ya kulipa kodi" },
      body: body(place),
      data: { property_id: property.id, unit_ref: place.unit_ref, way, effective_at: effectiveAt || new Date().toISOString() },
      dedupe_key: dedupe,
    });
    sent += 1;
  }
  return sent;
}
