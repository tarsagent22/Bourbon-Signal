import test from 'node:test';
import assert from 'node:assert/strict';
import { groceryTransportGuard } from '../src/collectors/grocery-transport.mjs';
import { collectGroceryExpansion } from '../src/collectors/grocery-xapi-expansion.mjs';
import { collectArizonaAlbertsons } from '../src/collectors/precision-probes.mjs';
import { collectMississippiRetailers } from '../src/collectors/mississippi-retailer-collector.mjs';

const timeout = { ok: false, status: 0, text: '', error: 'timeout' };
test('grocery transport failures are consecutive, per host and per run', () => {
  const issues = [];
  const guard = groceryTransportGuard('NV', issues);
  for (const status of [0, 0, 200, 0, 0, 206, 0, 0, 403, 0, 0]) guard.observe('a', { status });
  assert.equal(guard.stopped('a'), false);
  guard.observe('a', timeout);
  guard.observe('a', { status: 200 });
  assert.equal(issues.length, 1);
  assert.equal(guard.stopped('a'), true);
  assert.equal(guard.stopped('b'), false);
  assert.equal(groceryTransportGuard('NV', []).stopped('a'), false);
});
for (const id of ['CA', 'IL', 'AZ']) {
  test(id + ' stops a dead resolver without renewing any stock or claiming complete coverage', async () => {
    let calls = 0;
    const options = { fetchText: async () => { calls++; return timeout; }, sleep: async () => {} };
    const result = id === 'AZ'
      ? await collectArizonaAlbertsons({ id }, {}, new Date().toISOString(), options)
      : await collectGroceryExpansion({ id }, {}, options);
    assert.equal(calls, 3);
    assert.ok(result.roadblocks.some(r => r.status === 'transport_unavailable'));
    assert.notEqual(result.metadata.complete, true);
    assert.deepEqual(result.signals, []);
  });
}
test('a failed multi-page Mississippi session is not repeated in the same pass', async () => {
  const reject = async () => { throw new Error('fetch failed'); };
  const result = await collectMississippiRetailers({ id: 'MS' }, {
    fetchJson: reject, fetchText: reject, fetchGetJson: reject,
    sourceRunnerOptions: { retryDelayMs: 0, timeoutMs: 500, maxAttempts: 2 },
  });
  const sellers = result.sourceResults.filter(r => r.sourceId.includes(':moonshine:') && !r.quarantined);
  assert.ok(sellers.length > 0);
  for (const seller of sellers) {
    assert.equal(seller.attemptCount, 1);
    assert.equal(seller.ok, false);
  }
  assert.deepEqual(result.signals, []);
});
