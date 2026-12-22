import { createClientFromRequest } from 'npm:@base44/sdk@0.8.54';
import { cleanText, fail, isoNow, json } from '../../shared/moneyOps.ts';
import {
  DISCLAIMER,
  EVIDENCE_KINDS,
  UNIT_TYPES,
  councilProblem,
  issuanceAllowed,
  issueChallenge,
  normaliseAddress,
  normaliseMeter,
  reference,
} from '../../shared/registration.ts';
import { trustedMe } from '../../shared/trustedRole.ts';
import { recordRegistrationConsent } from '../../shared/consentLog.ts';
import { personNameOf } from '../../shared/personName.ts';

/**
 * Landlord registration, self or through an authorised helper.
 *
 * Always creates a claim, never an approval: the unit stays unverified until a
 * mtaa officer for that ward decides. A duplicate address or meter is flagged
 * for review and never blocks or rejects the claim.
 *
 * The landlord's confirmation code is issued through shared/registration.ts:
 * five-minute expiry, five attempts, fifteen-minute lockout, hourly send limits,
 * a random salt per code, and nothing but the salted hash stored — on the
 * admin-only OtpChallenge row, never on the registration case.
 */
export default async function (req) {
  try {
    const base44 = createClientFromRequest(req);
    const user = await trustedMe(base44).catch((e) => (e.status === 401 ? null : Promise.reject(e)));
    if (!user) return fail(401, 'SESSION_EXPIRED', 'Sign in required');

    const payload = await req.json().catch(() => ({}));

    const channel = ['self', 'assisted', 'proxy'].includes(cleanText(payload.channel)) ? cleanText(payload.channel) : 'self';
    const ward = cleanText(payload.ward);
    const mtaa = cleanText(payload.mtaa);
    const district = cleanText(payload.district);
    const councilId = cleanText(payload.council_id);
    const address = cleanText(payload.address);
    const meter = cleanText(payload.tanesco_meter);
    const unitType = UNIT_TYPES.includes(cleanText(payload.unit_type)) ? cleanText(payload.unit_type) : 'house';
    const rent = Math.round(Number(payload.rent_amount) || 0);
    // The name printed on the case, the lease and the public certificate. A
    // self-registering landlord's own profile name is used only when it is a
    // real name, never the first part of their email address.
    const landlordName =
      personNameOf(cleanText(payload.landlord_name), channel === 'self' ? user.email : '') ||
      (channel === 'self' ? personNameOf(user.full_name, user.email) : '');
    const landlordPhone = cleanText(payload.landlord_phone);
    const landlordId = cleanText(payload.landlord_id) || (channel === 'self' ? user.id : '');
    const evidence = Array.isArray(payload.evidence)
      ? payload.evidence.filter((item) => item && item.uri && EVIDENCE_KINDS.includes(item.kind))
      : [];
    const consent = payload.consent || {};

    if (!ward || !mtaa || !district) return fail(422, 'VALIDATION', 'Ward, mtaa and district are required');
    if (address.length < 10) return fail(422, 'VALIDATION', 'The residential address is required', { address: 'Write the full address (at least 10 characters).' });
    if (rent <= 0) return fail(422, 'VALIDATION', 'Monthly rent must be a whole number of shillings', { rent_amount: 'Enter the monthly rent.' });
    if (!landlordName) {
      return fail(422, 'NAME_REQUIRED', "Enter the owner's full name as on their ID", { landlord_name: 'Enter the full name as on the ID.' });
    }
    if (consent.core !== true) return fail(422, 'VALIDATION', 'The core service consent is required to register', { consent: 'Core consent is required.' });
    if (evidence.length === 0) return fail(422, 'VALIDATION', 'At least one ownership document is required', { evidence: 'Attach at least one document.' });
    if (channel !== 'self' && !landlordId) {
      return fail(422, 'VALIDATION', 'Assisted registration needs the landlord the claim is for', { landlord_id: 'Choose the landlord.' });
    }
    // Self-registration is only ever for the signed-in landlord's own unit.
    if (channel === 'self' && landlordId !== user.id) {
      return fail(403, 'FORBIDDEN', 'Self-registration is for your own unit only');
    }

    // The tenant-initiated route stays closed until the council is in
    // compulsory mode: only a landlord registers their own unit.
    const ibmtRole = (user.data && user.data.ibmt_role) || '';
    if (channel === 'self' && ibmtRole !== 'landlord' && user.role !== 'admin') {
      return fail(403, 'SELF_REGISTRATION_CLOSED', 'Only a landlord can register their own unit. Tenant-initiated registration is off until the council is in compulsory mode.');
    }

    // The browser's council is a claim: it must exist and match the place.
    const region = cleanText(payload.region);
    const council = councilId ? await base44.asServiceRole.entities.Council.get(councilId).catch((e) => (e.status === 404 ? null : Promise.reject(e))) : null;
    const problem = councilProblem(council, { region, district, ward });
    if (problem) return fail(422, problem.code, problem.message, problem.fields);

    if (channel !== 'self') {
      const landlordAccount = await base44.asServiceRole.entities.User.get(landlordId).catch(() => null);
      if (!landlordAccount) {
        return fail(422, 'VALIDATION', 'That landlord account was not found', { landlord_id: 'Choose an existing landlord.' });
      }
    }

    // Hourly send limits are checked before anything is written, so a refused
    // request never leaves a half-registered unit behind.
    if (channel !== 'self') {
      const gate = await issuanceAllowed(base44, { subjectId: `registration:${landlordId}`, phone: landlordPhone });
      if (!gate.allowed) {
        return fail(429, 'RATE_LIMITED', 'Too many codes requested. Try again in an hour.');
      }
    }

    // Duplicate check across every landlord: a service-role read, so only the
    // comparison result leaves this function — never another landlord's record.
    const wardUnits = await base44.asServiceRole.entities.RentalUnit
      .filter({ ward }, { limit: 200 })
      .then((page) => page.items || [])
      .catch(() => []);

    const addressKey = normaliseAddress(address);
    const meterKey = normaliseMeter(meter);
    const sameAddress = addressKey ? wardUnits.find((unit) => normaliseAddress(unit.address) === addressKey) : null;
    const sameMeter = meterKey ? wardUnits.find((unit) => normaliseMeter(unit.tanesco_meter) === meterKey) : null;

    const duplicateKinds = [];
    if (sameMeter) duplicateKinds.push('meter');
    if (sameAddress) duplicateKinds.push('address');
    const duplicateKind = duplicateKinds.length === 2 ? 'meter_and_address' : duplicateKinds[0] || null;
    const duplicateOf = (sameMeter || sameAddress || {}).unit_ref || null;

    // The unit starts as `pending` verification, a field no user may set
    // directly, so this one validated create runs under the service role for
    // every channel. Ownership was checked above: self means the signed-in
    // landlord, and a helper files for an existing landlord account.
    // Only the landlord can give or withdraw their own consent: a helper's
    // ticks stay on the case and never change the landlord's consent log.
    if (landlordId === user.id) {
      await recordRegistrationConsent(base44.asServiceRole.entities.Consent, user.id, consent, '2026.1-stage1');
    }

    const unit = await base44.asServiceRole.entities.RentalUnit.create({
      unit_ref: reference('UNIT'),
      landlord_id: landlordId,
      landlord_name: landlordName,
      council_id: councilId,
      region,
      district,
      ward,
      mtaa,
      street: cleanText(payload.street),
      address,
      tanesco_meter: meter,
      unit_type: unitType,
      property_type: unitType === 'flat' ? 'apartment' : unitType,
      bedrooms: Math.round(Number(payload.bedrooms) || 0),
      rent_amount: rent,
      currency: 'TZS',
      occupancy: cleanText(payload.occupancy) === 'occupied' ? 'occupied' : 'vacant',
      status: 'registered',
      verification_status: 'pending',
      version: 1,
      policy_version: '2026.1-stage1',
    });

    const caseRef = reference('REG');

    const verificationCase = await base44.asServiceRole.entities.VerificationCase.create({
      case_ref: caseRef,
      unit_id: unit.id,
      unit_ref: unit.unit_ref,
      landlord_id: landlordId,
      landlord_name: landlordName,
      landlord_phone: landlordPhone,
      channel,
      helper_name: channel === 'self' ? '' : user.full_name,
      helper_role: channel === 'self' ? '' : cleanText((user.data && user.data.ibmt_role) || user.role),
      helper_licence: cleanText(payload.helper_licence),
      helper_relation: cleanText(payload.helper_relation),
      evidence: evidence.map((item) => ({ kind: item.kind, uri: cleanText(item.uri), label: cleanText(item.label) })),
      status: channel === 'self' ? 'submitted' : 'awaiting_otp',
      duplicate_flag: Boolean(duplicateKind),
      duplicate_kind: duplicateKind || undefined,
      duplicate_of_unit_ref: duplicateOf || undefined,
      duplicate_note: duplicateKind
        ? 'Another unit in this ward already carries this address or meter. Review the two records; this is not a rejection.'
        : '',
      consent: {
        core: true,
        council_sharing: consent.council_sharing === true,
        granted_at: isoNow(),
        policy_version: '2026.1-stage1',
        // The wording version and the language it was shown in, as accepted.
        text_version: cleanText(consent.text_version) || null,
        language: ['sw', 'en'].includes(consent.language) ? consent.language : null,
      },
      council_id: councilId,
      region,
      district,
      ward,
      mtaa,
      disclaimer: DISCLAIMER,
      idempotency_key: cleanText(payload.idempotencyKey),
      policy_version: '2026.1-stage1',
    });

    let issued = null;
    if (channel !== 'self') {
      issued = await issueChallenge(base44, {
        subjectId: `registration:${landlordId}`,
        subjectRef: caseRef,
        purpose: 'registration_otp',
        phone: landlordPhone,
      });
      await base44.asServiceRole.entities.VerificationCase.update(verificationCase.id, {
        otp_sent_at: issued.challenge.issued_at,
        otp_channel: 'in-app (demo)',
      });
    }

    const viewer = landlordId === user.id || user.role === 'admin';

    return json({
      case_id: verificationCase.id,
      case_ref: verificationCase.case_ref,
      unit_id: unit.id,
      unit_ref: unit.unit_ref,
      status: verificationCase.status,
      // What the server received, shown back so the person can see the choice that was recorded.
      consent_received: { core: true, council_sharing: consent.council_sharing === true },
      duplicate: duplicateKind
        ? { flagged: true, kind: duplicateKind, note: verificationCase.duplicate_note }
        : { flagged: false },
      otp: issued
        ? {
            required: true,
            sent_at: issued.challenge.issued_at,
            expires_at: issued.expires_at,
            ttl_minutes: issued.ttl_minutes,
            max_attempts: issued.max_attempts,
            channel: 'in-app (demo)',
            // A helper never receives the landlord's code. The landlord sees it
            // in their own session; in this demo build nobody else can, and no
            // other screen can read the challenge row at all.
            code: viewer ? issued.code : undefined,
          }
        : { required: false },
      certificate: null,
    });
  } catch (error) {
    return fail(500, 'SERVER', error && error.message ? error.message : 'Unexpected error');
  }
}