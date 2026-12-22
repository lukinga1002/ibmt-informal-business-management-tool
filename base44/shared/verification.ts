/**
 * The one registration decision path.
 *
 * decideRegistration is the only way a registration case is approved, queried
 * or rejected. The retired decideOwnership endpoint routes here too, so there is
 * exactly one engine that issues a certificate.
 */

import { asRows, bilingual, cleanText, isoNow } from './moneyOps.ts';
import { ClaimBusyError, withRecordClaim } from './recordClaim.ts';
import { CERTIFICATE_PREFIX, DISCLAIMER, certificateNumber, certificateSequence, servesWard } from './registration.ts';

const DECISIONS = ['approved', 'queried', 'rejected'];

/** Marks any ownership-evidence rows for the unit decided, so the ward queue clears. */
async function markEvidence(base44, unitId, decision, user, reason) {
  const page = await base44.asServiceRole.entities.OwnershipEvidence
    .filter({ unit_id: unitId }, { sort: '-created_date', limit: 10 })
    .catch(() => ({ items: [] }));
  const rows = page.items || page;
  const status = decision === 'approved' ? 'approved' : decision === 'queried' ? 'under_review' : 'rejected';
  for (const row of rows) {
    await base44.asServiceRole.entities.OwnershipEvidence
      .update(row.id, {
        status,
        decided_by_name: cleanText(user.full_name),
        decided_at: isoNow(),
        decision_note: bilingual(reason, reason),
      })
      .catch(() => null);
  }
  return rows.length;
}

/**
 * The highest certificate number ever issued. Numbers used to come from a count
 * of approved cases, so two approvals at once shared a number, and a deleted case
 * let a printed number be issued again (found 2026-12-18). The audit trail is
 * append-only, so a number stays used even if its case is later removed.
 */
async function highestCertificate(db) {
  const range = { $gte: CERTIFICATE_PREFIX, $lt: `${CERTIFICATE_PREFIX}~` };
  const onCases = asRows(await db.VerificationCase.filter({ certificate_no: range }, '-certificate_no', 1));
  const inAudit = asRows(await db.AuditLog.filter({ action: 'certificate_issued', subject_ref: range }, '-subject_ref', 1));
  return Math.max(0, ...onCases.map((r) => certificateSequence(r.certificate_no)), ...inAudit.map((r) => certificateSequence(r.subject_ref)));
}

/**
 * Writes the next free number onto the case, then checks nobody else took it in
 * the same moment. Base44 has no unique constraint, so on a clash the case with
 * the lower id keeps the number and the other takes the next one.
 */
export async function issueCertificate(base44, id, fields, attempts = 6) {
  const db = base44.asServiceRole.entities;
  for (let attempt = 0; attempt < attempts; attempt++) {
    const certificate = certificateNumber((await highestCertificate(db)) + 1);
    const updated = await db.VerificationCase.update(id, { ...fields, certificate_no: certificate });
    const holders = asRows(await db.VerificationCase.filter({ certificate_no: certificate }, 'created_date', 10));
    const keeper = holders.map((r) => r.id).sort()[0];
    if (!keeper || keeper === id) return { certificate, updated };
  }
  const error = new Error('Could not reserve a certificate number');
  error.code = 'SERIALS_EXHAUSTED';
  throw error;
}

export async function applyRegistrationDecision(base44, user, { caseId, decision, reason }) {
  const id = cleanText(caseId);
  const verdict = cleanText(decision);
  const noteText = cleanText(reason);

  if (!id) return { ok: false, status: 422, code: 'VALIDATION', message: 'The registration case is required' };
  if (!DECISIONS.includes(verdict)) {
    return { ok: false, status: 422, code: 'VALIDATION', message: 'The decision must be approved, queried or rejected' };
  }
  if (noteText.length < 10) {
    return {
      ok: false,
      status: 422,
      code: 'VALIDATION',
      message: 'A reason of at least 10 characters is required',
      fields: { reason: 'Write the reason the landlord will read (at least 10 characters).' },
    };
  }

  const record = await base44.asServiceRole.entities.VerificationCase.get(id).catch(() => null);
  if (!record) return { ok: false, status: 404, code: 'NOT_FOUND', message: 'That registration case does not exist' };
  if (!servesWard(user, record.ward, record.council_id)) {
    return {
      ok: false,
      status: 403,
      code: 'JURISDICTION',
      message: 'Only the mtaa officer for this ward can decide this registration',
    };
  }
  // Nobody verifies their own property, whatever roles they hold.
  if (record.landlord_id === user.id) {
    return { ok: false, status: 403, code: 'SELF_DECISION', message: 'An officer does not decide their own registration' };
  }
  if (record.status === 'awaiting_otp') {
    return { ok: false, status: 409, code: 'OTP_PENDING', message: 'The landlord has not confirmed this registration by OTP yet' };
  }
  // One decision at a time per case: two officers pressing at once used to be
  // able to issue two certificate numbers for one registration.
  try {
    return await withRecordClaim(
      base44.asServiceRole.entities.VerificationCase,
      id,
      { lock: 'decision_lock', at: 'decision_lock_at' },
      async () => {
        const current = await base44.asServiceRole.entities.VerificationCase.get(id);
        if (current.status === 'approved' || current.status === 'rejected') {
          return { ok: false, status: 409, code: 'ALREADY_DECIDED', message: 'This registration already has a final decision' };
        }

        const note = bilingual(noteText, noteText);
        await markEvidence(base44, record.unit_id, verdict, user, noteText);

        if (verdict === 'approved') {
          const decidedAt = isoNow();

          await base44.asServiceRole.entities.RentalUnit.update(record.unit_id, {
            status: 'verified',
            verification_status: 'verified',
            version: 2,
          });

          const { certificate, updated } = await issueCertificate(base44, id, {
            status: 'approved',
            decision_reason: note,
            decided_by_id: user.id,
            decided_by_name: cleanText(user.full_name),
            decided_at: decidedAt,
            certificate_issued_at: decidedAt,
            disclaimer: DISCLAIMER,
          });

          await base44.asServiceRole.entities.AuditLog.create({
            actor_id: user.id,
            actor_role: (user.data && user.data.ibmt_role) || user.role || 'user',
            action: 'certificate_issued',
            subject_type: 'VerificationCase',
            subject_id: id,
            subject_ref: certificate,
            ward: record.ward || null,
            council_id: record.council_id || null,
            outcome: 'allowed',
            occurred_at: decidedAt,
          }).catch(() => null);

          return {
            ok: true,
            data: {
              case_id: updated.id,
              case_ref: updated.case_ref,
              status: 'approved',
              certificate_no: certificate,
              issued_at: decidedAt,
              decision_reason: note,
              disclaimer: DISCLAIMER,
            },
          };
        }

        const nextStatus = verdict === 'queried' ? 'queried' : 'rejected';
        await base44.asServiceRole.entities.RentalUnit.update(record.unit_id, {
          status: nextStatus === 'queried' ? 'evidence_pending' : 'registered',
          verification_status: nextStatus === 'queried' ? 'pending' : 'rejected',
          version: 2,
        });

        const updated = await base44.asServiceRole.entities.VerificationCase.update(id, {
          status: nextStatus,
          decision_reason: note,
          decided_by_id: user.id,
          decided_by_name: cleanText(user.full_name),
          decided_at: isoNow(),
        });

        return {
          ok: true,
          data: {
            case_id: updated.id,
            case_ref: updated.case_ref,
            status: nextStatus,
            decision_reason: note,
            certificate_no: null,
            disclaimer: DISCLAIMER,
          },
        };
      },
    );
  } catch (error) {
    if (error instanceof ClaimBusyError) {
      return { ok: false, status: 409, code: 'CLAIM_BUSY', message: 'Another decision on this registration is being saved. Try again.' };
    }
    throw error;
  }
}
