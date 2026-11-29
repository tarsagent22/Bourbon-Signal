function finiteTimestamp(value) {
  const timestamp = Date.parse(String(value || ''));
  return Number.isFinite(timestamp) ? timestamp : null;
}

export function throwIfVirginiaAborted(signal) {
  if (!signal?.aborted) return;
  throw signal.reason instanceof Error ? signal.reason : new Error('Virginia source runtime aborted');
}

export function virginiaAbortableDelay(ms, signal) {
  throwIfVirginiaAborted(signal);
  const delayMs = Math.max(0, Number(ms) || 0);
  if (!delayMs) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason instanceof Error ? signal.reason : new Error('Virginia source runtime aborted'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, delayMs);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function minimumVirginiaSiteLocationCount(supportedOriginStoreCount) {
  const supportedCount = Number.isFinite(Number(supportedOriginStoreCount))
    ? Math.max(0, Number(supportedOriginStoreCount))
    : 0;
  if (!supportedCount) return 300;
  return Math.min(supportedCount, Math.max(300, Math.ceil(supportedCount * 0.75)));
}

export function minimumVirginiaSupportedStoreCount() {
  return 380;
}

const VIRGINIA_PRIORITY_ORIGIN_IDENTITIES = new Map([
  ['49', {
    address: '881 North Quincy Street',
    city: 'Arlington',
    zip: '22203'
  }],
  ['40', {
    address: '22000 Dulles Retail Plaza, Unit 166',
    city: 'Sterling',
    zip: '20166'
  }],
  ['61', {
    address: '22360 S. Sterling Boulevard, Suite 101',
    city: 'Sterling',
    zip: '20164'
  }],
  ['82', {
    address: '46930 Cedar Lakes Plaza, Units100-130',
    city: 'Sterling',
    zip: '20164'
  }],
  ['362', {
    address: '100 Edds Lane',
    city: 'Sterling',
    zip: '20165'
  }]
]);

export const VIRGINIA_REQUIRED_PREMISES_PRODUCT_CODES = new Set(['016577', '022199', '018434']);
export const VIRGINIA_VERIFIER_REGULAR_PRODUCT_CODES = new Set([
  '021236', '017913', '019880', '022092', '016580',
  '020376', '016017', '022175', '022178', '019239'
]);

function normalizedVirginiaPremisesPart(value) {
  return String(value || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function virginiaPriorityIdentityMatches(store, expected) {
  return normalizedVirginiaPremisesPart(store?.address) === normalizedVirginiaPremisesPart(expected.address)
    && normalizedVirginiaPremisesPart(store?.city) === normalizedVirginiaPremisesPart(expected.city)
    && String(store?.zip || '').match(/^\d{5}/)?.[0] === expected.zip;
}

export function virginiaInventoryPremisesMatch(store, origin) {
  const storeId = String(store?.storeId ?? store?.storeNumber ?? store?.id ?? '').trim();
  const originStoreId = String(origin?.storeNumber ?? origin?.storeId ?? '').trim();
  const streetAddress = [store?.address1, store?.address2].filter(Boolean).join(' ');
  const fullAddress = [streetAddress, store?.city, store?.state, store?.zip].filter(Boolean).join(' ');
  const payloadAddress = normalizedVirginiaPremisesPart(store?.address);
  const payloadPartsAddress = normalizedVirginiaPremisesPart(fullAddress);
  const originAddress = normalizedVirginiaPremisesPart(origin?.address);
  const originCity = normalizedVirginiaPremisesPart(origin?.city);
  const storeState = normalizedVirginiaPremisesPart(store?.state);
  const storeZip = String(store?.zip || '').match(/^\d{5}/)?.[0];
  const originZip = String(origin?.zip || '').match(/^\d{5}/)?.[0];
  const payloadCoherent = payloadAddress.length >= 5
    && payloadPartsAddress.length >= 5
    && payloadAddress === payloadPartsAddress;
  const exactPremises = normalizedVirginiaPremisesPart(streetAddress) === originAddress
    && normalizedVirginiaPremisesPart(store?.city) === originCity
    && storeZip === originZip;
  const storeLat = Number(store?.latitude ?? store?.lat);
  const storeLng = Number(store?.longitude ?? store?.lng);
  const originLat = Number(origin?.lat ?? origin?.latitude);
  const originLng = Number(origin?.lng ?? origin?.longitude);
  const coordinatesValid = [storeLat, storeLng, originLat, originLng].every(Number.isFinite)
    && storeLat >= 36.5 && storeLat <= 39.6 && storeLng >= -83.7 && storeLng <= -75.1;
  const radians = (degrees) => degrees * Math.PI / 180;
  const deltaLat = radians(storeLat - originLat);
  const deltaLng = radians(storeLng - originLng);
  const haversine = coordinatesValid
    ? 2 * 6371 * Math.asin(Math.sqrt(
      Math.sin(deltaLat / 2) ** 2
      + Math.cos(radians(originLat)) * Math.cos(radians(storeLat)) * Math.sin(deltaLng / 2) ** 2
    ))
    : Number.POSITIVE_INFINITY;
  return Boolean(storeId && originStoreId && storeId === originStoreId
    && originAddress.length >= 5 && originCity.length >= 2 && originZip)
    && (storeState === 'va' || storeState === 'virginia')
    && String(store?.url || '') === `/stores/${storeId}`
    && payloadCoherent
    && coordinatesValid && haversine <= 1
    && exactPremises;
}

export function planVirginiaOriginStores(stores, requestedPriorityStoreIds = ['49']) {
  const original = Array.isArray(stores) ? stores : [];
  const requested = [...new Set((requestedPriorityStoreIds || []).map((value) => String(value || '').trim()).filter(Boolean))];
  const byId = new Map(original.map((store) => [String(store?.storeNumber || ''), store]));
  const verifiedPriorityStoreIds = [];
  const rejectedPriorityStoreIds = [];

  for (const storeId of requested) {
    const expected = VIRGINIA_PRIORITY_ORIGIN_IDENTITIES.get(storeId);
    const store = byId.get(storeId);
    if (!expected || !store || !virginiaPriorityIdentityMatches(store, expected)) {
      rejectedPriorityStoreIds.push(storeId);
      continue;
    }
    verifiedPriorityStoreIds.push(storeId);
  }

  const verified = new Set(verifiedPriorityStoreIds);
  return {
    stores: [
      ...verifiedPriorityStoreIds.map((storeId) => byId.get(storeId)),
      ...original.filter((store) => !verified.has(String(store?.storeNumber || '')))
    ],
    verifiedPriorityStoreIds,
    rejectedPriorityStoreIds
  };
}

export function virginiaProductCode(signal) {
  const directCode = signal?.productCode;
  if (directCode != null && String(directCode).trim()) return String(directCode).trim();
  const rawCode = signal?.raw?.product?.code;
  if (rawCode != null && String(rawCode).trim()) return String(rawCode).trim();
  return String(signal?.sourceUrl || '').match(/[?&]productCode=([^&]+)/)?.[1] || null;
}

export function seedVirginiaInventoryCacheSignals(stateReport) {
  const signals = (stateReport?.signals || [])
    .filter((signal) => signal?.state === 'VA'
      && signal?.sourceRuntimeId === 'precision:va'
      && signal?.locationPrecision === 'store_level'
      && signal?.storeId
      && virginiaProductCode(signal))
    .map((signal) => ({
      ...signal,
      stale: true,
      sourceStale: true,
      staleSourceCaveat: true,
      alertable: false,
      canAlertAsInventory: false,
      canAlertAsWatch: false,
      raw: {
        ...(signal.raw || {}),
        staleFallback: true,
        staleReason: signal.staleReason || signal.raw?.staleReason || stateReport?.staleReason || 'state_report_cache_seed'
      }
    }));
  return {
    generatedAt: stateReport?.finishedAt || stateReport?.generatedAt || null,
    signals
  };
}

export function virginiaRefreshPlan({ cachedSignalCount = 0, recoveryBacklogCount = 0, normalLimit = 15, coldLimit = 15, requiredStoreIds = [] } = {}) {
  const targeted = [...requiredStoreIds].map(String).filter(Boolean).length > 0;
  return {
    force: targeted,
    maxProducts: targeted || cachedSignalCount === 0 || recoveryBacklogCount > normalLimit ? coldLimit : normalLimit
  };
}

export function selectVirginiaProductsForRefresh(products, cachedSignals, nowMs = Date.now(), options = {}) {
  const maxProducts = Math.max(1, Number(options.maxProducts || 8));
  const regularIntervalMs = Math.max(1, Number(options.regularIntervalMs || 2 * 60 * 60_000));
  const limitedIntervalMs = Math.max(1, Number(options.limitedIntervalMs || 12 * 60 * 60_000));
  const force = options.force === true;
  const latestByProduct = new Map();

  for (const signal of cachedSignals || []) {
    const code = virginiaProductCode(signal);
    if (signal?.raw?.legacyVirginiaCache === true
      && (VIRGINIA_REQUIRED_PREMISES_PRODUCT_CODES.has(code) || VIRGINIA_VERIFIER_REGULAR_PRODUCT_CODES.has(code))) continue;
    const observedAt = finiteTimestamp(signal?.raw?.legacyVirginiaCache === true
      ? signal.raw?.virginiaSchedulingObservedAt
      : signal?.observedAt);
    if (!code || observedAt == null) continue;
    latestByProduct.set(code, Math.max(latestByProduct.get(code) || 0, observedAt));
  }

  return (products || [])
    .map((product, index) => {
      const intervalMs = product.limitedCaveat ? limitedIntervalMs : regularIntervalMs;
      const lastObservedAt = latestByProduct.get(String(product.code)) || null;
      const ageMs = lastObservedAt == null ? Number.POSITIVE_INFINITY : Math.max(0, nowMs - lastObservedAt);
      return {
        product,
        index,
        due: force || lastObservedAt == null || ageMs >= intervalMs,
        score: lastObservedAt == null ? Number.POSITIVE_INFINITY : ageMs / intervalMs
      };
    })
    .filter((entry) => entry.due)
    .sort((a, b) => {
      if (b.score !== a.score) return b.score - a.score;
      if (a.product.limitedCaveat !== b.product.limitedCaveat) return a.product.limitedCaveat ? 1 : -1;
      if (a.product.bootstrapPriority !== b.product.bootstrapPriority) return a.product.bootstrapPriority ? -1 : 1;
      return a.index - b.index;
    })
    .slice(0, maxProducts)
    .map((entry) => entry.product);
}

export function isVirginiaRetiredOriginFailure(failure) {
  return Number(failure?.status) === 400
    && /no\s+store\s+exists\s+for\s+store\s+number/i.test(String(failure?.error || ''));
}

export function isVirginiaEcommerceClosedOriginFailure(failure) {
  return Number(failure?.status) === 404
    && /^store is closed for ecommerce$/i.test(String(failure?.error || '').trim());
}

export function selectVirginiaOriginStoreRows(json, originStoreId, productCode = null) {
  const expectedOrigin = String(originStoreId || '').trim();
  const expectedProduct = String(productCode || '').trim();
  if (!expectedOrigin) return [];
  const rows = [];
  for (const productRow of json?.products || []) {
    if (expectedProduct && String(productRow?.productId || '') !== expectedProduct) continue;
    const store = productRow?.storeInfo;
    const storeId = store?.storeId ?? store?.storeNumber ?? store?.id;
    if (storeId == null || String(storeId) !== expectedOrigin) continue;
    rows.push(store);
  }
  return rows;
}

export function sanitizeVirginiaInventoryCacheSignals(signals = []) {
  const deduped = new Map();
  const schedulingNowMs = Date.now();
  for (const signal of signals) {
    const storeId = String(signal?.storeId || '').trim();
    const productCode = virginiaProductCode(signal) || 'unknown-product';
    const key = storeId ? `${productCode}|${storeId}` : `${productCode}|${signal?.id || deduped.size}`;
    const raw = signal?.raw || {};
    const quantity = Number(signal?.quantity);
    const quantityVerified = Number.isSafeInteger(quantity) && quantity >= 0;
    const schedulingObservedAtMs = finiteTimestamp(signal?.observedAt || signal?.fetchedAt);
    const schedulingObservedAt = schedulingObservedAtMs != null && schedulingObservedAtMs <= schedulingNowMs + 5 * 60_000
      ? new Date(schedulingObservedAtMs).toISOString()
      : null;
    const migrated = {
      ...signal,
      quantity: quantityVerified ? quantity : 0,
      reportedQuantity: signal.negativeInventoryBalance === true && Number.isSafeInteger(Number(raw.store?.quantity)) && Number(raw.store.quantity) < 0
        ? Number(raw.store.quantity) : quantityVerified ? quantity : 0,
      eventType: 'store_inventory_out_of_stock',
      availabilityStatus: 'out_of_stock',
      availabilityLabel: 'Refresh required before live availability',
      alertable: false,
      canAlertAsInventory: false,
      canAlertAsWatch: false,
      premisesVerified: false,
      sourcePremisesProofVersion: null,
      sourceStale: true,
      stale: true,
      staleReason: 'Virginia cached inventory must be revalidated live before use.',
      raw: {
        ...raw,
        legacyVirginiaCache: true,
        virginiaSchedulingObservedAt: schedulingObservedAt,
        staleFallback: true,
        premisesVerified: false,
        sourcePremisesProofVersion: null,
        staleReason: 'live_selected_origin_revalidation_required'
      }
    };
    const previous = deduped.get(key);
    const migratedObservedAt = finiteTimestamp(migrated?.observedAt || migrated?.fetchedAt) || 0;
    const previousObservedAt = finiteTimestamp(previous?.observedAt || previous?.fetchedAt) || 0;
    if (!previous || migratedObservedAt >= previousObservedAt) deduped.set(key, migrated);
  }
  return [...deduped.values()];
}

export function evaluateVirginiaProductCoverage(signals, expectedStoreIds, options = {}) {
  const expected = new Set([...expectedStoreIds].map(String));
  const minimumExpectedStoreCount = Math.max(0, Number(options.minimumExpectedStoreCount || 0));
  const verifiedUniverseFloor = minimumVirginiaSupportedStoreCount();
  const effectiveMinimumExpectedStoreCount = minimumExpectedStoreCount >= verifiedUniverseFloor
    ? Math.max(verifiedUniverseFloor, Math.min(minimumExpectedStoreCount, expected.size))
    : minimumExpectedStoreCount;
  const covered = new Set((signals || []).map((signal) => String(signal.storeId || '')).filter(Boolean));
  const missingStoreIds = [...expected].filter((storeId) => !covered.has(storeId));
  const unexpectedStoreIds = [...covered].filter((storeId) => !expected.has(storeId));
  return {
    complete: expected.size >= effectiveMinimumExpectedStoreCount && expected.size > 0 && missingStoreIds.length === 0 && unexpectedStoreIds.length === 0,
    coveredStoreCount: expected.size - missingStoreIds.length,
    expectedStoreCount: expected.size,
    missingStoreIds,
    unexpectedStoreIds
  };
}

export function mergeVirginiaProductPartitions(cachedSignals, livePartitions, completedProductCodes) {
  const completed = new Set([...(completedProductCodes || [])].map(String));
  const retained = (cachedSignals || []).filter((signal) => {
    const code = virginiaProductCode(signal);
    return !code || !completed.has(code);
  });
  const refreshed = [];
  for (const code of completed) refreshed.push(...(livePartitions?.get(code) || []));
  return [...retained, ...refreshed];
}

export function summarizeVirginiaProductErrors(errors) {
  const failures = (errors || []).filter(Boolean);
  if (!failures.length) return null;
  const counts = new Map();
  for (const failure of failures) {
    const status = Number(failure.status) || 0;
    counts.set(status, (counts.get(status) || 0) + 1);
  }
  const statuses = [...counts.entries()]
    .sort(([left], [right]) => left - right)
    .map(([status, count]) => `${count} HTTP ${status || 'transport'}`)
    .join(', ');
  const representative = String(failures[0].error || 'Virginia ABC inventory request failed.')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 240);
  return {
    status: counts.size === 1 ? [...counts.keys()][0] : 0,
    url: failures[0].url || null,
    error: `${failures.length} store-origin probe failure(s) (${statuses}); representative error: ${representative}`
  };
}

export function isVirginiaRegularInventoryExpired(signal, nowMs = Date.now(), maxInventoryAgeMs = 24 * 60 * 60_000) {
  const limitedCaveat = typeof signal?.productLimitedCaveat === 'boolean'
    ? signal.productLimitedCaveat
    : signal?.raw?.product?.limitedCaveat;
  if (!/store_inventory/i.test(String(signal?.eventType || '')) || limitedCaveat !== false) return false;
  const observedAt = finiteTimestamp(signal?.observedAt);
  return observedAt == null || nowMs - observedAt > maxInventoryAgeMs;
}

export function applyVirginiaInventoryFreshness(signals, nowMs = Date.now(), maxInventoryAgeMs = 24 * 60 * 60_000) {
  return (signals || []).map((signal) => {
    const observedAt = finiteTimestamp(signal?.observedAt);
    const stale = signal?.raw?.legacyVirginiaCache === true
      || signal?.raw?.staleFallback === true
      || observedAt == null
      || nowMs - observedAt > maxInventoryAgeMs;
    if (!stale) return { ...signal, sourceStale: false, staleSourceCaveat: null };
    const lastConfirmed = observedAt == null ? 'an unknown time' : new Date(observedAt).toISOString();
    return {
      ...signal,
      sourceStale: true,
      canAlertAsInventory: false,
      staleSourceCaveat: `Virginia ABC inventory was last confirmed at ${lastConfirmed}; retained for context only and not eligible for alerts.`
    };
  });
}

export function validateVirginiaGlobalQuality(stateReport, signals) {
  const rows = signals || [];
  const storeRows = rows.filter((signal) => signal.locationPrecision === 'store_level');
  const inventoryRows = rows.filter((signal) => signal.canAlertAsInventory === true);
  const alertableRows = rows.filter((signal) => signal.alertable || signal.canAlertAsInventory || signal.canAlertAsWatch);
  const bad1792 = rows.filter((signal) => /1792\s+Small\s+Batch/i.test(String(signal.rawName || '')) && /Full\s+Proof/i.test(String(signal.canonicalName || '')));
  const safeStale = stateReport?.stale === true && /^stale_/i.test(String(stateReport?.status || ''));
  const problems = [];

  if (rows.length < 700) problems.push(`VA signal count below threshold: ${rows.length}`);
  if (storeRows.length < 700) problems.push(`VA store-level signal count below threshold: ${storeRows.length}`);
  if (safeStale) {
    if (alertableRows.length) problems.push(`VA safe stale fallback contains ${alertableRows.length} alertable row(s)`);
  } else {
    if (stateReport?.stale === true || stateReport?.status !== 'useful') problems.push(`VA state must be useful or an explicitly safe stale fallback, got ${stateReport?.status || 'missing'}`);
    if (inventoryRows.length < 20) problems.push(`VA inventory-alertable signal count below threshold: ${inventoryRows.length}`);
  }
  if (bad1792.length) problems.push(`VA 1792 Small Batch is misidentified as 1792 Full Proof in ${bad1792.length} row(s)`);

  return {
    ok: problems.length === 0,
    safeStale,
    problems,
    counts: { signals: rows.length, storeRows: storeRows.length, inventoryRows: inventoryRows.length, alertableRows: alertableRows.length },
  };
}
