/**
 * Registration and verification rules shared by every R3 function.
 *
 * A registration is a claim. It is never proof of ownership, and no automated
 * check may reject it: duplicates are flagged for a mtaa officer, nothing more.
 */

import { OTP_POLICY, RATE_LIMIT, addMinutes, maskPhone, sixDigitCode } from './r7.ts';
import { personNameOf } from './personName.ts';

export const EVIDENCE_KINDS = [
  'title_deed',
  'residential_licence',
  'offer_letter',
  'mtaa_letter',
  'inheritance_letter',
  'other',
];

export const EVIDENCE_LABEL = {
  title_deed: { sw: 'Hati ya umiliki', en: 'Title deed' },
  residential_licence: { sw: 'Leseni ya makazi', en: 'Residential licence' },
  offer_letter: { sw: 'Barua ya mgao', en: 'Offer letter' },
  mtaa_letter: { sw: 'Barua ya Mtaa', en: 'Mtaa letter' },
  inheritance_letter: { sw: 'Barua ya urithi', en: 'Inheritance letter' },
  other: { sw: 'Nyingine', en: 'Other' },
};

export const DISCLAIMER = {
  sw: 'Usajili huu si uthibitisho wa umiliki.',
  en: 'Registration does not prove ownership.',
};

export const UNIT_TYPES = ['room', 'flat', 'house', 'shop'];

/** Every digit comes from the CSPRNG, never Math.random. */
export function randomDigits(count) {
  const buffer = new Uint32Array(1);
  let digits = '';
  while (digits.length < count) {
    crypto.getRandomValues(buffer);
    digits += String(buffer[0]).padStart(10, '0');
  }
  return digits.slice(0, count);
}

export function reference(prefix) {
  const tail = String(Date.now()).slice(-6);
  return `IBMT-${prefix}-2026-${tail}${randomDigits(2)}`;
}

export const CERTIFICATE_PREFIX = 'IBMT-CERT-2026-';

export function certificateNumber(sequence) {
  return `${CERTIFICATE_PREFIX}${String(1000 + sequence).padStart(5, '0')}`;
}

/** The sequence inside a certificate number, or 0 for anything else. */
export function certificateSequence(value) {
  const text = String(value || '');
  if (!text.startsWith(CERTIFICATE_PREFIX)) return 0;
  const number = Number(text.slice(CERTIFICATE_PREFIX.length));
  return Number.isFinite(number) && number > 1000 ? number - 1000 : 0;
}

export async function sha256(value) {
  const bytes = new TextEncoder().encode(String(value));
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function newOtp() {
  return sixDigitCode();
}

/** A fresh salt per code: a shared constant salt lets one leak unlock every code. */
export function newSalt() {
  const bytes = new Uint8Array(16);
  crypto.getRandomValues(bytes);
  return Array.from(bytes)
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
}

export function hashOtp(salt, code) {
  return sha256(`${salt}:${String(code).trim()}`);
}

/**
 * The same rules as r7's checkOtp (five minutes, five attempts, fifteen-minute
 * lockout), applied to a salted hash instead of a stored plain code.
 */
export async function checkHashedOtp({ challenge, code, now = new Date().toISOString() }) {
  const current = challenge || {};
  const attemptsSoFar = Number(current.attempts) || 0;

  if (current.consumed_at) {
    return { ok: false, reason: 'already_used', attempts: attemptsSoFar, locked_until: current.locked_until || null };
  }
  if (current.locked_until && new Date(current.locked_until) > new Date(now)) {
    return { ok: false, reason: 'locked', attempts: attemptsSoFar, locked_until: current.locked_until };
  }
  if (current.expires_at && new Date(current.expires_at) <= new Date(now)) {
    return { ok: false, reason: 'expired', attempts: attemptsSoFar, locked_until: null };
  }

  const attempts = attemptsSoFar + 1;
  const candidate = await hashOtp(current.salt, code);

  if (candidate !== current.code_hash) {
    if (attempts >= OTP_POLICY.max_attempts) {
      return {
        ok: false,
        reason: 'too_many_attempts',
        attempts,
        locked_until: addMinutes(now, OTP_POLICY.lockout_minutes),
      };
    }
    return { ok: false, reason: 'mismatch', attempts, locked_until: null };
  }

  return { ok: true, reason: 'ok', attempts, locked_until: null };
}

/**
 * Judges one code attempt and records it, safely under concurrency.
 *
 * Found on the hosted test app (2026-11-12): five simultaneous approvals with
 * one single-use code all succeeded, because each read the challenge, judged
 * it, then wrote it back. The same read-then-write let parallel wrong guesses
 * all record as one attempt, so the attempt limit did not hold.
 *
 * Here the attempt is counted before it is judged, with a compare-and-set on
 * the attempt counter (hosted updateMany is atomic per record): of several
 * requests that read the same state, one takes the slot and the rest are
 * refused without their code ever being compared. A correct code is then
 * consumed with a second compare-and-set, so it succeeds once.
 *
 * `otp` is the OtpChallenge entity handle (service role). `check` is the rule
 * set to judge with: checkHashedOtp, or r7's plain checkOtp for older flows.
 */
export async function attemptOtp(otp, challenge, code, { now = new Date().toISOString(), check = checkHashedOtp } = {}) {
  const current = challenge || {};
  const prior = Number(current.attempts) || 0;
  if (current.consumed_at) return { ok: false, reason: 'already_used', attempts: prior, locked_until: current.locked_until || null };
  if (current.locked_until && new Date(current.locked_until) > new Date(now)) {
    return { ok: false, reason: 'locked', attempts: prior, locked_until: current.locked_until };
  }
  if (current.expires_at && new Date(current.expires_at) <= new Date(now)) {
    return { ok: false, reason: 'expired', attempts: prior, locked_until: null };
  }

  const slot = await otp.updateMany(
    { id: current.id, attempts: current.attempts === undefined ? null : current.attempts, consumed_at: null },
    { $set: { attempts: prior + 1 } },
  );
  if (!slot || !slot.updated) return { ok: false, reason: 'concurrent_attempt', attempts: prior, locked_until: null };

  const result = await check({ challenge: { ...current, attempts: prior }, code, now });
  if (result.ok) {
    const consumed = await otp.updateMany(
      { id: current.id, attempts: prior + 1, consumed_at: null },
      { $set: { consumed_at: now } },
    );
    if (!consumed || !consumed.updated) return { ok: false, reason: 'concurrent_attempt', attempts: prior + 1, locked_until: null };
    return result;
  }
  if (result.locked_until) await otp.update(current.id, { locked_until: result.locked_until });
  return result;
}

/**
 * Issues a code and stores nothing but its salted hash, on the admin-only
 * OtpChallenge row. The code itself leaves this function once, to the party the
 * code was sent to; it is never written to a case record.
 */
export async function issueChallenge(base44, { subjectId, subjectRef, purpose, phone }) {
  const now = new Date().toISOString();
  const code = newOtp();
  const salt = newSalt();
  const challenge = await base44.asServiceRole.entities.OtpChallenge.create({
    subject_id: subjectId,
    purpose,
    subject_ref: subjectRef,
    phone_masked: maskPhone(phone),
    code_hash: await hashOtp(salt, code),
    salt,
    channel: 'in_app_demo',
    issued_at: now,
    expires_at: addMinutes(now, OTP_POLICY.ttl_minutes),
    attempts: 0,
  });
  return {
    code,
    challenge,
    expires_at: challenge.expires_at,
    ttl_minutes: OTP_POLICY.ttl_minutes,
    max_attempts: OTP_POLICY.max_attempts,
  };
}

/**
 * The R7 send limits, applied before anything is written: three codes per phone
 * per hour, and three per subject per hour.
 */
export async function issuanceAllowed(base44, { subjectId, phone }) {
  const page = await base44.asServiceRole.entities.OtpChallenge
    .filter({ subject_id: subjectId }, { sort: '-created_date', limit: 20 })
    .catch(() => ({ items: [] }));
  const rows = page.items || page;
  const now = new Date().toISOString();
  const withinHour = (stamps) =>
    (stamps || []).filter((value) => new Date(value).getTime() >= new Date(now).getTime() - 60 * 60000).length;

  if (withinHour(rows.map((row) => row.issued_at)) >= RATE_LIMIT.otp_per_user_per_hour) {
    return { allowed: false, reason: 'per_user' };
  }
  if (phone) {
    const masked = maskPhone(phone);
    const sameNumber = rows.filter((row) => row.phone_masked === masked);
    if (withinHour(sameNumber.map((row) => row.issued_at)) >= RATE_LIMIT.otp_per_phone_per_hour) {
      return { allowed: false, reason: 'per_phone' };
    }
  }
  return { allowed: true };
}

/**
 * A landlord's name as shown on the public certificate check: the first name
 * whole and every other word reduced to its first letter, so the owner can be
 * recognised without the page disclosing their full name. A one-word name is
 * masked too, and anything that is not a real name (an email address or its
 * first part, found on the English journey 2026-12-21) shows nothing at all.
 */
export function maskName(name) {
  const clean = personNameOf(name);
  if (!clean) return '—';
  const parts = clean.split(/\s+/);
  const initial = (part) => `${part.slice(0, 1)}${'•'.repeat(Math.max(part.length - 1, 1))}`;
  if (parts.length === 1) return initial(parts[0]);
  return parts.map((part, index) => (index === 0 ? part : initial(part))).join(' ');
}

export function wardListOf(user) {
  const wards = user && user.data ? user.data.ward_ids : null;
  return Array.isArray(wards) ? wards : [];
}

/** Ward names repeat between councils, so an officer's ward counts only inside their own council. */
export function servesWard(user, ward, councilId) {
  if (!user) return false;
  if (user.role === 'admin') return true;
  const role = user.data ? user.data.ibmt_role : null;
  if (role !== 'mtaa_officer') return false;
  if (!user.data.council_id || user.data.council_id !== councilId) return false;
  return wardListOf(user).includes(ward);
}

export const SIM_COUNCIL_CODE = 'SIM-TEST';
export const SIM_WARD = 'SIMULATION - Test Ward';

/**
 * Why a council and a place do not belong together, or null when they do. A
 * record must never carry one council's id with another place's address.
 */
export function councilProblem(council, { region, district, ward }) {
  if (!council) return { code: 'COUNCIL_UNKNOWN', message: 'Choose a council from the list', fields: { council_id: 'Unknown council.' } };
  if ((council.region && council.region !== region) || (council.district && council.district !== district)) {
    return { code: 'JURISDICTION_MISMATCH', message: 'The region and district do not match the chosen council', fields: { council_id: 'Choose the district again.' } };
  }
  if (council.code === SIM_COUNCIL_CODE && ward !== SIM_WARD) {
    return { code: 'JURISDICTION_MISMATCH', message: 'The simulation council only has the synthetic test ward', fields: { ward: `Choose ${SIM_WARD}.` } };
  }
  return null;
}

export function normaliseAddress(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normaliseMeter(value) {
  return String(value || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

/** The only fields public verification ever returns. No address, no meter, no rent. */
export function publicCertificateView(record) {
  return {
    found: true,
    certificate_no: record.certificate_no,
    unit_ref: record.unit_ref,
    ward: record.ward,
    mtaa: record.mtaa,
    district: record.district,
    region: record.region,
    landlord_display: maskName(record.landlord_name),
    status: record.status,
    verified_on: record.certificate_issued_at || record.decided_at || null,
    decided_by: record.decided_by_name || null,
    disclaimer: DISCLAIMER,
  };
}