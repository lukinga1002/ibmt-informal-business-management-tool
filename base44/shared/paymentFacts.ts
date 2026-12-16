import { allRows } from "./stage2Payout.ts";

/**
 * Whether a payment is the tenancy's first, and whether an agent earned a
 * commission on it. For a registered tenancy both come from the records, never
 * from the browser: a tick box used to charge a commission on a unit with no
 * agent (found 2026-12-16), and could equally have skipped one that was due.
 *
 * The evidence for an agent is a signed, active mandate. `RentalUnit.agent_id`
 * is not used: a landlord can edit it on their own unit. A renewal (an earlier
 * tenancy or lease on the unit) earns nothing, as in agentCommission.
 *
 * Without a tenancy there is nothing to look up, so the figures are an estimate
 * from what the person ticked.
 */
export async function paymentFacts(db, input) {
  const tenancyId = String(input.tenancy_id || "").trim();
  if (!tenancyId)
    return { source: "estimate", new_tenancy: input.new_tenancy !== false, has_agent: input.with_agent === true };
  const tenancy = await db.Tenancy.get(tenancyId);
  const unit = { unit_id: tenancy.unit_id };
  const paid = await allRows(db.SimPayment, { tenancy_id: tenancyId, state: "succeeded" });
  const tenancies = await allRows(db.Tenancy, unit);
  const leases = await allRows(db.Lease, unit);
  const mandates = await allRows(db.Mandate, { ...unit, status: "active" });
  const renewal = tenancies.some((row) => row.id !== tenancyId) || leases.length > 1;
  return {
    source: "records",
    new_tenancy: !paid.length && !renewal,
    has_agent: mandates.length > 0,
  };
}
