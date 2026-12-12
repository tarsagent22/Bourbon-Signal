import { createRequire } from 'node:module';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import assert from 'node:assert/strict';
const require = createRequire(import.meta.url);
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const output = path.resolve('../../.operator/onboarding-qa'); await mkdir(output, { recursive: true });
const browser = await chromium.launch({ headless: true, ...(process.env.PLAYWRIGHT_EXECUTABLE_PATH ? { executablePath: process.env.PLAYWRIGHT_EXECUTABLE_PATH } : { channel: 'msedge' }) });
const checks = []; const errors = [];
const page = await browser.newPage({ viewport: { width: 390, height: 844 }, reducedMotion: 'reduce' });
page.on('pageerror', error => errors.push(error.message));
async function open(query) { await page.goto(`${process.env.ONBOARDING_PREVIEW_URL || 'http://127.0.0.1:5188'}/?${query}`); await page.locator('text=LOCAL PREVIEW').waitFor(); }
async function capture(name) {
  await page.waitForTimeout(350); // Let the authored modal fade finish before visual evidence.
  await page.screenshot({ path: path.join(output, `${name}.png`), fullPage: true });
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth), false, `${name}: no horizontal overflow`);
  checks.push(name);
}
const conversionOnly = process.argv.includes('--conversion');
if (!conversionOnly) for (const width of [390, 320]) {
  await page.setViewportSize({ width, height: 844 });
  for (const screen of ['welcome', 'sign-in', 'sign-up']) { await open(`screen=${screen}`); await page.getByRole('button').first().waitFor(); await capture(`${screen}-${width}`); }
  for (const [step, tier, interest] of [[0, 'free', 'starting'], [1, 'free', 'starting'], [2, 'free', 'hunter'], [3, 'free', 'starting'], [4, 'free', 'starting'], [5, 'standard', 'hunter'], [6, 'barrel', 'hunter'], [7, 'barrel', 'hunter'], [8, 'barrel', 'hunter']]) {
    await open(`step=${step}&tier=${tier}&interest=${interest}`); await page.getByRole('heading').first().waitFor(); await capture(`page-${step}-${tier}-${width}`);
  }
}
await page.setViewportSize({ width: 390, height: 844 });
await open('screen=welcome');
await page.getByRole('button', { name: 'See what’s near me' }).click();
await page.getByRole('heading', { name: 'See what’s near you.' }).waitFor();
await page.getByRole('textbox', { name: 'Search states' }).fill('North Carolina');
await page.getByRole('radio', { name: 'North Carolina' }).click();
await page.getByRole('textbox', { name: 'City, county, or ZIP' }).fill('Wake');
assert.equal(await page.getByRole('button', { name: 'See recent reports' }).isDisabled(), true);
await page.getByRole('button', { name: 'I’m 21 or older' }).click();
await page.getByRole('button', { name: 'See recent reports' }).click();
await page.getByText('Receiving stores unconfirmed.').waitFor();
await capture('guest-local-report');
await page.getByRole('button', { name: 'Save this bottle' }).click();
await page.getByRole('heading', { name: 'Create your account.' }).waitFor();
assert.match(page.url(), /intent=watch/);

await open('screen=first-run&region=nc');
await page.getByText('Receiving stores unconfirmed.').waitFor();
await capture('first-run-local-report');
await page.getByRole('button', { name: 'Try Bottle Check' }).click();
await page.getByText('Setup complete · Feed opened').waitFor();
assert.equal(await page.evaluate(() => window.completedRoute), '/(app)/bottle-check');

await open('screen=first-run&region=nc&age=unconfirmed');
await page.getByRole('heading', { name: 'Confirm your age' }).waitFor();
assert.equal(await page.getByText('Receiving stores unconfirmed.').count(), 0);
await page.getByRole('button', { name: 'I’m 21 or older' }).click();
await page.getByText('Receiving stores unconfirmed.').waitFor();
checks.push('signed-in-first-run-age-gate');

async function finish() {
  assert.deepEqual(errors, []);
  await writeFile(path.join(output, conversionOnly ? 'conversion-results.json' : 'results.json'), JSON.stringify({ checks, errors }, null, 2));
  await browser.close();
  console.log(`${checks.length} browser checks passed. ${output}`);
}
if (conversionOnly) {
  await finish();
  process.exit(0);
}

await open('step=2&interest=hunter');
await page.getByRole('button', { name: 'Add a bottle' }).click(); await page.getByRole('textbox', { name: 'Search shelf bottles' }).fill('Maker'); await page.getByRole('radio', { name: /Maker/ }).click(); await page.getByRole('button', { name: 'Add one bottle' }).click(); await page.getByText("Maker's Mark added to My Shelf.", { exact: true }).waitFor(); await capture('shelf-first-bottle');
await open('step=0&coverage=weak');
await page.getByRole('textbox', { name: 'Community display name' }).fill('Bourbon Signal Support');
await page.getByRole('button', { name: 'Continue', exact: true }).click(); await page.getByText('That name is reserved or could mislead other members.', { exact: true }).waitFor(); checks.push('reserved-name-rejected-before-state-step');
await page.getByRole('textbox', { name: 'Community display name' }).fill('Oak Street');
await page.getByRole('radio', { name: /Just Getting Started/ }).click();
await page.getByRole('button', { name: 'Continue', exact: true }).click();
await page.getByRole('button', { name: 'Request coverage →' }).click();
await page.getByRole('textbox', { name: 'City to cover' }).fill('Raleigh');
await page.getByRole('button', { name: 'Submit coverage request' }).click();
await page.getByRole('heading', { name: 'Request received.' }).waitFor();
assert.equal(await page.evaluate(() => window.coverageSubmitted.stateCode), 'NC');
await capture('coverage-request-success');
await page.getByRole('button', { name: 'Back to setup' }).click();
await page.getByRole('button', { name: 'Continue', exact: true }).click();
await page.getByRole('button', { name: 'Choose flavors' }).click();
await page.getByRole('checkbox', { name: 'Caramel', exact: true }).click();
await page.getByRole('button', { name: 'See recommendations' }).click();
await page.getByRole('heading', { name: 'Bottles you might like.' }).waitFor(); await capture('starter-suggestions');
await page.getByRole('button', { name: 'Continue', exact: true }).click();
await page.getByRole('button', { name: 'Continue', exact: true }).click();
await page.getByRole('button', { name: 'Continue without alerts →' }).click();
await page.getByText('Setup complete · Feed opened').waitFor(); checks.push('beginner-free-completion');
await open('step=4');
await page.getByRole('radio', { name: 'Barrel Proof membership' }).click();
await page.getByRole('button', { name: /Get Barrel Proof ·/ }).click();
await page.getByRole('heading', { name: 'Where do you want alerts?' }).waitFor();
await page.getByRole('button', { name: 'Continue', exact: true }).click();
await page.getByRole('radio', { name: /Only specific bottles/ }).click();
await page.getByRole('textbox', { name: 'Search bottles to watch' }).fill('Stagg');
await page.getByRole('checkbox', { name: 'Stagg' }).click();
await page.getByRole('button', { name: 'Continue', exact: true }).click();
await page.getByRole('switch', { name: 'Community sighting alerts' }).click();
await page.getByRole('button', { name: 'Enable notifications' }).click();
await page.getByText('Enabled on this phone', { exact: true }).waitFor(); await capture('paid-alert-summary');
await page.getByRole('button', { name: 'Open Bourbon Signal' }).click(); await page.getByText('Setup complete · Feed opened').waitFor(); checks.push('barrel-purchase-and-alert-setup');
await open('step=7&tier=standard&push=denied');
assert.equal(await page.getByRole('switch', { name: 'Community sighting alerts' }).count(), 0);
await page.getByRole('button', { name: 'Enable notifications' }).click(); await page.getByRole('button', { name: 'Open phone settings' }).waitFor();
await page.getByRole('button', { name: 'Maybe later' }).click(); await page.getByRole('button', { name: 'Open Bourbon Signal' }).waitFor(); checks.push('standard-denied-permission-and-deferred-setup');
for (const status of ['cancelled', 'pending']) {
  await open(`step=4&purchase=${status}`); await page.getByRole('button', { name: /Get Standard ·/ }).click();
  await page.getByRole('heading', { name: 'Get alerts for bottles you love.' }).waitFor();
  await page.getByRole('button', { name: 'Continue without alerts →' }).click(); await page.getByText('Setup complete · Feed opened').waitFor(); checks.push(`purchase-${status}-keeps-free-access`);
}
await open('step=4&purchase=loading'); await page.getByRole('button', { name: 'Continue without alerts →' }).click(); await page.getByText('Setup complete · Feed opened').waitFor(); checks.push('store-loading-does-not-block-free-completion');
for (const [width, height] of [[320, 640], [390, 844]]) {  await page.setViewportSize({ width, height });
  await open('step=2&interest=starting&inset=54');
  const header = page.getByText('Bourbon Signal', { exact: true }).first();
  const before = await header.boundingBox();
  await page.getByRole('textbox', { name: 'Search for a whiskey you enjoyed' }).fill('Maker');
  await page.setViewportSize({ width, height: 480 });
  await page.evaluate(() => window.dispatchEvent(new CustomEvent('preview-keyboard', { detail: true })));
  await page.getByRole('button', { name: 'Dismiss keyboard' }).waitFor();
  assert.equal(await page.getByRole('button', { name: 'Choose flavors', exact: true }).count(), 0, 'full footer yields to typing');
  assert.ok((await header.boundingBox()).y >= 54, 'header stays below status bar');
  await page.getByRole('radio', { name: "Maker's Mark", exact: true }).click();
  if (await page.getByRole('button', { name: 'Dismiss keyboard' }).count()) await page.getByRole('button', { name: 'Dismiss keyboard' }).click();
  await page.setViewportSize({ width, height });
  await page.getByRole('button', { name: 'Choose flavors' }).click();
  for (const flavor of ['Caramel', 'Oak']) await page.getByRole('checkbox', { name: flavor, exact: true }).click();
  await page.getByRole('button', { name: 'See recommendations' }).click();
  await page.getByRole('button', { name: /View .*Double Oaked/ }).click();
  await page.getByRole('button', { name: 'Add to My Shelf' }).waitFor();
  await capture(`bottle-detail-${width}-${height}`);
  await page.getByRole('dialog').getByRole('button', { name: 'Back', exact: true }).click();
  await capture(`compact-results-${width}-${height}`);
  await page.mouse.wheel(0, 900);
  assert.ok((await header.boundingBox()).y >= before.y - 1, 'scrolling never moves header into status bar');
  assert.equal(await page.getByText(/MSRP/).count(), 0, 'unqualified prices are not displayed');
  checks.push(`keyboard-safe-area-results-${width}`);
}
await open('step=1&coverage=delayed');
await page.getByText('Strong coverage', { exact: true }).waitFor();
assert.equal(await page.getByText(/delayed|collector|degraded/i).count(), 0);
assert.equal(await page.getByRole('button', { name: 'Request coverage →' }).count(), 0);
await capture('nc-strong-through-delayed-updates');
await open('step=2&interest=hunter');
await page.getByRole('button', { name: 'Add a bottle', exact: true }).click();
await page.getByRole('textbox', { name: 'Search shelf bottles' }).fill('Maker');
await page.getByRole('radio', { name: /Maker/ }).click();
assert.equal(await page.getByRole('textbox', { name: 'Search shelf bottles' }).count(), 0);
await page.getByRole('radio', { name: 'I’ve tried it, but don’t own it' }).click();
await page.getByRole('button', { name: 'Save tasting' }).click();
let saved = await page.evaluate(() => window.previewPreferences.collectionPreferences.bottles[0]);
assert.equal(saved.tastedOnly, true); assert.equal(saved.sealedQuantity + saved.openedQuantity, 0); assert.equal(saved.isRated, false);
await page.getByRole('button', { name: 'Add another bottle' }).click();
await page.getByRole('textbox', { name: 'Search shelf bottles' }).fill('Maker');
await page.getByRole('radio', { name: /Maker/ }).click();
await page.getByRole('radio', { name: 'I own an open bottle' }).click();
await page.getByRole('button', { name: 'Add one bottle' }).click();
saved = await page.evaluate(() => window.previewPreferences.collectionPreferences.bottles[0]);
assert.equal(saved.tastedOnly, false); assert.equal(saved.openedQuantity, 1); assert.equal(saved.sealedQuantity, 0);
checks.push('shelf-tasting-and-ownership-remain-distinct');
await open('step=2&interest=starting&liked=makers-mark&flavors=Oak');
await page.getByRole('button', { name: 'Choose flavors' }).click();
await page.getByRole('button', { name: 'See recommendations' }).click();
await page.getByRole('button', { name: /View .*Double Oaked/ }).click();
await page.getByRole('button', { name: 'Add to My Shelf' }).click();
await page.getByRole('radio', { name: 'I own an unopened bottle' }).waitFor();
assert.equal(await page.getByRole('textbox', { name: 'Search shelf bottles' }).count(), 0);
await capture('recommendation-focused-shelf-add');
await page.getByRole('button', { name: 'Add one bottle' }).click();
await page.getByText('Why this bottle', { exact: true }).waitFor();
await page.getByText('Woodford Reserve Double Oaked added to My Shelf.', { exact: true }).waitFor();
await page.getByRole('dialog').getByRole('button', { name: 'Back', exact: true }).click();
await page.getByRole('heading', { name: 'Bottles you might like.' }).waitFor();
checks.push('recommendation-shelf-add-keeps-onboarding-and-detail-context');
await open('screen=sign-up');
await page.locator('input[aria-label="Create password"]').fill('a-password');
await page.getByRole('button', { name: 'Show password' }).click();
assert.equal(await page.getByRole('textbox', { name: 'Create password' }).evaluate(element => element.type), 'text');
checks.push('password-visibility');
await page.emulateMedia({ reducedMotion: 'no-preference' });
await open('screen=welcome');
await page.getByRole('heading', { name: 'Find your next bottle.' }).waitFor();
const columns = page.locator('[data-testid^="onboarding-dot-column-"]');
await page.waitForFunction(() => {
  const column = document.querySelector('[data-testid="onboarding-dot-column-1"]');
  return column && new DOMMatrix(getComputedStyle(column).transform).m41 > 0.2;
});
const offsets = await columns.evaluateAll(nodes => nodes.map(node => new DOMMatrix(getComputedStyle(node).transform).m41));
assert.equal(offsets.length, 8);
for (let i = 0; i < offsets.length; i++) {
  assert.ok(i % 2 === 0 ? offsets[i] > 0 : offsets[i] < 0, `column ${i + 1} starts in the alternating direction`);
  assert.ok(Math.abs(offsets[i] - (i % 2 === 0 ? offsets[0] : -offsets[0])) < 0.1, 'all columns stay synchronized');
}
await capture('welcome-alternating-dot-motion');
checks.push('alternating-columns-start-right-left-and-stay-synchronized');
await page.emulateMedia({ reducedMotion: 'reduce' });
await page.waitForFunction(() => [...document.querySelectorAll('[data-testid^="onboarding-dot-column-"]')].every(node => new DOMMatrix(getComputedStyle(node).transform).m41 === 0));
checks.push('reduced-motion-stops-and-centers-all-columns');
for (const [state, city] of [['NC', 'Raleigh'], ['TX', 'Houston'], ['VT', 'Burlington']]) {
  await open(`step=3&state=${state}`);
  await page.getByText(`${city}, ${state}`, { exact: true }).waitFor();
  await page.getByText('Eagle Rare 12 Year', { exact: true }).waitFor();
}
checks.push('sighting-preview-follows-selected-state');
await finish();
