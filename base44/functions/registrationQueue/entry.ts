import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { ageDays, asRows, cleanText, fail, hasIbmtRole, json } from '../../shared/moneyOps.ts';
import { servesWard, wardListOf } from '../../shared/registration.ts';
import { trustedMe } from '../../shared/trustedRole.ts';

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
      return json({
        items: evidence.filter((row) => unitOf.has(row.unit_id)).map((row) => {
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
    return json({
      items: cases.map((row) => ({
        id: row.id,
        case_ref: row.case_ref,
        unit_ref: row.unit_ref,
        landlord_name: row.landlord_name || null,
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
