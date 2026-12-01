import { markSignalStaleNonAlertable } from './stale-signal-policy.mjs';
import { MAX_CUSTOMER_DROP_CONTENT_BYTES, compactCustomerDrop, selectFleetDropBudget } from './fleet-drop-budget.mjs';
import {
  isCustomerInventoryDrop,
  isWithinCustomerFreshnessWindow,
  isVerifiedRetailerDropCurrentlyUsable,
} from './customer-drop-freshness.mjs';

function retainedDrop(drop, reason) {
  return {
    ...markSignalStaleNonAlertable(drop, reason),
    eligibleForDelivery: false,
    deliveryEligible: false,
    eligibleForEmail: false,
    eligibleForSms: false,
    staleSourceCaveat: typeof drop?.staleSourceCaveat === 'string' && drop.staleSourceCaveat.trim()
      ? drop.staleSourceCaveat
      : 'Last-known source evidence only; current availability is stale and not alertable. Verify directly before driving.',
  };
}

export function detectDropCollapseFallbacks(previousStateQuality, currentDrops = [], attemptedStateIds = [], minRatio = 0.5) {
  const attempted = new Set(attemptedStateIds.map((state) => String(state).toUpperCase()));
  const currentCounts = new Map();
  for (const drop of currentDrops) {
    const state = String(drop?.state || drop?.state_code || '').toUpperCase();
    currentCounts.set(state, (currentCounts.get(state) || 0) + 1);
  }
  return (previousStateQuality?.states || [])
    .filter((state) => attempted.has(String(state.state).toUpperCase()))
    .filter((state) => {
      const previousDropCount = Number(state.dropCount ?? state.input?.dropCount ?? 0);
      return previousDropCount >= 1 && (currentCounts.get(String(state.state).toUpperCase()) || 0) < Math.ceil(previousDropCount * minRatio);
    })
    .map((state) => String(state.state).toUpperCase())
    .sort();
}

function rowsOf(value) {
  return Array.isArray(value) ? value : Array.isArray(value?.drops) ? value.drops : [];
}

export function selectFreshRunDrops({ drops = [], freshStateIds = [] } = {}) {
  if (!Array.isArray(freshStateIds)) return [];
  const freshStates = new Set(freshStateIds
    .map((stateId) => String(stateId || '').trim().toUpperCase())
    .filter((stateId) => /^[A-Z]{2}(?:-[A-Z0-9]+)*$/.test(stateId)));
  return rowsOf(drops).filter((drop) => freshStates.has(String(drop?.state || drop?.state_code || '').trim().toUpperCase()));
}

function dropIdentity(drop) {
  return drop?.id || [
    String(drop?.state || drop?.state_code || '').toUpperCase(),
    drop?.canonicalId || drop?.canonical_id,
    drop?.sourceUrl,
    drop?.locationName,
    drop?.quantity,
    drop?.availabilityStatus,
    drop?.sourceEventAt,
  ].join('|');
}

function dropEventTime(drop) {
  return Date.parse(drop?.sourceEventAt || drop?.observedAt || drop?.displayAt || drop?.lastConfirmedAt || drop?.timestamp || '');
}

function informationalBoardShipmentDrop(drop) {
  return {
    ...drop,
    eligibleForOnSite: true,
    eligibleForDropFeed: true,
    eligibleForWatch: false,
    canAlertAsInventory: false,
    canAlertAsWatch: false,
    alertable: false,
    eligibleForDelivery: false,
    deliveryEligible: false,
    eligibleForEmail: false,
    eligibleForSms: false,
    dataLane: 'informational',
    informationalOnly: true,
    availabilityScope: 'board',
  };
}

function historicalBoardShipmentDrop(drop) {
  return informationalBoardShipmentDrop(retainedDrop(drop, 'historical_board_shipment'));
}

export function mergeHistoricalBoardShipmentDrops({
  currentDrops = [],
  currentSourceDrops = [],
  previousDrops = [],
  bootstrapDrops = [],
  now = new Date().toISOString(),
  historyDays = 30,
  enforceByteBudget = true,
} = {}) {
  const currentRows = rowsOf(currentDrops);
  const nowMs = Date.parse(now);
  const historyMs = Number(historyDays) * 24 * 60 * 60 * 1000;
  if (!Number.isFinite(nowMs) || !Number.isFinite(historyMs) || historyMs <= 0) return currentRows;
  const cutoff = nowMs - historyMs;
  const isNcBoardShipment = (drop) => String(drop?.state || drop?.state_code || '').toUpperCase() === 'NC'
    && String(drop?.type || drop?.eventType || drop?.event_type || '').toLowerCase() === 'nc_board_shipment_snapshot';
  const withinHistory = (drop) => {
    const eventTime = dropEventTime(drop);
    return Number.isFinite(eventTime) && eventTime >= cutoff && eventTime <= nowMs;
  };
  const currentSourceKeys = new Set(rowsOf(currentSourceDrops).filter(isNcBoardShipment).map(dropIdentity));
  const normalizedCurrent = currentRows
    .filter((drop) => !isNcBoardShipment(drop) || withinHistory(drop))
    .map((drop) => {
      if (!isNcBoardShipment(drop)) return drop;
      return currentSourceKeys.has(dropIdentity(drop))
        ? informationalBoardShipmentDrop(drop)
        : historicalBoardShipmentDrop(drop);
    });
  const seen = new Set(normalizedCurrent.map(dropIdentity));
  const retained = [...rowsOf(previousDrops), ...rowsOf(bootstrapDrops)]
    .filter(isNcBoardShipment)
    .filter(withinHistory)
    .sort((a, b) => dropEventTime(b) - dropEventTime(a))
    .filter((drop) => {
      const key = dropIdentity(drop);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .map(historicalBoardShipmentDrop);
  if (!enforceByteBudget) return [...normalizedCurrent, ...retained];
  const required = new Set(normalizedCurrent);
  return selectFleetDropBudget([...normalizedCurrent, ...retained], { isRequired: row => required.has(row) });
}

// Retain observed bottle events across refreshes; archived rows never become alerts.
export function mergeHistoricalTimelineDrops({ currentDrops = [], previousDrops = [], now = new Date().toISOString(), historyDays = 30, enforceByteBudget = true } = {}) {
  const current = rowsOf(currentDrops);
  const currentIds = new Set(current.map(dropIdentity));
  const cutoff = Date.parse(now) - historyDays * 86_400_000;
  const retained = rowsOf(previousDrops).filter(drop => {
    const at = dropEventTime(drop);
    const id = dropIdentity(drop);
    if (!id || currentIds.has(id) || !Number.isFinite(at) || at < cutoff || at > Date.parse(now)) return false;
    // Only previously published bottle evidence; directory, policy, and warehouse rows
    // cannot be converted into timeline depth by retention.
    if (drop.eligibleForDropFeed !== true || /catalog|policy|warehouse|out.of.stock/i.test(String(drop.type || drop.event_type || ''))) return false;
    currentIds.add(id);
    return true;
  }).sort((a,b) => dropEventTime(b) - dropEventTime(a));
  const history = retained.map(drop => ({
    ...retainedDrop(drop, 'historical_timeline'), historical: true,
    eligibleForDropFeed: true, can_alert_as_inventory: false, can_alert_as_watch: false,
    inventoryCaveat: 'Historical report. Current availability is unconfirmed; check with the store.',
  }));
  if (!enforceByteBudget) return [...current, ...history];
  const required = new Set(current);
  return selectFleetDropBudget([...current, ...history], { isRequired: row => required.has(row) });
}

function locationIdentity(location) {
  const state = String(location?.state || location?.state_code || '').toUpperCase();
  return location?.id ? JSON.stringify([state, location.id]) : [
    state,
    String(location?.type || location?.locationType || '').toLowerCase(),
    String(location?.name || '').toLowerCase(),
    String(location?.address || '').toLowerCase(),
  ].join('|');
}

export function mergePartialRefreshLocations({
  previousLocations = [],
  currentLocations = [],
  partialRefresh = false,
  attemptedStateIds = [],
  fallbackStateIds = [],
  isSafeRetainedLocation = () => true,
} = {}) {
  const locationRowsOf = (value) => Array.isArray(value) ? value : Array.isArray(value?.locations) ? value.locations : [];
  const currentRows = locationRowsOf(currentLocations);
  const fallbackStates = new Set((fallbackStateIds || []).map((state) => String(state || '').toUpperCase()));
  if (!partialRefresh && !fallbackStates.size) return currentRows;

  const attemptedStates = new Set((attemptedStateIds || [])
    .map((state) => String(state || '').toUpperCase())
    .filter((state) => !fallbackStates.has(state)));
  const stateOf = (location) => String(location?.state || location?.state_code || '').toUpperCase();
  const merged = currentRows.filter((location) => attemptedStates.has(stateOf(location)));
  const seen = new Set(merged.map(locationIdentity));

  for (const location of locationRowsOf(previousLocations)) {
    if (attemptedStates.has(stateOf(location)) || !isSafeRetainedLocation(location)) continue;
    const key = locationIdentity(location);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(location);
  }
  for (const location of currentRows) {
    if (attemptedStates.has(stateOf(location))) continue;
    if (fallbackStates.has(stateOf(location)) || !isSafeRetainedLocation(location)) continue;
    const key = locationIdentity(location);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(location);
  }
  return merged;
}

function storeIdentity(store) {
  return store?.id || [
    String(store?.state || store?.state_code || '').toUpperCase(),
    String(store?.sourceStoreId || store?.storeId || '').toLowerCase(),
    String(store?.name || store?.storeName || '').toLowerCase(),
    String(store?.address || store?.storeAddress || '').toLowerCase(),
  ].join('|');
}

export function mergePartialRefreshStores({
  previousStores = [],
  currentStores = [],
  partialRefresh = false,
  attemptedStateIds = [],
  fallbackStateIds = [],
} = {}) {
  const storeRowsOf = (value) => Array.isArray(value) ? value : Array.isArray(value?.stores) ? value.stores : [];
  const currentRows = storeRowsOf(currentStores);
  const fallbackStates = new Set((fallbackStateIds || []).map((state) => String(state || '').toUpperCase()));
  if (!partialRefresh && !fallbackStates.size) return currentRows;
  const stateOf = (store) => String(store?.state || store?.state_code || '').toUpperCase();
  const attemptedStates = new Set((attemptedStateIds || [])
    .map((state) => String(state || '').toUpperCase())
    .filter((state) => !fallbackStates.has(state)));
  const merged = currentRows.filter((store) => attemptedStates.has(stateOf(store)));
  const seen = new Set(merged.map(storeIdentity));
  for (const store of storeRowsOf(previousStores)) {
    if (attemptedStates.has(stateOf(store))) continue;
    const key = storeIdentity(store);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(store);
  }
  for (const store of currentRows) {
    if (attemptedStates.has(stateOf(store)) || fallbackStates.has(stateOf(store))) continue;
    const key = storeIdentity(store);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(store);
  }
  return merged;
}

function retainedEvent(event, reason) {
  return {
    ...markSignalStaleNonAlertable(event, reason),
    canAlertAsInventory: false,
    canAlertAsWatch: false,
    eligibleForDelivery: false,
    deliveryEligible: false,
    eligibleForEmail: false,
    eligibleForSms: false,
    actionability: 'context_only',
    eventStatus: 'stale_fallback',
    staleSourceCaveat: 'Last-known event evidence only; the state verifier failed and this event is not current or alertable.',
  };
}

function eventIdentity(event) {
  return event?.eventId || event?.id || [
    String(event?.state || event?.state_code || '').toUpperCase(),
    event?.category,
    event?.sourceUrl,
    event?.eventDate,
    event?.title,
  ].join('|');
}

export function mergeScheduledFallbackEvents({
  previousEvents = [],
  currentEvents = [],
  fallbackStateIds = [],
  partialRefresh = false,
  attemptedStateIds = [],
} = {}) {
  const eventRowsOf = (value) => Array.isArray(value) ? value : Array.isArray(value?.events) ? value.events : [];
  const fallbackStates = new Set((fallbackStateIds || []).map((state) => String(state || '').toUpperCase()));
  const attemptedStates = new Set((attemptedStateIds || []).map((state) => String(state || '').toUpperCase()));
  if (!partialRefresh && !fallbackStates.size) return eventRowsOf(currentEvents);
  const stateOf = (event) => String(event?.state || event?.state_code || '').toUpperCase();
  const merged = eventRowsOf(currentEvents).filter((event) => !fallbackStates.has(stateOf(event))
    && (!partialRefresh || attemptedStates.has(stateOf(event))));
  const seen = new Set(merged.map(eventIdentity));

  for (const event of eventRowsOf(previousEvents)) {
    const state = stateOf(event);
    if (!partialRefresh && !fallbackStates.has(state)) continue;
    if (partialRefresh && attemptedStates.has(state) && !fallbackStates.has(state)) continue;
    const retained = fallbackStates.has(state)
      ? retainedEvent(event, 'scheduled_state_verification_failed')
      : event;
    const key = eventIdentity(retained);
    if (seen.has(key)) continue;
    seen.add(key);
    merged.push(retained);
  }
  return merged;
}

function capDropsPreservingFullFallbacks(rows, fallbackStates, requiredIds) {
  const stateOf = (drop) => String(drop?.state || drop?.state_code || '').toUpperCase();
  const required = rows.filter(drop => requiredIds.has(dropIdentity(drop)));
  let bytesRemaining = MAX_CUSTOMER_DROP_CONTENT_BYTES - 2 - required.reduce((total, drop) => total
    + Buffer.byteLength(JSON.stringify(compactCustomerDrop(drop))) + 1, 0);
  if (bytesRemaining < 0) {
    return selectFleetDropBudget(rows, { isRequired: drop => requiredIds.has(dropIdentity(drop)) });
  }

  // A complete failed-state partition remains available when it fits, but it
  // cannot displace current customer evidence. If one will not fit, omit that
  // complete stale partition instead of truncating it or failing the refresh.
  const fallbackGroups = new Map();
  for (const drop of rows) {
    const state = stateOf(drop);
    if (!fallbackStates.has(state) || requiredIds.has(dropIdentity(drop))) continue;
    if (!fallbackGroups.has(state)) fallbackGroups.set(state, []);
    fallbackGroups.get(state).push(drop);
  }
  const newestEvidenceAt = group => Math.max(0, ...group.map(drop => Date.parse(drop?.sourceEventAt || drop?.lastConfirmedAt || drop?.observedAt || drop?.timestamp || '')).filter(Number.isFinite));
  const omittedFallbackStates = new Set();
  const retainedFallbackIds = new Set();
  for (const [state, group] of [...fallbackGroups].sort((a, b) => newestEvidenceAt(b[1]) - newestEvidenceAt(a[1]) || a[0].localeCompare(b[0]))) {
    const groupBytes = group.reduce((total, drop) => total + Buffer.byteLength(JSON.stringify(compactCustomerDrop(drop))) + 1, 0);
    if (groupBytes <= bytesRemaining) {
      bytesRemaining -= groupBytes;
      for (const drop of group) retainedFallbackIds.add(dropIdentity(drop));
    } else omittedFallbackStates.add(state);
  }
  if (!required.length && omittedFallbackStates.size === fallbackGroups.size && fallbackGroups.size > 0) {
    return selectFleetDropBudget(rows, { isRequired: drop => requiredIds.has(dropIdentity(drop)) || fallbackStates.has(stateOf(drop)) });
  }

  const eligibleRows = rows.filter(drop => requiredIds.has(dropIdentity(drop)) || !omittedFallbackStates.has(stateOf(drop)));
  const selected = selectFleetDropBudget(eligibleRows, {
    isRequired: drop => requiredIds.has(dropIdentity(drop)) || retainedFallbackIds.has(dropIdentity(drop)),
  });
  Object.defineProperty(selected, 'budgetOmittedFallbackStateIds', {
    value: [...omittedFallbackStates].sort(), enumerable: false, configurable: true,
  });
  return selected;
}

export function enforceCustomerDropByteBudget(rows = [], { fallbackStateIds = [], omittedFallbackStateIds = [], now = Date.now() } = {}) {
  const omittedBefore = new Set(omittedFallbackStateIds.map(state => String(state || '').toUpperCase()));
  const eligibleRows = rows.filter(drop => !omittedBefore.has(String(drop?.state || drop?.state_code || '').toUpperCase())
    || isCurrentCustomerDropEvidence(drop, now));
  const requiredIds = new Set(eligibleRows.filter(drop => isCurrentCustomerDropEvidence(drop, now)).map(dropIdentity));
  const selected = capDropsPreservingFullFallbacks(eligibleRows,
    new Set(fallbackStateIds.map(state => String(state || '').toUpperCase())), requiredIds);
  const omitted = [...new Set([...omittedBefore, ...(selected.budgetOmittedFallbackStateIds || [])])].sort();
  Object.defineProperty(selected, 'budgetOmittedFallbackStateIds', { value: omitted, enumerable: false, configurable: true });
  return selected;
}

export function isCurrentCustomerDropEvidence(drop, nowMs = Date.now()) {
  if (drop?.sourceStale === true || drop?.source_stale === true || drop?.stale === true || drop?.raw?.staleFallback === true) return false;
  if (drop?.source === 'verified-retailer' && drop?.retailerReported === true) {
    return isVerifiedRetailerDropCurrentlyUsable(drop, nowMs);
  }
  if (isCustomerInventoryDrop(drop)) {
    const state = String(drop?.state || drop?.state_code || '').toUpperCase();
    // Ohio keeps its reviewed feed presentation window. Every other on-site
    // inventory lane follows the same 1h/2h/48h window as Coverage currentness.
    return isWithinCustomerFreshnessWindow(drop, nowMs, { currentInventory: state !== 'OH' });
  }
  return isWithinCustomerFreshnessWindow(drop, nowMs);
}

export function mergePartialRefreshDrops({ previousDrops = [], currentDrops = [], currentSourceDrops = currentDrops, partialRefresh = false, attemptedStateIds = [], fallbackStateIds = [], partialFallbackStateIds = [], isSafePartialRetainedRow = () => true, now = Date.now() } = {}) {
  const previousRows = Array.isArray(previousDrops) ? previousDrops : Array.isArray(previousDrops?.drops) ? previousDrops.drops : [];
  const currentRows = Array.isArray(currentDrops) ? currentDrops : Array.isArray(currentDrops?.drops) ? currentDrops.drops : [];
  const stateOf = (drop) => String(drop?.state || drop?.state_code || '').toUpperCase();
  const preserved = new Set(fallbackStateIds.map((state) => String(state).toUpperCase()));
  const partialPreserved = new Set(partialFallbackStateIds.map((state) => String(state).toUpperCase()));
  if (!partialRefresh && !preserved.size && !partialPreserved.size) {
    const requiredIds = new Set(rowsOf(currentSourceDrops).map(dropIdentity));
    return selectFleetDropBudget(currentRows, { isRequired: row => requiredIds.has(dropIdentity(row)) && isCurrentCustomerDropEvidence(row, now) });
  }
  const previousStates = new Set(previousRows.map(stateOf));
  const safeStaleRows = (rows) => rows.length > 0 && rows.every((drop) => drop?.sourceStale === true
    && drop?.alertable !== true
    && drop?.canAlertAsInventory !== true
    && drop?.canAlertAsWatch !== true
    && Boolean(drop?.staleSourceCaveat));
  const newestTime = (rows) => Math.max(0, ...rows.map((drop) => Date.parse(drop?.sourceEventAt || drop?.observedAt || drop?.displayAt || drop?.lastConfirmedAt || drop?.timestamp || 0)).filter(Number.isFinite));
  const staleBootstrapStates = new Set([...preserved].filter((state) => {
    const rows = currentRows.filter((drop) => stateOf(drop) === state);
    if (!safeStaleRows(rows)) return false;
    if (!previousStates.has(state)) return true;
    const priorRows = previousRows.filter((drop) => stateOf(drop) === state);
    return safeStaleRows(priorRows) && newestTime(rows) > newestTime(priorRows);
  }));
  const effectivePreserved = new Set([...preserved].filter((state) => !staleBootstrapStates.has(state)));
  const attempted = new Set(attemptedStateIds.map((state) => String(state).toUpperCase()).filter((state) => !effectivePreserved.has(state)));
  const requiredIds = new Set([
    ...rowsOf(currentSourceDrops).filter(drop => isCurrentCustomerDropEvidence(drop, now)),
    ...previousRows.filter(drop => !attempted.has(stateOf(drop)) && isCurrentCustomerDropEvidence(drop, now)),
  ].map(dropIdentity));
  const partialRows = previousRows
    .filter((drop) => partialPreserved.has(stateOf(drop)) && isSafePartialRetainedRow(drop))
    // Skipped states already publish a checked mix of current and stale rows.
    // Only a new incomplete attempt can make a missing previous row stale.
    .map((drop) => attempted.has(stateOf(drop)) ? retainedDrop(drop, 'partial_evidence_fallback') : drop);
  const merged = [
    ...currentRows.filter((drop) => attempted.has(stateOf(drop))),
    ...partialRows,
    ...previousRows.filter((drop) => !attempted.has(stateOf(drop)) && !partialPreserved.has(stateOf(drop))),
  ];
  const seen = new Set();
  const sanitized = merged.filter((drop) => {
    const key = drop?.id || [stateOf(drop), drop?.canonicalId, drop?.sourceUrl, drop?.locationName, drop?.quantity, drop?.availabilityStatus, drop?.sourceEventAt].join('|');
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  }).map((drop) => preserved.has(stateOf(drop))
    ? retainedDrop(drop, drop.staleReason || 'preserved_state_fallback')
    : drop);
  return capDropsPreservingFullFallbacks(sanitized, preserved, requiredIds);
}
