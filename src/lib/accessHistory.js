/**
 * The privacy desk's "who opened my records" list, in one language.
 *
 * Found live on 2026-12-19: each entry showed the stored role code, purpose and
 * record type ("mtaa_officer", "Registration verification", "VerificationCase")
 * on the Swahili screen, without the office or the record number, and one queue
 * view made one line per registration. Entries are now grouped per office, role,
 * purpose and day, and every label comes in the language in use.
 */
const ROLE = {
  mtaa_officer: { en: 'Ward officer', sw: 'Afisa wa Mtaa' },
  council_official: { en: 'Council officer', sw: 'Afisa wa Halmashauri' },
  district_commissioner: { en: 'District commissioner', sw: 'Mkuu wa Wilaya' },
  regional_commissioner: { en: 'Regional commissioner', sw: 'Mkuu wa Mkoa' },
  tra_admin: { en: 'TRA officer', sw: 'Afisa wa TRA' },
  admin: { en: 'IBMT administrator', sw: 'Msimamizi wa IBMT' },
  self_service: { en: 'You', sw: 'Wewe' },
};
const PURPOSE = {
  'Registration verification': { en: 'Checking a property registration', sw: 'Kukagua usajili wa nyumba' },
  'Subject asked for a copy of their own records': { en: 'You asked for a copy of your records', sw: 'Uliomba nakala ya kumbukumbu zako' },
};
const RECORD = {
  VerificationCase: { en: 'Registrations', sw: 'Usajili' },
  OwnershipEvidence: { en: 'Ownership documents', sw: 'Nyaraka za umiliki' },
  own_records: { en: 'Your records', sw: 'Kumbukumbu zako' },
};
const OTHER = { role: { en: 'Official', sw: 'Afisa' }, purpose: { en: 'Official purpose', sw: 'Sababu rasmi' }, record: { en: 'Records', sw: 'Kumbukumbu' } };

const pick = (table, key, fallback, lang) => (table[key] || fallback)[lang === 'en' ? 'en' : 'sw'];

/** Older rows stored "Mtaa office: <wards>"; newer ones store the wards only. */
function officeOf(row, lang) {
  const org = String(row.actor_org || '').replace(/^Mtaa office:\s*/, '').trim();
  if (!org) return '';
  if (org === 'IBMT admin' || org === 'IBMT') return lang === 'en' ? 'IBMT' : 'IBMT';
  return org;
}

export function groupAccessHistory(rows = [], lang = 'sw') {
  const groups = new Map();
  for (const row of rows) {
    const day = String(row.occurred_at || '').slice(0, 10);
    const key = [day, row.actor_role, officeOf(row, 'en'), row.purpose, row.record_type].join('|');
    if (!groups.has(key)) {
      groups.set(key, {
        key,
        latest: row.occurred_at || '',
        role: pick(ROLE, row.actor_role, OTHER.role, lang),
        office: officeOf(row, lang),
        purpose: pick(PURPOSE, row.purpose, OTHER.purpose, lang),
        record: pick(RECORD, row.record_type, OTHER.record, lang),
        references: [],
      });
    }
    const group = groups.get(key);
    if (row.occurred_at && row.occurred_at > group.latest) group.latest = row.occurred_at;
    if (row.record_reference && !group.references.includes(row.record_reference)) group.references.push(row.record_reference);
  }
  return [...groups.values()].sort((a, b) => (a.latest < b.latest ? 1 : -1));
}
