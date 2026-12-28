import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { ncIdentityChanges, normalizeHistoricalImplementationBytes, libraryAlertPolicyBoundary, originalLibraryAlertPolicyBoundary, arizonaMetroTierImport, arizonaMetroTierBoundary, originalArizonaMetroTierBoundary, groceryExpansionTierImport, groceryExpansionProofImport, groceryExpansionSemanticsBoundary, westernGroceryAlertBoundary, originalWesternGroceryAlertBoundary, centralCityHiveTierImport, texasShopifyPickupTierImport, reviewedExpansionTierBoundary, newYorkVariantSemanticsBoundary, originalNewYorkVariantSemanticsBoundary, centralProductionOnSiteImport, centralProductionOnSiteBoundary } from '../engine/src/verification/historical-implementation.mjs';
const require = createRequire(import.meta.url);
const collector = new URL('../engine/src/collectors/mississippi-retailer-surfaces.mjs',import.meta.url);
const evidence = JSON.parse(await readFile(new URL('../engine/data/state-expansion-evidence/MS-tupelo2go-2026-07-30.json',import.meta.url),'utf8'));
const sharedBaseline = JSON.parse(await readFile(new URL('../engine/data/source-evidence/metro-depth-20261022/shared-metadata-baseline.json',import.meta.url),'utf8'));
const sharedFiles = new Set(['engine/src/state-sources.mjs', 'src/config/state-lifecycle.json', 'src/config/stateLifecycle.ts']);
const actualAdmission = JSON.parse(await readFile(new URL('../engine/data/source-evidence/four-state-admission-20261029/shared-metadata-baseline.json', import.meta.url), 'utf8'));
const californiaCityMenuBaseline = JSON.parse(await readFile(new URL('../engine/data/source-evidence/two-state-expansion-20261030/california-city-menu-ms-boundary.json', import.meta.url), 'utf8'));
const phoenixIllinoisBaseline=JSON.parse(await readFile(new URL('../engine/data/source-evidence/phoenix-illinois-expansion-20261031/shared-metadata-ms-boundary.json',import.meta.url),'utf8'));
const digest = bytes => createHash('sha256').update(bytes).digest('hex');

test('MS historical implementation bytes remain pinned, including policy', async () => {
  const hashes = Object.values(evidence).find(v=>v && typeof v==='object' && v['engine/src/collectors/mississippi-retailer-surfaces.mjs']);
  assert.ok(hashes);
  for (const [name, hash] of Object.entries(hashes)) {
    // Only reviewed NY/CO/AZ metadata, area expectations, exact OR verifier/proof
    // hooks, FL/IN proof additions and shared alert suppression may differ.
    // Original digests pin all other bytes.
    assert.equal(digest(normalizeHistoricalImplementationBytes(name, await readFile(new URL('../'+name,import.meta.url)))),hash,name);
  }
});

test('five-worker capacity forecast reverses only its exact shared lifecycle field', async () => {
  for (const name of ['src/config/state-lifecycle.json', 'src/config/stateLifecycle.ts']) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    assert.equal(current.split('"workerConcurrency": 5,').length - 1, 1);
    const normalized = normalizeHistoricalImplementationBytes(name, Buffer.from(current)).toString('utf8');
    assert.equal(normalized.split('"workerConcurrency": 4,').length - 1, 1);
    assert.equal(digest(Buffer.from(normalized)), evidence.implementationFilesSha256[name]);
    const altered = current.replace('"workerConcurrency": 5,', '"workerConcurrency": 6,');
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(altered))), evidence.implementationFilesSha256[name]);
  }
});

test('measured forecast reversal accepts only the complete reviewed map and preserves original MS hashes', async () => {
  const baseline = JSON.parse(await readFile(new URL('../engine/data/source-evidence/refresh-capacity-20261029/forecast-metadata-ms-boundary.json', import.meta.url), 'utf8'));
  assert.equal(baseline.contractVersion, 'bourbon-signal/measured-runtime-forecast-ms-boundary@1');
  for (const [name, { reviewed, original }] of Object.entries(baseline.files)) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    const withKansas = map => map.replace('      "OK": 30000,\n', '      "OK": 30000,\n      "KS": 15000,\n');
    const marylandBudget = JSON.parse(name.endsWith('.json') ? current : current.slice(current.indexOf('{'), current.lastIndexOf('} as const') + 1))
      .reliabilityPolicy.stateExpectedRunMs.MD;
    const wyoming = '      "WY": 30000,\n';
    const oregonBudget = '      "OR": 60000,\n';
    const recentBudgets = (current.includes(oregonBudget) ? oregonBudget : '') + (current.includes(wyoming) ? wyoming : '')
      + (marylandBudget ? '      "MD": 15000,\n' : '') + '      "AR": 30000,\n      "MN": 30000,\n';
    const withRecentStateBudgets = map => withKansas(map.replace('"stateExpectedRunMs": {\n', '"stateExpectedRunMs": {\n' + recentBudgets));
    const currentMap = withRecentStateBudgets(reviewed).replace('      "FL": 180000\n    }', '      "FL": 180000,\n      "DE": 55000,\n      "ND": 30000,\n      "SD": 60000\n    }');
    assert.ok(current.includes(currentMap));
    assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), evidence.implementationFilesSha256[name]);
    for (const mutation of [current.replace(currentMap, withRecentStateBudgets(original)), current.replace(currentMap, withRecentStateBudgets('    "stateExpectedRunMs": {\n    }')), current + '\n' + reviewed,
      ...reviewed.split('\n').slice(1, -1).map(line => current.replace(line, line.replace(/\d+/, value => String(Number(value) + 1)))),
    ]) assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(mutation)), /(?:measured runtime forecast|exact KS expected runtime|(?:North|South) Dakota expected runtime entry|four-state admission exact Delaware forecast entry|Oregon runtime forecast).*exact historical verification hook/);
    const outside = current.replace('"refreshSafetyMarginMs": 300000', '"refreshSafetyMarginMs": 0');
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(outside))), evidence.implementationFilesSha256[name], 'the map exception cannot hide a reduced refresh reserve');
  }
});

test('Oregon activation keeps exact lifecycle hooks explicit at the historical Mississippi boundary', async () => {
  for (const name of ['src/config/state-lifecycle.json', 'src/config/stateLifecycle.ts']) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    const dormantTail = '    "SD"\n  ],\n  "reliabilityPolicy"';
    const activeTail = '    "SD",\n    "OR"\n  ],\n  "reliabilityPolicy"';
    const active = current.includes(activeTail) ? current.replace(activeTail, dormantTail) : current.replace(dormantTail, activeTail);
    assert.notEqual(active, current);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(active)), /Oregon active list entry.*exact historical verification hook/);
    const budget = current.includes(activeTail) ? current.replace('      "OR": 60000,\n', '      "OR": 61000,\n')
      : current.replace('"stateExpectedRunMs": {\n', '"stateExpectedRunMs": {\n      "OR": 60000,\n');
    assert.notEqual(budget, current);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(budget)), /Oregon runtime forecast.*exact historical verification hook/);
  }
});

test('actual four-state admission reverses only the exact active list and issued-proof false-alert entries', async () => {
  assert.equal(actualAdmission.contractVersion, 'bourbon-signal/four-state-actual-admission-ms-boundary@1');
  for (const [name, entries] of Object.entries(actualAdmission.files)) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), evidence.implementationFilesSha256[name]);
    for (const [key, { reviewed: admissionBlock, original }] of Object.entries(entries)) {
      const reviewed = key === 'NM' ? current.match(/^    "NM": \{[\s\S]+?^    \}/mu)?.[0] : admissionBlock;
      // The admitted AK/LA tail adds two exact entries after the older list.
      // Corrupt the same reviewed WA member in the current literal list.
      const activeList = /"activeStates": \[[\s\S]+?\],/u.exec(current)?.[0];
      const hook = key === 'activeStates' ? activeList : reviewed;
      assert.ok(current.includes(hook), `${name}: ${key}`);
      const changed = key === 'activeStates' ? reviewed.replace('"WA"', '"NJ"')
        : reviewed.replace('"inventoryAlertable": false', '"inventoryAlertable": true');
      const mutations = key === 'activeStates'
        ? [current.replace(hook, original), current.replace(hook, hook.replace('"WA"', '"NJ"')), current + '\n' + reviewed]
        : [current.replace(reviewed, original), current.replace(reviewed, changed), current + '\n' + reviewed];
      for (const mutation of mutations) {
        assert.notEqual(mutation, current);
        assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(mutation)), /(?:four-state admission|exact (?:AK\/LA|RI|MN|KS|AR) active list tail|exact (?:MD|WY) active list head|exact (?:North|South) Dakota active list entry|Oregon active list entry).*exact historical verification hook/);
      }
      if (key !== 'activeStates') for (const changed of [
        reviewed.replace('"watchAlertable": false', '"watchAlertable": true'),
        reviewed.replace('"canaryRuns": 2', '"canaryRuns": 0'),
        reviewed.replace('"publicStatus": "active"', '"publicStatus": "research_only"'),
        reviewed.replace('"artifactDigest": "', '"artifactDigest": "changed'),
      ]) assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.replace(reviewed, changed))), /four-state admission .*exact historical verification hook/);
    }
    const outside = current.replace('"customerLabel": "Mississippi"', '"customerLabel": "Unreviewed Mississippi"');
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(outside))), evidence.implementationFilesSha256[name], 'other-state bytes remain pinned');
  }
});

test('Minnesota admission reverses only its reviewed lifecycle, active list and forecast', async () => {
  for (const name of ['src/config/state-lifecycle.json', 'src/config/stateLifecycle.ts']) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    const entry = /^    "MN": \{\n[\s\S]+?^    \},\n/mu.exec(current)[0];
    const alterEntry = (from, to) => current.replace(entry, entry.replace(from, to));
    assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), evidence.implementationFilesSha256[name]);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(alterEntry('"inventoryAlertable": false', '"inventoryAlertable": true'))), /exact attested MN lifecycle entry/);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(alterEntry('"artifactDigest": "', '"artifactDigest": "changed'))), /exact attested MN lifecycle entry/);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.replace('    "RI",\n    "MN"', '    "MN",\n    "RI"'))), /exact (?:KS|MN) active list tail/);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.replace('      "MN": 30000,\n', '      "MN": 29000,\n'))), /exact MN expected runtime/);
  }
});

test('Missouri active lifecycle pin or dormant shadow entry is exact and remains isolated from the historical MS bundle', async () => {
  const name='src/config/state-lifecycle.json';
  const current=await readFile(new URL('../'+name,import.meta.url),'utf8');
  const entry=/^    "MO": \{\n[\s\S]+?^    \},\n/mu.exec(current)?.[0];
  assert.ok(entry);
  const status=JSON.parse(current).states.MO.publicStatus;
  if(status==='active')assert.equal(digest(entry),'b3c0517b815c94279b4bc515258e09d3862042aae1c2783c64989da2e94e02a9');
  else assert.equal(status,'research_only');
  assert.equal(digest(normalizeHistoricalImplementationBytes(name,Buffer.from(current))),evidence.implementationFilesSha256[name]);
  const mutations=status==='active'?[entry.replace('"artifactDigest": "','"artifactDigest": "changed'),
    entry.replace('"cohortSha256": "','"cohortSha256": "changed'),entry.replace('"publicStatus": "active"','"publicStatus": "research_only"')]
    :[entry.replace('"sourceLabel": "Missouri Costco warehouse bourbon watch"','"sourceLabel": "unreviewed Missouri source"'),
      entry.replace('"shadowEligible": true','"shadowEligible": false')];
  for(const changed of mutations){
    const candidate=Buffer.from(current.replace(entry,changed));
    if(status==='active'){
      assert.throws(()=>normalizeHistoricalImplementationBytes(name,candidate),/exact attested MO entry/);
    }else{
      assert.notEqual(digest(normalizeHistoricalImplementationBytes(name,candidate)),
        evidence.implementationFilesSha256[name],'an altered MO lifecycle must remain outside the historical MS equivalence');
    }
  }
});

test('FL and IN proof normalization reverse exact additions while preserving the original MS anchor', async () => {
  const name = 'engine/src/operational-report.mjs';
  const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
  const originalHash = evidence.implementationFilesSha256[name];
  const originalBoundary = '    } : undefined\n  };\n}\n\nfunction signalSort(a, b) {\n';
  const indianaAddition = "    ...(sig.state === 'IN' ? { sourceProductBinding: sig.sourceProductBinding || null } : {}),\n";
  const sdImport = "import {isSouthDakotaProductionOnSiteSignal} from './south-dakota-pickup-policy.mjs';\n";
  const sdGate = "  // Keep the reviewed binary pickup proof intact through the backend snapshot\n  // transform. The predicate is deliberately evaluated against the original\n  // collector row before projecting only the proof marker needed downstream.\n  const isSouthDakotaProductionPickup = isSouthDakotaProductionOnSiteSignal(signal);\n";
  const sdProjection = /^    \.\.\.\(isSouthDakotaProductionPickup \? \{\n[\s\S]+?^    \} : \{\}\),\n/mu.exec(current)?.[0];
  const sdMarker = '    ...(isSouthDakotaProductionPickup ? {raw: {productionOnSiteOnly: true}} : {}),\n';
  assert.ok(sdProjection);
  const addition = `    } : undefined,
    ...(signal.state === 'FL' ? {
      optionValueId: signal.optionValueId ?? signal.raw?.optionValueId ?? null,
      childSku: signal.childSku ?? signal.raw?.childSku ?? null,
      storeNumber: signal.storeNumber ?? signal.raw?.storeNumber ?? null,
      controlStoreId: signal.controlStoreId ?? signal.raw?.controlStoreId ?? null,
      reportedQuantity: signal.reportedQuantity ?? signal.raw?.reportedQuantity ?? null,
      variantAvailable: signal.variantAvailable ?? signal.raw?.variantAvailable ?? signal.raw?.variant?.available ?? null,
      sourceInventorySemantics: signal.sourceInventorySemantics ?? signal.inventorySemantics ?? null,
      raw: signal.raw ? Object.fromEntries([
        'chain', 'merchantId', 'productId', 'variantId', 'optionValueId', 'childSku',
        'storeNumber', 'controlStoreId', 'reportedQuantity', 'variantAvailable',
        'officialAddress', 'officialCity', 'officialZip', 'officialLatitude', 'officialLongitude',
      ].filter((field) => Object.hasOwn(signal.raw, field)).map((field) => [field, signal.raw[field]])) : undefined,
    } : {}),
${sdMarker}  };
}

function signalSort(a, b) {
`;
  assert.equal(current.split(addition).length - 1, 1);
  assert.equal(current.split(indianaAddition).length - 1, 1);
  const normalized = normalizeHistoricalImplementationBytes(name, Buffer.from(current));
  assert.equal(digest(normalized), originalHash);
  assert.equal(normalized.toString().split(originalBoundary).length - 1, 1);
  for (const [hook] of ncIdentityChanges) {
    for (const change of [current.replace(hook, ''), current + hook, current.replace(hook, 'changed-nc-identity')]) {
      assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(change)), /NC source identity.*exact historical verification hook/);
    }
  }
  const beforeNc = ncIdentityChanges.reduce((text, [hook, prior]) => text.replace(hook, prior), current);
  assert.equal(normalized.toString(), beforeNc.replace(addition, originalBoundary).replace(indianaAddition, '')
    .replace("import { tennesseeOperationalInventoryProof } from './tennessee-retailer-policy.mjs';\n", '')
    .replace('    ...tennesseeOperationalInventoryProof(signal),\n', '')
    .replace("import { isOregonDailyProductionEvidence } from './oregon-daily-production-policy.mjs';\n", '')
    .replace(`    ...(isOregonDailyProductionEvidence(signal)?{
      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`, '')
    .replace(sdImport, '').replace(sdGate, '').replace(sdProjection, '')
    .replace("import {isDelawareEcwidProductionOnSiteSignal} from './delaware-ecwid-production-policy.mjs';\n", '')
    .replace(`    ...(isDelawareEcwidProductionOnSiteSignal(signal)?{
      tier:signal.tier,inventorySemantics:signal.inventorySemantics,
      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`, '')
    .replace(libraryAlertPolicyBoundary, originalLibraryAlertPolicyBoundary)
    .replace(groceryExpansionProofImport, groceryExpansionTierImport)
    .replace(groceryExpansionSemanticsBoundary, newYorkVariantSemanticsBoundary)
    .replace(westernGroceryAlertBoundary, originalWesternGroceryAlertBoundary)
    .replace(groceryExpansionTierImport, '').replace(centralCityHiveTierImport, '').replace(texasShopifyPickupTierImport, '')
    .replace("import {isNjMiProductionOnSiteSignal} from './nj-mi-research-policy.mjs';\n", '').replace("    ...(isNjMiProductionOnSiteSignal(signal)?{\n      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,\n      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,\n      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,\n    }:{}),\n", '')
    .replace(centralProductionOnSiteImport, '').replace(centralProductionOnSiteBoundary, '')
    .replace("import { isWyomingGroceryProductionInventory } from './wyoming-grocery-policy.mjs';\n", '')
    .replace(`    ...(isWyomingGroceryProductionInventory(signal)?{
      tier:signal.tier,inventorySemantics:signal.inventorySemantics,
      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`, '')
    .replace("import { isNorthDakotaProductionOnSiteInventory } from './north-dakota-public-policy.mjs';\n", '')
    .replace(`    ...(isNorthDakotaProductionOnSiteInventory(signal)?{
      tier:signal.tier,inventorySemantics:signal.inventorySemantics,
      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`, '')
    .replace("import {isLouisianaAlaskaGroceryOnSiteSignal} from './louisiana-alaska-grocery-policy.mjs';\n", '')
    .replace(`    ...(isLouisianaAlaskaGroceryOnSiteSignal(signal)?{
      tier:signal.tier,inventorySemantics:signal.inventorySemantics,
      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`, '')
    .replace(reviewedExpansionTierBoundary, arizonaMetroTierBoundary)
    .replace(newYorkVariantSemanticsBoundary, originalNewYorkVariantSemanticsBoundary)
    .replace(arizonaMetroTierImport, '').replace(arizonaMetroTierBoundary, originalArizonaMetroTierBoundary)
    .replace("    raw: signal.state === 'SC' && signal.sourceChain === 'liquor-library' ? { chain: signal.raw?.chain, square: signal.raw?.square } : signal.state === 'MS' ? {\n", "    raw: signal.state === 'MS' ? {\n"));
  for (const altered of [
    current.replace(sdMarker, sdMarker.replace('true', 'false')),
    current.replace(sdProjection, sdProjection.replace('eligibleForDelivery: false', 'eligibleForDelivery: true')),
    current.replace(addition, originalBoundary),
    current + '\n' + addition,
    current.replace(addition, addition.replace("signal.state === 'FL'", "signal.state === 'MS'")),
    current.replace(addition, addition.replace("'officialLatitude'", "'unreviewedProof'")),
    current.replace(addition, addition.replace('Object.hasOwn(signal.raw, field)', 'true')),
    current.replace(addition, addition.replace('function signalSort(a, b)', 'function signalSort(a, ignored)')),
    current.replace(indianaAddition, ''),
    current.replace(arizonaMetroTierImport, ''),
    current.replace(reviewedExpansionTierBoundary, reviewedExpansionTierBoundary.replace("signal.state === 'AZ'", "signal.state === 'MS'")),
    current.replace(reviewedExpansionTierBoundary, reviewedExpansionTierBoundary.replace("signal.state === 'AZ'", 'true')),
    current.replace(groceryExpansionProofImport, ''),
    current.replace(centralCityHiveTierImport, ''),
    current.replace(texasShopifyPickupTierImport, ''),
    current.replace(centralProductionOnSiteImport, ''),
    current + '\n' + centralProductionOnSiteImport,
    current.replace(centralProductionOnSiteBoundary, ''),
    current + '\n' + centralProductionOnSiteBoundary,
    current.replace(centralProductionOnSiteBoundary, centralProductionOnSiteBoundary.replace('canAlertAsInventory:false', 'canAlertAsInventory:true')),
    current.replace(centralProductionOnSiteBoundary, centralProductionOnSiteBoundary.replace('isCentralCityHiveProductionOnSiteSignal(signal)', "isCentralCityHiveProductionOnSiteSignal({...signal,state:'MS'})")),
    current.replace(texasShopifyPickupTierImport, texasShopifyPickupTierImport.replace('./collectors/texas-shopify-pickup.mjs', './collectors/unreviewed-pickup.mjs')),
    current.replace("import { isNorthDakotaProductionOnSiteInventory } from './north-dakota-public-policy.mjs';\n", ''),
    current + "\nimport { isNorthDakotaProductionOnSiteInventory } from './north-dakota-public-policy.mjs';\n",
    current.replace(`    ...(isNorthDakotaProductionOnSiteInventory(signal)?{
      tier:signal.tier,inventorySemantics:signal.inventorySemantics,
      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`, ''),
    current.replace(`    ...(isNorthDakotaProductionOnSiteInventory(signal)?{
      tier:signal.tier,inventorySemantics:signal.inventorySemantics,
      canAlertAsInventory:false,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`, `    ...(isNorthDakotaProductionOnSiteInventory(signal)?{
      tier:signal.tier,inventorySemantics:signal.inventorySemantics,
      canAlertAsInventory:true,canAlertAsWatch:false,alertable:false,
      eligibleForOnSite:true,eligibleForDropFeed:true,eligibleForWatch:false,
      eligibleForDelivery:false,deliveryEligible:false,eligibleForEmail:false,eligibleForSms:false,
    }:{}),
`),
    current + '\n' + groceryExpansionTierImport,
    current + '\n' + centralCityHiveTierImport,
    current + '\n' + texasShopifyPickupTierImport,
    current.replace(reviewedExpansionTierBoundary, arizonaMetroTierBoundary),
    current + '\n' + reviewedExpansionTierBoundary,
    current.replace(reviewedExpansionTierBoundary, reviewedExpansionTierBoundary.replace('?? centralCityHiveLibraryTier(signal,bible)', '?? true')),
    current.replace(reviewedExpansionTierBoundary, reviewedExpansionTierBoundary.replace('groceryExpansionLibraryTier(signal,bible)', "groceryExpansionLibraryTier({...signal,state:'MS'},bible)")),
    current.replace(reviewedExpansionTierBoundary, reviewedExpansionTierBoundary.replace('texasShopifyPickupLibraryTier(signal,bible) ?? ', '')),
    current.replace(reviewedExpansionTierBoundary, reviewedExpansionTierBoundary.replace('texasShopifyPickupLibraryTier(signal,bible)', "texasShopifyPickupLibraryTier({...signal,state:'MS'},bible)")),
    current.replace(reviewedExpansionTierBoundary, reviewedExpansionTierBoundary.replace('texasShopifyPickupLibraryTier(signal,bible)', 'true')),
    current.replace(groceryExpansionSemanticsBoundary, newYorkVariantSemanticsBoundary),
    current + '\n' + newYorkVariantSemanticsBoundary,
    current.replace(groceryExpansionSemanticsBoundary, groceryExpansionSemanticsBoundary.replace("signal.state === 'NY'", "signal.state === 'MS'")),
    current.replace(groceryExpansionSemanticsBoundary, groceryExpansionSemanticsBoundary.replace("signal.sourceProductBinding?.productIdentityMode === 'shopify_variant_pickup'", 'true')),
    current + '\n' + indianaAddition,
    current.replace(indianaAddition, indianaAddition.replace("sig.state === 'IN'", "sig.state === 'MS'")),
    current.replace(indianaAddition, indianaAddition.replace('sig.sourceProductBinding || null', 'sig.raw || null')),
    current.replace(libraryAlertPolicyBoundary, originalLibraryAlertPolicyBoundary),
    current + '\n' + libraryAlertPolicyBoundary,
    current.replace(libraryAlertPolicyBoundary, libraryAlertPolicyBoundary.replace('libraryAlertEligible === false', 'libraryAlertEligible !== false')),
    current.replace(libraryAlertPolicyBoundary, libraryAlertPolicyBoundary.replace('canAlertAsInventory = false', 'canAlertAsInventory = true')),
    current.replace(" : signal.state === 'MS' ? {", " : signal.state === 'AL' ? {"),
  ]) {
    assert.notEqual(altered, current);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(altered)), /exact historical verification hook/);
  }
  for (const altered of [
    '// changed top level\n' + current,
    current.replace('const policy = confidenceForSignal(signal);', 'const policy = {};'),
  ]) {
    assert.notEqual(altered, current);
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(altered))), originalHash);
  }
});
test('NY/CO metadata allowance cannot hide changes outside either exact state block', async () => {
  for (const name of sharedFiles) {
    const current = await readFile(new URL('../'+name,import.meta.url));
    const normalized = normalizeHistoricalImplementationBytes(name, current);
    const originalHash = evidence.implementationFilesSha256[name];
    assert.equal(digest(normalized), originalHash);
    for (const state of ['MS', 'AL']) {
      const marker = name.endsWith('.mjs') ? `id: '${state}'` : `"${state}": {`;
      const changed = current.toString().replace(marker, `${marker} /* unreviewed */`);
      assert.notEqual(changed, current.toString());
      assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(changed))), originalHash, `${name}: ${state} remains pinned`);
    }
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.concat([Buffer.from('// changed top level\n'), current]))), originalHash);
    const ny = name.endsWith('.mjs') ? "id: 'NY'" : '"NY": {';
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.toString().replace(ny, 'missing-NY-boundary'))), /exact metadata boundary/);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.toString() + '\n' + sharedBaseline.files[name].NY)), /exact metadata boundary/);
  }
});

test('AZ metadata reversal accepts only its exact reviewed block and keeps original MS digests', async () => {
  const az = JSON.parse(await readFile(new URL('../engine/data/source-evidence/arizona-expansion-20261022/shared-metadata-baseline.json', import.meta.url), 'utf8'));
  for (const name of sharedFiles) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    const expanded=phoenixIllinoisBaseline.files[name]?.AZ;
    const {original,reviewed}=expanded||az.files[name];
    assert.notEqual(original, reviewed);
    assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), evidence.implementationFilesSha256[name]);
    for (const changed of [
      current.replace(reviewed, original),
      current.replace(reviewed, reviewed.replace('Arizona', 'Unreviewed geography')),
      current + '\n' + reviewed,
    ]) assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(changed)), /(?:AZ reviewed metadata|Phoenix Illinois AZ reviewed metadata)/);
    const outside = current.replace(name.endsWith('.mjs') ? "id: 'VA'" : '"VA": {', name.endsWith('.mjs') ? "id: 'VA_UNREVIEWED'" : '"VA_UNREVIEWED": {');
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(outside))), evidence.implementationFilesSha256[name]);
  }
});

test('nationwide reversal accepts only exact reviewed CA metadata and inactive central source wiring', async () => {
  const baseline = JSON.parse(await readFile(new URL('../engine/data/source-evidence/nationwide-expansion-20261029/shared-metadata-baseline.json', import.meta.url), 'utf8'));
  for (const name of sharedFiles) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    const entry = baseline.files[name];
    const reversals = name.endsWith('.mjs') ? [entry.import, entry.registration] : [{...entry,reviewed:californiaCityMenuBaseline.files[name].reviewed}];
    assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), evidence.implementationFilesSha256[name]);
    for (const { reviewed, original } of reversals) {
      assert.notEqual(reviewed, original);
      const hook = reviewed === entry.registration?.reviewed
        ? reviewed.replace('...CENTRAL_CITYHIVE_STATE_CONFIGS,', "...CENTRAL_CITYHIVE_STATE_CONFIGS.filter(source=>source.id!=='MO'),")
        : reviewed;
      assert.equal(current.split(hook).length - 1, 1, name);
      const changed = reviewed.replace(name.endsWith('.mjs') ? 'CENTRAL_CITYHIVE_STATE_CONFIGS' : 'California', 'UNREVIEWED_METADATA');
      assert.notEqual(changed, reviewed);
      for (const mutation of [current.replace(hook, original), current.replace(hook, changed), current + '\n' + hook]) {
        assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(mutation)), /exact historical verification hook/);
      }
    }
    if (!name.endsWith('.mjs')) {
      const reviewed=californiaCityMenuBaseline.files[name].reviewed;
      const activeMutation = current.replace(reviewed, reviewed.replace('"publicStatus": "active"', '"publicStatus": "research_only"'));
      assert.notEqual(activeMutation, current);
      assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(activeMutation)), /CA reviewed metadata/);
    }
    const outside = current.replace(name.endsWith('.mjs') ? "id: 'MS'" : '"MS": {', name.endsWith('.mjs') ? "id: 'MS_UNREVIEWED'" : '"MS_UNREVIEWED": {');
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(outside))), evidence.implementationFilesSha256[name]);
  }
});

test('California city-menu allowance changes only the literal reviewed cities and cannot hide policy changes',async()=>{
  const prior=JSON.parse(await readFile(new URL('../engine/data/source-evidence/nationwide-expansion-20261029/shared-metadata-baseline.json',import.meta.url),'utf8'));
  assert.equal(californiaCityMenuBaseline.contractVersion,'bourbon-signal/california-city-menu-ms-boundary@1');
  for(const[name,{reviewed,original}]of Object.entries(californiaCityMenuBaseline.files)){
    assert.equal(original,prior.files[name].reviewed);
    const parse=text=>JSON.parse(text.slice(text.indexOf('{')).replace(/,$/,'')),before=parse(original),after=parse(reviewed);
    assert.equal(before.areaOptions.length,29);assert.equal(after.areaOptions.length,238);
    assert.deepEqual({...before,areaOptions:[]},{...after,areaOptions:[]},'The reviewed exception changes no status, source, alert or refinement policy');
    const current=await readFile(new URL('../'+name,import.meta.url),'utf8');
    assert.equal(digest(normalizeHistoricalImplementationBytes(name,Buffer.from(current))),evidence.implementationFilesSha256[name]);
    for(const changed of [original,reviewed.replace('"Fresno"','"Unreviewed Place"'),
      reviewed.replace('"publicStatus": "active"','"publicStatus": "research_only"'),
      reviewed.replace('"publicStatus": "active"','"publicStatus": "active",\n      "inventoryAlertable": true'),
      reviewed.replace('"publicStatus": "active"','"publicStatus": "active",\n      "watchAlertable": true'),
      reviewed.replace('"refinementLevel": "area"','"refinementLevel": "state"')]){
      assert.notEqual(changed,reviewed);assert.throws(()=>normalizeHistoricalImplementationBytes(name,Buffer.from(current.replace(reviewed,changed))),/CA reviewed metadata city expansion/);
    }
    assert.throws(()=>normalizeHistoricalImplementationBytes(name,Buffer.from(current+'\n'+reviewed)),/CA reviewed metadata city expansion/);
  }
});

test('WA/NM metadata reversal requires every literal inactive registration and budget boundary', async () => {
  const baseline = JSON.parse(await readFile(new URL('../engine/data/source-evidence/western-grocery-production-20261029/shared-metadata-baseline.json', import.meta.url), 'utf8'));
  assert.equal(baseline.baseCommit, '6deae85aaa1b78900cb5eafab03570613c95a8d7');
  for (const name of sharedFiles) {
    const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
    const originalHash = evidence.implementationFilesSha256[name];
    assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), originalHash);
    for (const [key, { reviewed: priorReviewed, original }] of Object.entries(baseline.files[name])) {
      const reviewed = (key === 'NM' ? current.match(/^    "NM": \{[\s\S]+?^    \}/mu)?.[0] : actualAdmission.files[name]?.[key]?.reviewed) || (key === 'budgets' ? priorReviewed.replace('"WA": 720000', '"WA": 360000').replace('"NM": 300000\n', '"NM": 120000,\n') : priorReviewed);
      assert.equal(current.split(reviewed).length - 1, 1, `${name}: ${key}`);
      const changed = name.endsWith('.mjs')
        ? reviewed.replace('WESTERN_GROCERY_PRODUCTION_', 'UNREVIEWED_GROCERY_')
        : key === 'budgets' ? reviewed.replace('360000', '600000')
          : reviewed.replace('"publicStatus": "active"', '"publicStatus": "research_only"');
      assert.notEqual(changed, reviewed);
      for (const mutation of [current.replace(reviewed, original), current.replace(reviewed, changed), current + '\n' + reviewed]) {
        assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(mutation)), /(?:four-state admission|WA\/NM reviewed|Central inactive|measured runtime forecast) .*exact historical verification hook/);
      }
      if (!name.endsWith('.mjs') && ['WA', 'NM'].includes(key)) {
        for (const mutation of [
          reviewed.replace('"inventoryAlertable": false', '"inventoryAlertable": true'),
          reviewed.replace('"watchAlertable": false', '"watchAlertable": true'),
          reviewed.replace('"refinementLevel": "store"', '"refinementLevel": "state"'),
        ]) assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.replace(reviewed, mutation))), /(?:four-state admission|WA\/NM reviewed|Central inactive) .*exact historical verification hook/);
      }
    }
    const outside = current.replace(name.endsWith('.mjs') ? "id: 'MS'" : '"MS": {', name.endsWith('.mjs') ? "id: 'MS_CHANGED'" : '"MS_CHANGED": {');
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(outside))), originalHash, 'MS bytes retain the original anchor');
  }
});

test('WI/OK inactive metadata permits only exact store-level false-alert entries and watchdog budgets',async()=>{
  const baseline=JSON.parse(await readFile(new URL('../engine/data/source-evidence/central-cityhive-production-20261029/shared-metadata-baseline.json',import.meta.url),'utf8'));
  for(const[name,entries]of Object.entries(baseline.files)){
    const current=await readFile(new URL('../'+name,import.meta.url),'utf8');
    assert.equal(digest(normalizeHistoricalImplementationBytes(name,Buffer.from(current))),evidence.implementationFilesSha256[name]);
    for(const[key,{reviewed:priorReviewed,original}]of Object.entries(entries)){
      const reviewed=actualAdmission.files[name]?.[key]?.reviewed || (key==='budgets'?priorReviewed.replace('"WI": 150000','"WI": 30000').replace('"OK": 240000','"OK": 30000'):priorReviewed);
      assert.equal(current.split(reviewed).length-1,1);
      const altered=key==='budgets'?reviewed.replace('30000','90000'):reviewed.replace('"publicStatus": "active"','"publicStatus": "research_only"');
      for(const mutation of [current.replace(reviewed,original),current+'\n'+reviewed,current.replace(reviewed,altered)])
        assert.throws(()=>normalizeHistoricalImplementationBytes(name,Buffer.from(mutation)),/(?:four-state admission|Central inactive|measured runtime forecast) .*exact historical verification hook/);
      if(key!=='budgets')for(const replacement of [['"inventoryAlertable": false','"inventoryAlertable": true'],['"watchAlertable": false','"watchAlertable": true'],['"refinementLevel": "store"','"refinementLevel": "state"']])
        assert.throws(()=>normalizeHistoricalImplementationBytes(name,Buffer.from(current.replace(reviewed,reviewed.replace(...replacement)))) ,/(?:four-state admission|Central inactive) .*exact historical verification hook/);
    }
  }
});

test('NJ/MI historical reversal rejects activation, altered registration and notification-enabling mutations',async()=>{
  const baseline=JSON.parse(await readFile(new URL('../engine/data/source-evidence/nj-mi-production-20261029/shared-metadata-baseline.json',import.meta.url),'utf8'));
  for(const[name,entries]of Object.entries(baseline.files)){
    const current=await readFile(new URL('../'+name,import.meta.url),'utf8');
    assert.equal(digest(normalizeHistoricalImplementationBytes(name,Buffer.from(current))),evidence.implementationFilesSha256[name]);
    for(const[key,{reviewed,original}]of Object.entries(entries)){
      // AK/LA adds its own guards to the older NJ/MI registration lines.
      const extendedHook = name === 'engine/src/state-sources.mjs' && !current.includes(reviewed)
        ? current.split('\n').find(line => line.startsWith(key === 'costco' ? '  if(NJ_MI_PRODUCTION_STATES.includes(source.id)' : 'export const ALL_STATE_SOURCES = ')
          && line.includes('LOUISIANA_ALASKA_GROCERY_PRODUCTION'))
        : null;
      const hook = extendedHook ? extendedHook+'\n' : reviewed;
      assert.ok(hook && current.includes(hook), `${name}: ${key}`);
      const changed=name.endsWith('.mjs')?reviewed.replace('NJ_MI','UNREVIEWED')
        :key==='budgets'?reviewed.replace('120000','90000'):reviewed.replace('"publicStatus": "research_only"','"publicStatus": "active"');
      assert.notEqual(changed,reviewed);
      const mutatedHook = hook===reviewed?changed:hook.replace('NJ_MI','UNREVIEWED');
      for(const mutation of[current.replace(hook,original),current.replace(hook,mutatedHook),current+'\n'+reviewed]){
        assert.throws(()=>normalizeHistoricalImplementationBytes(name,Buffer.from(mutation)),/(?:NJ\/MI reviewed|AK\/LA dormant source registration|measured runtime forecast) .*exact historical verification hook/,key);
      }
    }
  }
  const name='engine/src/operational-report.mjs',current=await readFile(new URL('../'+name,import.meta.url),'utf8');
  for(const replacement of ['true','signal.canAlertAsInventory']){
    const altered=current.replace('...(isNjMiProductionOnSiteSignal(signal)?{\n      canAlertAsInventory:false','...(isNjMiProductionOnSiteSignal(signal)?{\n      canAlertAsInventory:'+replacement);
    assert.throws(()=>normalizeHistoricalImplementationBytes(name,Buffer.from(altered)),/NJ\/MI false-alert on-site proof/);
  }
});

test('grocery proof and on-site suppression reverse into the existing NY then AZ hooks only', async () => {
  const name = 'engine/src/operational-report.mjs';
  const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
  assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), evidence.implementationFilesSha256[name]);
  for (const [hook, original, mutations] of [
    [groceryExpansionProofImport, groceryExpansionTierImport, [groceryExpansionProofImport.replace('isGroceryExpansionInventory', 'unreviewedInventory'), groceryExpansionProofImport.replace('grocery-xapi-policy.mjs', 'unreviewed-policy.mjs')]],
    [groceryExpansionSemanticsBoundary, newYorkVariantSemanticsBoundary, [
      groceryExpansionSemanticsBoundary.replace('isGroceryExpansionInventory(signal)', 'true'),
      groceryExpansionSemanticsBoundary.replace('isGroceryExpansionInventory(signal)', "signal.state === 'MS'"),
      groceryExpansionSemanticsBoundary.replace('signal.sourceProductBinding.inventorySemantics', 'signal.inventorySemantics'),
      groceryExpansionSemanticsBoundary.replace("signal.state === 'NY'", "signal.state === 'MS'"),
    ]],
    [westernGroceryAlertBoundary, originalWesternGroceryAlertBoundary, [
      westernGroceryAlertBoundary.replace("['WA', 'NM']", "['WA', 'NM', 'MS']"),
      westernGroceryAlertBoundary.replace('? false :', '? true :'),
      westernGroceryAlertBoundary.replace('policy.canAlertAsWatch', 'true'),
    ]],
  ]) {
    for (const changed of [current.replace(hook, original), current + '\n' + hook, ...mutations.map(mutation => current.replace(hook, mutation))]) {
      assert.notEqual(changed, current);
      assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(changed)), /exact historical verification hook/);
    }
  }
});

test('MS verifier allowance preserves every byte outside its two exact helper hooks', async () => {
  const name = 'engine/src/verify-ms.mjs';
  const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
  const originalHash = evidence.implementationFilesSha256[name];
  assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), originalHash);
  const importHook = "import { normalizeHistoricalImplementationBytes } from './verification/historical-implementation.mjs';\n";
  const readHook = 'normalizeHistoricalImplementationBytes(file, readFileSync(path.join(repositoryRoot, file)))';
  for (const hook of [importHook, readHook]) {
    assert.ok(current.includes(hook));
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.replace(hook, 'changed-hook'))), /exact historical verification hook/);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current + '\n' + hook)), /exact historical verification hook/);
  }
  for (const changed of [
    current.replace('for (const [file, expected]', 'for (const [file, unchecked]'),
    current.replace('assert.equal(implementationDigest, extensionEvidence.implementationDigest);', 'assert.ok(true);'),
    current.replace("lifecycle.inventoryAlertable, false", "lifecycle.inventoryAlertable, true"),
    '// changed top level\n' + current,
  ]) {
    assert.notEqual(changed, current);
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(changed))), originalHash);
  }
  const unknownFile = Buffer.from('unregistered file bytes');
  assert.equal(normalizeHistoricalImplementationBytes('engine/src/mississippi-retailer-policy.mjs', unknownFile), unknownFile);
});

test('coverage test allowance preserves MS assertions and every other test byte', async () => {
  const name = 'scripts/test-coverage-contract.mts';
  const current = await readFile(new URL('../' + name, import.meta.url), 'utf8');
  const originalHash = evidence.implementationFilesSha256[name];
  assert.equal(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(current))), originalHash);
  for (const hook of ['import { unsafeNcStoreIdentity } from "../engine/src/collectors/safe-bottle-match.mjs";', 'assert.equal(ncReported.size, 47);', '981a88f8bb7b043c', 'ncConfirmed.size,']) {
    assert.ok(current.includes(hook));
    for (const replacement of ['', 'changed']) {
      assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.replace(hook, replacement))), /NC inventory fixture.*exact historical verification hook/);
    }
  }
  const ncCount = 'assert.equal(northCarolina.scope.knownBoards, 174, "NC coverage must expose every current official ABC board separately from stores");';
  for (const changed of [current.replace(ncCount, ncCount.replace('174', '175')), current.replace(ncCount, ''), current + '\n' + ncCount]) {
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(changed)), /NC official board count .*exact historical verification hook/);
  }
  for (const line of [
    '  ["NY", ["Buffalo", "Hudson Valley", "Lake George", "Nassau County", "New York City", "Rochester Metro", "Suffolk County"]],\n',
    '  ["CO", ["Boulder County", "Colorado Springs", "Denver Metro"]],\n',
  ]) {
    assert.ok(current.includes(line));
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current.replace(line, 'changed-area-expectation\n'))), /exact historical verification hook/);
    assert.throws(() => normalizeHistoricalImplementationBytes(name, Buffer.from(current + '\n' + line)), /exact historical verification hook/);
  }
  for (const changed of [
    current.replace('assert.equal(mississippi.freshness.currentInventoryStores, 0,', 'assert.equal(mississippi.freshness.currentInventoryStores, 1,'),
    current.replace('assert.equal(mississippiKnownStoresPayload.stores?.length, 690);', 'assert.equal(mississippiKnownStoresPayload.stores?.length, 1);'),
    current.replace('assert.deepEqual(metro.areas, areas);', 'assert.ok(true);'),
    '// changed top level\n' + current,
  ]) {
    assert.notEqual(changed, current);
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name, Buffer.from(changed))), originalHash);
  }
});
test('MS bundle boundary changes only registry loading; bundled policy and collector retain semantics', async () => {
  const transform = require('./build/ms-registry-boundary.cjs');
  const source = await readFile(collector,'utf8');
  const transformed = transform(source);
  const loader = "const REGISTRY = JSON.parse(readFileSync(new URL('../../data/mississippi-retailer-registry.json', import.meta.url), 'utf8'));";
  assert.equal(transformed.replace("import REGISTRY from '../../data/mississippi-retailer-registry.json' with { type: 'json' };",loader).replace("// MS registry read is bundled statically.","import { readFileSync } from 'node:fs';"),source);
  assert.throws(()=>transform(source.replace(loader,'const REGISTRY = {};')),/boundary changed/);
  const bundled = await build({entryPoints:[fileURLToPath(new URL('../engine/src/mississippi-retailer-policy.mjs',import.meta.url))],bundle:true,platform:'node',format:'esm',write:false,plugins:[{name:'exact-ms-boundary',setup(b){b.onLoad({filter:/mississippi-retailer-surfaces\.mjs$/},async args=>({contents:transform(await readFile(args.path,'utf8')),resolveDir:fileURLToPath(new URL('../engine/src/collectors/',import.meta.url)),loader:'js'}));}}]});
  const actual = await import('data:text/javascript;base64,'+Buffer.from(bundled.outputFiles[0].text).toString('base64'));
  const original = await import('../engine/src/mississippi-retailer-policy.mjs');
  const registry = (await import(collector.href)).MISSISSIPPI_RETAILER_SOURCES;
  const {buildMississippiRetailerSignal} = await import('../engine/src/collectors/mississippi-retailer-collector.mjs');
  const store = registry.find(s=>s.permitNumber==='029254');
  const positive = buildMississippiRetailerSignal(store, {
    productId:'product-1',variantId:'option-1',title:'Buffalo Trace Bourbon 750ml',
    productUrl:`${store.baseUrl}/shop/product/buffalo-trace/product-1?option-id=option-1`,
    price:31.99,reportedQuantity:7,sourceAvailabilityVerified:true,pickupOfferVerified:true,premisesVerified:true,
  }, {observedAt:'2026-07-25T20:00:00.000Z',bottle:{id:'bb_test',canonical:'Buffalo Trace Bourbon',tier:'allocated',confidence:.94}});
  assert.equal(original.isMississippiRetailerInventory(positive),true,'positive synthetic fixture must pass original authority');
  const fixtures = [null,{},...registry.flatMap(s=>[{}, {state:'MS',permitNumber:s.permitNumber,sourceLabel:s.sourceLabel}].map(v=>({...v,rawName:'Buffalo Trace Bourbon 750ml',sourceAvailabilityVerified:true})))];
  fixtures.push(positive,{...positive,pickupOfferVerified:false},{...positive,storeId:'wrong-store'},{...positive,rawName:'Buffalo Trace Bourbon 50ml'});
  for (const fixture of fixtures) for (const key of Object.keys(original)) {
    // Both APIs may reject malformed inputs by throwing. Compare that too.
    const run = fn => { try {return {value:fn(fixture)};} catch(e){return {error:e.constructor.name};} };
    assert.deepEqual(run(actual[key]),run(original[key]),key);
  }
  const config = await readFile(new URL('../next.config.ts',import.meta.url),'utf8');
  assert.match(config,/ms-registry-boundary\.cjs/);
});

test('Phoenix/Illinois metadata reversal is exact and cannot hide any state policy or MS change',async()=>{
  assert.equal(phoenixIllinoisBaseline.baseCommit,'0184eac94cf3f08d7a5392f5241450ebccbab909');
  for(const [name,entries]of Object.entries(phoenixIllinoisBaseline.files)){
    const current=await readFile(new URL('../'+name,import.meta.url),'utf8');
    assert.equal(digest(normalizeHistoricalImplementationBytes(name,Buffer.from(current))),evidence.implementationFilesSha256[name]);
    for(const [state,{original,reviewed}]of Object.entries(entries)){
      assert.ok(['AZ','IL'].includes(state));assert.notEqual(original,reviewed);
      assert.equal(current.split(reviewed).length-1,1);
      const changes=[current.replace(reviewed,original),current+'\n'+reviewed,
        current.replace(reviewed,reviewed.replace(state==='AZ'?'Virginia Market':'Illinois','Unreviewed geography'))];
      if(!name.endsWith('.mjs'))changes.push(current.replace(reviewed,reviewed.replace('"publicStatus": "active"','"publicStatus": "research_only"')),
        current.replace(reviewed,reviewed.replace('"refinementLevel": "statewide"','"refinementLevel": "store"')),
        current.replace(reviewed,reviewed.replace('"publicStatus": "active"','"publicStatus": "active",\n      "watchAlertable": true')));
      for(const changed of changes)assert.throws(()=>normalizeHistoricalImplementationBytes(name,Buffer.from(changed)),/Phoenix Illinois .*exact historical verification hook/);
    }
    const changed=current.replace(name.endsWith('.mjs')?"id: 'MS'":'"MS": {',name.endsWith('.mjs')?"id: 'MS_UNREVIEWED'":'"MS_UNREVIEWED": {');
    assert.notEqual(digest(normalizeHistoricalImplementationBytes(name,Buffer.from(changed))),evidence.implementationFilesSha256[name]);
  }
});
