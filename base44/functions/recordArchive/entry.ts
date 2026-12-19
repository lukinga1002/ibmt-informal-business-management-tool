import { createClientFromRequest } from "npm:@base44/sdk@0.8.54";
import { requestUser } from "../../shared/requestUser.ts";
import { cleanText, fail, json } from "../../shared/moneyOps.ts";
import { allRows } from "../../shared/stage2Payout.ts";

/**
 * Admin-only archive of a duplicate property record and its units.
 *
 * Archiving hides a record from working lists. Nothing is deleted: the rows,
 * their registration history and the audit trail stay, and `restore` undoes it.
 * Only a true duplicate can be archived: another live property with the same
 * reference and owner must remain, and nothing that moves money or binds a
 * person (lease, tenancy, payment, payout roster, listing) may point at it.
 */
const UNIT_LINKS = ["Lease", "Tenancy", "RentPayment", "Listing", "Mandate", "TenantIntake", "TenantSelfRegistration", "Viewing"];
const PROPERTY_LINKS = ["PayoutAccountChange", "SimSettlement", "SimRecoveryException"];
const OPEN_CASE = ["awaiting_otp", "submitted", "queried"];

export default async function (req) {
  try {
    const app = createClientFromRequest(req);
    const user = await requestUser(app);
    if (!user) return fail(401, "SESSION_EXPIRED", "Sign in required");
    if (user.role !== "admin") return fail(403, "FORBIDDEN", "Only the platform admin archives records");
    const input = await req.json();
    const db = app.asServiceRole.entities;
    const action = cleanText(input.action);
    const propertyId = cleanText(input.property_id);
    if (!propertyId) return fail(422, "VALIDATION", "Choose a property", ["property_id"]);

    let property;
    try {
      property = await db.Property.get(propertyId);
    } catch {
      return fail(404, "NOT_FOUND", "Property not found");
    }
    const units = await allRows(db.RentalUnit, { property_id: property.id });

    // What still points at this property. Read-only; used by every action.
    const links = {};
    for (const name of UNIT_LINKS) {
      let count = 0;
      for (const unit of units) count += (await allRows(db[name], { unit_id: unit.id })).length;
      if (count) links[name] = count;
    }
    for (const name of PROPERTY_LINKS) {
      const count = (await allRows(db[name], { property_id: property.id })).length;
      if (count) links[name] = count;
    }
    const cases = [];
    for (const unit of units) cases.push(...(await allRows(db.VerificationCase, { unit_id: unit.id })));
    const openCases = cases.filter((c) => OPEN_CASE.includes(c.status)).length;
    if (openCases) links.OpenVerificationCase = openCases;
    const twins = (await allRows(db.Property, { property_ref: property.property_ref })).filter(
      (p) => p.id !== property.id && p.landlord_id === property.landlord_id && !p.archived_at,
    );

    const summary = {
      property: {
        id: property.id,
        name: property.name,
        property_ref: property.property_ref,
        created_date: property.created_date,
        archived_at: property.archived_at || null,
        archived_reason: property.archived_reason || null,
      },
      units: units.map((u) => ({ id: u.id, unit_ref: u.unit_ref, unit_name: u.unit_name, status: u.status, archived_at: u.archived_at || null })),
      blocking_links: links,
      kept_history: { verification_cases: cases.length },
      live_twin: twins[0] ? { id: twins[0].id, created_date: twins[0].created_date } : null,
      simulation: true,
    };
    if (action === "preview") return json(summary);

    const reason = cleanText(input.reason);
    if (reason.length < 10 || reason.length > 300)
      return fail(422, "VALIDATION", "Give a reason of 10 to 300 characters", ["reason"]);
    const audit = (name, subjectType, subject, detail) =>
      db.AuditLog.create({
        actor_id: user.id,
        actor_role: "platform_admin",
        action: name,
        subject_type: subjectType,
        subject_id: subject.id,
        subject_ref: subject.property_ref || subject.unit_ref,
        council_id: subject.council_id,
        district: subject.district,
        ward: subject.ward,
        outcome: "confirmed",
        reason,
        occurred_at: new Date().toISOString(),
        detail,
      });

    if (action === "archive") {
      if (property.archived_at) return fail(409, "ALREADY_ARCHIVED", "Already archived");
      if (!twins.length) return fail(409, "NOT_A_DUPLICATE", "No other live record with this reference and owner");
      if (Object.keys(links).length) return json({ code: "RECORD_IN_USE", message: "Records still point at this property", fields: null, links }, 409);
      const stamp = { archived_at: new Date().toISOString(), archived_by: user.id, archived_reason: reason };
      await db.Property.update(property.id, stamp);
      await audit("property.archived", "Property", property, { before: { archived_at: null }, after: stamp, kept_twin: twins[0].id, units: units.map((u) => u.id) });
      for (const unit of units.filter((u) => !u.archived_at)) {
        await db.RentalUnit.update(unit.id, stamp);
        await audit("unit.archived", "RentalUnit", unit, { before: { archived_at: null }, after: stamp, property_id: property.id });
      }
      return json({ ...summary, archived: true, archived_at: stamp.archived_at });
    }

    if (action === "restore") {
      if (!property.archived_at) return fail(409, "NOT_ARCHIVED", "This record is not archived");
      const before = { archived_at: property.archived_at, archived_by: property.archived_by, archived_reason: property.archived_reason };
      const clear = { archived_at: null, archived_by: null, archived_reason: null };
      await db.Property.update(property.id, clear);
      await audit("property.restored", "Property", property, { before, after: clear });
      for (const unit of units.filter((u) => u.archived_at)) {
        await db.RentalUnit.update(unit.id, clear);
        await audit("unit.restored", "RentalUnit", unit, { before: { archived_at: unit.archived_at }, after: clear, property_id: property.id });
      }
      return json({ ...summary, restored: true });
    }

    return fail(422, "VALIDATION", "Unknown action");
  } catch {
    return fail(500, "SERVER", "Could not update the record");
  }
}
