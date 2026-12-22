/**
 * The browser copy of base44/shared/personName.ts: a real name, or '' when the
 * value is an email address or its first part. Forms start empty instead of
 * prefilling "sim+ibmt-landlord" as the person's name.
 */
export function personNameOf(raw, email) {
  const name = String(raw || '').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || /[@+]/.test(name)) return '';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local && name.toLowerCase() === local) return '';
  return name.slice(0, 120);
}
