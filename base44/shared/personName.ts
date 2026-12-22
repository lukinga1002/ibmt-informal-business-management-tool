/**
 * A person's name fit to show as a name, or '' when there is none.
 *
 * An account made with an email address carries the address's first part as
 * its name ("sim+ibmt-landlord"). Printed as a name it reaches the
 * officer's queue, the lease parties and the public certificate, and on the
 * public page it discloses part of the person's email address (found on the
 * English journey, 2026-12-21). Anything that looks like an email address or
 * its first part is therefore not a name.
 */
export function personNameOf(raw: unknown, email?: unknown): string {
  const name = String(raw || '').replace(/\s+/g, ' ').trim();
  if (name.length < 3 || /[@+]/.test(name)) return '';
  const local = String(email || '').split('@')[0].toLowerCase();
  if (local && name.toLowerCase() === local) return '';
  return name.slice(0, 120);
}
