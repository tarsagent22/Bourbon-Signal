import test from 'node:test';
import assert from 'node:assert/strict';
import { canonicalizeSignal } from '../src/operational-report.mjs';
import { bibleLookup, buildDrops, buildCurrentInventoryAlertsFromDrops } from '../src/export-site-contract.mjs';
import { isPublicDropFeedEligible } from '../../src/lib/public-drop-evidence.ts';
import { NC_STATIC_BOARD_TARGETS } from '../src/collectors/north-carolina-intelligence.mjs';
import { selectNcBoardRoutes, updateNcBoardRegistry } from '../src/nc-board-discovery.mjs';

const observedAt = new Date().toISOString();
const wake = {
  id: 'wake-27073', rawName: 'FOUR ROSES 100', canonicalName: 'Four Roses 100',
  sourceMatchStatus: 'source_name_kept:no_bottle_bible_match',
  state: 'NC', locationPrecision: 'store_level', storeId: 'wake-woodburn',
  sourceLabel: 'Wake County ABC store inventory search', eventType: 'store_inventory_result',
  storeAddress: '420 Woodburn Rd., Raleigh, NC 27605', ncCode: '27073',
  observedAt, quantity: 3, price: 29.95, canAlertAsInventory: true, canAlertAsWatch: true,
};
const rare = { id: 'bb_3bccb93448bf8456', canonical: 'Four Roses Limited Edition Small Batch', tier: 'unicorn' };

test('Wake PLU 27073 cannot acquire a rare identity after the collector rejected the match', () => {
  const bible = bibleLookup([rare]);
  const matcher = { match: () => ({ record: rare }) };
  for (const input of [wake, { ...wake, sourceMatchStatus: undefined, raw: { sourceMatchStatus: wake.sourceMatchStatus } }]) {
    const signal = canonicalizeSignal(input, matcher);
    assert.equal(signal.bottleId, null);
    assert.equal(signal.rawName, wake.rawName);
    assert.equal(signal.canAlertAsInventory, false);
    assert.equal(signal.canAlertAsWatch, false);
    assert.equal(signal.sourceMatchStatus, wake.sourceMatchStatus);
    assert.deepEqual(buildDrops([signal], bible, [signal]), []);
  }
  const exact = canonicalizeSignal({ ...wake, rawName: rare.canonical, canonicalName: rare.canonical,
    sourceMatchStatus: 'bottle_bible_match', ncCode: 'verified' }, matcher);
  assert.equal(exact.bottleId, rare.id);
  assert.equal(buildDrops([exact], bible, [exact]).length, 1);
});

test('legacy NC mismatches are excluded from feed, inventory alerts and history replay', () => {
  for (const [rawName, canonicalName] of [
    ['FOUR ROSES 100', rare.canonical],
    ["MICHTER'S US*1 RYE WHISKEY", "Michter's US 1 Straight Bourbon Small Batch"],
    ['KNOB CREEK RYE', 'Knob Creek Rye Single Barrel'],
  ]) {
    const legacy = { ...wake, rawName, canonicalName, bottleName: canonicalName, sourceMatchStatus: undefined,
      tier: 'unicorn', bottleId: rare.id, canonicalBottleId: rare.id, eligibleForDropFeed: true };
    assert.equal(isPublicDropFeedEligible(legacy), false);
    assert.deepEqual(buildCurrentInventoryAlertsFromDrops([legacy]), []);
    assert.deepEqual(buildDrops([legacy], bibleLookup([rare]), [legacy]), []);
  }
});

test('Wake lottery discovery retains the active page and forgets the removed news item', () => {
  const pinned = NC_STATIC_BOARD_TARGETS.find(target => target.boardName === 'Wake County ABC Board').urls;
  const old = 'https://wakeabc.com/holiday-lottery/';
  const previous = { routes: { old: { url: old, kind: 'discovered', consecutiveFailures: 126 } } };
  const config = { seeds: pinned, pinned, previous, discovered: [old] };
  const { urls } = selectNcBoardRoutes(config);
  assert.ok(urls.includes('https://wakeabc.com/lottery/'));
  assert.ok(urls.includes('https://wakeabc.com/search-results/'));
  assert.ok(!urls.includes(old));
  assert.deepEqual(updateNcBoardRegistry(previous, [], config).routes, {});
});
