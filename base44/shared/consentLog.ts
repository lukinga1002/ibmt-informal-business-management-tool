// Consent is an append-only log: the newest row for a subject and purpose is the
// current choice, and older rows stay as the record of what was accepted.

type ConsentRow = { subject_id?: string; purpose?: string; created_date?: string; granted_at?: string | null; withdrawn_at?: string | null };

const stamp = (row: ConsentRow) => String(row.created_date || row.withdrawn_at || row.granted_at || '');

function latestBy<T extends ConsentRow>(rows: T[], keyOf: (row: T) => string | undefined): Record<string, T> {
  const out: Record<string, T> = {};
  for (const row of rows || []) {
    const key = keyOf(row);
    if (!key) continue;
    if (!out[key] || stamp(row) > stamp(out[key])) out[key] = row;
  }
  return out;
}

export const latestByPurpose = <T extends ConsentRow>(rows: T[]) => latestBy(rows, (row) => row.purpose);
export const latestBySubject = <T extends ConsentRow>(rows: T[]) => latestBy(rows, (row) => row.subject_id);

/** Version label for wording shown on the privacy page itself. */
export const PRIVACY_CONSENT_VERSION = 'consent-2026.1';

type ConsentChoice = { core?: unknown; council_sharing?: unknown; language?: unknown; text_version?: unknown };
type ConsentEntity = {
  filter: (query: Record<string, unknown>, sort?: string, limit?: number) => Promise<unknown>;
  create: (data: Record<string, unknown>) => Promise<unknown>;
};

const rowsOf = (page: unknown) => (Array.isArray(page) ? page : ((page as { items?: unknown[] })?.items || [])) as ConsentRow[];

/** The subject's own consent rows, newest first. */
export async function consentRows(entity: ConsentEntity, subjectId: string) {
  return rowsOf(await entity.filter({ subject_id: subjectId }, '-created_date', 200));
}

/**
 * Registration forms write into the same append-only log as the privacy page,
 * so there is one record of each choice. Only the person themself may give or
 * withdraw consent: callers pass the signed-in user's own id.
 *
 * - core_service: ticked on every registration; a row is added when it is not
 *   already granted or the wording or language differs from the last grant.
 * - council_sharing: the form box starts at the current choice, so what is
 *   submitted is the choice. Ticked records a grant; unticked while currently
 *   granted records a withdrawal; unticked while not granted changes nothing.
 *
 * Returns the rows written.
 */
export async function recordRegistrationConsent(entity: ConsentEntity, subjectId: string, choice: ConsentChoice, policyVersion: string) {
  const latest = latestByPurpose(await consentRows(entity, subjectId)) as Record<string, ConsentRow & { granted?: boolean; version?: string; language?: string | null }>;
  const language = ['sw', 'en'].includes(String(choice.language)) ? String(choice.language) : null;
  const version = typeof choice.text_version === 'string' && choice.text_version.trim() ? choice.text_version.trim().slice(0, 60) : PRIVACY_CONSENT_VERSION;
  const now = new Date().toISOString();
  const written: unknown[] = [];
  const write = async (purpose: string, granted: boolean) => {
    written.push(await entity.create({
      subject_id: subjectId,
      purpose,
      granted,
      granted_at: granted ? now : null,
      withdrawn_at: granted ? null : now,
      version,
      language,
      policy_version: policyVersion,
    }));
  };

  const core = latest.core_service;
  if (choice.core === true && (!core || !core.granted || core.version !== version || (core.language || null) !== language)) {
    await write('core_service', true);
  }

  const sharing = latest.council_sharing;
  const wanted = choice.council_sharing === true;
  const current = Boolean(sharing && sharing.granted);
  if (wanted && (!current || sharing.version !== version || (sharing.language || null) !== language)) await write('council_sharing', true);
  else if (!wanted && current) await write('council_sharing', false);

  return written;
}

/** Current state of every purpose for the signed-in person, for prefilling a form. */
export async function currentChoices(entity: ConsentEntity, subjectId: string) {
  const latest = latestByPurpose(await consentRows(entity, subjectId)) as Record<string, { granted?: boolean }>;
  return Object.fromEntries(Object.entries(latest).map(([purpose, row]) => [purpose, Boolean(row.granted)]));
}
