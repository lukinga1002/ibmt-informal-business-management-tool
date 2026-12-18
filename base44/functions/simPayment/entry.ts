import { recordSettlement } from '../../shared/stage2Settlement.ts';
import { allRows, leasePayoutGuard } from '../../shared/stage2Payout.ts';
import { settlementRules } from '../../shared/settlementRules.ts';
import { feeEvidence } from '../../shared/councilFee.ts';
import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { asRows, cleanText, fail, getPolicyRules, json, nextSerial, rentRates } from '../../shared/moneyOps.ts';
import {
  MOCK_PARTNER,
  STAGE,
  STAGE_LABEL,
  buildSettlementLedger,
  computeSplit,
  hmacHex,
  ledgerTotals,
  mockPartnerRecord,
  mockProviderStatus,
  runWorkedExamples,
  statePath,
  verifySignature,
  wholeTZS,
} from '../../shared/r7.ts';
import { trustedMe } from '../../shared/trustedRole.ts';
import { RuleError } from '../../shared/ruleError.ts';
import { paymentFacts } from '../../shared/paymentFacts.ts';
import { ClaimBusyError, withRecordClaim } from '../../shared/recordClaim.ts';

/**
 * SIMULATED payment engine. Stages 2 and 3 are simulation only: the partner is
 * a mock, no money moves, and every response says so.
 *
 * The engine owns four things and nothing else:
 *  1. the split (order: tax, agent commission, service fee, landlord remainder)
 *  2. the state machine (initiated → pending → succeeded → reversed)
 *  3. the append-only ledger (a balanced group per settled payment)
 *  4. the callback rules a real provider would have to follow
 */



/**
 * Rates from the active PolicyRule row, the single source. No tax: Stage 1 runs
 * no withholding and TaxRule stays dormant. Commission is one month's rent,
 * expressed as a share of one month so the cap is the figure itself.
 */
function ratesFromRule(rule) {
  const rates = rentRates(rule);
  return {
    partner_rebate_rate: rule?.partner_rebate_rate,
    tax_rate: 0,
    service_fee_rate: rates.landlord_service_fee_rate,
    commission_share: rates.commission_months,
    commission_cap: 0,
  };
}

function shape(payment) {
  return {
    id: payment.id,
    reference: payment.reference,
    stage: payment.stage,
    stage_label: STAGE_LABEL[payment.stage] || STAGE_LABEL[STAGE.stage2],
    unit_ref: payment.unit_ref || null,
    rent_total: wholeTZS(payment.rent_total),
    deposit_amount: wholeTZS(payment.deposit_amount),
    tenant_pays: wholeTZS(payment.tenant_pays),
    council_fee: wholeTZS(payment.council_fee),
    partner_charge: wholeTZS(payment.partner_charge),
    fee_status: payment.fee_status || 'proposed',
    payout_state: payment.payout_state || null,
    failure_reason: payment.failure_reason || null,
    tax: wholeTZS(payment.tax),
    agent_commission: wholeTZS(payment.agent_commission),
    service_fee: wholeTZS(payment.service_fee),
    landlord_remainder: payment.landlord_remainder == null ? null : wholeTZS(payment.landlord_remainder),
    split_lines: Array.isArray(payment.split_lines) ? payment.split_lines : [],
    rates_snapshot: payment.rates_snapshot || null,
    state: payment.state,
    state_history: payment.state_history || [],
    provider: MOCK_PARTNER.name,
    provider_reference: payment.provider_reference || null,
    provider_status_check: payment.provider_status_check || null,
    signature_verified: Boolean(payment.signature_verified),
    refunded_amount: wholeTZS(payment.refunded_amount),
    succeeded_at: payment.succeeded_at || null,
    reversed_at: payment.reversed_at || null,
    simulation: true,
    created_date: payment.created_date || null,
  };
}

// A tenancy has at most one payment that is still open (initiated or pending).
// Oldest first, by creation time and then id, so every caller agrees which one stays.
async function openPayments(base44, tenancyId) {
  const rows = asRows(await base44.asServiceRole.entities.SimPayment.filter(
    { tenancy_id: tenancyId, state: { $in: ['initiated', 'pending'] } }, '-created_date', 50));
  return rows.sort((a, b) =>
    String(a.created_date || '').localeCompare(String(b.created_date || '')) || String(a.id).localeCompare(String(b.id)));
}

function alreadyOpen(payment) {
  return fail(409, 'PAYMENT_ALREADY_OPEN', 'A payment is already open for this tenancy', { reference: payment.reference || null });
}

async function raiseAlert(base44, input) {
  return base44.asServiceRole.entities.PaymentAlert.create({
    payment_id: input.payment_id || null,
    provider_reference: input.provider_reference || null,
    kind: input.kind,
    detail: input.detail,
    observed: input.observed || null,
    state: 'open',
  });
}

async function ledgerFor(base44, paymentId) {
  const page = await base44.asServiceRole.entities.LedgerEntry.filter({ payment_id: paymentId }, 'created_date', 200);
  return page.items || page;
}

/**
 * A payment can turn "succeeded" and stop before its ledger is written (a crash
 * between the two). The partner's next repeat of the success message completes
 * it (see step 5 below), but until
 * then nothing showed the gap (triage 2026-12-18). Each read of the alert queue
 * raises one open alert per such payment, after a short grace period so work in
 * progress is not flagged.
 */
const LEDGER_GRACE_MS = 2 * 60 * 1000;

async function flagUnpostedPayments(base44, now = Date.now()) {
  const db = base44.asServiceRole.entities;
  const succeeded = asRows(await db.SimPayment.filter({ state: 'succeeded' }, '-created_date', 50));
  let raised = 0;
  for (const payment of succeeded) {
    const since = Date.parse(payment.succeeded_at || payment.updated_date || payment.created_date || '');
    if (Number.isFinite(since) && now - since < LEDGER_GRACE_MS) continue;
    if ((await ledgerFor(base44, payment.id)).length) continue;
    const open = asRows(await db.PaymentAlert.filter({ payment_id: payment.id, kind: 'ledger_missing', state: 'open' }, '-created_date', 1));
    if (open.length) continue;
    await raiseAlert(base44, {
      payment_id: payment.id,
      provider_reference: payment.provider_reference,
      kind: 'ledger_missing',
      detail: 'Simulation: this payment succeeded but has no ledger entries yet; a repeat of the partner success message completes it',
      observed: { reference: payment.reference || null, succeeded_at: payment.succeeded_at || null },
    });
    raised += 1;
  }
  return raised;
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await trustedMe(base44).catch((error) => (error && error.status === 401 ? null : Promise.reject(error)));
    if (!user) return fail(401, 'SESSION_EXPIRED', 'Sign in required');

    const payload = await req.json().catch(() => ({}));
    const action = cleanText(payload.action) || 'list';
    const isAdmin = user.role === 'admin';

    if (action === 'selfTest') {
      const pure = runWorkedExamples();
      const body = { provider_reference: 'MOCK-REF-1', payment_id: 'p1', amount: 100000, status: 'succeeded' };
      const goodSignature = await hmacHex(MOCK_PARTNER.secret, `MOCK-REF-1|p1|100000|succeeded`);
      const signatureCases = [
        { name: 'A valid signature verifies', expected: true, actual: await verifySignature(MOCK_PARTNER.secret, body, goodSignature) },
        { name: 'A tampered amount fails', expected: false, actual: await verifySignature(MOCK_PARTNER.secret, { ...body, amount: 100001 }, goodSignature) },
        { name: 'Another key fails', expected: false, actual: await verifySignature('a-different-key', body, goodSignature) },
      ];
      const passed = signatureCases.filter((item) => item.expected === item.actual).length;
      return json({
        simulation: true,
        pure: { passed: pure.passed, failed: pure.failed, total: pure.total, cases: pure.cases },
        signature: { passed, failed: signatureCases.length - passed, total: signatureCases.length, cases: signatureCases },
        summary: {
          passed: pure.passed + passed,
          failed: pure.failed + (signatureCases.length - passed),
        },
      });
    }

    const rule = await getPolicyRules(base44);
    const policyRates = ratesFromRule(rule);
    const context = ['quote','initiate'].includes(action)
      ? await settlementRules(base44,user,payload,rule) : null;
    const facts = context ? await paymentFacts(base44.asServiceRole.entities, payload) : null;

    if (action === 'tenancies') {
      // For the simulation form, so nobody types a tenancy id. No names: the unit
      // and ward are enough to pick one.
      if (!isAdmin) return fail(403, 'FORBIDDEN', 'Only the platform admin lists tenancies here');
      const rows = await allRows(base44.asServiceRole.entities.Tenancy, { status: 'active' });
      return json({
        tenancies: rows.map((row) => ({
          id: row.id,
          unit_ref: row.unit_ref || null,
          ward: row.ward || null,
          rent_amount: wholeTZS(row.rent_amount),
          start_date: row.start_date || null,
          end_date: row.end_date || null,
        })),
      });
    }

    if (action === 'quote') {
      const stage = context.stage;
      const rates = { ...policyRates, ...context.rates };
      const split = computeSplit({
        rent_total: payload.rent_total,
        monthly_rent: payload.monthly_rent,
        months: payload.months,
        new_tenancy: facts.new_tenancy,
        has_agent: facts.has_agent,
        deposit_amount: payload.deposit_amount,
        stage,
        rates,
      });
      return json({
        simulation: true,
        split,
        facts,
        rates_used: rates,
        fee_status: context.approved ? 'in_force' : 'proposed',
        policy_version: rule ? rule.version : null,
      });
    }

    if (action === 'initiate') {
      const stage = context.stage;
      if (stage===STAGE.stage2 && !payload.tenancy_id) return fail(422,'TENANCY_REQUIRED','A registered tenancy is required for Stage 2');
      const idempotencyKey = cleanText(payload.idempotency_key);
      if (idempotencyKey) {
        const existing = await base44.entities.SimPayment.filter({ idempotency_key: idempotencyKey }, '-created_date', 1);
        const rows = existing.items || existing;
        if (rows.length) return json({ payment: shape(rows[0]), duplicate: true, simulation: true });
      }

      const rates = { ...policyRates, ...context.rates };
      const split = computeSplit({
        rent_total: payload.rent_total,
        monthly_rent: payload.monthly_rent,
        months: payload.months,
        new_tenancy: facts.new_tenancy,
        has_agent: facts.has_agent,
        deposit_amount: payload.deposit_amount,
        stage,
        rates,
      });

      let landlordId = cleanText(payload.landlord_id) || user.id;
      let tenantId = cleanText(payload.tenant_id) || null;
      let unitRef = cleanText(payload.unit_ref) || null;
      const tenancyId = cleanText(payload.tenancy_id);
      if (tenancyId) {
        const tenancy = await base44.asServiceRole.entities.Tenancy.get(tenancyId).catch(() => null);
        if (tenancy) {
          landlordId = tenancy.landlord_id || landlordId;
          tenantId = tenancy.tenant_id || tenantId;
          unitRef = unitRef || tenancy.unit_ref || null;
        }
      }

      // A second start for the same tenancy is refused while the first is open,
      // so pressing start twice, or two people starting at once, never asks the
      // tenant to pay twice.
      if (tenancyId) {
        const [open] = await openPayments(base44, tenancyId);
        if (open) return alreadyOpen(open);
      }

      const reference = await nextSerial(base44, 'SimPayment', `IBMT-SIM-${new Date().getFullYear()}-`);
      const created = await base44.asServiceRole.entities.SimPayment.create({
        reference,
        stage,
        council_id: context.council?.id || null,
        fee_revision_id: context.terms?.id || null,
        fee_status: context.approved ? 'in_force' : 'proposed',
        council_fee: split.council_fee,
        partner_charge: split.partner_charge,
        tenancy_id: tenancyId || null,
        unit_ref: unitRef,
        landlord_id: landlordId,
        tenant_id: tenantId,
        rent_total: split.rent_total,
        monthly_rent: split.monthly_rent,
        months: split.months,
        new_tenancy: split.new_tenancy,
        deposit_amount: split.deposit,
        tenant_pays: split.tenant_pays,
        tax: split.tax,
        agent_commission: split.agent_commission,
        service_fee: split.service_fee,
        landlord_remainder: split.landlord_remainder,
        split_lines: split.lines,
        rates_snapshot: rates,
        state: 'initiated',
        state_history: [{ from: null, to: 'initiated', at: new Date().toISOString(), by: user.id, note: 'Simulation started' }],
        provider: MOCK_PARTNER.provider,
        refunded_amount: 0,
        simulation: true,
        policy_version: rule ? rule.version : null,
        idempotency_key: idempotencyKey || null,
      });

      // Two starts that passed the check together: the oldest stays and this one
      // is closed as failed, with the reason, before anyone can pay it.
      if (tenancyId) {
        const [first] = await openPayments(base44, tenancyId);
        if (first && first.id !== created.id) {
          const at = new Date().toISOString();
          await base44.asServiceRole.entities.SimPayment.updateMany(
            { id: created.id, state: 'initiated' },
            { $set: {
              state: 'failed',
              failure_reason: 'duplicate_start',
              state_history: [...created.state_history, { from: 'initiated', to: 'failed', at, by: user.id, note: `Duplicate start: ${first.reference || first.id} is already open` }],
            } },
          );
          return alreadyOpen(first);
        }
      }

      return json({ payment: shape(created), simulation: true });
    }

    if (action === 'status') {
      const paymentId = cleanText(payload.payment_id);
      const payment = await base44.asServiceRole.entities.SimPayment.get(paymentId).catch(() => null);
      if (!payment) return fail(404, 'NOT_FOUND', 'Unknown simulated payment');
      if (!isAdmin && payment.landlord_id !== user.id && payment.tenant_id !== user.id && payment.created_by_id !== user.id) {
        return fail(403, 'FORBIDDEN', 'That simulated payment is not yours');
      }
      const recorded = mockPartnerRecord(payment);
      const check = mockProviderStatus({
        provider_reference: payment.provider_reference || recorded?.provider_reference || `SIM-${payment.reference}`,
        amount: payment.tenant_pays,
        recorded,
      });
      return json({ payment_id: payment.id, state: payment.state, provider_check: check, simulation: true });
    }

    if (action === 'callback' || action === 'partnerNotify') {
      // The demo plays the mock partner: it signs the callback, then the very
      // same rules below run. Nothing is skipped by using this path.
      if (action === 'partnerNotify') {
        if (!isAdmin) return fail(403, 'FORBIDDEN', 'Only the platform admin plays the mock partner');
        const signFor = cleanText(payload.payment_id);
        const outcome = cleanText(payload.outcome) || 'succeeded';
        if (!['succeeded', 'failed'].includes(outcome)) return fail(422, 'VALIDATION', 'The partner reports succeeded or failed');
        const row = await base44.asServiceRole.entities.SimPayment.get(signFor).catch(() => null);
        if (!row) return fail(404, 'NOT_FOUND', 'Unknown simulated payment');
        payload.provider_reference = cleanText(payload.provider_reference) || row.provider_reference || `SIM-${row.reference}`;
        // The mock partner keeps its own record of what it reported, once: a
        // final outcome is never rewritten, so a later contrary report is checked
        // against the first and refused. Only the first writer of two wins.
        if (!row.mock_partner_outcome)
          await base44.asServiceRole.entities.SimPayment.updateMany(
            { id: row.id, mock_partner_outcome: null },
            { $set: { mock_partner_outcome: outcome, mock_partner_reference: payload.provider_reference, mock_partner_at: new Date().toISOString() } },
          );
        payload.status = outcome;
        payload.amount = wholeTZS(row.tenant_pays);
        payload.payment_id = signFor;
        payload.signature = await hmacHex(
          MOCK_PARTNER.secret,
          `${payload.provider_reference}|${signFor}|${payload.amount}|${outcome}`,
        );
      }
      const paymentId = cleanText(payload.payment_id);
      const providerReference = cleanText(payload.provider_reference);
      const claimedStatus = cleanText(payload.status) || 'succeeded';
      const claimedAmount = wholeTZS(payload.amount);
      const payment = await base44.asServiceRole.entities.SimPayment.get(paymentId).catch(() => null);
      if (!payment) return fail(404, 'NOT_FOUND', 'Unknown simulated payment');
      if (!providerReference) return fail(422, 'VALIDATION', 'The provider reference is required');

      // 1. Signature first: nothing is read from a callback that did not sign.
      const signatureOk = await verifySignature(
        MOCK_PARTNER.secret,
        { provider_reference: providerReference, payment_id: paymentId, amount: claimedAmount, status: claimedStatus },
        payload.signature,
      );
      if (!signatureOk) {
        await raiseAlert(base44, {
          payment_id: payment.id,
          provider_reference: providerReference,
          kind: 'signature_invalid',
          detail: 'Callback signature did not verify, so the callback was refused',
          observed: { claimed_status: claimedStatus, claimed_amount: claimedAmount },
        });
        return fail(401, 'BAD_SIGNATURE', 'The callback signature did not verify');
      }

      // 2. A provider reference may be used once, by one payment only.
      const dupPage = await base44.asServiceRole.entities.SimPayment.filter({ provider_reference: providerReference }, '-created_date', 10);
      const duplicates = (dupPage.items || dupPage).filter((row) => row.id !== payment.id);
      if (duplicates.length) {
        await raiseAlert(base44, {
          payment_id: payment.id,
          provider_reference: providerReference,
          kind: 'duplicate_callback',
          detail: 'That provider reference is already attached to another payment',
          observed: { other_payment: duplicates[0].id },
        });
        return fail(409, 'DUPLICATE_REFERENCE', 'That provider reference has already been used');
      }

      // 3. Confirm separately with the partner's status endpoint.
      const statusCheck = mockProviderStatus({ provider_reference: providerReference, amount: payment.tenant_pays, recorded: mockPartnerRecord(payment) });
      if (statusCheck.status !== claimedStatus) {
        // The refused check is kept on the alert, not on the payment: writing it
        // there replaced the check that confirmed an earlier, real success.
        await raiseAlert(base44, {
          payment_id: payment.id,
          provider_reference: providerReference,
          kind: 'status_mismatch',
          detail: 'The callback status and the separate status check disagree',
          observed: { claimed: claimedStatus, checked: statusCheck.status, checked_at: statusCheck.checked_at },
        });
        return fail(409, 'STATUS_MISMATCH', 'The callback and the status check disagree. The payment was not credited.');
      }
      if (claimedAmount !== wholeTZS(payment.tenant_pays)) {
        await raiseAlert(base44, {
          payment_id: payment.id,
          provider_reference: providerReference,
          kind: 'amount_mismatch',
          detail: 'The callback amount is not the amount this payment expects',
          observed: { claimed_amount: claimedAmount, expected: wholeTZS(payment.tenant_pays) },
        });
        return fail(409, 'AMOUNT_MISMATCH', 'The callback amount does not match the payment. It was not credited.');
      }

      if (claimedStatus === 'succeeded' && payment.stage === STAGE.stage2) {
        if (!payment.tenancy_id) return fail(409,'TENANCY_REQUIRED','Select a signed tenancy for Stage 2');
        const tenancy=await base44.asServiceRole.entities.Tenancy.get(payment.tenancy_id);
        await leasePayoutGuard(base44,{unit_id:tenancy.unit_id});
      }
      if (claimedStatus === 'succeeded' && payment.fee_status === 'in_force') {
        const council = await base44.entities.Council.get(payment.council_id);
        const evidence = await feeEvidence(base44.asServiceRole.entities,council);
        if (!evidence.approved || council.council_fee_status !== 'in_force' || council.fee_revision_id !== payment.fee_revision_id)
          return fail(409,'TERMS_CHANGED','Council fee approvals changed; obtain a new quote');
      }
      // 4. One place decides whether the move exists.
      // A message for a payment already in that state is a repeat. It records
      // nothing: rewriting it moved succeeded_at (found 2026-12-16). Another
      // provider reference on a paid payment may be a second payment by the
      // tenant, so that one is refused and goes to the alert queue.
      const path = statePath(payment.state, claimedStatus);
      const repeat = Boolean(path) && path.length === 0;
      if (!path || (repeat && payment.provider_reference && payment.provider_reference !== providerReference)) {
        await raiseAlert(base44, {
          payment_id: payment.id,
          provider_reference: providerReference,
          kind: 'state_violation',
          detail: `Refused a move from ${payment.state} to ${claimedStatus}`,
          observed: { from: payment.state, to: claimedStatus },
        });
        return fail(409, 'ILLEGAL_TRANSITION', `A payment cannot move from ${payment.state} to ${claimedStatus}`);
      }

      const history = Array.isArray(payment.state_history) ? [...payment.state_history] : [];
      let from = payment.state;
      for (const step of path) {
        history.push({ from, to: step, at: new Date().toISOString(), by: 'provider_callback', note: 'Simulation callback' });
        from = step;
      }

      const update = {
        state: claimedStatus,
        state_history: history,
        provider_reference: providerReference,
        signature_verified: true,
        provider_status_check: statusCheck,
        callback_received_at: new Date().toISOString(),
      };
      if (claimedStatus === 'succeeded') update.succeeded_at = update.callback_received_at;

      // A single-record claim. Base44 has no row locks, so the write only
      // applies while the state still matches what this callback read: a second
      // callback arriving at the same moment matches nothing and credits nothing.
      const claim = repeat ? null : await base44.asServiceRole.entities.SimPayment.updateMany(
        { id: payment.id, state: payment.state },
        { $set: update },
      );
      if (!repeat && (!claim || !claim.updated)) {
        await raiseAlert(base44, {
          payment_id: payment.id,
          provider_reference: providerReference,
          kind: 'state_violation',
          detail: 'Another callback changed this payment first, so this one credited nothing',
          observed: { attempted_from: payment.state, to: claimedStatus },
        });
        return fail(409, 'CONCURRENT_UPDATE', 'The payment changed while this callback was handled. Nothing was credited.');
      }

      // 5. Credit only on success, once. The claim above changes the state before
      // the ledger is written, so a repeat arriving in between used to read an
      // empty ledger and credit the landlord twice (found 2026-12-16). Checking
      // and writing now happen under one claim on the payment. A repeat that
      // finds the work unfinished completes it, with the original success time.
      let creditsWritten = 0;
      let balanced = null;
      if (claimedStatus === 'succeeded') {
        const outcome = await withRecordClaim(
          base44.asServiceRole.entities.SimPayment,
          payment.id,
          { lock: 'settling_lock', at: 'settling_lock_at' },
          async () => {
            const existing = await ledgerFor(base44, payment.id);
            if (existing.length) {
              creditsWritten = 0;
              balanced = true;
            } else {
              const split = {
                runs: payment.stage !== STAGE.stage1,
                rent_total: wholeTZS(payment.rent_total),
                tenant_pays: wholeTZS(payment.tenant_pays),
                deposit: wholeTZS(payment.deposit_amount),
                lines: Array.isArray(payment.split_lines) ? payment.split_lines : [],
              };
              const group = buildSettlementLedger(split, payment.id);
              if (!group.balanced) {
                await raiseAlert(base44, {
                  payment_id: payment.id,
                  kind: 'state_violation',
                  detail: 'The ledger group did not balance, so nothing was written',
                  observed: { debits: group.debits, credits: group.credits },
                });
                return { refused: fail(409, 'UNBALANCED_LEDGER', 'The ledger group did not balance. Nothing was written.') };
              }
              const groupId = `${payment.id}-${Date.now()}`;
              await base44.asServiceRole.entities.LedgerEntry.bulkCreate(
                group.lines.map((line) => ({
                  payment_id: payment.id,
                  group_id: groupId,
                  posting: line.posting,
                  account: line.account,
                  side: line.side,
                  amount: wholeTZS(line.amount),
                  currency: 'TZS',
                  actor_id: user.id,
                  actor_role: 'payment_engine',
                  simulation: true,
                  recorded_at: new Date().toISOString(),
                })),
              );
              creditsWritten = group.lines.length;
              balanced = group.balanced;
            }
            try {
              const settlement=await recordSettlement(base44,repeat?payment:{...payment,...update});
              if(settlement && settlement.landlord_state!==payment.payout_state)await base44.asServiceRole.entities.SimPayment.update(payment.id,{payout_state:settlement.landlord_state});
            } catch {
              await raiseAlert(base44,{payment_id:payment.id,kind:'state_violation',detail:'Simulation settlement incomplete after callback. Review ledger and retry the same signed callback.'});
              return { refused: fail(409,'SETTLEMENT_REVIEW','Simulated settlement needs review; no real funds moved') };
            }
            return {};
          },
        );
        if (outcome.refused) return outcome.refused;
      }

      const updated = await base44.asServiceRole.entities.SimPayment.get(payment.id);
      return json({
        payment: shape(updated),
        credits_written: creditsWritten,
        balanced,
        simulation: true,
        note: 'Simulation only. No money moved.',
      });
    }

    if (action === 'ledger') {
      const paymentId = cleanText(payload.payment_id);
      const query = paymentId ? { id: paymentId } : {};
      const ownPage = isAdmin
        ? await base44.asServiceRole.entities.SimPayment.filter(query, '-created_date', 25)
        : await base44.entities.SimPayment.filter(query, '-created_date', 25);
      const payments = ownPage.items || ownPage;
      const ids = payments.map((row) => row.id);
      const entries = [];
      for (const id of ids) entries.push(...(await ledgerFor(base44, id)));
      const totals = ledgerTotals(entries);
      return json({
        simulation: true,
        payments: payments.map(shape),
        entries: entries.map((entry) => ({
          id: entry.id,
          payment_id: entry.payment_id,
          posting: entry.posting,
          account: entry.account,
          side: entry.side,
          amount: wholeTZS(entry.amount),
          reversal_of: entry.reversal_of || null,
          reason: entry.reason || null,
          recorded_at: entry.recorded_at || entry.created_date,
        })),
        totals,
      });
    }

    if (action === 'alerts') {
      if (!isAdmin) return fail(403, 'FORBIDDEN', 'The alert queue is for the platform admin, so two people see a mismatch');
      await flagUnpostedPayments(base44);
      const page = await base44.asServiceRole.entities.PaymentAlert.filter({ state: 'open' }, '-created_date', 50);
      const rows = page.items || page;
      return json({ alerts: rows, count: rows.length });
    }

    if (action === 'clearAlert') {
      if (!isAdmin) return fail(403, 'FORBIDDEN', 'Only the platform admin clears an alert');
      const id = cleanText(payload.id);
      if (!id) return fail(422, 'VALIDATION', 'The alert is required');
      const cleared = await base44.asServiceRole.entities.PaymentAlert.update(id, {
        state: 'cleared',
        cleared_by: user.id,
        cleared_at: new Date().toISOString(),
        note: cleanText(payload.note) || 'Reviewed',
      });
      return json({ alert: cleared });
    }

    if (action === 'list') {
      const page = await base44.entities.SimPayment.filter({}, '-created_date', 25);
      const rows = page.items || page;
      return json({ simulation: true, payments: rows.map(shape) });
    }

    return fail(422, 'VALIDATION', 'Unknown simulated payment action');
  } catch (error) {
    if (error instanceof RuleError) return fail(error.status, error.ruleCode, error.message, error.fields);
    if (error instanceof ClaimBusyError) return fail(409, error.code, error.message);
    return fail(500, 'SERVER', error && error.message ? error.message : 'Unexpected error');
  }
}