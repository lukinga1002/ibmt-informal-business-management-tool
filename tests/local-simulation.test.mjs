import test from 'node:test';
import assert from 'node:assert/strict';
import { createLocalCouncil, isLocalSimulation } from '../src/lib/localSimulation.js';
import { councilChoices } from '../src/lib/councilChoices.js';

const local = [true, 'http://localhost:5173/rent/sim', 'http://localhost:4400'];
const pilots = [{ council_id: 'pilot', name: 'Pilot', region: 'Dar es Salaam', district: 'Kinondoni', wards: ['Msasani'] }];
const fixture = { id: 'actual-sim-id', code: 'SIM-TEST', name: 'Test council', region: 'Synthetic test region', district: 'Synthetic test district' };
const pilotRecord = { id: 'pilot', code: 'KIN', region: 'Dar es Salaam', district: 'Kinondoni' };

// Found on the hosted test app (2026-12-16): both registration forms offered
// the pilot councils, which do not exist there, so no one could register.
test('a test app that holds only the fictional council offers only that council', () => {
  assert.deepEqual(councilChoices(pilots, [fixture]), [{
    council_id: fixture.id, name: fixture.name, region: fixture.region, district: fixture.district, wards: ['SIMULATION - Test Ward'],
  }]);
});

test('an app without the fictional council offers only its pilots, and none that it lacks', () => {
  assert.deepEqual(councilChoices(pilots, [pilotRecord]).map((row) => row.council_id), ['pilot']);
  assert.deepEqual(councilChoices(pilots, [{ ...fixture, code: 'SIM-OTHER' }]), []);
  assert.deepEqual(councilChoices(pilots, []), []);
  assert.equal(pilots.length, 1);
});

test('the region and district come from the council record the server checks', () => {
  const [choice] = councilChoices(pilots, [{ ...pilotRecord, district: 'Kinondoni Municipal' }]);
  assert.equal(choice.district, 'Kinondoni Municipal');
  assert.deepEqual(choice.wards, ['Msasani']);
});

test('test data setup rejects production builds, remote APIs and lookalike hosts', async () => {
  for (const environment of [
    [false, local[1], local[2]],
    [true, local[1], 'https://lumpy-biz-flow-tanzania.base44.app'],
    [true, 'http://localhost.example.com', local[2]],
  ]) {
    assert.equal(isLocalSimulation(...environment), false);
    await assert.rejects(createLocalCouncil({}, environment), /Local backend required/);
  }
  assert.equal(isLocalSimulation(...local), true);
});

test('test data setup requires a real administrator session', async () => {
  await assert.rejects(createLocalCouncil({ auth: { me: async () => ({ role: 'user' }) } }, local), /Administrator required/);
});

test('test data setup creates explicit placeholders and reuses them on retry', async () => {
  const councils = [], policies = [];
  const client = {
    auth: { me: async () => ({ role: 'admin' }) },
    entities: {
      Council: {
        filter: async ({ code }) => councils.filter((row) => row.code === code),
        create: async (row) => { const result = { ...row, id: 'local-test' }; councils.push(result); return result; },
      },
      PolicyRule: { list: async () => policies, create: async (row) => { policies.push(row); return row; } },
    },
  };
  assert.equal((await createLocalCouncil(client, local)).id, 'local-test');
  await createLocalCouncil(client, local);
  assert.equal(councils.length, 1);
  assert.equal(policies.length, 1);
  assert.equal(councils[0].rent_stage, 'record');
  assert.equal(councils[0].council_fee_status, 'proposed');
  assert.equal(policies[0].status, 'placeholder');
  policies[0].version = 'existing-policy';
  await createLocalCouncil(client, local);
  assert.equal(policies[0].version, 'existing-policy');
});
