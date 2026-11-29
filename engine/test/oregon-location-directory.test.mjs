import assert from 'node:assert/strict';
import test from 'node:test';
import { buildLocationBible } from '../src/location-bible.mjs';
import {
  assertCredibleOregonOfficialLocations,
  oregonOfficialStoreIdentity,
  parseArcgisFeaturesPayload,
  replaceRefreshedOfficialLocations,
} from '../src/location-identities.mjs';
import { mergePartialRefreshLocations } from '../src/partial-refresh-contract.mjs';
import { verifyStateIntegration } from '../src/verify-state-integration.mjs';
import manifest from '../data/state-integration/OR.json' with { type: 'json' };
import fixtures from '../data/state-fixtures/OR.json' with { type: 'json' };
import config from '../../src/config/state-lifecycle.json' with { type: 'json' };

const minimum = manifest.storeIdentity.expectedKnownStores;
const officialLocations = Array.from({ length: minimum }, (_, index) => {
  const storeNumber = 1001 + index;
  return {
    ...oregonOfficialStoreIdentity(storeNumber),
    state: 'OR',
    type: 'store',
    name: 'OLCC Store ' + storeNumber,
    address: storeNumber + ' Main Street',
    city: 'Portland',
    source: 'Oregon OLCC liquor stores ArcGIS',
  };
});

test('the Oregon integration floor holds even when just 130 stores have inventory', () => {
  const signals = officialLocations.slice(0, 130).map((store) => ({
    state: 'OR',
    storeId: store.id,
    storeAddress: store.address,
    storeName: store.name,
    locationPrecision: 'store_level',
    sourceAvailabilityVerified: true,
  }));
  const site = {
    stateIndex: { states: [{ state: 'OR', count: 0 }] },
    stateDrops: { OR: { count: 0, drops: [] } },
    stats: { stateCoverage: { states: [{ state: 'OR' }] } },
  };
  const verifyWith = (locations) => verifyStateIntegration({
    state: 'OR', config, manifest, fixtures, site: { ...site, locations: { locations } },
  });

  const withoutDirectory = verifyWith(buildLocationBible(signals));
  assert.equal(withoutDirectory.ok, false);
  assert.match(withoutDirectory.failures.join('\n'), /known stores, found 130/);

  const withDirectory = buildLocationBible(signals, officialLocations);
  assert.deepEqual(verifyWith(withDirectory), { ok: true, failures: [] });
  const found = withDirectory.filter((row) => row.state === 'OR' && row.type === 'store');
  assert.equal(found.length, minimum);
  assert.equal(found.filter((row) => row.hasSignals).length, 130);
  assert.equal(found.find((row) => row.id === '1249').lastSignalAt, null);
});

test('truncated, undersized, and duplicate official directories fail before being used', () => {
  assert.equal(oregonOfficialStoreIdentity('OLCC Store 1001'), null);
  assert.equal(oregonOfficialStoreIdentity('0'), null);
  assert.throws(() => parseArcgisFeaturesPayload(JSON.stringify({
    features: [{ attributes: { Store_Numb: 1001 } }], exceededTransferLimit: true,
  })), /transfer limit/);
  assert.throws(() => assertCredibleOregonOfficialLocations(officialLocations.slice(1), minimum), /enough distinct/);
  assert.throws(() => assertCredibleOregonOfficialLocations([...officialLocations, officialLocations[0]], minimum), /enough distinct/);
  assert.equal(assertCredibleOregonOfficialLocations(officialLocations, minimum), officialLocations);
});

test('the same source store number can be present in Oregon and another state', () => {
  const oregon = officialLocations[0];
  const virginia = { ...oregon, state: 'VA', source: 'Virginia ABC directory' };
  const official = replaceRefreshedOfficialLocations({ previous: [virginia], collected: [oregon] });
  assert.deepEqual(official.map((row) => row.state), ['VA', 'OR']);
  const projected = buildLocationBible([], official).filter((row) => row.id === oregon.id);
  assert.deepEqual(projected.map((row) => row.state).sort(), ['OR', 'VA']);
  const merged = mergePartialRefreshLocations({
    previousLocations: [virginia],
    currentLocations: [oregon],
    attemptedStateIds: ['OR'],
    partialRefresh: true,
  });
  assert.deepEqual(merged.map((row) => row.state), ['OR', 'VA']);
});
