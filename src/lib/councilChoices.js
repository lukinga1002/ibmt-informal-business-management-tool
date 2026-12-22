/** The only ward of the fictional council (base44/shared/registration.ts SIM_WARD). */
export const SIM_WARD = 'SIMULATION - Test Ward';

/**
 * Where a property can be registered: the councils this app actually holds.
 *
 * A pilot council is offered only when its record exists here, with the region
 * and district taken from that record because the server checks against them.
 * The fictional SIM-TEST council exists only in test apps and local data, and
 * is offered only when its record does.
 */
export function councilChoices(pilots, records) {
  const byId = new Map(records.map((row) => [row.id, row]));
  const choices = pilots.filter((pilot) => byId.has(pilot.council_id)).map((pilot) => {
    const record = byId.get(pilot.council_id);
    return { ...pilot, region: record.region || pilot.region, district: record.district || pilot.district };
  });
  const fixture = records.find((row) => row.code === 'SIM-TEST' && row.id && row.region && row.district);
  if (fixture && !choices.some((row) => row.council_id === fixture.id)) {
    choices.push({ council_id: fixture.id, name: fixture.name, region: fixture.region, district: fixture.district, wards: [SIM_WARD] });
  }
  return choices;
}
