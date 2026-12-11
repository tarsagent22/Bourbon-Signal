import assert from 'node:assert/strict';
import test from 'node:test';

import { collectPrecisionProbes, idahoSafeBottleMatch } from '../src/collectors/precision-probes.mjs';
import { BourbonBible } from '../src/core/bible.mjs';

test('Idaho safely repairs live product-title variants back to the intended bottle identities', async () => {
  const bible = await BourbonBible.load();
  const cases = [
    ['Blanton Bourbon Single Barrel', /Blanton's Original Single Barrel/i],
    ['Eagle Rare 10yr Single Barrel Bourbon', /Eagle Rare 10 Year/i],
    ['Willett Family Estate 4yr Small Batch Bourbon', /Willett Family Estate/i],
    ['Old Fitzgerald 7yr Bottled In Bond', /Old Fitzgerald 7Y Bottled in Bond/i],
    ['Buffalo Trace Kentucky Straight Bourbon Barrel Select (Psb)', /Buffalo Trace Bourbon/i],
    ['E.H. Taylor JR. Single Barrel', /E\.H\. Taylor Single Barrel/i],
    ['Four Roses Single Barrel OBSK', /Four Roses Single Barrel Barrel Strength/i],
  ];

  for (const [rawName, canonical] of cases) {
    const result = idahoSafeBottleMatch(rawName, bible);
    assert.match(result.record?.canonical || '', canonical, rawName);
    assert.match(result.match?.method || '', /bible-scan|bible-alias|exact-normalized-alias|exact-library-identity/i, rawName);
  }
});

test('Idaho repair logic still fails closed on unsafe or unresolved bottle names', async () => {
  const bible = await BourbonBible.load();
  assert.equal(idahoSafeBottleMatch('Four Roses Single Barrel', bible).record, null);
  assert.equal(idahoSafeBottleMatch('Weller Millennium Blend Straight Whiskey', bible).record, null);
});

test('Idaho precision cancellation stops a pending availability request and the remaining locations', { timeout: 5_000 }, async (t) => {
  const config = { id: 'ID', label: 'Idaho', sources: [] };
  const product = '<a class="product-loop-item" href="/?nabca=18026"><h3 class="product-title">Buffalo Trace Kentucky Straight Bourbon Barrel Select (Psb)</h3></a>';
  const controller = new AbortController();
  const availabilityRequests = [];
  let beginAvailability;
  const availabilityStarted = new Promise(resolve => { beginAvailability = resolve; });
  t.mock.method(globalThis, 'fetch', async (url, { signal } = {}) => {
    if (!String(url).endsWith('/wp-admin/admin-ajax.php')) return new Response(product);
    availabilityRequests.push(signal);
    beginAvailability();
    if (!signal) throw new Error('Missing source cancellation');
    return new Promise((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
  });
  const result = collectPrecisionProbes(config, await BourbonBible.load(), [], {
    signal: controller.signal,
    sourceRunnerOptions: { timeoutMs: 5_000, maxAttempts: 1, schedule: false },
  });
  await availabilityStarted;
  controller.abort(new Error('State deadline reached'));
  const probe = await result;
  assert.equal(availabilityRequests.length, 1);
  assert.equal(availabilityRequests[0]?.aborted, true);
  assert.equal(probe.signals.length, 0);
});
