import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { ageDays, asRows, cleanText, fail, hasIbmtRole, json } from '../../shared/moneyOps.ts';
import { servesWard, wardListOf } from '../../shared/registration.ts';
import { trustedMe } from '../../shared/trustedRole.ts';
import { personNameOf } from '../../shared/personName.ts';

/**
 * The registrations a ward officer may decide.
 *
 * Officers used to read these records directly, under an access rule that
 * trusted the role and ward list in their own profile, which any user can
 * rewrite. The records are now closed to direct official reads and the
 * jurisdiction comes only from the granted role (shared/trustedRole.ts).
 *
 * Only what the decision needs leaves here: no phone numbers, consent record,
 * file locations or existing tenant's details.
 */
const CASE_STATUSES = ['submitted', 'queried'];

/**
 * Every queue read is recorded against each landlord whose record was shown, so
 * the landlord sees in the privacy desk which office opened it, and why
 * (PDPA accountability; triage 2026-12-18). One row per landlord, record and
 * office per day, so refreshing the page does not flood the log. The officer's
 * own id goes to the audit log, which only the admin reads.
 */
async function logQueueRead(db, user, { admin, wards, recordType, shown }) {
  // Language-neutral: the screen adds the words (src/lib/accessHistory.js).
  const actorOrg = admin ? 'IBMT' : wards.join(', ');
  const actorRole = admin ? 'admin' : 'mtaa_officer';
  const now = new Date();
  const dayStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())).toISOString();
  const today = asRows(
    await db.AccessLog.filter({ record_type: recordType, actor_org: actorOrg, occurred_at: { $gte: dayStart } }, '-occurred_at', 500),
  );
  const seen = new Set(today.map((row) => `${row.subject_id}|${row.record_reference}`));
  const fresh = [];
  for (const item of shown) {
    const key = `${item.subject_id}|${item.reference}`;
    if (!item.subject_id || seen.has(key)) continue;
    seen.add(key);
    fresh.push({
      subject_id: item.subject_id,
      actor_role: actorRole,
      actor_org: actorOrg,
      purpose: 'Registration verification',
      record_type: recordType,
      record_reference: item.reference,
      occurred_at: now.toISOString(),
    });
  }
  if (fresh.length) await db.AccessLog.bulkCreate(fresh);
  await db.AuditLog.create({
    actor_id: user.id,
    actor_role: actorRole,
    action: 'registration_queue_read',
    subject_type: recordType,
    ward: wards.join(', ') || null,
    council_id: (user.data && user.data.council_id) || null,
    outcome: 'allowed',
    occurred_at: now.toISOString(),
    detail: { shown: shown.length, newly_logged: fresh.length },
  });
}

export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await trustedMe(base44).catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return fail(401, 'SESSION_EXPIRED', 'Sign in required');
    if (!hasIbmtRole(user, 'mtaa_officer')) return fail(403, 'FORBIDDEN', 'Only a ward officer can read the registration queue');

    const admin = user.role === 'admin';
    const wards = wardListOf(user);
    const councilId = user.data && user.data.council_id;
    if (!admin && (!wards.length || !councilId)) {
      return fail(403, 'JURISDICTION', 'No ward is assigned to this account');
    }
    const place = admin ? {} : { council_id: councilId, ward: { $in: wards } };
    const mine = (row) => servesWard(user, row.ward, row.council_id);

    const payload = await req.json().catch(() => ({}));
    const db = base44.asServiceRole.entities;

    if (cleanText(payload.action) === 'evidence') {
      const limit = Math.min(Math.max(Number(payload.limit) || 8, 1), 50);
      const page = await db.OwnershipEvidence.filter(
        { ...place, status: { $in: ['submitted', 'under_review'] } },
        '-created_date',
        limit,
      );
      const evidence = asRows(page).filter(mine);
      const unitIds = [...new Set(evidence.map((row) => row.unit_id))];
      const units = unitIds.length ? asRows(await db.RentalUnit.filter({ id: { $in: unitIds } }, '-created_date', 100)) : [];
      const unitOf = new Map(units.map((unit) => [unit.id, unit]));
      const shownEvidence = evidence.filter((row) => unitOf.has(row.unit_id));
      await logQueueRead(db, user, {
        admin,
        wards,
        recordType: 'OwnershipEvidence',
        shown: shownEvidence.map((row) => ({ subject_id: unitOf.get(row.unit_id).landlord_id, reference: unitOf.get(row.unit_id).unit_ref })),
      });
      return json({
        items: shownEvidence.map((row) => {
          const unit = unitOf.get(row.unit_id);
          return {
            id: row.id,
            unit_id: unit.id,
            unit_ref: unit.unit_ref,
            mtaa: unit.street || null,
            monthly_rent: unit.rent_amount,
            status: row.status === 'submitted' ? 'submitted' : 'in_review',
            age_days: ageDays(row.created_date),
            evidence_kind: row.evidence_kind,
          };
        }),
      });
    }

    const status = cleanText(payload.status);
    const query = CASE_STATUSES.includes(status) ? { ...place, status } : place;
    const cases = asRows(await db.VerificationCase.filter(query, '-created_date', 50)).filter(mine);
    await logQueueRead(db, user, {
      admin,
      wards,
      recordType: 'VerificationCase',
      shown: cases.map((row) => ({ subject_id: row.landlord_id, reference: row.case_ref })),
    });
    return json({
      items: cases.map((row) => ({
        id: row.id,
        case_ref: row.case_ref,
        unit_ref: row.unit_ref,
        // An email address's first part is not a name and is not shown to officers.
        landlord_name: personNameOf(row.landlord_name) || null,
        ward: row.ward,
        mtaa: row.mtaa || null,
        status: row.status,
        channel: row.channel,
        duplicate_flag: Boolean(row.duplicate_flag),
        evidence: (row.evidence || []).map((item) => ({ kind: item.kind })),
        decision_reason: row.decision_reason || null,
        certificate_no: row.certificate_no || null,
        created_date: row.created_date,
      })),
    });
  } catch (error) {
    console.error('registrationQueue', error);
    return fail(500, 'SERVER', 'The registration queue could not be read');
  }
}
