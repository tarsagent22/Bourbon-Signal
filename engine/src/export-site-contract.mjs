import { ncRejectedMatchStatus, unsafeNcStoreIdentity } from './collectors/safe-bottle-match.mjs';
import {isNjMiRetailerEvent,isNjMiResearchInventory,isNjMiProductionOnSiteSignal} from './nj-mi-research-policy.mjs';
import { isPhoenixCityHiveExpansionProof, phoenixExpansionLibraryTier } from './collectors/phoenix-cityhive-expansion.mjs';
import { isTasteSignal, isTasteInventory } from './collectors/south-carolina-taste.mjs';
import { selectFleetDropBudget, serializeCustomerDropPayload } from './fleet-drop-budget.mjs';
import { isMassachusettsResearchInventory } from './massachusetts-research-policy.mjs';
import { isCentralCityHiveRetailerEvent, isCentralCityHiveInventory,isCentralCityHiveProductionOnSiteSignal } from './central-cityhive-policy.mjs';
import { isNorthDakotaProductionOnSiteInventory } from './north-dakota-public-policy.mjs';
import { isSouthDakotaProductionOnSiteSignal } from './south-dakota-pickup-policy.mjs';
import { isGroceryExpansionInventory } from './grocery-xapi-policy.mjs';
import { isLouisianaAlaskaGroceryInventory, isLouisianaAlaskaGroceryOnSiteSignal } from './louisiana-alaska-grocery-policy.mjs';
import { isWyomingGroceryProductionInventory } from './wyoming-grocery-policy.mjs';
import { isOregonDailyProductionEvidence, isOregonDailyCanaryPreviewEvidence } from './oregon-daily-production-policy.mjs';
import { OREGON_INVENTORY_MAX_AGE_MS } from './or-daily-inventory.mjs';
import { isDelawareEcwidProductionOnSiteSignal } from './delaware-ecwid-production-policy.mjs';
import { createHash, randomUUID } from 'node:crypto';
import { requiresStateAlertSuppression } from './state-failure-isolation.mjs';
import { createReadStream, createWriteStream } from 'node:fs';
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { pipeline } from 'node:stream/promises';
import { createGunzip, createGzip } from 'node:zlib';
import { fingerprintName, normalizeBottleName, stableId } from './core/text.mjs';
import { BourbonBible } from './core/bible.mjs';
import { libraryIdentityKey } from './core/library-catalog.mjs';
import { precisionRank } from './location-precision.mjs';
import { CUSTOMER_ACTIVE_STATE_IDS } from './state-lifecycle.mjs';
import { getStateLifecycle, lifecycleAllowsInventoryAlert, lifecycleAllowsWatchAlert } from './state-lifecycle.mjs';
import { isCostcoSpiritsEligibleState } from './costco-eligibility.mjs';
import { buildStateQualityInputs, buildStateQualityScorecard, compareStateQuality, mergePartialRefreshStateQuality, scopeStateQualityForRefresh, rejectedStateQualityPartitions } from './state-quality-scorecard.mjs';
import { loadComparableStateQualityBaseline } from './state-quality-baseline.mjs';
import { buildStateDropPartitions, verifyStateDropPartitions } from './site-state-partitions.mjs';
import { isArizonaRetailerInventory, isArizonaRetailerSignalIdentity } from './arizona-retailer-policy.mjs';
import { isFloridaRetailerInventory, isFloridaRetailerSignalIdentity } from './florida-retailer-policy.mjs';
import { isGeorgiaRetailerInventory, isGeorgiaRetailerSignalIdentity } from './georgia-retailer-policy.mjs';
import { isIndianaRetailerInventory, isIndianaRetailerSignalIdentity, isIndianaSourceBottleIdentity } from './indiana-retailer-policy.mjs';
import { isMississippiRetailerInventory } from './mississippi-retailer-policy.mjs';
import { isTexasRetailerInventory } from './texas-retailer-policy.mjs';
import { isTexasShopifyPickupInventory } from './collectors/texas-shopify-pickup.mjs';
import { isMidwestCityHiveInventory } from './collectors/midwest-cityhive-expansion.mjs';
import { isMetroRetailerInventory, isMetroRetailerSignalIdentity, metroRetailerArea } from './metro-retailer-policy.mjs';
import { isTennesseeRetailerInventory, isTennesseeRetailerSignalIdentity } from './tennessee-retailer-policy.mjs';
import { isSouthCarolinaDunesInventory, isSouthCarolinaDunesSignal } from './south-carolina-dunes-policy.mjs';
import { hasSouthCarolinaPositiveInventoryEvidence, isSouthCarolinaAllAmericanInventory, isSouthCarolinaAllAmericanSignal, isSouthCarolinaCityHiveInventory, isSouthCarolinaDiscountLiquorInventory, isSouthCarolinaDiscountLiquorSignal, isSouthCarolinaLiquorLibraryInventory, isSouthCarolinaLiquorLibrarySignal, isSouthCarolinaSouthernSpiritsInventory, isSouthCarolinaSouthernSpiritsSignal } from './south-carolina-retailer-policy.mjs';
import { canPublishTennesseePartialEvidenceFallback, filterPublishableTennesseeInventory } from './tennessee-verification-policy.mjs';
import { registeredDemandMetroStores } from './demand-metro-registry.mjs';
import { demandMetroAreaLabel, demandMetroAreaMatchesFields } from './demand-metro-areas.mjs';
import { attachRunIdentity, verifyRunCoherence } from './site-run-coherence.mjs';
import { detectDropCollapseFallbacks, enforceCustomerDropByteBudget, mergeHistoricalBoardShipmentDrops, mergeHistoricalTimelineDrops, mergePartialRefreshDrops, mergePartialRefreshLocations, mergePartialRefreshStores, mergeScheduledFallbackEvents, selectFreshRunDrops } from './partial-refresh-contract.mjs';
import { buildNcBoardCoverageSummary } from './nc-coverage-summary.mjs';
import { buildNcSourceLedger, enrichNcSingleStoreShipmentSignals } from './nc-source-ledger.mjs';
import { authoritativeSignalTimestamp, enforceArchivedSourceAlertPolicy } from './event-freshness.mjs';
import { buildStateOperatingContract } from './state-operating-contract.mjs';

const OUT = process.env.BOURBON_SIGNAL_OUT_DIR
  ? path.resolve(process.env.BOURBON_SIGNAL_OUT_DIR)
  : path.resolve('out');
const SNAPSHOTS = path.join(OUT, 'history', 'snapshots');
const SITE_OUT = path.join(OUT, 'site');
const PREVIOUS_SITE_OUT = process.env.BOURBON_SIGNAL_PREVIOUS_SITE_DIR
  ? path.resolve(process.env.BOURBON_SIGNAL_PREVIOUS_SITE_DIR)
  : SITE_OUT;
const CONTRACT_VERSION = 'bourbon-signal-site-v0.1';
const HISTORY_DAYS = Number(process.env.BOURBON_SIGNAL_HISTORY_DAYS || 30);
const HISTORY_SNAPSHOT_LIMIT = Number(process.env.BOURBON_SIGNAL_HISTORY_SNAPSHOT_LIMIT || 40);
// JSON snapshots expand into objects and multiple indexes during projection.
// Bound the raw working set independently of the lossless archive window.
const HISTORY_WORKING_BYTES = 128 * 1024 * 1024;
const PA_STORE_INVENTORY_MAX_AGE_HOURS = Number(process.env.PA_STORE_INVENTORY_MAX_AGE_HOURS || 72);
const FAST_STORE_INVENTORY_MAX_AGE_HOURS = Number(process.env.FAST_STORE_INVENTORY_MAX_AGE_HOURS || 12);
// VA uses the official Virginia ABC storeNearby cache during launch because the
// live broad store scan is expensive and rate-limit sensitive. Ohio's OHLQ site
// can intermittently block browser collection behind Cloudflare; keep older OHLQ
// store-status rows visible in the feed with an explicit stale-source caveat,
// while alert export still uses CURRENT_INVENTORY_ALERT_MAX_AGE_HOURS below.
const VA_STORE_INVENTORY_MAX_AGE_HOURS = Number(process.env.VA_STORE_INVENTORY_MAX_AGE_HOURS || 72);
const OH_STORE_INVENTORY_FEED_MAX_AGE_HOURS = Number(process.env.OH_STORE_INVENTORY_FEED_MAX_AGE_HOURS || 336);
const CURRENT_INVENTORY_ALERT_MAX_AGE_HOURS = Number(process.env.CURRENT_INVENTORY_ALERT_MAX_AGE_HOURS || 2);
const NC_STRICT_SIGNAL_RE = /buffalo trace|blanton|eagle rare|weller|stagg|e\.?h\.?\s*taylor|colonel\s*taylor|old fitz|fitzgerald|willett|pappy|van winkle|blood oath|old carter|elmer t|rock hill|george t|william larue|thomas h|elijah craig\s+barrel proof|four roses\s+(limited|limited edition)|michter'?s\s+10|henry\s+mckenna\s+(?:10|single\s+barrel|bottled[ -]?in[ -]?bond|bib)/i;
const NC_STRICT_SIGNAL_EXCLUDE_RE = /cream|liqueur|cordial|cocktail|ready[ -]?to[ -]?drink|rtd|vodka|gin|rum|tequila|mezcal|cognac|brandy|wine|beer|seltzer/i;
const NC_GREENSBORO_STORE_SIGNAL_RE = /buffalo trace|blanton|eagle rare|weller|stagg|old fitz|fitzgerald|willett|pappy|van winkle|baker'?s?|e\.?h\.?\s*taylor|colonel\s+taylor|elijah craig[^\n]{0,40}barrel proof|michter'?s[^\n]{0,40}(bourbon|10\s*year)/i;
const NC_GREENSBORO_STORE_EXCLUDE_RE = /john\s+d\s+taylor|old\s+taylor|taylor\s+port|falernum|cream|white\s+dog|rye|elijah\s+craig\s+small\s+batch(?![^\n]{0,40}barrel\s+proof)|tequila|corazon|expresiones|reposado|a[ñn]ejo|vodka|gin|rum|liqueur|cordial|beer|wine|cocktail/i;
const SITE_ACTIVE_STATE_IDS = CUSTOMER_ACTIVE_STATE_IDS;
const CUSTOMER_DROP_TIERS = new Set(['unicorn', 'allocated', 'limited']);
const VIRGINIA_EXACT_PREMISES_PRODUCT_CODES = new Set(['016577', '022199', '018434']);

export function isActiveCustomerStateRow(row, activeStateIds = SITE_ACTIVE_STATE_IDS) {
  return activeStateIds.has(String(row?.state || row?.state_code || '').toUpperCase());
}

function normalizedDropText(value) {
  return String(value || '')
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[^a-z0-9]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function isKnownFalseRareMatch(drop) {
  const raw = normalizedDropText(drop.rawName || drop.bottleName || drop.canonicalName);
  if (/\bfour roses\b/.test(raw) && /\b(small batch|small batch select|single barrel)\b/.test(raw)) {
    const hasRareModifier = /\b(limited edition|limited release|le|barrel strength|cask strength|private selection|private barrel|single barrel select|oes[foqkv]|obs[foqkv])\b/.test(raw);
    if (!hasRareModifier) return true;
  }
  return false;
}

function isCustomerDropTier(drop) {
  return CUSTOMER_DROP_TIERS.has(String(drop.tier || '').toLowerCase()) && !isKnownFalseRareMatch(drop);
}

async function readJson(file, fallback = null) {
  try { return JSON.parse(await readFile(file, 'utf8')); } catch { return fallback; }
}

async function exists(file) {
  try { await stat(file); return true; } catch { return false; }
}

function snapshotTimeFromFilename(file) {
  const match = /^(\d{4}-\d{2}-\d{2})T(\d{2})-(\d{2})-(\d{2})-(\d{3})Z\.json(?:\.gz)?$/.exec(file);
  if (!match) return null;
  const iso = `${match[1]}T${match[2]}:${match[3]}:${match[4]}.${match[5]}Z`;
  const ts = Date.parse(iso);
  return Number.isFinite(ts) && new Date(ts).toISOString() === iso ? ts : null;
}

async function streamHash(stream) {
  const hash = createHash('sha256');
  for await (const chunk of stream) hash.update(chunk);
  return hash.digest('hex');
}

async function archiveMatchesSource(fullPath, archivedPath) {
  const [sourceHash, archiveHash] = await Promise.all([
    streamHash(createReadStream(fullPath)),
    streamHash(createReadStream(archivedPath).pipe(createGunzip())),
  ]);
  return sourceHash === archiveHash;
}

async function reconcileArchive(fullPath, archivedPath) {
  if (!(await exists(archivedPath))) return false;
  if (!(await exists(fullPath))) return true;
  if (!(await archiveMatchesSource(fullPath, archivedPath))) {
    throw new Error(`Snapshot archive does not match source: ${path.basename(fullPath)}`);
  }
  // A transient Windows lock may leave both valid copies. That is safe and the
  // next run retries; never fail the site export after a verified archive exists.
  await rm(fullPath, { force: true }).catch(() => {});
  return true;
}

async function archiveSnapshot(fullPath) {
  const archivedPath = `${fullPath}.gz`;
  const tempPath = `${archivedPath}.${process.pid}.${randomUUID()}.tmp`;
  try {
    if (await reconcileArchive(fullPath, archivedPath)) return;
    await pipeline(
      createReadStream(fullPath),
      createGzip({ level: 6 }),
      createWriteStream(tempPath, { flags: 'wx' }),
    );
    try {
      await rename(tempPath, archivedPath);
    } catch (error) {
      // Another export may have won the atomic publish race.
      if (!(await reconcileArchive(fullPath, archivedPath))) throw error;
      return;
    }
    await rm(fullPath, { force: true }).catch(() => {});
  } catch (error) {
    // A sibling can commit the archive and remove the source before our
    // checksum or compression stream opens it.
    if (error?.code === 'ENOENT' && error.path === fullPath && await exists(archivedPath)) return;
    throw error;
  } finally {
    await rm(tempPath, { force: true });
  }
}

export async function recentSnapshots(days = HISTORY_DAYS, options = {}) {
  const snapshotsPath = options.snapshotsPath || SNAPSHOTS;
  const now = Number.isFinite(options.now) ? options.now : Date.now();
  const limit = Number.isFinite(options.limit) ? options.limit : HISTORY_SNAPSHOT_LIMIT;
  const maxBytes = options.maxBytes ?? HISTORY_WORKING_BYTES;
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 0) throw new Error('Invalid history working-set budget');
  const cutoff = now - days * 24 * 60 * 60 * 1000;
  if (!(await exists(snapshotsPath))) return [];

  const directoryFiles = await readdir(snapshotsPath);
  const files = directoryFiles.filter((f) => f.endsWith('.json')).sort().reverse();
  const snapshots = [];
  let loadedBytes = 0;
  for (const file of files) {
    const fullPath = path.join(snapshotsPath, file);
    let size;
    try { ({ size } = await stat(fullPath)); } catch (error) {
      if (error?.code === 'ENOENT') continue;
      throw error;
    }
    const overBudget = (limit > 0 && snapshots.length >= limit) || loadedBytes + size > maxBytes;
    const filenameTime = snapshotTimeFromFilename(file);
    if (size > maxBytes || (overBudget && filenameTime !== null && filenameTime >= cutoff)) {
      // Canonical names carry the timestamp. Archive overflow directly so we
      // never parse a large file simply to decide to exclude it from this run.
      await archiveSnapshot(fullPath);
      continue;
    }
    let data;
    try {
      data = JSON.parse(await readFile(fullPath, 'utf8'));
    } catch (error) {
      if (error?.code === 'ENOENT') continue;
      if (!(error instanceof SyntaxError)) throw error;
    }
    const ts = new Date(data?.generatedAt || '').getTime();
    if (!Number.isFinite(ts) || ts < cutoff) {
      // Scan the complete directory before applying the read cap so the persisted
      // twice-hourly cache remains bounded to the same history window as the site.
      await rm(fullPath, { force: true });
      continue;
    }
    if (!overBudget) {
      snapshots.push(data);
      loadedBytes += size;
    } else {
      // Only the newest keep set is consumed on every export. Preserve the rest of
      // the configured history window losslessly, but not at full JSON size.
      await archiveSnapshot(fullPath);
    }
  }
  for (const file of directoryFiles.filter((f) => f.endsWith('.json.gz'))) {
    const ts = snapshotTimeFromFilename(file);
    if (ts !== null && ts < cutoff) await rm(path.join(snapshotsPath, file), { force: true });
  }
  return snapshots;
}

function uniqueHistoricalSignals(snapshots, currentSignals) {
  const byKey = new Map();
  for (const snapshot of snapshots) {
    for (const signal of snapshot.signals || []) {
      const key = [signal.key || signal.id || signal.sourceSignalId, signal.observedAt || snapshot.generatedAt, signal.quantity || 0, signal.availabilityStatus || '', signal.price || 0].join('|');
      byKey.set(key, signal);
    }
  }
  for (const signal of currentSignals || []) {
    const key = [signal.key || signal.id || signal.sourceSignalId, signal.observedAt || '', signal.quantity || 0, signal.availabilityStatus || '', signal.price || 0].join('|');
    byKey.set(key, signal);
  }
  return [...byKey.values()];
}

function uniqueBy(items, keyFn) {
  const map = new Map();
  for (const item of items) {
    const key = keyFn(item);
    if (!key || map.has(key)) continue;
    map.set(key, item);
  }
  return [...map.values()];
}

function bottleKey(signal) {
  return signal.bottleId || stableId([signal.canonicalName || signal.rawName || 'unknown']);
}

export function bibleLookup(records = []) {
  const byId = new Map();
  const byName = new Map();
  const byExactName = new Map();
  const ambiguousExactNames = new Set();
  const addName = (name, record) => {
    const normalizedKey = normalizeBottleName(name).toLowerCase().replace(/\s+/g, ' ').trim();
    if (normalizedKey && !ambiguousExactNames.has(normalizedKey)) {
      const existing = byExactName.get(normalizedKey);
      if (existing && existing.id !== record.id) {
        byExactName.delete(normalizedKey);
        ambiguousExactNames.add(normalizedKey);
      } else {
        byExactName.set(normalizedKey, record);
      }
    }
    const directKey = String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
    if (record.strictLibraryIdentity) return;
    const fingerprintKey = fingerprintName(name);
    for (const key of [directKey, fingerprintKey, normalizedKey]) {
      if (key) byName.set(key, record);
    }
  };
  for (const record of records) {
    if (record.id) byId.set(record.id, record);
    if (record.normalizedKey && !record.strictLibraryIdentity) byName.set(record.normalizedKey, record);
    for (const name of [record.canonical, ...(record.aliases || [])]) addName(name, record);
  }
  return { byId, byName, byExactName, identityMatcher: new BourbonBible(records) };
}

function findBibleRecord(signal, bible) {
  if (ncRejectedMatchStatus(signal) || unsafeNcStoreIdentity(signal)) return null;
  const type = String(signal.eventType || signal.type || '');
  const isIowaUnmatchedDeliveryLead = signal.state === 'IA'
    && /^(store_delivery_snapshot|store_allocation_snapshot)$/i.test(type)
    && !signal.bottleId
    && !signal.canonicalBottleId;
  const isAggregateSourceNamedLead = ['MD-MONTGOMERY', 'UT'].includes(signal.state)
    && /^(county_inventory_aggregate|board_inventory_aggregate|county_product_search_match|county_product_row|county_allocated_product_row|catalog_row)$/i.test(type)
    && (!signal.bottleId || String(signal.raw?.sourceMatchStatus || '').startsWith('source_name_kept:'))
    && !signal.canonicalBottleId;
  if ((['ID', 'IA', 'MD-MONTGOMERY', 'OH', 'UT'].includes(signal.state) && String(signal.raw?.sourceMatchStatus || signal.sourceMatchStatus || '').startsWith('source_name_kept:')) || isIowaUnmatchedDeliveryLead || isAggregateSourceNamedLead) return null;

  const exactRawName = normalizeBottleName(String(signal.rawName || '')).toLowerCase().replace(/\s+/g, ' ').trim();
  const libraryKey = libraryIdentityKey(signal.rawName || '');
  if (bible.identityMatcher?.byLibraryCanonical.has(libraryKey)) return bible.identityMatcher.byLibraryCanonical.get(libraryKey);
  const exactRawRecord = exactRawName ? bible.byExactName?.get(exactRawName) : null;
  if (exactRawRecord) return exactRawRecord;

  const id = signal.bottleId || signal.canonicalBottleId;
  if (id && bible.byId.has(id)) return bible.byId.get(id);
  for (const name of [signal.canonicalName, signal.rawName]) {
    const keys = [
      String(name || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim(),
      fingerprintName(name),
      normalizeBottleName(name).toLowerCase()
    ];
    for (const key of keys) if (key && bible.byName.has(key)) return bible.byName.get(key);
  }
  return null;
}

function exportedTier(signal, bibleRecord) {
  const phoenixTier=phoenixExpansionLibraryTier(signal,bibleRecord);
  if(phoenixTier)return phoenixTier;
  const signalTier = signal.tier && signal.tier !== 'unknown' ? signal.tier : null;
  return signalTier || bibleRecord?.tier || null;
}

function tierWeight(tier) {
  return tier === 'unicorn' ? 4 : tier === 'allocated' ? 3 : tier === 'limited' ? 2 : tier === 'core' ? 1 : 0;
}

function safeString(value, max = 500) {
  return value == null ? null : String(value).replace(/\s+/g, ' ').trim().slice(0, max);
}

function isTennesseeCityHiveInventory(signal) {
  return signal.state === 'TN'
    && /^cityhive_store_inventory_result/i.test(String(signal.eventType || signal.type || ''))
    && /CityHive/i.test(String(signal.sourceLabel || signal.source || ''))
    && signal.locationPrecision === 'store_level'
    && isTennesseeRetailerInventory(signal)
    && Boolean(signal.storeId)
    && Boolean(signal.storeAddress);
}

function isSouthCarolinaAllowedRetailerSource(signal) {
  return /CityHive|Green's Beverage|Wine & Bourbon Barn|Da Brown Bag|Clover|Dunes Liquor|Southern Spirits|All American Liquor|Taste Liquors/i.test(String(signal.sourceLabel || signal.source || ''));
}

function isSouthCarolinaRetailerInventory(signal) {
  if (isTasteSignal(signal)) return isTasteInventory(signal);
  if (isSouthCarolinaDunesSignal(signal)) return isSouthCarolinaDunesInventory(signal);
  if (isSouthCarolinaLiquorLibrarySignal(signal)) return isSouthCarolinaLiquorLibraryInventory(signal);
  if (isSouthCarolinaDiscountLiquorSignal(signal)) return isSouthCarolinaDiscountLiquorInventory(signal);
  return signal.state === 'SC'
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(String(signal.eventType || signal.type || ''))
    && isSouthCarolinaAllowedRetailerSource(signal)
    && signal.locationPrecision === 'store_level'
    && hasSouthCarolinaPositiveInventoryEvidence(signal)
    && Boolean(signal.storeId)
    && /,\s*SC\s+\d{5}/i.test(String(signal.storeAddress || ''));
}


function isCostcoWarehouseInventorySignal(signal) {
  return isCostcoSpiritsEligibleState(signal.state)
    && /^costco_warehouse_inventory_result$/i.test(String(signal.eventType || signal.type || ''));
}

function isWestVirginiaOfficialBarrelSelectionSignal(signal) {
  return signal.state === 'WV'
    && String(signal.eventType || signal.type || '').toLowerCase() === 'barrel_pick_signal'
    && signal.sourceRuntimeId === 'wv:configured:wv-abca-barrel-selections'
    && signal.availabilityStatus === 'official_retailer_ordering_intelligence'
    && signal.sourceAvailabilityVerified === false
    && signal.canAlertAsInventory === false
    && signal.canAlertAsWatch === false;
}

function isWestVirginiaRecentPurchaseSignal(signal) {
  return signal.state === 'WV'
    && String(signal.eventType || signal.type || '').toLowerCase() === 'wv_abca_retailer_recent_purchase_window'
    && signal.sourceRuntimeId === 'wv:configured:wv-abca-recent-purchases'
    && signal.locationPrecision === 'store_level'
    && Boolean(signal.storeId)
    && Boolean(signal.storeName)
    && Boolean(signal.storeAddress)
    && signal.premisesVerified === true
    && signal.availabilityStatus === 'recent_purchase_window'
    && signal.sourceAvailabilityVerified === false
    && signal.quantityIsExact === false
    && signal.canAlertAsInventory === false
    && signal.canAlertAsWatch === false;
}

function virginiaPremisesProofState(signal) {
  const topLevelCode = String(signal.productCode || '');
  const rawCode = String(signal.raw?.product?.code || '');
  const codeConflict = Boolean(topLevelCode && rawCode && topLevelCode !== rawCode);
  const productCode = topLevelCode || rawCode;
  const proofRequired = signal.state === 'VA'
    && (VIRGINIA_EXACT_PREMISES_PRODUCT_CODES.has(topLevelCode) || VIRGINIA_EXACT_PREMISES_PRODUCT_CODES.has(rawCode));
  const topLevelTargetIds = Array.isArray(signal.targetStoreIds) ? signal.targetStoreIds.map(String) : [];
  const rawTargetIds = Array.isArray(signal.raw?.product?.targetStoreIds) ? signal.raw.product.targetStoreIds.map(String) : [];
  const targetStoreIds = new Set(topLevelTargetIds.length ? topLevelTargetIds : rawTargetIds);
  const targetIdentityConflict = topLevelTargetIds.length > 0 && rawTargetIds.length > 0
    && (topLevelTargetIds.length !== rawTargetIds.length || topLevelTargetIds.some((storeId) => !rawTargetIds.includes(storeId)));
  const quantity = Number(signal.quantity);
  const proofAllowed = !proofRequired || (
    !codeConflict
    && !targetIdentityConflict
    && VIRGINIA_EXACT_PREMISES_PRODUCT_CODES.has(productCode)
    && Number.isSafeInteger(quantity)
    && quantity >= 0
    && signal.sourceAvailabilityVerified === true
    && signal.premisesVerified === true
    && Number(signal.sourcePremisesProofVersion || signal.raw?.sourcePremisesProofVersion) === 1
    && Number(signal.virginiaCacheSchemaVersion || signal.raw?.virginiaCacheSchemaVersion) === 3
    && targetStoreIds.size === 4
    && ['40', '61', '82', '362'].every((storeId) => targetStoreIds.has(storeId))
    && targetStoreIds.has(String(signal.storeId || ''))
    && String(signal.sourceUrl || '') === `https://www.abc.virginia.gov/stores/${signal.storeId}`
    && signal.stale !== true
    && signal.sourceStale !== true
  );
  return { productCode, codeConflict, proofRequired, proofAllowed };
}

const isReviewedResearchGrocery = row => ['WA', 'NM'].includes(row?.state) && isGroceryExpansionInventory(row)
  && row.raw?.shadowOnly !== true && row.sourceProductBinding?.shadowOnly !== true
  && row.quarantined !== true && row.raw?.sourceRuntimeNonAlertable !== true && row.raw?.staleFallback !== true;

const genericShopifyPickupRow = row => !isTexasShopifyPickupInventory(row) && [row?.sourceCollectorVersion, row?.raw?.collectorVersion]
  .some(version => typeof version === 'string' && version.startsWith('shopify-variant-pickup-'));

export function publicSignal(signal, bible, freshness = null, { shopifyPolicy } = {}) {
  const isShopifyPickup = genericShopifyPickupRow(signal) || shopifyPolicy?.owns(signal) === true;
  const shopifyPickupProof = isShopifyPickup ? shopifyPolicy?.evaluate(signal) : null;
  const shopifyPickupAllowed = shopifyPickupProof?.eligible === true;
  const bibleRecord = findBibleRecord(signal, bible);
  const isNcBoardShipment = signal.state === 'NC'
    && String(signal.eventType || signal.type || '').toLowerCase() === 'nc_board_shipment_snapshot';
  const preferRetailerName = !(signal.state==='IL'&&(isMidwestCityHiveInventory(signal)||isGroceryExpansionInventory(signal)))
    && !isPhoenixCityHiveExpansionProof(signal)
    && ['IN', 'IL', 'TN', 'SC', 'AZ', 'GA', 'NY', 'CO'].includes(signal.state) && /^(cityhive_store_inventory|retailer_store_inventory)/i.test(String(signal.eventType || ''));
  const isCostcoWarehouseInventory = isCostcoWarehouseInventorySignal(signal);
  const isKyOfficialDistillery = isKentuckyOfficialDistillerySignal(signal);
  const isWvOfficialBarrelSelection = isWestVirginiaOfficialBarrelSelectionSignal(signal);
  const isWvRecentPurchase = isWestVirginiaRecentPurchaseSignal(signal);
  const preferOfficialSourceName = (!isShopifyPickup && preferRetailerName) || isKentuckyOfficialDistilleryReleaseWatchSignal(signal) || (signal.state === 'NC' && /High Point ABC public Power BI/i.test(String(signal.sourceLabel || signal.source || '')));
  const canonicalName = preferOfficialSourceName ? (signal.rawName || signal.canonicalName || bibleRecord?.canonical || null) : (bibleRecord?.canonical || signal.canonicalName || signal.rawName || null);
  const canonicalId = preferOfficialSourceName ? stableId([signal.state, signal.sourceLabel || signal.sourceUrl, signal.rawName || signal.canonicalName || 'unknown']) : (bibleRecord?.id || bottleKey(signal));
  const isTnCityHiveInventory = isTennesseeCityHiveInventory(signal);
  const isTnRetailerInventory = isTennesseeRetailerInventory(signal);
  const isScRetailerInventory = isSouthCarolinaRetailerInventory(signal);
  const isScSouthernBinaryInventory = isSouthCarolinaSouthernSpiritsInventory(signal) || isTasteInventory(signal);
  const isAzRetailerInventory = isArizonaRetailerInventory(signal);
  const isFlRetailerInventory = isFloridaRetailerInventory(signal);
  const isGaRetailerInventory = isGeorgiaRetailerInventory(signal);
  const isInRetailerInventory = signal.canAlertAsInventory === true && isIndianaRetailerInventory(signal);
  const isMsSparseOnSiteInventory = isMississippiSparseOnSiteInventory(signal);
  const isWyomingOnSiteInventory = isWyomingGroceryProductionInventory(signal);
  const isGroceryOnSiteInventory = isReviewedResearchGrocery(signal) || isLouisianaAlaskaGroceryOnSiteSignal(signal) || isWyomingOnSiteInventory;
  const isNorthDakotaOnSiteInventory = isNorthDakotaProductionOnSiteInventory(signal);
  const isSouthDakotaOnSiteInventory = isSouthDakotaProductionOnSiteSignal(signal);
  const isCentralOnSiteInventory=isCentralCityHiveProductionOnSiteSignal(signal)||isNjMiProductionOnSiteSignal(signal);
  const isDelawareEcwidOnSiteInventory = isDelawareEcwidProductionOnSiteSignal(signal);
  const isOregonOnSiteInventory = isOregonDailyProductionEvidence(signal);
  const nonAlertingOnSiteInventory = isMsSparseOnSiteInventory || isCentralOnSiteInventory || isGroceryOnSiteInventory
    || isNorthDakotaOnSiteInventory || isDelawareEcwidOnSiteInventory || isSouthDakotaOnSiteInventory || isOregonOnSiteInventory;
  const isMetroInventory = isMetroRetailerInventory(signal);
  const isInRetailerEvent = signal.state === 'IN'
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(String(signal.eventType || signal.type || ''));
  const isGaRetailerEvent = signal.state === 'GA'
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(String(signal.eventType || signal.type || ''));
  const isTnRetailerEvent = signal.state === 'TN'
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(String(signal.eventType || signal.type || ''));
  const isScRetailerEvent = signal.state === 'SC'
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(String(signal.eventType || signal.type || ''));
  const isMetroRetailerEvent = ['NY', 'CO'].includes(signal.state)
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(String(signal.eventType || signal.type || ''));
  const inventorySemantics = isSouthDakotaOnSiteInventory
    ? 'The retailer confirms positive online pickup availability at this exact store; this is not an exact shelf count.'
    : isNorthDakotaOnSiteInventory || isWyomingOnSiteInventory || isDelawareEcwidOnSiteInventory || isOregonOnSiteInventory ? signal.inventorySemantics
    : isGroceryOnSiteInventory ? signal.sourceProductBinding.inventorySemantics : isNcBoardShipment
    ? (signal.inventorySemantics || 'Official NC ABC board-level shipment units; this is a shipment to the local board, not exact store shelf inventory or current availability.')
    : isCostcoWarehouseInventory
    ? 'Costco warehouse/app availability is retailer-published availability, not a reservation or guaranteed shelf hold. Treat as a fast-moving warehouse signal and verify before driving.'
    : isTnRetailerInventory
      ? signal.inventorySemantics
      : isScRetailerInventory
        ? 'South Carolina is a private retail market. Whitelisted public retailer sources can expose store-level bottle availability; alert as retailer-published availability with a verify-before-driving caveat.'
        : isAzRetailerInventory
          ? 'Arizona is a private retail market. Whitelisted public retailer CityHive sources expose store-level bottle availability, price, and sometimes exact quantity; alert as retailer-published availability with a verify-before-driving caveat.'
          : isFlRetailerInventory
            ? 'Florida is a private retail market. Whitelisted retailer storefront and store-fulfillment sources expose store-level bottle availability; alert as retailer-published availability with a verify-before-driving caveat.'
            : isGaRetailerInventory
              ? signal.inventorySemantics
            : isMetroInventory
              ? (signal.quantityIsExact === true
                ? 'exact_retailer_reported_quantity'
                : 'binary_retailer_orderable_no_exact_count')
            : isMsSparseOnSiteInventory
              ? signal.inventorySemantics
            : isInRetailerInventory
              ? 'Indiana is a private retail market. Identity-bound first-party retailer inventory and verified store-orderability rows may alert with a verify-before-driving caveat; binary availability is not an exact shelf count.'
              : signal.inventorySemantics;
  const staleFallback = signal.stale === true || signal.sourceStale === true || signal.raw?.staleFallback === true;
  const exactScRetailerIdentityAllowed = (!isTasteSignal(signal) || isTasteInventory(signal)) && (!isSouthCarolinaSouthernSpiritsSignal(signal) || isSouthCarolinaSouthernSpiritsInventory(signal))
    && (!isSouthCarolinaDunesSignal(signal) || isSouthCarolinaDunesInventory(signal))
    && (!isSouthCarolinaAllAmericanSignal(signal) || isSouthCarolinaAllAmericanInventory(signal))
    && (!isSouthCarolinaLiquorLibrarySignal(signal) || isSouthCarolinaLiquorLibraryInventory(signal))
    && (!isSouthCarolinaDiscountLiquorSignal(signal) || isSouthCarolinaDiscountLiquorInventory(signal));
  const virginiaProof = virginiaPremisesProofState(signal);
  const isVirginiaExactPremisesProduct = virginiaProof.proofRequired;
  const virginiaProofAllowed = virginiaProof.proofAllowed;
  const parsedPublicQuantity = Number(signal.quantity ?? signal.storeQty ?? 0);
  const publicQuantity = isMassachusettsResearchInventory(signal) ? null
    : Number.isSafeInteger(parsedPublicQuantity) && parsedPublicQuantity >= 0 ? parsedPublicQuantity : 0;
  const policyCanAlertAsInventory = virginiaProofAllowed && exactScRetailerIdentityAllowed && !staleFallback && (isShopifyPickup ? shopifyPickupAllowed : isCostcoWarehouseInventory
    ? Boolean(signal.canAlertAsInventory) && (Number(signal.quantity || signal.storeQty || 0) > 0 || (signal.sourceAvailabilityVerified === true && signal.availabilityStatus === 'in_stock'))
    : signal.state === 'AZ'
      ? isAzRetailerInventory
      : signal.state === 'FL'
        ? isFlRetailerInventory
        : signal.state === 'GA'
          ? (isGaRetailerEvent ? Boolean(signal.canAlertAsInventory) && isGaRetailerInventory : Boolean(signal.canAlertAsInventory))
        : ['NY', 'CO'].includes(signal.state)
          ? (isMetroRetailerEvent ? Boolean(signal.canAlertAsInventory) && isMetroInventory : Boolean(signal.canAlertAsInventory))
        : signal.state === 'IN'
          ? (isInRetailerEvent ? isInRetailerInventory : Boolean(signal.canAlertAsInventory))
          : signal.state === 'TN'
            ? (isTnRetailerEvent ? Boolean(signal.canAlertAsInventory) && isTnRetailerInventory : Boolean(signal.canAlertAsInventory))
            : signal.state === 'SC'
              ? (isScRetailerEvent ? Boolean(signal.canAlertAsInventory) && isScRetailerInventory : Boolean(signal.canAlertAsInventory))
              : Boolean(signal.canAlertAsInventory));
  const policyCanAlertAsWatch = !isShopifyPickup && virginiaProofAllowed && exactScRetailerIdentityAllowed && !staleFallback && (isCostcoWarehouseInventory
    ? Boolean(signal.canAlertAsWatch)
    : signal.state === 'AZ'
      ? Boolean(signal.canAlertAsWatch) && isArizonaRetailerSignalIdentity(signal)
      : signal.state === 'FL'
        ? Boolean(signal.canAlertAsWatch) && isFloridaRetailerSignalIdentity(signal)
        : signal.state === 'GA'
          ? Boolean(signal.canAlertAsWatch) && (!isGaRetailerEvent || (isGeorgiaRetailerSignalIdentity(signal) && isGeorgiaRetailerInventory(signal)))
        : ['NY', 'CO'].includes(signal.state)
          ? Boolean(signal.canAlertAsWatch) && (!isMetroRetailerEvent || (isMetroRetailerSignalIdentity(signal) && isMetroInventory))
        : signal.state === 'IN'
          ? Boolean(signal.canAlertAsWatch) && (!isInRetailerEvent || isIndianaRetailerSignalIdentity(signal))
          : signal.state === 'TN'
            ? Boolean(signal.canAlertAsWatch) && (!isTnRetailerEvent || isTnRetailerInventory)
            : signal.state === 'SC'
              ? Boolean(signal.canAlertAsWatch) && (!isScRetailerEvent || isScRetailerInventory)
              : Boolean(signal.canAlertAsWatch));
  const canAlertAsInventory = !isGroceryOnSiteInventory && !isDelawareEcwidOnSiteInventory && bibleRecord?.libraryAlertEligible !== false && lifecycleAllowsInventoryAlert(signal.state) && policyCanAlertAsInventory;
  const canAlertAsWatch = !isGroceryOnSiteInventory && !isDelawareEcwidOnSiteInventory && bibleRecord?.libraryAlertEligible !== false && lifecycleAllowsWatchAlert(signal.state) && policyCanAlertAsWatch;
  const dataLane = isKyOfficialDistillery
    ? 'distillery_release_watch'
    : nonAlertingOnSiteInventory
      ? 'onsite_inventory'
    : canAlertAsInventory && signal.locationPrecision === 'store_level'
      ? 'actionable_inventory'
      : canAlertAsWatch
        ? 'actionable_watch'
        : 'informational';
  const eventAt = freshness?.eventAt || null;
  const firstSeenAt = freshness?.firstSeenAt || signal.observedAt || null;
  const lastConfirmedAt = freshness?.lastConfirmedAt || signal.observedAt || null;
  const displayAt = freshness?.listingChangedAt || eventAt || firstSeenAt || lastConfirmedAt;
  const timestampBasis = eventAt ? 'source_event_at' : firstSeenAt ? 'first_seen_at' : 'last_confirmed_at';
  return {
    id: signal.key || signal.sourceSignalId || signal.id,
    state: signal.state,
    stateCode: signal.stateCode || signal.state,
    bottleId: canonicalId,
    canonicalBottleId: canonicalId,
    canonicalId,
    canonicalKey: preferOfficialSourceName ? null : (bibleRecord?.normalizedKey || null),
    bottleName: canonicalName,
    canonicalName,
    rawName: signal.rawName || null,
    aliases: preferOfficialSourceName ? [] : (bibleRecord?.aliases || []),
    tier: shopifyPickupAllowed ? shopifyPickupProof.marketTier : exportedTier(signal, bibleRecord),
    producer: preferOfficialSourceName ? null : (signal.producer || bibleRecord?.producer || null),
    type: signal.eventType,
    signalCategory: signal.signalCategory || null,
    signalLabel: signal.signalLabel || null,
    source: signal.sourceLabel,
    sourceLabel: signal.sourceLabel,
    sourceUrl: signal.sourceUrl,
    sourceChain: signal.sourceChain || signal.raw?.chain || null,
    sourceRuntimeId: signal.sourceRuntimeId || signal.raw?.sourceRuntimeId || null,
    ...(isShopifyPickup ? { sourceCollectorVersion: signal.raw?.collectorVersion || signal.sourceCollectorVersion, sourcePolicySnapshotId: signal.sourcePolicySnapshotId || null } : {}),
    leafSourceRuntimeId: signal.leafSourceRuntimeId || signal.raw?.leafSourceRuntimeId || null,
    merchantId: signal.merchantId || signal.raw?.merchantId || signal.raw?.option?.merchant_id || null,
    productId: signal.productId || signal.raw?.product?.id || signal.raw?.option?.product_id || null,
    sourceProductBinding: signal.sourceProductBinding || signal.raw?.productBinding || null,
    productHandle: signal.productHandle || signal.raw?.product?.handle || null,
    productCode: virginiaProof.codeConflict ? null : (signal.productCode || signal.raw?.product?.code || null),
    ncCode: signal.ncCode || signal.raw?.ncCode || signal.raw?.NCCODE || null,
    sku: signal.sku || signal.raw?.sku || null,
    sourceProductProofId: signal.sourceProductProofId || null,
    sourceProductProofSku: signal.sourceProductProofSku || null,
    sourceProductInStock: signal.sourceProductInStock ?? signal.raw?.product?.is_in_stock ?? null,
    sourceProductBackordered: signal.sourceProductBackordered ?? signal.raw?.product?.is_on_backorder ?? null,
    productLimitedCaveat: typeof signal.productLimitedCaveat === 'boolean' ? signal.productLimitedCaveat : null,
    optionId: signal.optionId || signal.raw?.optionId || signal.raw?.option?.option_id || null,
    variantId: signal.variantId || signal.raw?.variant?.id || signal.raw?.option?.option_id || null,
    variantAvailable: typeof signal.variantAvailable === 'boolean'
      ? signal.variantAvailable
      : typeof signal.raw?.variant?.available === 'boolean'
        ? signal.raw.variant.available
        : null,
    sourceIdentity: signal.raw?.source || null,
    observedAt: signal.observedAt,
    releaseDate: signal.releaseDate || signal.eventDate || null,
    eventDate: signal.eventDate || signal.releaseDate || null,
    eventAt,
    firstSeenAt,
    lastConfirmedAt,
    availabilityEpisodeId: freshness?.availabilityEpisodeId || null,
    availabilityBottleId: availabilityBottleIdentity(signal),
    availabilityEpisodeStartedAt: freshness?.availabilityEpisodeStartedAt || null,
    availabilityEpisodeKind: freshness?.availabilityEpisodeKind || null,
    listingChangedAt: freshness?.listingChangedAt || null,
    listingChange: freshness?.listingChange || null,
    displayAt,
    timestampBasis,
    locationPrecision: signal.locationPrecision,
    locationName: signal.locationName,
    storeName: signal.storeName,
    storeId: signal.storeId,
    permitNumber: signal.permitNumber || signal.raw?.permitNumber || null,
    storeAddress: signal.storeAddress,
    storeUrl: signal.storeUrl || null,
    storePhone: signal.storePhone || null,
    storeHours: signal.storeHours || null,
    shoppingCenter: signal.shoppingCenter || null,
    city: signal.city,
    area: signal.area || (isMetroInventory ? metroRetailerArea(signal) : null) || (demandMetroAreaMatchesFields(signal.state, [signal.city, signal.storeAddress, signal.locationName], [demandMetroAreaLabel(signal.state)])
      ? demandMetroAreaLabel(signal.state)
      : null),
    county: signal.county,
    regionId: signal.regionId || null,
    zip: signal.zip,
    lat: signal.lat,
    lng: signal.lng,
    quantity: publicQuantity,
    storeQty: publicQuantity,
    boardShipmentQuantity: isNcBoardShipment
      ? (Number(signal.boardShipmentQuantity ?? signal.quantity ?? 0) || 0)
      : (signal.boardShipmentQuantity ?? null),
    shipmentStoreEquivalent: signal.shipmentStoreEquivalent === true,
    quantityIsExact: typeof signal.quantityIsExact === 'boolean' ? signal.quantityIsExact : null,
    quantitySemantics: isNcBoardShipment
      ? (signal.quantitySemantics || signal.raw?.quantitySemantics || 'board_shipment_units_not_store_inventory')
      : (signal.quantitySemantics || signal.raw?.quantitySemantics || null),
    reportedQuantity: isVirginiaExactPremisesProduct
      ? (Number.isSafeInteger(Number(signal.reportedQuantity)) && Number(signal.reportedQuantity) >= 0 ? Number(signal.reportedQuantity) : null)
      : ['FL', 'GA', 'TN', 'NY', 'CO', 'VA'].includes(signal.state) && Number.isFinite(Number(signal.reportedQuantity ?? (isMetroInventory && signal.quantityIsExact === true ? signal.storeQty : null)))
        ? Number(signal.reportedQuantity ?? signal.storeQty)
        : null,
    availabilityStatus: isVirginiaExactPremisesProduct && !virginiaProofAllowed
      ? 'unavailable'
      : isMsSparseOnSiteInventory ? (signal.availabilityStatus || 'orderable') : signal.availabilityStatus,
    availabilityLabel: isVirginiaExactPremisesProduct && !virginiaProofAllowed ? 'Verification required' : signal.availabilityLabel,
    sourceAvailabilityVerified: virginiaProofAllowed && signal.sourceAvailabilityVerified === true,
    fulfillmentPolicyVerified: signal.fulfillmentPolicyVerified === true || signal.raw?.fulfillmentPolicyVerified === true,
    pickupOfferVerified: isSouthDakotaOnSiteInventory || signal.pickupOfferVerified === true || signal.raw?.pickupOfferVerified === true,
    deliveryOfferVerified: signal.deliveryOfferVerified === true || signal.raw?.deliveryOfferVerified === true,
    orderabilityOfferVerified: signal.orderabilityOfferVerified === true || signal.raw?.orderabilityOfferVerified === true,
    premisesVerified: virginiaProofAllowed && (isSouthDakotaOnSiteInventory || signal.premisesVerified === true || signal.raw?.premisesVerified === true),
    sourcePremisesProofVersion: virginiaProofAllowed
      ? Number(signal.sourcePremisesProofVersion || signal.raw?.sourcePremisesProofVersion || 0) || null
      : null,
    virginiaCacheSchemaVersion: virginiaProofAllowed
      ? Number(signal.virginiaCacheSchemaVersion || signal.raw?.virginiaCacheSchemaVersion || 0) || null
      : null,
    targetStoreIds: Array.isArray(signal.targetStoreIds || signal.raw?.product?.targetStoreIds)
      ? [...new Set((signal.targetStoreIds || signal.raw.product.targetStoreIds).map(String))]
      : null,
    integratedCartVerified: signal.integratedCartVerified === true || signal.raw?.integratedCartVerified === true,
    controlStoreId: signal.controlStoreId || signal.raw?.controlStoreId || null,
    optionValueId: signal.optionValueId || signal.raw?.optionValueId || null,
    childSku: safeString(signal.childSku || signal.raw?.childSku, 120),
    storeNumber: safeString(signal.storeNumber || signal.raw?.storeNumber, 20),
    orderFormVerified: signal.orderFormVerified === true || signal.raw?.orderFormVerified === true,
    runtimeStoreId: signal.runtimeStoreId || signal.raw?.runtimeStoreId || null,
    fulfillmentGuaranteed: signal.fulfillmentGuaranteed === true || signal.raw?.fulfillmentGuaranteed === true,
    warehouseQty: signal.warehouseQty || 0,
    price: signal.price || 0,
    confidence: Math.min(signal.confidence || 0, canAlertAsInventory && signal.locationPrecision === 'store_level' ? 0.86 : (signal.confidence || 0)),
    policyMode: nonAlertingOnSiteInventory ? 'onsite_retailer_store_inventory_caveat' : isCostcoWarehouseInventory ? 'alert_costco_warehouse_inventory_caveat' : isTnRetailerInventory || isScRetailerInventory || isAzRetailerInventory || isFlRetailerInventory || isGaRetailerInventory || isInRetailerInventory || isMetroInventory ? 'alert_retailer_store_inventory_caveat' : signal.policyMode,
    canAlertAsInventory,
    canAlertAsWatch,
    alertable: staleFallback || nonAlertingOnSiteInventory ? false : undefined,
    eligibleForOnSite: isNcBoardShipment || nonAlertingOnSiteInventory || isWvOfficialBarrelSelection || isWvRecentPurchase || canAlertAsInventory || canAlertAsWatch,
    eligibleForDropFeed: isNcBoardShipment || nonAlertingOnSiteInventory || isWvOfficialBarrelSelection || isWvRecentPurchase ? true : undefined,
    eligibleForWatch: isNcBoardShipment || nonAlertingOnSiteInventory || isWvOfficialBarrelSelection || isWvRecentPurchase ? false : undefined,
    eligibleForDelivery: isNcBoardShipment || nonAlertingOnSiteInventory || isWvOfficialBarrelSelection || isWvRecentPurchase ? false : (canAlertAsInventory || canAlertAsWatch),
    deliveryEligible: isNorthDakotaOnSiteInventory || isSouthDakotaOnSiteInventory || isOregonOnSiteInventory ? false : signal.deliveryEligible,
    eligibleForEmail: isNcBoardShipment || nonAlertingOnSiteInventory || isWvOfficialBarrelSelection || isWvRecentPurchase || isScSouthernBinaryInventory ? false : undefined,
    eligibleForSms: isNcBoardShipment || nonAlertingOnSiteInventory || isWvOfficialBarrelSelection || isWvRecentPurchase || isScSouthernBinaryInventory ? false : undefined,
    raw: staleFallback ? {
      lastKnownAvailabilityStatus: signal.raw?.lastKnownAvailabilityStatus || null,
      lastKnownAvailabilityLabel: signal.raw?.lastKnownAvailabilityLabel || null,
      lastKnownSourceAvailabilityVerified: signal.raw?.lastKnownSourceAvailabilityVerified === true,
      sourceAvailabilityVerified: false,
      sourceRuntimeNonAlertable: true,
      staleFallback: true,
      staleNonAlertable: true,
    } : isSouthDakotaOnSiteInventory ? { productionOnSiteOnly: true }
      : isMsSparseOnSiteInventory ? {
      chain: signal.raw?.chain || signal.sourceChain || null,
      sourceRuntimeId: signal.raw?.sourceRuntimeId || signal.sourceRuntimeId || null,
      merchantId: signal.raw?.merchantId || signal.merchantId || null,
      controlStoreId: signal.raw?.controlStoreId || null,
      displayedMerchantId: signal.raw?.displayedMerchantId || signal.merchantId || null,
      platformStoreId: signal.raw?.platformStoreId || null,
      permitNumber: signal.raw?.permitNumber || signal.permitNumber || null,
      sourceRuntimeNonAlertable: signal.raw?.sourceRuntimeNonAlertable === true,
    } : undefined,
    sourceStale: signal.sourceStale === true || ohioFeedStaleCaveat(signal),
    stale: staleFallback,
    staleSourceCaveat: signal.staleSourceCaveat || (ohioFeedStaleCaveat(signal)
      ? 'OHLQ collection is currently stale/blocked. This is the latest cached OHLQ status we have; verify on OHLQ or call the store before driving.'
      : staleFallback
        ? 'Last-known source evidence only; current availability is stale and not alertable. Verify directly before driving.'
        : null),
    dataLane,
    informationalOnly: dataLane === 'informational',
    availabilityScope: isNcBoardShipment ? 'board' : undefined,
    inventoryCaveat: isOregonOnSiteInventory
      ? 'Daily OLCC store count. Confirm availability before driving.'
      : isSouthDakotaOnSiteInventory
      ? 'Mr. Liquor first-party pickup is available at this exact Rapid City store. The retailer does not publish an exact shelf count; confirm with the store before driving.'
      : isNorthDakotaOnSiteInventory
      ? 'The retailer reports on-site pickup or in-store availability. Exact shelf quantity is not published, and availability can change; confirm with the store before driving.'
      : isGroceryOnSiteInventory
      ? (signal.quantityIsExact === true
        ? 'The retailer reports this in-store quantity. Availability can change; confirm before driving.'
        : 'The retailer reports in-store availability. An exact shelf count is not published; confirm before driving.')
      : isCostcoWarehouseInventory
      ? 'Costco warehouse signal. Fast-moving bottles can disappear quickly; verify with the warehouse/app before driving.'
      : isNcBoardShipment
        ? 'Official NC ABC board shipment. Units were shipped to the named local board; this does not prove an exact store, shelf quantity, or current availability.'
      : isWvOfficialBarrelSelection
        ? 'Official statewide retailer-ordering intelligence only; not live shelf inventory. Contact a licensed retailer to confirm availability before driving.'
      : isWvRecentPurchase
        ? 'WVABCA reports a retailer purchase within the last three months, not current shelf inventory or quantity. Call the exact store before driving.'
      : isKentuckyDistilleryDrop(signal)
        ? 'Official distillery gift-shop availability. This is a distillery drop/pickup lead, not retailer store inventory; limits and same-day sellouts can apply.'
      : isKyOfficialDistillery
        ? 'Official distillery release-watch intelligence only; not retailer store inventory or a store shipment alert.'
      : ohioFeedStaleCaveat(signal)
        ? 'Stale OHLQ store-status signal. OHLQ collection is currently blocked/stale, so this is the latest cached status; verify on OHLQ or call the store before driving.'
        : isShopifyPickup && canAlertAsInventory
          ? 'Retailer-published pickup availability for this exact product variant and store address. Exact shelf quantity is not published; confirm before driving.'
        : isGroceryExpansionInventory(signal) && canAlertAsInventory
          ? signal.quantityIsExact === true
            ? 'First-party in-store inventory at this exact store. Retailer-reported quantities can change; verify before driving.'
            : 'First-party in-store availability at this exact store. Exact shelf count is not published; verify before driving.'
        : signal.state === 'CA' && canAlertAsInventory
          ? 'First-party product orderability plus a separately fetched first-party pickup/collection policy for this single-location San Diego retailer. Exact shelf quantity is not published; verify pickup before driving.'
        : ['NY', 'CO'].includes(signal.state) && canAlertAsInventory
          ? 'Identity-bound first-party retailer availability at the exact configured premises. Binary orderability is not an exact count; verify pickup before driving.'
        : isCentralOnSiteInventory || isDelawareEcwidOnSiteInventory
          ? 'Reviewed first-party pickup availability at the named store. Exact shelf count is not published; verify before driving.'
        : isMsSparseOnSiteInventory
          ? 'Sparse Mississippi first-party store orderability. No exact bottle count or hold is claimed; verify directly with the store before driving.'
        : canAlertAsInventory && signal.locationPrecision === 'store_level'
          ? 'Source-reported store availability. Fast-moving bottles may sell out quickly; verify directly with the store before driving.'
        : ['MD-MONTGOMERY', 'UT'].includes(signal.state)
          ? 'Aggregate availability intelligence only; not exact per-store shelf inventory.'
          : 'Informational/watch data only; not live shelf inventory.',
    inventorySemantics: safeString(inventorySemantics, 700),
    sourceInventorySemantics: safeString(signal.sourceInventorySemantics || signal.inventorySemantics, 200),
    evidence: safeString(signal.evidence, 700)
  };
}

function asTime(value) {
  const time = new Date(value || 0).getTime();
  return Number.isFinite(time) ? time : 0;
}

function isFastMovingStoreInventory(signal) {
  const type = String(signal.eventType || signal.type || '').toLowerCase();
  const source = String(signal.sourceLabel || signal.source || '').toLowerCase();
  if (signal.locationPrecision !== 'store_level') return false;
  if (!signalCanAlertAsInventory(signal) && !isMississippiSparseOnSiteInventory(signal)
    && !isNorthDakotaProductionOnSiteInventory(signal)
    && !isReviewedResearchGrocery(signal) && !isCentralCityHiveProductionOnSiteSignal(signal) && !isNjMiProductionOnSiteSignal(signal)
    && !isWyomingGroceryProductionInventory(signal) && !isDelawareEcwidSignal(signal) && !isOregonDailyProductionEvidence(signal)) return false;
  if (signal.state === 'NC' && source.includes('wake county abc store inventory search')) return true;
  return /store_inventory_result|cityhive_store_inventory_result|retailer_store_inventory_result|browser_assisted_store_inventory_(limited_supply|in_stock)/i.test(type);
}

function isFreshCurrentInventorySignal(signal, currentKeys, nowMs) {
  if (!isFastMovingStoreInventory(signal)) return true;
  if (!currentKeys.has(signalFreshnessKey(signal))) return false;
  const observedAt = asTime(signal.observedAt || signal.fetchedAt);
  if (!observedAt) return false;
  const maxAgeHours = signal.state === 'OR' && isOregonDailyProductionEvidence(signal)
    ? OREGON_INVENTORY_MAX_AGE_MS / (60 * 60 * 1000)
    : signal.state === 'OH' && isOhioOhlqStoreInventorySignal(signal)
    ? OH_STORE_INVENTORY_FEED_MAX_AGE_HOURS
    : signal.state === 'PA' && String(signal.eventType || signal.type || '') === 'store_inventory_result'
      ? PA_STORE_INVENTORY_MAX_AGE_HOURS
      : signal.state === 'VA' && String(signal.eventType || signal.type || '') === 'store_inventory_result'
        ? VA_STORE_INVENTORY_MAX_AGE_HOURS
        : signal.state === 'WY' || isDelawareEcwidSignal(signal) ? 2 : FAST_STORE_INVENTORY_MAX_AGE_HOURS;
  const ageMs = nowMs - observedAt;
  return ageMs >= -5 * 60_000 && ageMs <= maxAgeHours * 60 * 60 * 1000;
}

function signalFreshnessKey(signal) {
  return [
    signal.state || '',
    signal.eventType || signal.type || '',
    signal.canonicalBottleId || signal.bottleId || signal.canonicalName || signal.rawName || '',
    signal.sourceLabel || signal.source || '',
    signal.sourceUrl || '',
    signal.storeId || '',
    signal.locationName || signal.storeName || signal.county || signal.city || '',
    signal.quantity || signal.storeQty || signal.warehouseQty || 0,
    signal.availabilityStatus || '',
    signal.price || 0
  ].map((value) => String(value).toLowerCase().trim()).join('|');
}

function normalizedAvailabilityStatus(signal) {
  return String(signal?.availabilityStatus || signal?.availability_status || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function isAvailabilityEpisodeObservation(signal) {
  if (String(signal?.locationPrecision || signal?.location_precision || '').toLowerCase() !== 'store_level') return false;
  const type = String(signal?.eventType || signal?.type || '').toLowerCase();
  if (/shipment|allocation|lottery|raffle|release|catalog|event/.test(type)) return false;
  return /inventory|availability|in_stock|out_of_stock|limited_supply/.test(type)
    || Boolean(normalizedAvailabilityStatus(signal));
}

function explicitAvailabilityState(signal) {
  if (!isAvailabilityEpisodeObservation(signal)) return null;
  const status = normalizedAvailabilityStatus(signal);
  if (/^(?:out_of_stock|unavailable|sold_out|not_available|pickup_unavailable|no_stock)$/.test(status)) return 'unavailable';
  if (/^(?:in_stock|available|limited_supply|orderable|pickup_available)$/.test(status)) return 'available';

  const quantity = Number(signal?.quantity ?? signal?.storeQty ?? signal?.reportedQuantity);
  if (Number.isFinite(quantity) && quantity > 0) return 'available';
  if (Number.isFinite(quantity) && quantity === 0 && signal?.quantityIsExact === true && signal?.sourceAvailabilityVerified === true) return 'unavailable';
  if (signal?.variantAvailable === false && signal?.sourceAvailabilityVerified === true) return 'unavailable';
  if (signal?.variantAvailable === true && signal?.sourceAvailabilityVerified === true) return 'available';
  if (signal?.quantityIsExact === false && signal?.sourceAvailabilityVerified === true && signal?.canAlertAsInventory === true) return 'available';
  return null;
}

function availabilityObservationAt(signal) {
  const value = signal?.observedAt || signal?.fetchedAt || signal?.lastConfirmedAt || signal?.last_confirmed_at;
  const time = Date.parse(value || '');
  return Number.isFinite(time) ? new Date(time).toISOString() : null;
}

export function availabilityEpisodeIdentity(signal) {
  if (!signal || typeof signal !== 'object') return '';
  const source = signal.sourceRuntimeId
    || signal.leafSourceRuntimeId
    || signal.sourceChain
    || signal.merchantId
    || signal.sourceUrl
    || signal.sourceLabel
    || signal.source;
  const bottle = availabilityBottleIdentity(signal);
  const location = signal.storeId
    || signal.runtimeStoreId
    || signal.storeAddress
    || signal.locationName
    || signal.storeName;
  if (!source || !bottle || !location) return '';
  const variant = signal.variantId || signal.optionId || signal.raw?.variant?.id || signal.raw?.option?.option_id;
  return stableId(['availability_subject', signal.state || signal.stateCode || '', source, bottle, location, ...(variant ? [variant] : [])]);
}

function availabilityBottleIdentity(signal) {
  return signal.availabilityBottleId || signal.canonicalBottleId || signal.canonicalId
    || signal.bottleId || signal.canonicalName || signal.bottleName || signal.rawName;
}

// Public retailer rows can use a source-name display ID instead of the collector's
// canonical bottle ID. Bridge older exports only through an exact source product
// at the same premise; never infer continuity from a bottle name or a region.
function availabilitySourceProductIdentity(signal) {
  const source = signal.sourceRuntimeId || signal.leafSourceRuntimeId || signal.sourceChain || signal.merchantId || signal.sourceUrl || signal.sourceLabel || signal.source;
  const location = signal.storeId || signal.runtimeStoreId || signal.storeAddress;
  const product = signal.productId || signal.raw?.product?.id || signal.raw?.option?.product_id || signal.sourceProductProofId || signal.productCode || signal.sku;
  const variant = signal.variantId || signal.optionId || signal.raw?.variant?.id || signal.raw?.option?.option_id || '';
  if (!source || !location || !product) return '';
  return JSON.stringify([signal.state || signal.stateCode || '', source, location, String(product), String(variant)]);
}

function availabilityEpisodeId(subjectId, startedAt) {
  return stableId(['availability_episode', subjectId, startedAt]);
}

function seededAvailabilityEpisode(drop, subjectId) {
  const startedAt = drop.availabilityEpisodeStartedAt || drop.availability_episode_started_at || drop.firstSeenAt || drop.first_seen_at;
  const checkpointAt = drop.lastConfirmedAt || drop.last_confirmed_at || startedAt;
  if (!startedAt || !checkpointAt || !Number.isFinite(Date.parse(startedAt)) || !Number.isFinite(Date.parse(checkpointAt))) return null;
  const id = drop.availabilityEpisodeId || drop.availability_episode_id || availabilityEpisodeId(subjectId, startedAt);
  return {
    available: true,
    id,
    kind: drop.availabilityEpisodeKind || drop.availability_episode_kind || 'first_detection',
    startedAt: new Date(Date.parse(startedAt)).toISOString(),
    firstSeenAt: new Date(Date.parse(startedAt)).toISOString(),
    lastConfirmedAt: new Date(Date.parse(checkpointAt)).toISOString(),
    checkpointAt: Date.parse(checkpointAt),
    hasEverAvailable: true,
    lastUnavailableAt: null,
    price: Number.isFinite(Number(drop.price)) && Number(drop.price) > 0 ? Number(drop.price) : null,
    listingChangedAt: drop.listingChangedAt || startedAt,
    listingChange: drop.listingChange || drop.availabilityEpisodeKind || 'first_detection',
  };
}

export function buildAvailabilityEpisodeIndex(signals = [], { previousDrops = [] } = {}) {
  const index = new Map();
  const sourceSubjects = new Map();
  for (const signal of signals) {
    const key = availabilitySourceProductIdentity(signal);
    const subject = availabilityEpisodeIdentity(signal);
    const at = Date.parse(availabilityObservationAt(signal) || '');
    if (!key || !subject || !Number.isFinite(at)) continue;
    const prior = sourceSubjects.get(key);
    if (!prior || at > prior.at) sourceSubjects.set(key, { subject, at });
    else if (at === prior.at && prior.subject !== subject) sourceSubjects.set(key, { subject: null, at });
  }
  const previousDropRows = Array.isArray(previousDrops)
    ? previousDrops
    : Array.isArray(previousDrops?.drops)
      ? previousDrops.drops
      : [];
  for (const drop of previousDropRows) {
    const subjectId = drop.availabilityBottleId ? availabilityEpisodeIdentity(drop)
      : sourceSubjects.get(availabilitySourceProductIdentity(drop))?.subject || availabilityEpisodeIdentity(drop);
    if (!subjectId) continue;
    const seed = seededAvailabilityEpisode(drop, subjectId);
    const existing = index.get(subjectId);
    if (seed && (!existing || seed.checkpointAt > existing.checkpointAt)) index.set(subjectId, seed);
  }

  const observations = (signals || [])
    .map((signal, order) => ({
      order,
      subjectId: availabilityEpisodeIdentity(signal),
      state: explicitAvailabilityState(signal),
      observedAt: availabilityObservationAt(signal),
      price: Number.isFinite(Number(signal.price)) && Number(signal.price) > 0 ? Number(signal.price) : null,
    }))
    .filter((entry) => entry.subjectId && entry.state && entry.observedAt)
    .sort((left, right) => Date.parse(left.observedAt) - Date.parse(right.observedAt) || left.order - right.order);

  for (const observation of observations) {
    const observedTime = Date.parse(observation.observedAt);
    const existing = index.get(observation.subjectId) || {
      available: false,
      id: null,
      kind: null,
      startedAt: null,
      firstSeenAt: null,
      lastConfirmedAt: null,
      checkpointAt: Number.NEGATIVE_INFINITY,
      hasEverAvailable: false,
      lastUnavailableAt: null,
    };
    if (observedTime <= existing.checkpointAt) continue;

    if (observation.state === 'unavailable') {
      index.set(observation.subjectId, {
        ...existing,
        available: false,
        checkpointAt: observedTime,
        lastUnavailableAt: observation.observedAt,
      });
      continue;
    }

    if (!existing.available) {
      const kind = existing.hasEverAvailable || existing.lastUnavailableAt ? 'restock' : 'first_detection';
      index.set(observation.subjectId, {
        ...existing,
        available: true,
        id: availabilityEpisodeId(observation.subjectId, observation.observedAt),
        kind,
        startedAt: observation.observedAt,
        firstSeenAt: observation.observedAt,
        lastConfirmedAt: observation.observedAt,
        checkpointAt: observedTime,
        hasEverAvailable: true,
        price: observation.price,
        listingChangedAt: observation.observedAt,
        listingChange: kind,
      });
      continue;
    }

    const priceChanged = observation.price !== null && existing.price != null && observation.price !== existing.price;
    index.set(observation.subjectId, {
      ...existing,
      lastConfirmedAt: observation.observedAt,
      checkpointAt: observedTime,
      price: observation.price ?? existing.price,
      ...(priceChanged ? {
        listingChangedAt: observation.observedAt,
        listingChange: observation.price < existing.price ? 'price_drop' : 'price_change',
      } : {}),
    });
  }
  return index;
}

function isGeorgiaRetailerProjectionSignal(signal) {
  return signal?.state === 'GA'
    && /^(retailer_store_inventory_result|cityhive_store_inventory_result)$/i.test(String(signal.eventType || signal.type || ''))
    && signal.locationPrecision === 'store_level';
}

function currentProjectionKey(signal) {
  return [
    signalFreshnessKey(signal),
    signal.observedAt || signal.fetchedAt || '',
    signal.stale === true,
    signal.sourceStale === true,
    signal.raw?.staleFallback === true,
    signal.sourceAvailabilityVerified === true,
    signal.canAlertAsInventory === true,
    signal.canAlertAsWatch === true,
  ].join('|');
}

function validSourceEventAt(value, fetchedAt = null) {
  const ts = Date.parse(value || '');
  if (!Number.isFinite(ts)) return null;
  const ceiling = Date.parse(fetchedAt || '') || Date.now();
  if (ts > ceiling + 5 * 60 * 1000) return null;
  return new Date(ts).toISOString();
}

function sourceEventAt(signal) {
  const type = String(signal.eventType || signal.type || '').toLowerCase();
  // This is a source-provided NC extract timestamp for the actual stock-shipped feed,
  // not the crawler runtime. Other inventory probes use observedAt as last-confirmed.
  if (type === 'nc_board_shipment_snapshot') return validSourceEventAt(signal.sourceEventAt || signal.observedAt, signal.fetchedAt);
  if (signal.state === 'ID' && type === 'store_inventory_result') return validSourceEventAt(signal.sourceEventAt, signal.observedAt || signal.fetchedAt);
  return null;
}

function buildFreshnessIndex(historicalSignals = [], currentSignals = [], previousDrops = [], availabilityHistory = historicalSignals) {
  const index = new Map();
  for (const signal of [...historicalSignals, ...currentSignals]) {
    const key = signalFreshnessKey(signal);
    if (!key) continue;
    const observedAt = signal.observedAt || signal.fetchedAt || null;
    const firstSeenAt = signal.firstSeenAt || observedAt;
    const lastConfirmedAt = signal.lastConfirmedAt || observedAt;
    const cur = index.get(key) || { firstSeenAt: null, lastConfirmedAt: null, eventAt: null };
    const eventAt = sourceEventAt(signal);
    if (eventAt && (!cur.eventAt || eventAt < cur.eventAt)) cur.eventAt = eventAt;
    if (firstSeenAt && (!cur.firstSeenAt || firstSeenAt < cur.firstSeenAt)) cur.firstSeenAt = firstSeenAt;
    if (lastConfirmedAt && (!cur.lastConfirmedAt || lastConfirmedAt > cur.lastConfirmedAt)) cur.lastConfirmedAt = lastConfirmedAt;
    index.set(key, cur);
  }
  const availabilityEpisodes = buildAvailabilityEpisodeIndex(
    [...availabilityHistory, ...currentSignals],
    { previousDrops },
  );
  for (const signal of [...historicalSignals, ...currentSignals]) {
    const episode = availabilityEpisodes.get(availabilityEpisodeIdentity(signal));
    if (!episode) continue;
    index.set(signalFreshnessKey(signal), {
      firstSeenAt: episode.firstSeenAt,
      lastConfirmedAt: episode.lastConfirmedAt,
      eventAt: null,
      availabilityEpisodeId: episode.id,
      availabilityEpisodeStartedAt: episode.startedAt,
      availabilityEpisodeKind: episode.kind,
      availabilityEpisodeAvailable: episode.available,
      listingChangedAt: episode.listingChangedAt,
      listingChange: episode.listingChange,
    });
  }
  return index;
}

function buildBottles(signals, bible, bibleRecords = []) {
  const grouped = new Map();
  for (const record of bibleRecords) {
    if (!record?.id || !record?.canonical) continue;
    grouped.set(record.id, {
      id: record.id,
      canonical_id: record.id,
      canonical_name: record.canonical,
      canonical_key: record.normalizedKey || null,
      name: record.canonical,
      aliases: record.aliases || [],
      library_alert_eligible: record.libraryAlertEligible,
      tier: record.tier || null,
      producer: record.producer || null,
      signalCount: 0,
      stateCount: 0,
      inventorySignalCount: 0,
      watchSignalCount: 0,
      bestLocationPrecision: 'statewide_catalog',
      bestConfidence: 0,
      states: new Set(),
      latestObservedAt: null
    });
  }
  for (const signal of signals) {
    const bibleRecord = findBibleRecord(signal, bible);
    if (!bibleRecord) continue;
    const canonicalName = bibleRecord.canonical;
    const key = bibleRecord.id;
    if (!key || !canonicalName) continue;
    const cur = grouped.get(key) || {
      id: key,
      canonical_id: key,
      canonical_name: canonicalName,
      canonical_key: bibleRecord?.normalizedKey || null,
      name: canonicalName,
      aliases: bibleRecord?.aliases || [],
      tier: (signal.tier && signal.tier !== 'unknown' ? signal.tier : bibleRecord?.tier) || null,
      producer: signal.producer || bibleRecord?.producer || null,
      signalCount: 0,
      stateCount: 0,
      inventorySignalCount: 0,
      watchSignalCount: 0,
      bestLocationPrecision: 'statewide_catalog',
      bestConfidence: 0,
      states: new Set(),
      latestObservedAt: null
    };
    cur.signalCount += 1;
    cur.states.add(signal.state);
    if (signal.canAlertAsInventory) cur.inventorySignalCount += 1;
    if (signal.canAlertAsWatch) cur.watchSignalCount += 1;
    if (precisionRank(signal.locationPrecision) > precisionRank(cur.bestLocationPrecision)) cur.bestLocationPrecision = signal.locationPrecision;
    cur.bestConfidence = Math.max(cur.bestConfidence, signal.confidence || 0);
    if (signal.observedAt && (!cur.latestObservedAt || String(signal.observedAt) > String(cur.latestObservedAt))) cur.latestObservedAt = signal.observedAt;
    grouped.set(key, cur);
  }
  return [...grouped.values()]
    .map((b) => ({ ...b, states: [...b.states].sort(), stateCount: b.states.size }))
    .sort((a, b) => tierWeight(b.tier) - tierWeight(a.tier) || b.inventorySignalCount - a.inventorySignalCount || b.bestConfidence - a.bestConfidence || a.name.localeCompare(b.name));
}

export function buildStores(signals) {
  const storeSignals = signals.filter((s) => s.locationProjectionDisabled !== true && s.locationPrecision === 'store_level' && (s.storeName || s.locationName || s.storeAddress));
  const inventorySignals = storeSignals.filter(signal => signal.sourceAvailabilityVerified === true && (
    signalCanAlertAsInventory(signal) || isMississippiSparseOnSiteInventory(signal) || isReviewedResearchGrocery(signal)
    || isCentralCityHiveProductionOnSiteSignal(signal) || isNjMiProductionOnSiteSignal(signal) || isDelawareEcwidProductionOnSiteSignal(signal)
    || isNorthDakotaProductionOnSiteInventory(signal) || isSouthDakotaProductionOnSiteSignal(signal) || isOregonDailyProductionEvidence(signal)
  ));
  const fallbackStoreKey = (signal) => JSON.stringify([
    [typeof signal.state, signal.state],
    [typeof (signal.storeName || signal.locationName), signal.storeName || signal.locationName],
    [typeof (signal.storeAddress || ''), signal.storeAddress || ''],
  ]);
  const inventoryById = new Map();
  const inventoryByFallback = new Map();
  const inventoryWithoutIdByFallback = new Map();
  const addToIndex = (index, key, signal) => {
    const rows = index.get(key);
    if (rows) rows.push(signal);
    else index.set(key, [signal]);
  };
  for (const signal of inventorySignals) {
    addToIndex(inventoryByFallback, fallbackStoreKey(signal), signal);
    if (signal.storeId) {
      addToIndex(inventoryById, String(signal.storeId), signal);
    } else {
      addToIndex(inventoryWithoutIdByFallback, fallbackStoreKey(signal), signal);
    }
  }
  const configuredStores = registeredDemandMetroStores().map((store) => ({
    id: store.storeId,
    sourceStoreId: store.storeId,
    state: store.state,
    name: store.name,
    address: store.address,
    city: store.city,
    county: null,
    area: store.area,
    zip: store.zip,
    lat: null,
    lng: null,
    source: 'Bourbon Signal first-party exact-store registry',
    signalCount: 0,
    hasSignals: false,
    collectorAttached: true,
    inventoryCapability: 'exact_store_source_registered',
    sourceAvailabilityVerified: false,
  }));
  const signalStores = storeSignals.map((s) => {
    const fallbackKey = fallbackStoreKey(s);
    const signalCount = s.storeId
      ? (inventoryById.get(String(s.storeId))?.length || 0) + (inventoryWithoutIdByFallback.get(fallbackKey)?.length || 0)
      : (inventoryByFallback.get(fallbackKey)?.length || 0);
    const directoryOnly = String(s.eventType || s.type || '') === 'retailer_store_location'
      || s.raw?.configuredStoreIdentity === true;
    return {
      id: s.storeId ? String(s.storeId) : stableId([s.state, s.storeName || s.locationName, s.storeAddress || s.city || s.county]),
      sourceStoreId: s.storeId ? String(s.storeId) : null,
      state: s.state,
      name: s.storeName || s.locationName,
      address: s.storeAddress || null,
      city: s.city || null,
      county: s.county || null,
      area: s.area || (demandMetroAreaMatchesFields(s.state, [s.city, s.storeAddress, s.storeName || s.locationName], [demandMetroAreaLabel(s.state)])
        ? demandMetroAreaLabel(s.state)
        : null),
      zip: s.zip || null,
      lat: s.lat,
      lng: s.lng,
      source: s.sourceLabel,
      signalCount,
      hasSignals: signalCount > 0,
      collectorAttached: true,
      inventoryCapability: directoryOnly && signalCount === 0 ? 'exact_store_source_registered' : s.locationPrecision,
      sourceAvailabilityVerified: signalCount > 0,
    };
  });
  const stores = uniqueBy([...signalStores, ...configuredStores], (s) => s.id);
  return stores.sort((a, b) => a.state.localeCompare(b.state) || String(a.name).localeCompare(String(b.name)));
}

function isMississippiSparseOnSiteInventory(signal) {
  const lifecycle = getStateLifecycle('MS');
  return signal?.state === 'MS'
    && lifecycle?.publicStatus === 'active'
    && lifecycle?.coverageTier === 'sparse_live_store_inventory'
    && signal?.stale !== true
    && signal?.sourceStale !== true
    && signal?.raw?.staleFallback !== true
    && isMississippiRetailerInventory(signal);
}

function signalCanAlertAsInventory(signal) {
  if (signal.stale === true || signal.sourceStale === true || signal.raw?.staleFallback === true) return false;
  if (!lifecycleAllowsInventoryAlert(signal.state)) return false;
  if (signal.state === 'AZ') return isArizonaRetailerInventory(signal);
  if (signal.state === 'GA') return Boolean(signal.canAlertAsInventory) && isGeorgiaRetailerInventory(signal);
  if (signal.state === 'TN') return Boolean(signal.canAlertAsInventory) && isTennesseeRetailerInventory(signal);
  if (signal.state === 'SC') return Boolean(signal.canAlertAsInventory) && isSouthCarolinaRetailerInventory(signal);
  return Boolean(signal.canAlertAsInventory) || isTennesseeRetailerInventory(signal);
}

function signalCanAlertAsWatch(signal) {
  if (!lifecycleAllowsWatchAlert(signal.state)) return false;
  if (signal.state === 'AZ') return Boolean(signal.canAlertAsWatch) && isArizonaRetailerSignalIdentity(signal);
  if (signal.state === 'GA') return Boolean(signal.canAlertAsWatch) && isGeorgiaRetailerSignalIdentity(signal) && isGeorgiaRetailerInventory(signal);
  if (signal.state === 'TN') return Boolean(signal.canAlertAsWatch) && isTennesseeRetailerSignalIdentity(signal) && isTennesseeRetailerInventory(signal);
  if (signal.state === 'SC') return Boolean(signal.canAlertAsWatch) && isSouthCarolinaRetailerInventory(signal);
  return Boolean(signal.canAlertAsWatch) || isTennesseeRetailerInventory(signal);
}

function isKentuckyOfficialDistillerySignal(signal) {
  return signal.state === 'KY'
    && /^distillery_(gift_shop_availability|release_watch)$/i.test(String(signal.eventType || signal.type || ''))
    && String(signal.locationPrecision || '').toLowerCase() === 'distillery';
}

function isKentuckyOfficialDistilleryReleaseWatchSignal(signal) {
  return signal.state === 'KY'
    && /^distillery_release_watch$/i.test(String(signal.eventType || signal.type || ''))
    && String(signal.locationPrecision || '').toLowerCase() === 'distillery';
}

function isKentuckyDistilleryDrop(signal) {
  return signal.state === 'KY'
    && /^distillery_gift_shop_availability$/i.test(String(signal.eventType || signal.type || ''))
    && String(signal.locationPrecision || '').toLowerCase() === 'distillery'
    && /in_stock|limited_supply|available|while supplies last/i.test(`${signal.availabilityStatus || ''} ${signal.availabilityLabel || ''}`);
}

function dropPriority(signal) {
  const type = String(signal.eventType || '');
  if (signal.state === 'NC' && signalCanAlertAsInventory(signal) && signal.locationPrecision === 'store_level') return 78;
  if (type === 'nc_board_shipment_snapshot') return 64;
  if (signal.state === 'VA' && type === 'store_inventory_result') return 62;
  if (signal.state === 'PA' && type === 'store_inventory_result' && signal.locationPrecision === 'store_level') return 68;
  if (isKentuckyDistilleryDrop(signal)) return 66;
  if (type === 'nc_statewide_warehouse_stock') return 58;
  if (signal.state === 'PA' && type === 'store_inventory_aggregate') return 56;
  if (isMississippiSparseOnSiteInventory(signal)) return 49;
  if (isWestVirginiaRecentPurchaseSignal(signal)) return 46;
  if (isWestVirginiaOfficialBarrelSelectionSignal(signal)) return 25;
  if (signalCanAlertAsInventory(signal)) return 50;
  if (signal.state === 'MD-MONTGOMERY' && type === 'county_inventory_aggregate') return 32;
  if (signal.state === 'UT' && type === 'board_inventory_aggregate') return 31;
  if (isCostcoWarehouseInventorySignal(signal)) return 72;
  if (/store_delivery_snapshot|store_allocation_snapshot|store_inventory_result|limited_supply|in_stock/i.test(type)) return 34;
  if (/release|allocated|lottery/i.test(type)) return 26;
  return 0;
}

function hasPositiveAvailabilityStatus(signal) {
  return /\b(in_stock|available|limited supply|on hand)\b/i.test(`${signal.availabilityStatus || ''} ${signal.availabilityLabel || ''} ${signal.availabilityValue || ''}`);
}

function isDelawareEcwidSignal(signal) {
  return signal.state === 'DE' && (signal.sourceRuntimeId === 'de:ecwid-pickup' || signal.sourceProductBinding?.source === 'ecwid-first-party-pickup');
}

function isUserFacingDropSignal(signal) {
  if (isDelawareEcwidSignal(signal)) return isDelawareEcwidProductionOnSiteSignal(signal);
  if (signal.state === 'WY' && String(signal.eventType || signal.type) === 'retailer_store_inventory_result') return isWyomingGroceryProductionInventory(signal);
  if (signal.state === 'ND') return isNorthDakotaProductionOnSiteInventory(signal);
  if (signal.state === 'SD' && String(signal.eventType || signal.type) === 'retailer_store_inventory_result') return isSouthDakotaProductionOnSiteSignal(signal);
  if (signal.state === 'OR' && String(signal.eventType || signal.type || '').toLowerCase() === 'store_inventory_result') return isOregonDailyProductionEvidence(signal) || isOregonDailyCanaryPreviewEvidence(signal);
  if (['WA', 'NM'].includes(signal.state) && String(signal.eventType || signal.type) === 'retailer_store_inventory_result') return isReviewedResearchGrocery(signal);
  if(isNjMiRetailerEvent(signal))return isNjMiResearchInventory(signal)&&signal.raw?.shadowOnly!==true&&signal.sourceProductBinding?.shadowOnly!==true;
  if(isCentralCityHiveRetailerEvent(signal))return isCentralCityHiveInventory(signal)&&signal.raw?.shadowOnly!==true&&signal.sourceProductBinding?.shadowOnly!==true;
  if (signal.state === 'MA') return isMassachusettsResearchInventory(signal);
  const type = String(signal.eventType || '').toLowerCase();
  const quantity = Number(signal.quantity || signal.storeQty || signal.warehouseQty || 0) || 0;
  const precision = String(signal.locationPrecision || '').toLowerCase();
  const canAlert = signalCanAlertAsInventory(signal);

  if (!type) return false;
  if (isWestVirginiaOfficialBarrelSelectionSignal(signal)) {
    return signal.sourceAvailabilityVerified === false
      && signal.stale !== true
      && signal.sourceStale !== true
      && Boolean(signal.canonicalBottleId);
  }
  if (isWestVirginiaRecentPurchaseSignal(signal)) {
    return signal.sourceAvailabilityVerified === false
      && signal.stale !== true
      && signal.sourceStale !== true
      && Boolean(signal.canonicalBottleId);
  }
  if (isSouthCarolinaDunesSignal(signal)) return isSouthCarolinaDunesInventory(signal);
  if (isTasteSignal(signal)) return isTasteInventory(signal);
  if (isSouthCarolinaSouthernSpiritsSignal(signal)) return isSouthCarolinaSouthernSpiritsInventory(signal);
  if (type.includes('out_of_stock') || type.includes('out-of-stock')) return false;
  if (type.includes('lottery') || type.includes('raffle') || type.includes('tasting')) return false;
  if (type.includes('policy') || type.includes('program') || type.includes('catalog') || type.includes('surface')) return false;
  if (type.includes('allocated_release') || type.includes('county_allocated')) return false;

  if (type === 'alabc_limited_release_store_drop') return precision === 'store_level';
  if (type === 'nc_board_shipment_snapshot') return Number(signal.boardShipmentQuantity || quantity) > 0;
  if (type === 'nc_statewide_warehouse_stock') return quantity > 0;
  if (type === 'store_delivery_snapshot') return quantity > 0;
  if (type === 'store_allocation_snapshot') return signal.state === 'IA' && precision === 'store_level' && quantity > 0;
  if (type === 'county_inventory_aggregate') return signal.state === 'MD-MONTGOMERY' && precision === 'store_aggregate' && quantity > 0;
  if (type === 'board_inventory_aggregate') return signal.state === 'UT' && precision === 'board_warehouse' && quantity > 0;
  if (type === 'store_inventory_aggregate') return quantity > 0;
  if (type === 'store_inventory_result') {
    if (signal.state === 'ID') return precision === 'store_level' && Boolean(signal.storeId) && hasPositiveAvailabilityStatus(signal);
    return quantity > 0;
  }
  if (signal.state === 'MS' && /^(retailer_store_inventory_result|cityhive_store_inventory_result)$/.test(type)) {
    return isMississippiSparseOnSiteInventory(signal);
  }
  if (signal.state === 'TN' && /^(retailer_store_inventory_result|cityhive_store_inventory_result)$/.test(type)) {
    return isTennesseeRetailerInventory(signal);
  }
  if (signal.state === 'IN' && /^(retailer_store_inventory_result|cityhive_store_inventory_result)$/.test(type)) {
    if (isIndianaRetailerInventory(signal)) return true;
    const retained = signal.stale === true || signal.sourceStale === true || signal.raw?.staleFallback === true || /^stale_/iu.test(String(signal.status || ''));
    // Historical inventory remains useful context when its original product,
    // premises and quantity proof is valid. Only visibility ignores stale flags;
    // publicSignal and both alert paths still reject stale inventory actionability.
    return retained && isIndianaRetailerInventory({ ...signal, stale: false, sourceStale: false, status: null, raw: { ...signal.raw, staleFallback: false } });
  }
  if (type === 'costco_warehouse_inventory_result') return isCostcoWarehouseInventorySignal(signal) && precision === 'store_level' && (quantity > 0 || (signal.sourceAvailabilityVerified === true && signal.availabilityStatus === 'in_stock'));
  if (type === 'retailer_store_inventory_result') return signal.state === 'SC' ? isSouthCarolinaRetailerInventory(signal) : quantity > 0 || (signal.sourceAvailabilityVerified === true && signal.availabilityStatus === 'in_stock');
  if (type === 'cityhive_store_inventory_result') return signal.state === 'SC' ? isSouthCarolinaRetailerInventory(signal) : quantity > 0 || (signal.sourceAvailabilityVerified === true && signal.availabilityStatus === 'in_stock');
  if (type === 'browser_assisted_store_inventory_limited_supply') return true;
  if (type === 'browser_assisted_store_inventory_in_stock') return true;
  if (isKentuckyDistilleryDrop(signal)) return true;

  return canAlert && precision === 'store_level';
}

function isIowaSourceNamedDeliveryLead(signal) {
  const isStoreLead = signal.state === 'IA'
    && /^(store_delivery_snapshot|store_allocation_snapshot)$/i.test(String(signal.eventType || ''))
    && String(signal.locationPrecision || '').toLowerCase() === 'store_level'
    && Number(signal.quantity || 0) > 0;
  if (!isStoreLead) return false;
  if (String(signal.raw?.sourceMatchStatus || '').startsWith('source_name_kept:')) return true;
  return !signal.bottleId && !signal.canonicalBottleId && Boolean(signal.canonicalName || signal.rawName);
}

function isMarylandAggregateLead(signal) {
  const quantity = Number(signal.quantity || 0) || 0;
  return signal.state === 'MD-MONTGOMERY'
    && /^county_inventory_aggregate$/i.test(String(signal.eventType || ''))
    && String(signal.locationPrecision || '').toLowerCase() === 'store_aggregate'
    && quantity > 0
    && Boolean(signal.canonicalName || signal.rawName);
}

function isUtahAggregateLead(signal) {
  const quantity = Number(signal.quantity || signal.storeQty || signal.warehouseQty || 0) || 0;
  return signal.state === 'UT'
    && /^board_inventory_aggregate$/i.test(String(signal.eventType || ''))
    && String(signal.locationPrecision || '').toLowerCase() === 'board_warehouse'
    && quantity > 0
    && Boolean(signal.canonicalName || signal.rawName);
}

function isMarylandOrUtahAggregateLead(signal) {
  return isMarylandAggregateLead(signal) || isUtahAggregateLead(signal);
}

function aggregateLeadIdentity(signal) {
  return [
    signal.state || '',
    signal.eventType || signal.type || '',
    signal.rawName || signal.canonicalName || '',
    signal.sourceLabel || signal.source || '',
    signal.locationName || '',
    signal.county || '',
    signal.quantity || signal.storeQty || signal.warehouseQty || 0,
    signal.price || 0
  ].map((value) => String(value).toLowerCase().replace(/\s+/g, ' ').trim()).join('|');
}

export function isSafePublicSignal(signal, shopifyPolicy) {
  if (unsafeNcStoreIdentity(signal)) return false;
  if (isDelawareEcwidSignal(signal)) return isDelawareEcwidProductionOnSiteSignal(signal);
  if (signal.state === 'ND') return isNorthDakotaProductionOnSiteInventory(signal);
  if (signal.state === 'SD' && String(signal.eventType || signal.type) === 'retailer_store_inventory_result') return isSouthDakotaProductionOnSiteSignal(signal);
  if (['AK', 'DC', 'LA', 'OR', 'WY'].includes(signal.state) && (signal.raw?.shadowOnly === true || signal.sourceProductBinding?.shadowOnly === true)) return false;
  if (signal.state === 'WY' && String(signal.eventType || signal.type) === 'retailer_store_inventory_result') return isWyomingGroceryProductionInventory(signal);
  if (['AK', 'LA'].includes(signal.state) && String(signal.eventType || signal.type) === 'retailer_store_inventory_result') {
    return isLouisianaAlaskaGroceryInventory(signal) || isLouisianaAlaskaGroceryOnSiteSignal(signal);
  }
  if (signal.state === 'OR' && String(signal.eventType || signal.type || '').toLowerCase() === 'store_inventory_result') return isOregonDailyProductionEvidence(signal);
  if (['WA', 'NM'].includes(signal.state) && String(signal.eventType || signal.type) === 'retailer_store_inventory_result') return isReviewedResearchGrocery(signal);
  if(isNjMiRetailerEvent(signal))return isNjMiResearchInventory(signal)&&signal.raw?.shadowOnly!==true&&signal.sourceProductBinding?.shadowOnly!==true;
  if(isCentralCityHiveRetailerEvent(signal))return isCentralCityHiveInventory(signal)&&signal.raw?.shadowOnly!==true&&signal.sourceProductBinding?.shadowOnly!==true;
  if (genericShopifyPickupRow(signal) || shopifyPolicy?.owns(signal)) return shopifyPolicy?.eligible(signal) === true;
  if (signal.state === 'MA') return isMassachusettsResearchInventory(signal);
  const type = String(signal.eventType || '');
  if (signal.state === 'TX' && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(type)
    && !isTexasRetailerInventory(signal)) return false;
  // Old snapshots must meet today's Arizona retailer proof before becoming candidates.
  if (signal.state === 'AZ' && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(type)
    && !isArizonaRetailerInventory(signal)) return false;
  const virginiaProof = virginiaPremisesProofState(signal);
  if (virginiaProof.proofRequired && !virginiaProof.proofAllowed) return false;
  if (signal.state === 'FL'
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(type)
    && (!isFloridaRetailerSignalIdentity(signal) || !isFloridaRetailerInventory(signal))) return false;
  if (['NY', 'CO'].includes(signal.state)
    && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(type)
    && (!isMetroRetailerSignalIdentity(signal) || !isMetroRetailerInventory(signal))) return false;
  if (signal.state === 'IN' && /^(cityhive_store_inventory|retailer_store_inventory)/i.test(type) && !isIndianaSourceBottleIdentity(signal)) return false;
  if (signal.state === 'IN' && /Bourbon World|Big Red/i.test(String(signal.sourceLabel || signal.source || '')) && !/retailer_allocated_raffle_item|cityhive_store_inventory_result|cityhive_store_inventory_out_of_stock|retailer_store_location/i.test(type)) return false;
  if (signal.state === 'IN' && /^(cityhive_store_inventory|retailer_store_inventory)/i.test(type) && !/bourbon|whiskey|whisky|rye|blanton|eagle rare|weller|stagg|taylor|van winkle|buffalo trace|michter|willett|old fitz|elmer|rock hill|booker|baker|blood oath|four roses|1792|russell|woodford|wild turkey|elijah craig|old forester|green river|bardstown|knob creek|bulleit|maker/i.test(String(signal.rawName || signal.canonicalName || ''))) return false;
  if (signal.state === 'IL' && /^(retailer_store_inventory)/i.test(type) && !/bourbon|whiskey|whisky|rye|blanton|eagle rare|weller|stagg|taylor|van winkle|buffalo trace|michter|willett|old fitz|elmer|rock hill|booker|baker|blood oath|four roses|1792|russell|woodford|wild turkey|elijah craig|old forester|heaven hill|knob creek|maker|pappy/i.test(String(signal.rawName || signal.canonicalName || ''))) return false;
  if (signal.state === 'TN' && /^(cityhive_store_inventory|retailer_store_inventory)/i.test(type)) {
    if (signal.canAlertAsInventory !== true || !isTennesseeRetailerSignalIdentity(signal) || !isTennesseeRetailerInventory(signal)) return false;
  }

  if (signal.state === 'PA' && type === 'store_inventory_result' && signal.locationPrecision === 'store_level') {
    if (!signal.storeId) return false;
    const observedAt = new Date(signal.observedAt || signal.fetchedAt || 0).getTime();
    const maxAgeMs = PA_STORE_INVENTORY_MAX_AGE_HOURS * 60 * 60 * 1000;
    if (!Number.isFinite(observedAt) || Date.now() - observedAt > maxAgeMs) return false;
  }
  if (isCostcoWarehouseInventorySignal(signal)) {
    const name = String(signal.rawName || signal.canonicalName || '');
    if (!/costco/i.test(String(signal.sourceLabel || signal.source || ''))) return false;
    if (!/bourbon|whiskey|whisky|rye|blanton|eagle rare|weller|stagg|taylor|van winkle|buffalo trace|michter|willett|old fitz|elmer|rock hill|booker|blood oath|four roses|1792|old forester|birthday|high west|midwinter/i.test(name)) return false;
  }
  if (signal.state === 'NC' && /Greensboro ABC SuiteCommerce/i.test(String(signal.sourceLabel || signal.source || ''))) {
    const name = String(signal.rawName || signal.canonicalName || '');
    return NC_GREENSBORO_STORE_SIGNAL_RE.test(name) && !NC_GREENSBORO_STORE_EXCLUDE_RE.test(name);
  }
  if (signal.state === 'NC' && /Wake County ABC store inventory search/i.test(String(signal.sourceLabel || signal.source || ''))) {
    const name = String(signal.rawName || signal.canonicalName || '').replace(/\s+/g, ' ').trim();
    if (/^BAKER'?S$/i.test(name) || String(signal.ncCode || '').trim() === '27006') return false;
  }
  if (signal.state === 'NC' && type === 'nc_board_shipment_snapshot') {
    const name = String(signal.rawName || signal.canonicalName || '');
    return !NC_STRICT_SIGNAL_EXCLUDE_RE.test(name);
  }
  if (signal.state === 'NC' && type === 'nc_statewide_warehouse_stock') {
    const name = String(signal.rawName || signal.canonicalName || '');
    return NC_STRICT_SIGNAL_RE.test(name) && !NC_STRICT_SIGNAL_EXCLUDE_RE.test(name);
  }
  return true;
}

function publicDisplaySortTimestamp(signal, freshnessIndex) {
  const freshness = freshnessIndex.get(signalFreshnessKey(signal));
  return freshness?.eventAt || freshness?.firstSeenAt || signal.observedAt || signal.fetchedAt || freshness?.lastConfirmedAt || '';
}

export function buildDrops(signals, bible, currentSignals = [], previousDrops = [], availabilityHistory = signals, { shopifyPolicy, nowMs = Date.now(), enforceByteBudget = true } = {}) {
  const seenSourceIds = new Set();
  const seenProjectedIds = new Set();
  const currentObservationKeys = new Set(currentSignals.map(signal => `${signalFreshnessKey(signal)}|${signal.observedAt || signal.fetchedAt || ''}`));
  const currentObservations = new WeakSet();
  for (const signal of signals) {
    if (currentObservationKeys.has(`${signalFreshnessKey(signal)}|${signal.observedAt || signal.fetchedAt || ''}`)) currentObservations.add(signal);
  }
  const isCurrentObservation = signal => currentObservations.has(signal);
  const currentProjectedDrops = new Set();
  const freshnessIndex = buildFreshnessIndex(signals, currentSignals, previousDrops, availabilityHistory);
  const currentKeys = new Set(currentSignals.map(signalFreshnessKey));
  const arizonaInventory = s => s.state === 'AZ' && /^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(String(s.eventType || s.type || ''));
  const currentArizonaKeys = new Set(currentSignals.filter(arizonaInventory).map(currentProjectionKey));
  const currentGeorgiaRetailerKeys = new Set((currentSignals || [])
    .filter(isGeorgiaRetailerProjectionSignal)
    .map(currentProjectionKey));
  const currentIowaLeadSourceIds = new Set((currentSignals || [])
    .filter((signal) => signal.state === 'IA' && /^(store_delivery_snapshot|store_allocation_snapshot)$/i.test(String(signal.eventType || '')))
    .map((signal) => signal.key || signal.id || signal.sourceSignalId)
    .filter(Boolean));
  const currentAggregateLeadIds = new Set((currentSignals || [])
    .filter((signal) => isMarylandOrUtahAggregateLead(signal))
    .map(aggregateLeadIdentity)
    .filter(Boolean));
  const seenAggregateLeadIds = new Set();
  const projected = signals
    .filter((s) => isSafePublicSignal(s, shopifyPolicy))
    .filter((s) => !arizonaInventory(s) || currentArizonaKeys.has(currentProjectionKey(s)))
    .filter((s) => !isGeorgiaRetailerProjectionSignal(s) || currentGeorgiaRetailerKeys.has(currentProjectionKey(s)))
    .filter((s) => isFreshCurrentInventorySignal(s, currentKeys, nowMs))
    .filter((s) => {
      if (s.state !== 'IA' || !/^(store_delivery_snapshot|store_allocation_snapshot)$/i.test(String(s.eventType || ''))) return true;
      const sourceId = s.key || s.id || s.sourceSignalId;
      return Boolean(sourceId && currentIowaLeadSourceIds.has(sourceId));
    })
    .filter((s) => {
      if (!isMarylandOrUtahAggregateLead(s)) return true;
      return currentAggregateLeadIds.has(aggregateLeadIdentity(s));
    })
    .filter((s) => findBibleRecord(s, bible) || isCostcoWarehouseInventorySignal(s) || isIowaSourceNamedDeliveryLead(s) || isMarylandAggregateLead(s) || isUtahAggregateLead(s) || (s.state === 'NC' && signalCanAlertAsInventory(s) && s.locationPrecision === 'store_level' && /High Point ABC public Power BI/i.test(String(s.sourceLabel || s.source || ''))))
    .filter((s) => isUserFacingDropSignal(s))
    .sort((a, b) => Number(isCurrentObservation(b)) - Number(isCurrentObservation(a)) || dropPriority(b) - dropPriority(a) || String(publicDisplaySortTimestamp(b, freshnessIndex)).localeCompare(String(publicDisplaySortTimestamp(a, freshnessIndex))) || Boolean(b.storeId) - Boolean(a.storeId) || (b.confidence || 0) - (a.confidence || 0) || precisionRank(b.locationPrecision) - precisionRank(a.locationPrecision))
    .filter((s) => {
      const sourceId = s.key || s.id || s.sourceSignalId;
      if (!sourceId) return true;
      if (seenSourceIds.has(sourceId)) return false;
      seenSourceIds.add(sourceId);
      return true;
    })
    .filter((s) => {
      if (!isMarylandOrUtahAggregateLead(s)) return true;
      const aggregateId = aggregateLeadIdentity(s);
      if (seenAggregateLeadIds.has(aggregateId)) return false;
      seenAggregateLeadIds.add(aggregateId);
      return true;
    })
    .map((signal) => {
      const drop = publicSignal(signal, bible, freshnessIndex.get(signalFreshnessKey(signal)), { shopifyPolicy });
      if (enforceByteBudget && isCurrentObservation(signal)) currentProjectedDrops.add(drop);
      return drop;
    })
    .filter((drop) => isCustomerDropTier(drop))
    .filter((drop) => drop.state !== 'TN'
      || !/^(cityhive_store_inventory_result|retailer_store_inventory_result)$/i.test(drop.type)
      || drop.canAlertAsInventory === true)
    .filter((drop) => {
      const key = [drop.state, drop.type, drop.canonicalId, drop.ncCode, drop.sourceUrl, drop.storeId, drop.locationName, drop.storeAddress, drop.quantity, drop.availabilityStatus, drop.price].join('|');
      if (seenProjectedIds.has(key)) return false;
      seenProjectedIds.add(key);
      return true;
    });
  return enforceByteBudget
    ? selectFleetDropBudget(projected, { isRequired: drop => currentProjectedDrops.has(drop) })
    : projected;
}

function eventCategory(signal) {
  const type = String(signal.eventType || signal.type || '').toLowerCase();
  const source = String(signal.sourceLabel || signal.source || '').toLowerCase();
  const hay = `${type} ${source} ${signal.availabilityStatus || ''} ${signal.availabilityLabel || ''}`;
  if (/tasting/.test(hay)) return 'tasting';
  if (/lottery|raffle/.test(hay)) return 'lottery';
  if (/barrel|single barrel|pick/.test(hay)) return 'barrel_pick';
  if (/scheduled_release|limited_release_store_drop|release calendar|calendar/.test(hay)) return 'scheduled_release';
  if (/allocated|allocation|release|drop|bourbon blast|specialty/.test(hay)) return 'release_watch';
  if (/policy|program/.test(hay)) return 'policy_or_program';
  return 'release_watch';
}

function isEventSignal(signal) {
  const type = String(signal.eventType || '').toLowerCase();
  const hay = `${type} ${signal.sourceLabel || ''} ${signal.availabilityStatus || ''} ${signal.availabilityLabel || ''} ${signal.evidence || ''}`.toLowerCase();
  if (!type) return false;
  if (/out_of_stock|store_inventory_out_of_stock|warehouse_out_of_stock/.test(type)) return false;
  if (/store_inventory_result|store_inventory_aggregate|warehouse_stock|shipment_snapshot/.test(type) && !/tasting|lottery|raffle|barrel|release|allocated/.test(hay)) return false;
  if (/release|allocated|lottery|raffle|tasting|barrel|bourbon blast|calendar|policy|program|event/.test(hay)) return true;
  return false;
}

function eventPriority(event) {
  const cat = event.category;
  if (cat === 'scheduled_release') return 70;
  if (cat === 'lottery') return 64;
  if (cat === 'barrel_pick') return 58;
  if (cat === 'tasting') return 52;
  if (cat === 'release_watch') return 48;
  return 30;
}

function eventSourceType(signal, category) {
  const hay = `${signal.eventType || ''} ${signal.sourceLabel || ''} ${signal.source || ''} ${signal.sourceUrl || ''}`.toLowerCase();
  if (/distillery|buffalo trace|old forester|four roses|maker'?s mark|woodford reserve|wild turkey|heaven hill/.test(hay)) return 'official_distillery';
  if (/abc|abca|alcoholic beverage|liquor control|fine wine|fwgs|ohlq|virginia abc|nc board|county abc/.test(hay)) {
    if (category === 'lottery') return 'official_lottery';
    if (category === 'scheduled_release') return 'official_schedule';
    return 'official_board_page';
  }
  if (/eventbrite|calendar|events|tasting/.test(hay)) return 'retailer_event';
  if (/cityhive|shop|store|liquor|spirits|package/.test(hay)) return 'retailer_page';
  return category === 'tasting' ? 'retailer_event' : 'release_watch';
}

function eventSourceLabel(sourceType) {
  return {
    official_lottery: 'Official lottery page',
    official_schedule: 'Official release schedule',
    official_board_page: 'Official ABC / control-board page',
    official_distillery: 'Official distillery page',
    retailer_event: 'Retailer event page',
    retailer_page: 'Retailer release page',
    release_watch: 'Release-watch source'
  }[sourceType] || 'Release-watch source';
}

function eventStatus(value) {
  if (!value) return 'watch_page';
  const ts = Date.parse(value);
  if (!Number.isFinite(ts)) return 'watch_page';
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  if (ts < now - day) return 'recent_or_past';
  if (ts <= now + 30 * day) return 'upcoming';
  return 'scheduled_future';
}

function isPastEventStatus(status) {
  return status === 'recent_or_past' || status === 'archived';
}

function normalizeEventDate(value) {
  if (!value) return null;
  const raw = String(value).trim();
  const parsed = Date.parse(raw);
  if (!Number.isFinite(parsed)) return null;
  return new Date(parsed).toISOString().slice(0, 10);
}

function inferEventDate(signal) {
  const explicit = normalizeEventDate(signal.releaseDate || signal.eventDate || signal.raw?.releaseDate || signal.raw?.eventDate);
  if (explicit) return explicit;
  const hay = `${signal.availabilityLabel || ''} ${signal.evidence || ''} ${signal.inventorySemantics || ''} ${signal.raw?.title || ''} ${signal.sourceUrl || ''}`;
  const numeric = hay.match(/\b(\d{1,2})\/(\d{1,2})\/(20\d{2})\b/);
  if (numeric) return normalizeEventDate(`${numeric[1]}/${numeric[2]}/${numeric[3]}`);
  const urlShort = String(signal.sourceUrl || '').match(/(?:^|[^\d])(\d{1,2})[-_/](\d{1,2})[-_/](\d{2})(?:[^\d]|$)/);
  if (urlShort) {
    const yy = Number(urlShort[3]);
    const year = yy >= 70 ? 1900 + yy : 2000 + yy;
    return normalizeEventDate(`${urlShort[1]}/${urlShort[2]}/${year}`);
  }
  const named = hay.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+\d{1,2}(?:st|nd|rd|th)?(?:,)?\s+20\d{2}\b/i);
  if (named) return normalizeEventDate(named[0].replace(/(\d{1,2})(st|nd|rd|th)/i, '$1'));
  const slugText = String(signal.sourceUrl || '').replace(/[-_/%]+/g, ' ');
  const slugNamed = slugText.match(/\b(January|February|March|April|May|June|July|August|September|October|November|December|Jan\.?|Feb\.?|Mar\.?|Apr\.?|Jun\.?|Jul\.?|Aug\.?|Sep\.?|Sept\.?|Oct\.?|Nov\.?|Dec\.?)\s+\d{1,2}(?:st|nd|rd|th)?\s+20\d{2}\b/i);
  if (slugNamed) return normalizeEventDate(slugNamed[0].replace(/(\d{1,2})(st|nd|rd|th)/i, '$1'));
  return null;
}

function eventFreshnessScore(signal, eventDate) {
  const observed = Date.parse(signal.observedAt || signal.fetchedAt || 0);
  const ageHours = Number.isFinite(observed) ? Math.max(0, (Date.now() - observed) / (60 * 60 * 1000)) : 9999;
  let score = ageHours <= 24 ? 20 : ageHours <= 72 ? 14 : ageHours <= 168 ? 8 : 2;
  const status = eventStatus(eventDate);
  if (status === 'upcoming') score += 18;
  if (status === 'scheduled_future') score += 10;
  if (status === 'watch_page') score += 6;
  return score;
}

const WATCH_PRODUCT_PATTERNS = [
  ['Blanton', /\bblanton'?s?\b/i],
  ['Weller', /\bweller\b/i],
  ['Stagg', /\bstagg\b/i],
  ['Eagle Rare', /\beagle rare\b/i],
  ['Buffalo Trace', /\bbuffalo trace\b/i],
  ['E.H. Taylor', /\b(e\.?h\.?\s*)?taylor\b/i],
  ['Van Winkle', /\b(van winkle|pappy)\b/i],
  ['Old Fitzgerald', /\bold fitzgerald\b/i],
  ['Michter', /\bmichter'?s?\b/i],
  ['Willett', /\bwillett\b/i],
  ['Four Roses Limited Edition', /\bfour roses.*limited|limited.*four roses\b/i],
  ['BTAC', /\b(btac|george t\.? stagg|william larue|thomas handy|sazerac 18|eagle rare 17)\b/i]
];

function detectedEventProducts(signal, drop) {
  const hay = `${drop.bottleName || ''} ${drop.rawName || ''} ${signal.evidence || ''} ${signal.inventorySemantics || ''} ${signal.availabilityLabel || ''} ${signal.raw?.title || ''}`;
  const detected = WATCH_PRODUCT_PATTERNS.filter(([, re]) => re.test(hay)).map(([name]) => name);
  const looksLikeActualBottle = Boolean(drop.canonicalKey || drop.tier || drop.producer || /\b(bourbon|rye|whiskey|whisky|single barrel|barrel proof|limited edition|proof)\b/i.test(String(drop.bottleName || '')) && !/\b(board|lottery|raffle|page|calendar|program|policy|official)\b/i.test(String(drop.bottleName || '')));
  if (looksLikeActualBottle && drop.bottleName && !detected.includes(drop.bottleName)) detected.unshift(drop.bottleName);
  return [...new Set(detected)].slice(0, 8);
}

function eventActionability({ category, eventDate, sourceUrl, canAlertAsWatch, sourceType }) {
  const status = eventStatus(eventDate);
  if (isPastEventStatus(status)) return 'watch';
  const url = String(sourceUrl || '').toLowerCase();
  const specificWatchUrl = /lottery|raffle|allocated|allocation|release|barrel|pick|tasting|event|specialty|limited/.test(url);
  let score = eventPriority({ category });
  if (sourceUrl) score += 10;
  if (eventDate) score += 14;
  if (canAlertAsWatch) score += 6;
  if (/official/.test(sourceType)) score += 10;
  if (status === 'upcoming') score += 14;
  if (status === 'recent_or_past') score -= 18;
  if (!eventDate) return category === 'lottery' && /official/.test(sourceType) && canAlertAsWatch && specificWatchUrl ? 'medium' : 'watch';
  return score >= 88 ? 'high' : score >= 70 ? 'medium' : 'watch';
}

function publicEventBottleName(drop, category) {
  const name = drop.bottleName || drop.rawName || '';
  if (!name) return null;
  const isPageTitle = /\b(board|lottery|raffle|page|calendar|program|policy|official)\b/i.test(name) && !/\b(bourbon|rye|whiskey|whisky|single barrel|barrel proof)\b/i.test(name);
  if (isPageTitle) return category === 'lottery' ? 'Official lottery / raffle page' : 'Release watch source';
  return name;
}

function publicEvent(signal, bible) {
  const drop = publicSignal(signal, bible);
  const category = eventCategory(signal);
  const eventDate = inferEventDate(signal);
  const sourceType = eventSourceType(signal, category);
  const sourceTypeLabel = eventSourceLabel(sourceType);
  const products = detectedEventProducts(signal, drop);
  const titleParts = [];
  const displayBottleName = publicEventBottleName(drop, category);
  if (displayBottleName) titleParts.push(displayBottleName);
  if (category === 'scheduled_release') titleParts.push('scheduled release');
  else if (category === 'lottery') titleParts.push('lottery / raffle');
  else if (category === 'barrel_pick') titleParts.push('barrel pick');
  else if (category === 'tasting') titleParts.push('tasting event');
  else titleParts.push('release watch');
  const title = titleParts.join(' — ');
  const eventKey = isKentuckyOfficialDistillerySignal(signal)
    ? stableId([drop.state, drop.type, drop.sourceUrl, drop.rawName || displayBottleName || title])
    : stableId([drop.state, category, drop.sourceUrl, eventDate, products.join('|') || displayBottleName || title, drop.storeId || drop.locationName]);
  return {
    ...drop,
    bottleName: displayBottleName || drop.bottleName,
    canonicalName: displayBottleName || drop.canonicalName,
    eventId: drop.id || stableId([drop.state, drop.type, drop.sourceUrl, drop.bottleName, drop.locationName, drop.observedAt]),
    title,
    category,
    eventType: drop.type,
    eventDate,
    sourceEventAt: signal.sourceEventAt || null,
    entryDeadline: signal.entryDeadline || signal.deadline || signal.raw?.entryDeadline || signal.raw?.deadline || null,
    eventTime: signal.releaseTime || signal.eventTime || signal.raw?.releaseTime || null,
    sourceType,
    sourceTypeLabel,
    eventStatus: eventStatus(eventDate),
    actionability: eventActionability({ category, eventDate, sourceUrl: drop.sourceUrl, canAlertAsWatch: drop.canAlertAsWatch, sourceType }),
    detectedProducts: products,
    contentSignature: stableId([drop.state, drop.type, drop.sourceUrl, drop.bottleName, drop.rawName, drop.locationName, signal.evidence, signal.inventorySemantics]),
    eventKey,
    actionLabel: category === 'scheduled_release' ? 'Verify release rules before driving'
      : category === 'lottery' ? 'Check entry rules at source'
      : category === 'tasting' ? 'Check event details at source'
      : 'Monitor source for release details',
    inventoryCaveat: drop.canAlertAsInventory ? 'May indicate retailer/store inventory; verify before driving.' : 'Release/event intelligence only; not live shelf inventory.',
    sortScore: eventPriority({ category }) + eventFreshnessScore(signal, eventDate) + (drop.locationPrecision === 'store_level' ? 6 : 0) + (drop.canAlertAsWatch ? 4 : 0) + (/official/.test(sourceType) ? 8 : 0) + (drop.confidence || 0)
  };
}

function isUpcomingActionableEvent(event) {
  const status = String(event.eventStatus || '').toLowerCase();
  const actionability = String(event.actionability || '').toLowerCase();
  const category = String(event.category || '').toLowerCase();
  const sourceType = String(event.sourceType || '').toLowerCase();
  const sourceUrl = String(event.sourceUrl || '');
  const eventDate = Date.parse(String(event.eventDate || ''));
  const hasFutureDate = Number.isFinite(eventDate) && eventDate >= Date.now() - 24 * 60 * 60 * 1000;
  const hasOfficialLink = /^https?:\/\//i.test(sourceUrl);
  const isSourceWatchPage = status === 'watch_page' || category === 'release_watch' || !event.eventDate;
  const watchSurfaceText = `${sourceUrl} ${event.eventType || event.type || ''} ${event.title || ''} ${event.evidence || ''}`;
  const isOfficialWatchSurface = hasOfficialLink
    && isSourceWatchPage
    && /^official_/.test(sourceType)
    && Boolean(event.canAlertAsWatch)
    && ['lottery', 'barrel_pick', 'scheduled_release', 'release_watch'].includes(category)
    && /lottery|raffle|allocated|allocation|release|barrel|pick|bourbon|specialty|limited|distillery|gift shop/i.test(watchSurfaceText);
  return isOfficialWatchSurface || (hasOfficialLink && hasFutureDate && !isSourceWatchPage && ['high', 'medium'].includes(actionability));
}

function buildEvents(signals, bible) {
  const seen = new Set();
  return signals
    .filter((signal) => signal?.raw?.archivedSourceAlertBlocked !== true)
    .filter((signal) => isSafePublicSignal(signal))
    .filter((signal) => isEventSignal(signal))
    .filter((signal) => isKentuckyOfficialDistillerySignal(signal) || findBibleRecord(signal, bible) || /calendar|policy|program|source_reachable|release_surface|lottery_surface|barrel_pick_surface|inventory_surface/i.test(String(signal.eventType || '')))
    .map((signal) => publicEvent(signal, bible))
    .filter((event) => isUpcomingActionableEvent(event))
    .filter((event) => {
      const key = event.eventKey || [event.state, event.category, event.canonicalId || event.rawName || event.title, event.sourceUrl, event.locationName, event.eventDate, event.price].join('|');
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .sort((a, b) => b.sortScore - a.sortScore || String(b.observedAt || '').localeCompare(String(a.observedAt || '')))
    .slice(0, 5000);
}


function alertActionabilityClass(candidate) {
  const eventType = String(candidate.eventType || candidate.type || '').toLowerCase();
  const state = String(candidate.state || '').toUpperCase();
  const precision = String(candidate.locationPrecision || '').toLowerCase();
  const source = `${candidate.source || ''} ${candidate.sourceLabel || ''}`.toLowerCase();

  if (/policy|license|catalog_row|source_reachable|regulatory/.test(eventType)) return 'context_only';
  if (state === 'KY' || precision === 'distillery' || /distillery|release[-_ ]?watch|gift[-_ ]?shop/.test(eventType)) return 'distillery_release_watch';
  if (/costco|warehouse/.test(source) && precision !== 'board_warehouse') return 'retailer_warehouse_watch';
  if (['board_county', 'board_warehouse'].includes(precision) || /board_shipment|shipment_snapshot|warehouse_stock/.test(eventType)) return 'board_or_county_lead';
  if (precision === 'store_aggregate' || /aggregate/.test(eventType)) return 'aggregate_watch';
  if (precision === 'store_level' && /delivery|allocation/.test(eventType)) return 'store_delivery_lead';
  if (precision === 'store_level') return 'store_inventory';
  return 'context_only';
}

function maxFreshnessForActionability(actionabilityClass, channel) {
  const table = {
    store_inventory: { onSite: 1, email: 1, sms: 1 },
    store_delivery_lead: { onSite: 1, email: 1, sms: 1 },
    board_or_county_lead: { onSite: 168, email: 168, sms: 72 },
    distillery_release_watch: { onSite: 168, email: 168, sms: 72 },
    retailer_warehouse_watch: { onSite: 1, email: 1, sms: 1 },
    aggregate_watch: { onSite: 1, email: 0, sms: 0 },
    context_only: { onSite: 0, email: 0, sms: 0 }
  };
  return table[actionabilityClass]?.[channel] || 0;
}

function alertDeliveryCaveat(actionabilityClass) {
  if (actionabilityClass === 'store_inventory') return 'Store-level signal; verify before driving.';
  if (actionabilityClass === 'store_delivery_lead') return 'Delivery/allocation lead; shelf availability is not guaranteed.';
  if (actionabilityClass === 'board_or_county_lead') return 'Board/county/warehouse lead; not exact shelf inventory.';
  if (actionabilityClass === 'distillery_release_watch') return 'Distillery/release signal; check official release terms.';
  if (actionabilityClass === 'retailer_warehouse_watch') return 'Warehouse/retailer signal; inventory can move quickly.';
  if (actionabilityClass === 'aggregate_watch') return 'Aggregate inventory signal; exact store may vary.';
  return 'Context only; not alertable.';
}

function alertChannelPolicy(candidate) {
  const actionabilityClass = candidate.actionabilityClass || alertActionabilityClass(candidate);
  const freshnessHours = Number(candidate.freshnessHours);
  const hasFreshness = Number.isFinite(freshnessHours) && freshnessHours >= 0;
  const tier = String(candidate.tier || '').toLowerCase();
  const priorityClass = String(candidate.priorityClass || '').toLowerCase();
  const blockers = Array.isArray(candidate.blockers) ? candidate.blockers.map((b) => String(b).toLowerCase()) : [];
  const cautions = Array.isArray(candidate.cautions) ? candidate.cautions.map((c) => String(c).toLowerCase()) : [];
  const blocked = Boolean(candidate.bootstrap) || blockers.includes('bootstrap_run_not_sendable') || blockers.includes('manual_refresh_quarantine') || blockers.includes('stale_observation') || cautions.includes('unknown_freshness') || actionabilityClass === 'context_only';
  const major = priorityClass === 'major' || tier === 'unicorn' || tier === 'allocated';
  const unicorn = tier === 'unicorn';
  const indianaBinaryBaseline = candidate.state === 'IN' && Number(candidate.quantity || 0) === 0 && candidate.quantityIsExact === false && isIndianaRetailerInventory(candidate);
  const within = (channel) => hasFreshness && freshnessHours <= maxFreshnessForActionability(actionabilityClass, channel);

  const eligibleForOnSite = !blocked && within('onSite');
  const eligibleForEmail = !indianaBinaryBaseline && candidate.eligibleForEmail !== false && eligibleForOnSite && within('email') && (
    actionabilityClass === 'store_inventory' ||
    actionabilityClass === 'store_delivery_lead' ||
    (actionabilityClass === 'board_or_county_lead' && (major || unicorn)) ||
    actionabilityClass === 'distillery_release_watch' ||
    (actionabilityClass === 'retailer_warehouse_watch' && (major || unicorn))
  );
  const eligibleForSms = candidate.eligibleForSms !== false && eligibleForEmail && within('sms') && (
    (actionabilityClass === 'store_inventory' && (major || unicorn)) ||
    (actionabilityClass === 'store_delivery_lead' && unicorn) ||
    (actionabilityClass === 'board_or_county_lead' && major) ||
    (actionabilityClass === 'retailer_warehouse_watch' && unicorn) ||
    (actionabilityClass === 'distillery_release_watch' && unicorn)
  );

  return {
    actionabilityClass,
    eligibleForOnSite,
    eligibleForEmail,
    eligibleForSms,
    freshnessPolicyHours: {
      onSite: maxFreshnessForActionability(actionabilityClass, 'onSite'),
      email: maxFreshnessForActionability(actionabilityClass, 'email'),
      sms: maxFreshnessForActionability(actionabilityClass, 'sms')
    },
    deliveryCaveat: alertDeliveryCaveat(actionabilityClass)
  };
}

export function buildAlerts(alerts) {
  return (alerts.candidates || [])
    .filter((c) => Boolean(c.eligibleForDelivery))
    .filter((c) => c.state !== 'IN' || !/^(cityhive_store_inventory|retailer_store_inventory)/i.test(String(c.eventType || '')) || isIndianaRetailerInventory(c))
    .filter((c) => lifecycleAllowsInventoryAlert(c.state) || lifecycleAllowsWatchAlert(c.state))
    .filter((c) => ['unicorn', 'allocated', 'limited'].includes(String(c.tier || '').toLowerCase()))
    .filter((c) => c.state !== 'IA' || (/^(store_delivery_snapshot|store_allocation_snapshot)$/i.test(String(c.eventType || '')) && String(c.locationPrecision || '').toLowerCase() === 'store_level' && c.action !== 'inventory_alert_candidate'))
    .filter((c) => !['MD-MONTGOMERY', 'UT'].includes(c.state) || !/^(county_inventory_aggregate|board_inventory_aggregate|county_product_search_match|county_product_row|county_allocated_product_row|catalog_row)$/i.test(String(c.eventType || '')))
    .map((c) => {
    const policy = alertChannelPolicy(c);
    return {
    id: c.id,
    reportDropId: c.reportDropId || null,
    action: c.action,
    score: c.score,
    reliabilityScore: c.reliabilityScore ?? null,
    eligibleForDelivery: Boolean(c.eligibleForDelivery) && policy.eligibleForOnSite,
    eligibleForOnSite: policy.eligibleForOnSite,
    eligibleForEmail: policy.eligibleForEmail,
    eligibleForSms: policy.eligibleForSms,
    actionabilityClass: policy.actionabilityClass,
    freshnessPolicyHours: policy.freshnessPolicyHours,
    deliveryCaveat: policy.deliveryCaveat,
    priorityClass: c.priorityClass || 'hold',
    deliveryChannel: c.deliveryChannel || 'review_only',
    sendRecommendation: c.sendRecommendation || 'review_before_send',
    signalAt: c.signalAt || null,
    freshnessHours: c.freshnessHours ?? null,
    bootstrap: Boolean(c.bootstrap),
    changeType: c.changeType || null,
    dedupeKey: c.dedupeKey || stableId([c.state, c.bottle, c.eventType, c.locationPrecision, c.storeId || c.storeName || c.locationName || 'regional', c.availabilityStatus || '', c.quantity || 0, c.warehouseQty || 0]),
    matchKey: c.matchKey || stableId([c.state, c.bottle, c.locationPrecision, c.storeId || c.storeName || c.locationName || 'regional']),
    gates: Array.isArray(c.gates) ? c.gates : [],
    blockers: Array.isArray(c.blockers) ? c.blockers : [],
    cautions: Array.isArray(c.cautions) ? c.cautions : [],
    state: c.state,
    stateCode: c.stateCode || c.state,
    bottle: c.bottle,
    canonicalBottleId: c.canonicalBottleId || c.canonicalId || null,
    canonicalId: c.canonicalId || c.canonicalBottleId || null,
    canonicalName: c.canonicalName || c.bottle || null,
    rawName: c.rawName || null,
    tier: c.tier,
    eventType: c.eventType,
    source: c.sourceLabel,
    sourceLabel: c.sourceLabel,
    sourceUrl: c.sourceUrl,
    sourceChain: c.sourceChain || null,
    leafSourceRuntimeId: c.leafSourceRuntimeId || null,
    merchantId: c.merchantId || null,
    productId: c.productId || null,
    sku: c.sku || null,
    sourceProductProofId: c.sourceProductProofId || null,
    sourceProductProofSku: c.sourceProductProofSku || null,
    sourceProductInStock: c.sourceProductInStock ?? null,
    sourceProductBackordered: c.sourceProductBackordered ?? null,
    sourceProductBinding: c.sourceProductBinding || null,
    productHandle: c.productHandle || null,
    variantId: c.variantId || null,
    variantAvailable: c.variantAvailable ?? null,
    locationPrecision: c.locationPrecision,
    locationName: c.locationName,
    storeName: c.storeName,
    storeId: c.storeId || null,
    storeAddress: c.storeAddress,
    city: c.city || null,
    postalCode: c.postalCode || c.zip || null,
    zip: c.zip || c.postalCode || null,
    quantity: c.quantity || 0,
    storeQty: Number(c.storeQty ?? c.quantity ?? 0) || 0,
    quantityIsExact: typeof c.quantityIsExact === 'boolean' ? c.quantityIsExact : null,
    quantitySemantics: c.quantitySemantics || null,
    reportedQuantity: c.reportedQuantity ?? null,
    availabilityStatus: c.availabilityStatus,
    availabilityLabel: c.availabilityLabel,
    sourceAvailabilityVerified: c.sourceAvailabilityVerified === true,
    orderabilityOfferVerified: c.orderabilityOfferVerified === true,
    warehouseQty: c.warehouseQty || 0,
    price: c.price || 0,
    confidence: c.confidence,
    observedAt: c.observedAt || c.signalAt || null,
    policyMode: c.policyMode,
    inventorySemantics: safeString(c.inventorySemantics, 700),
    reason: safeString(c.reason, 700),
    evidence: safeString(c.evidence, 700)
  }})
    .sort((a, b) => Number(b.eligibleForDelivery) - Number(a.eligibleForDelivery) || (b.reliabilityScore || 0) - (a.reliabilityScore || 0) || (b.score || 0) - (a.score || 0));
}


export function applyAlertPolicyToCandidate(candidate) {
  const policy = alertChannelPolicy(candidate);
  const lifecycleEligible = lifecycleAllowsInventoryAlert(candidate.state) || lifecycleAllowsWatchAlert(candidate.state);
  return {
    ...candidate,
    eligibleForDelivery: lifecycleEligible && Boolean(candidate.eligibleForDelivery) && policy.eligibleForOnSite,
    eligibleForOnSite: lifecycleEligible && policy.eligibleForOnSite,
    eligibleForEmail: lifecycleEligible && policy.eligibleForEmail,
    eligibleForSms: lifecycleEligible && policy.eligibleForSms,
    actionabilityClass: policy.actionabilityClass,
    freshnessPolicyHours: policy.freshnessPolicyHours,
    deliveryCaveat: policy.deliveryCaveat
  };
}

// This is bounded snapshot continuity, not a transactional event bus. Carry
// only previously accepted inventory episodes, never reconstruct from history.
export function preservePartialRefreshOpportunities({ previousCandidates = [], currentCandidates = [], currentDrops = [], partialRefresh = false, attemptedStateIds = [], nowMs = Date.now() } = {}) {
  if (!partialRefresh) return currentCandidates;
  const attempted = new Set(attemptedStateIds.map((state) => String(state).toUpperCase()));
  const evidenceKey = (row) => JSON.stringify([row.state, row.canonicalId || row.canonicalBottleId, row.storeId, row.availabilityEpisodeId]);
  const currentEvidence = new Map(currentDrops.map((row) => [evidenceKey(row), row]));
  const previousRows = Array.isArray(previousCandidates) ? previousCandidates : (previousCandidates?.alerts || []);
  const carried = previousRows.filter((candidate) => {
    if (attempted.has(candidate.state) || !candidate.availabilityEpisodeId
      || candidate.eligibleForDelivery !== true || candidate.actionabilityClass !== 'store_inventory'
      || candidate.stale || candidate.sourceStale || candidate.raw?.staleFallback) return false;
    const age = (nowMs - Date.parse(candidate.signalAt || '')) / 3_600_000;
    if (!Number.isFinite(age) || age < 0 || age > CURRENT_INVENTORY_ALERT_MAX_AGE_HOURS) return false;
    const evidence = currentEvidence.get(evidenceKey(candidate));
    return evidence?.canAlertAsInventory === true && evidence.locationPrecision === 'store_level'
      && dropAgeHours(evidence, nowMs) <= CURRENT_INVENTORY_ALERT_MAX_AGE_HOURS
      && dropHasPositiveAlertInventory(evidence);
  }).map((candidate) => {
    const policy = applyAlertPolicyToCandidate({ ...candidate, freshnessHours: (nowMs - Date.parse(candidate.signalAt)) / 3_600_000 });
    return { ...policy, eligibleForEmail: candidate.eligibleForEmail === true && policy.eligibleForEmail,
      eligibleForSms: candidate.eligibleForSms === true && policy.eligibleForSms };
  }).filter((candidate) => candidate.eligibleForDelivery);
  return uniqueBy([...currentCandidates, ...carried], (candidate) => candidate.dedupeKey || candidate.id);
}

function alertCandidateSort(a, b) {
  return Number(b.eligibleForDelivery) - Number(a.eligibleForDelivery) || (b.reliabilityScore || 0) - (a.reliabilityScore || 0) || (b.score || 0) - (a.score || 0);
}

function alertDropSort(a, b) {
  const tierRank = { unicorn: 3, allocated: 2, limited: 1 };
  return (tierRank[String(b.tier || '')] || 0) - (tierRank[String(a.tier || '')] || 0)
    || Number(b.quantity || b.warehouseQty || 0) - Number(a.quantity || a.warehouseQty || 0)
    || String(b.observedAt || b.lastConfirmedAt || b.displayAt || '').localeCompare(String(a.observedAt || a.lastConfirmedAt || a.displayAt || ''));
}

export function capAlertCandidatesByState(candidates, limit = 200, perStateCap = 50) {
  const selected = [];
  const byState = new Map();
  for (const candidate of candidates.slice().sort(alertCandidateSort)) {
    const state = candidate.state || 'UNKNOWN';
    if (!byState.has(state)) byState.set(state, []);
    byState.get(state).push(candidate);
  }
  for (let round = 0; selected.length < limit; round += 1) {
    let added = false;
    for (const bucket of byState.values()) {
      if (round >= Math.min(bucket.length, perStateCap)) continue;
      selected.push(bucket[round]);
      added = true;
      if (selected.length >= limit) break;
    }
    if (!added) break;
  }
  if (selected.length < limit) {
    const already = new Set(selected.map((candidate) => candidate.dedupeKey || candidate.id));
    for (const candidate of candidates.slice().sort(alertCandidateSort)) {
      const key = candidate.dedupeKey || candidate.id;
      if (already.has(key)) continue;
      selected.push(candidate);
      already.add(key);
      if (selected.length >= limit) break;
    }
  }
  return selected.sort(alertCandidateSort);
}

function dropSignalAt(drop) {
  return authoritativeSignalTimestamp(drop);
}

function dropAgeHours(drop, nowMs = Date.now()) {
  const observed = Date.parse(dropSignalAt(drop) || 0);
  if (!Number.isFinite(observed)) return Infinity;
  const ageMs = nowMs - observed;
  return ageMs < -5 * 60_000 ? Infinity : Math.max(0, ageMs / (60 * 60 * 1000));
}

function signalAgeHours(signal) {
  const observedAt = asTime(signal?.observedAt || signal?.fetchedAt);
  if (!observedAt) return Infinity;
  const ageMs = Date.now() - observedAt;
  return ageMs < -5 * 60_000 ? Infinity : Math.max(0, ageMs / (60 * 60 * 1000));
}

function isOhioOhlqStoreInventorySignal(signal) {
  return signal?.state === 'OH'
    && /^browser_assisted_store_inventory_(limited_supply|in_stock)$/i.test(String(signal?.eventType || signal?.type || ''))
    && String(signal?.locationPrecision || '').toLowerCase() === 'store_level';
}

function ohioFeedStaleCaveat(signal) {
  return isOhioOhlqStoreInventorySignal(signal) && signalAgeHours(signal) > FAST_STORE_INVENTORY_MAX_AGE_HOURS;
}

export function dropHasPositiveAlertInventory(drop, shopifyPolicy) {
  if (unsafeNcStoreIdentity(drop)) return false;
  if (drop?.state === 'ND') return false;
  if (drop?.state === 'SD') return false;
  if(isNjMiRetailerEvent(drop))return isNjMiResearchInventory(drop)&&drop.raw?.shadowOnly!==true&&drop.sourceProductBinding?.shadowOnly!==true;
  if(isCentralCityHiveRetailerEvent(drop))return isCentralCityHiveInventory(drop)&&drop.raw?.shadowOnly!==true&&drop.sourceProductBinding?.shadowOnly!==true;
  if (drop?.stale || drop?.sourceStale || drop?.raw?.staleFallback) return false;
  if(drop?.sourceProductBinding?.source==='grocery-xapi')return isGroceryExpansionInventory(drop)
    &&drop.raw?.shadowOnly!==true&&drop.sourceProductBinding.shadowOnly!==true;
  if (genericShopifyPickupRow(drop) || shopifyPolicy?.owns(drop)) return shopifyPolicy?.eligible(drop) === true;
  if (drop?.state === 'AZ') return isArizonaRetailerInventory(drop);
  if (drop?.state === 'IN') return isIndianaRetailerInventory(drop);
  if (drop?.state === 'TX') return isTexasRetailerInventory(drop);
  if (drop?.state === 'IL'&&(drop.sourceChain==='randalls'||drop.sourceProductBinding?.source==='central-cityhive'))return isMidwestCityHiveInventory(drop);
  if (isSouthCarolinaDunesSignal(drop)) return isSouthCarolinaDunesInventory(drop);
  if (['NY', 'CO'].includes(drop?.state)) return isMetroRetailerInventory(drop);
  if (drop?.state === 'FL') {
    return (Number(drop.quantity || 0) > 0 || drop.quantityIsExact === false)
      && isFloridaRetailerInventory(drop);
  }
  if (drop?.state === 'GA') return isGeorgiaRetailerInventory(drop);
  if (drop?.state === 'TN') return isTennesseeRetailerInventory(drop);
  if (drop?.state === 'SC') return hasSouthCarolinaPositiveInventoryEvidence(drop);
  if (Number(drop?.quantity || 0) > 0) return true;
  if (drop?.state === 'CA') {
    return String(drop?.type || drop?.eventType || '') === 'retailer_store_inventory_result'
      && drop?.sourceAvailabilityVerified === true
      && ['del-mesa-liquor', 'mission-trails-wine-spirits'].includes(String(drop?.sourceChain || ''))
      && Boolean(drop?.merchantId && drop?.productId && drop?.variantId && drop?.storeId)
      && String(drop?.availabilityStatus || '').toLowerCase() === 'in_stock';
  }
  return drop?.state === 'OH'
    && /^browser_assisted_store_inventory_(limited_supply|in_stock)$/i.test(String(drop?.type || drop?.eventType || ''))
    && ['limited_supply', 'in_stock'].includes(String(drop?.availabilityStatus || '').toLowerCase());
}

// Operational changes may identify a source product that public admission
// rejects as ambiguous. Inventory alerts must bind to the same admitted row;
// a matching store, a family name, or a different source is insufficient.
export function bindReportedInventoryAlertsToPublicDrops(candidates, drops, {shopifyPolicy} = {}) {
  const identity = row => JSON.stringify([
    row.state || row.stateCode, row.sourceLabel || row.source, row.sourceChain,
    row.merchantId, row.storeId, row.productId || row.sourceProductProofId || row.sku,
    row.variantId, row.sourceUrl, row.rawName,
  ].map(value => String(value ?? '')));
  const byIdentity = new Map();
  for (const drop of drops || []) {
    if (!drop.canAlertAsInventory || drop.locationPrecision !== 'store_level'
      || dropAgeHours(drop) > CURRENT_INVENTORY_ALERT_MAX_AGE_HOURS
      || !dropHasPositiveAlertInventory(drop, shopifyPolicy)) continue;
    const key = identity(drop);
    if (!byIdentity.has(key)) byIdentity.set(key, []);
    byIdentity.get(key).push(drop);
  }
  return (candidates || []).flatMap(candidate => {
    if (candidate.action !== 'inventory_alert_candidate') return [candidate];
    const matched = (byIdentity.get(identity(candidate)) || []).find(drop =>
      candidate.observedAt === drop.observedAt
      && candidate.availabilityStatus === drop.availabilityStatus
      && String(candidate.eventType || candidate.type) === String(drop.type || drop.eventType)
      && Number(candidate.quantity || 0) === Number(drop.quantity || 0)
      && Number(candidate.price || 0) === Number(drop.price || 0)
      && candidate.storeAddress === drop.storeAddress && candidate.city === drop.city
      && !(drop.quantityIsExact === false && candidate.quantityIsExact !== false)
      && !(Number(drop.quantity || 0) === 0 && candidate.quantityIsExact === true));
    if (!matched) return [];
    if (!matched.availabilityEpisodeId) return [{ ...candidate, reportDropId: matched.id }];
    const eventIdentityKey = `availability-episode:${matched.availabilityEpisodeId}`;
    return [{ ...candidate, reportDropId: matched.id,
      availabilityEpisodeId: matched.availabilityEpisodeId,
      availabilityEpisodeStartedAt: matched.availabilityEpisodeStartedAt,
      availabilityEpisodeKind: matched.availabilityEpisodeKind,
      eventIdentityKey,
      legacyDedupeKey: candidate.legacyDedupeKey || candidate.dedupeKey,
      dedupeKey: stableId(['current_inventory_alert', eventIdentityKey]),
    }];
  });
}

export function buildCurrentInventoryAlertsFromDrops(drops, { shopifyPolicy } = {}) {
  return (drops || [])
    .filter((drop) => drop && drop.canAlertAsInventory && drop.locationPrecision === 'store_level')
    .filter((drop) => dropAgeHours(drop) <= CURRENT_INVENTORY_ALERT_MAX_AGE_HOURS)
    .filter((drop) => dropHasPositiveAlertInventory(drop, shopifyPolicy))
    .filter((drop) => ['unicorn', 'allocated', 'limited'].includes(String(drop.tier || '')))
    .sort(alertDropSort)
    .map((drop) => {
      const shopifyBinaryBaseline = shopifyPolicy?.eligible(drop) === true;
      const arizonaBinaryBaseline = drop.state === 'AZ' && Number(drop.quantity || 0) === 0 && drop.quantityIsExact !== true && isArizonaRetailerInventory(drop);
      const illinoisBinaryBaseline=drop.state==='IL'&&isMidwestCityHiveInventory(drop);
      const georgiaBaseline = drop.state === 'GA';
      const metroBaseline = ['NY', 'CO'].includes(drop.state);
      const indianaBinaryBaseline = drop.state === 'IN' && Number(drop.quantity || 0) === 0 && drop.quantityIsExact === false && isIndianaRetailerInventory(drop);
      const tennesseeBinaryBaseline = drop.state === 'TN' && drop.inventorySemantics === 'binary_retailer_orderable_no_exact_count';
      const floridaBinaryBaseline = drop.state === 'FL'
        && Number(drop.quantity || 0) === 0
        && drop.quantityIsExact === false
        && isFloridaRetailerInventory(drop);
      const southCarolinaInStoreBaseline = isSouthCarolinaAllAmericanInventory(drop);
      const southCarolinaCityHiveBinaryBaseline = drop.state === 'SC'
        && Number(drop.quantity || 0) === 0
        && drop.quantityIsExact === false
        && isSouthCarolinaCityHiveInventory(drop);
      const southCarolinaBinaryBaseline = isTasteInventory(drop) || isSouthCarolinaSouthernSpiritsInventory(drop)
        || southCarolinaInStoreBaseline
        || southCarolinaCityHiveBinaryBaseline;
      const binaryRetailerOrderability = illinoisBinaryBaseline || arizonaBinaryBaseline || shopifyBinaryBaseline || indianaBinaryBaseline || (drop.state === 'TX' && Number(drop.quantity || 0) === 0 && isTexasRetailerInventory(drop)) || floridaBinaryBaseline || isTasteInventory(drop) || isSouthCarolinaSouthernSpiritsInventory(drop) || (
        (georgiaBaseline || metroBaseline || tennesseeBinaryBaseline)
        && drop.inventorySemantics === 'binary_retailer_orderable_no_exact_count'
        && Number(drop.quantity || 0) === 0
      );
      const episodeIdentity = drop.availabilityEpisodeId ? `availability-episode:${drop.availabilityEpisodeId}` : null;
      const legacyIdentityParts = ['current_inventory_alert', drop.state, drop.canonicalId || drop.bottleName, drop.storeId || drop.locationName, drop.availabilityStatus || '', drop.quantity || 0];
      return ({
      reportDropId: drop.id,
      id: episodeIdentity ? stableId(['current_inventory_alert', episodeIdentity]) : stableId(['current_inventory_alert', drop.id || drop.state, drop.canonicalId || drop.bottleName, drop.storeId || drop.locationName, drop.quantity || 0, drop.availabilityStatus || '']),
      action: 'inventory_alert_candidate',
      score: drop.tier === 'unicorn' ? 150 : drop.tier === 'allocated' ? 135 : 112,
      reliabilityScore: drop.tier === 'unicorn' ? 92 : drop.tier === 'allocated' ? 88 : 82,
      eligibleForDelivery: true,
      eligibleForOnSite: true,
      eligibleForEmail: illinoisBinaryBaseline || shopifyBinaryBaseline || drop.state === 'CA' || indianaBinaryBaseline || georgiaBaseline || metroBaseline || tennesseeBinaryBaseline || floridaBinaryBaseline || southCarolinaBinaryBaseline ? false : true,
      eligibleForSms: illinoisBinaryBaseline || shopifyBinaryBaseline || drop.state === 'CA' || indianaBinaryBaseline || georgiaBaseline || metroBaseline || tennesseeBinaryBaseline || floridaBinaryBaseline || southCarolinaBinaryBaseline ? false : ['unicorn', 'allocated'].includes(String(drop.tier || '')),
      actionabilityClass: 'store_inventory',
      priorityClass: drop.tier === 'limited' ? 'standard' : 'major',
      deliveryChannel: 'onsite_candidate',
      sendRecommendation: illinoisBinaryBaseline || shopifyBinaryBaseline || drop.state === 'CA' || indianaBinaryBaseline || georgiaBaseline || metroBaseline || tennesseeBinaryBaseline || floridaBinaryBaseline || southCarolinaBinaryBaseline ? 'display_on_site_until_change_detected' : 'send_to_matching_testers',
      signalAt: dropSignalAt(drop),
      observedAt: drop.observedAt || drop.signalAt || null,
      freshnessHours: Number(dropAgeHours(drop).toFixed(2)),
      bootstrap: false,
      changeType: 'current_inventory_signal',
      availabilityEpisodeId: drop.availabilityEpisodeId || null,
      availabilityEpisodeStartedAt: drop.availabilityEpisodeStartedAt || null,
      availabilityEpisodeKind: drop.availabilityEpisodeKind || null,
      eventIdentityKey: episodeIdentity,
      dedupeKey: episodeIdentity ? stableId(['current_inventory_alert', episodeIdentity]) : stableId(legacyIdentityParts),
      legacyDedupeKey: episodeIdentity ? stableId(legacyIdentityParts) : null,
      optionId: drop.optionId || drop.raw?.optionId || drop.raw?.option?.option_id || null,
      matchKey: stableId([drop.state, drop.canonicalId || drop.bottleName, drop.storeId || drop.locationName || 'regional']),
      gates: ['current_public_drop', 'store_level', southCarolinaInStoreBaseline || southCarolinaCityHiveBinaryBaseline
        ? 'verified_binary_in_store_availability'
        : binaryRetailerOrderability || drop.state === 'CA' ? 'verified_binary_orderability' : 'positive_quantity'],
      blockers: [],
      cautions: ['verify_before_driving'],
      state: drop.state,
      stateCode: drop.state,
      bottle: drop.bottleName || drop.canonicalName,
      canonicalBottleId: drop.canonicalBottleId || drop.canonicalId || null,
      canonicalId: drop.canonicalId || drop.canonicalBottleId || null,
      canonicalName: drop.canonicalName || drop.bottleName || null,
      rawName: drop.rawName || null,
      tier: drop.tier,
      eventType: drop.type,
      source: drop.source,
      sourceLabel: drop.sourceLabel || drop.source,
      sourceUrl: drop.sourceUrl,
      sourceChain: drop.sourceChain || null,
      sourceRuntimeId: drop.sourceRuntimeId || null,
      ...(drop.sourceCollectorVersion ? { sourceCollectorVersion: drop.sourceCollectorVersion, sourcePolicySnapshotId: drop.sourcePolicySnapshotId || null,
        lastConfirmedAt: drop.lastConfirmedAt || drop.observedAt || null } : {}),
      leafSourceRuntimeId: drop.leafSourceRuntimeId || null,
      merchantId: drop.merchantId || null,
      productId: drop.productId || null,
      sourceProductBinding: drop.sourceProductBinding || null,
      productHandle: drop.productHandle || null,
      variantId: drop.variantId || null,
      variantAvailable: typeof drop.variantAvailable === 'boolean' ? drop.variantAvailable : null,
      sku: drop.sku || null,
      sourceProductProofId: drop.sourceProductProofId || null,
      sourceProductProofSku: drop.sourceProductProofSku || null,
      sourceProductInStock: drop.sourceProductInStock ?? null,
      sourceProductBackordered: drop.sourceProductBackordered ?? null,
      locationPrecision: drop.locationPrecision,
      locationName: drop.locationName,
      storeName: drop.storeName,
      storeId: drop.storeId || null,
      storeAddress: drop.storeAddress,
      city: drop.city || null,
      lat: drop.lat ?? null,
      lng: drop.lng ?? null,
      postalCode: drop.zip || null,
      zip: drop.zip || null,
      quantity: drop.quantity || 0,
      storeQty: Number(drop.storeQty ?? drop.quantity ?? 0) || 0,
      quantityIsExact: arizonaBinaryBaseline || (drop.state === 'TX' && Number(drop.quantity || 0) === 0 && isTexasRetailerInventory(drop))
        ? false : typeof drop.quantityIsExact === 'boolean' ? drop.quantityIsExact : null,
      quantitySemantics: drop.quantitySemantics || null,
      reportedQuantity: drop.reportedQuantity ?? null,
      availabilityStatus: drop.availabilityStatus,
      availabilityLabel: drop.availabilityLabel,
      sourceAvailabilityVerified: drop.sourceAvailabilityVerified === true,
      premisesVerified: drop.premisesVerified === true,
      pickupOfferVerified: drop.pickupOfferVerified === true,
      orderabilityOfferVerified: drop.orderabilityOfferVerified === true,
      deliveryOfferVerified: drop.deliveryOfferVerified === true,
      integratedCartVerified: drop.integratedCartVerified === true,
      runtimeStoreId: drop.runtimeStoreId || null,
      fulfillmentGuaranteed: drop.fulfillmentGuaranteed === true,
      warehouseQty: drop.warehouseQty || 0,
      price: drop.price || 0,
      confidence: drop.confidence,
      policyMode: drop.policyMode,
      inventorySemantics: safeString(drop.inventorySemantics, 700),
      reason: shopifyBinaryBaseline
        ? 'Current retailer-published pickup availability at the exact product variant and premises; exact shelf quantity is not published. Confirm before driving.'
        : drop.state === 'CA'
        ? 'Current first-party binary retailer orderability plus separately verified pickup/collection policy eligible for San Diego member matching.'
        : metroBaseline
          ? 'Current identity-bound selected New York or Colorado retailer availability eligible for conservative on-site matching; verify pickup before driving.'
        : southCarolinaInStoreBaseline
          ? 'Current first-party binary in-store availability eligible for on-site matching; online orderability and exact quantity are not published.'
          : binaryRetailerOrderability
            ? 'Current first-party binary retailer orderability eligible for on-site matching; exact quantity is not published.'
        : 'Current source-backed store-level drop eligible for member alert matching.',
      evidence: safeString(drop.evidence, 700)
      });
    });
}

// Dated official announcements use the existing event contract and member pipeline.
// Generic watch pages, undated lotteries and inferred bottle identities stay silent.
export function buildAnnouncementAlerts(events, now = Date.now()) {
  return (events || []).filter(e => e.canAlertAsWatch && e.canonicalId && e.locationName
    && /^official_/.test(e.sourceType || '') && ['lottery','scheduled_release'].includes(e.category)
    && ['unicorn','allocated','limited'].includes(String(e.tier).toLowerCase()))
    .filter(e => {
      const date = Date.parse(e.category === 'lottery' ? e.entryDeadline : e.eventDate);
      const observed = Date.parse(e.sourceEventAt || e.firstSeenAt || e.observedAt);
      return Number.isFinite(date) && date > now && date <= now + 90*86400000
        && Number.isFinite(observed) && observed <= now && now-observed <= 168*3600000;
    }).map(e => ({
      id: stableId(['announcement_alert',e.eventKey,e.entryDeadline || e.eventDate]),
      dedupeKey: stableId(['announcement_alert',e.eventKey,e.entryDeadline || e.eventDate]),
      matchKey: stableId([e.state,e.canonicalId,e.locationName]),
      eligibleForDelivery:true, eligibleForOnSite:true, eligibleForEmail:true, eligibleForSms:false,
      actionabilityClass:'distillery_release_watch', priorityClass:'major',
      state:e.state, canonicalBottleId:e.canonicalId, bottle:e.bottleName, tier:e.tier,
      eventType:e.eventType, eventDate:e.eventDate, opportunityExpiresAt:e.entryDeadline || e.eventDate,
      source:e.source, sourceUrl:e.sourceUrl, locationPrecision:e.locationPrecision, locationName:e.locationName,
      storeId:e.storeId, storeName:e.storeName, storeAddress:e.storeAddress,
      signalAt:e.sourceEventAt || e.firstSeenAt || e.observedAt,
      freshnessHours:(now-Date.parse(e.sourceEventAt || e.firstSeenAt || e.observedAt))/3600000,
      reliabilityScore:86, score:130, blockers:[], cautions:['announcement_not_shelf_inventory'],
      availabilityLabel:e.category==='lottery'?'Lottery entry announcement; check eligibility and deadline':'Scheduled release announcement; check purchase rules',
      evidence:e.evidence, reason:e.category==='lottery'?'Official lottery announcement':'Official scheduled release announcement',
    }));
}

export function buildRegionalWatchAlertsFromDrops(drops) {
  return (drops || [])
    .filter((drop) => drop && drop.canAlertAsWatch && !drop.canAlertAsInventory)
    .filter((drop) => ['board_county', 'board_warehouse', 'store_aggregate'].includes(String(drop.locationPrecision || '')))
    .filter((drop) => dropAgeHours(drop) <= 168)
    .filter((drop) => Number(drop.quantity || 0) + Number(drop.warehouseQty || 0) > 0)
    .filter((drop) => ['unicorn', 'allocated', 'limited'].includes(String(drop.tier || '')))
    .filter((drop) => /shipment|warehouse|limited_release_store_drop/i.test(String(drop.type || drop.eventType || '')))
    .sort(alertDropSort)
    .map((drop) => ({
      reportDropId: drop.id,
      id: stableId(['regional_watch_alert', drop.id || drop.state, drop.canonicalId || drop.bottleName, drop.locationPrecision, drop.locationName, drop.quantity || 0, drop.warehouseQty || 0]),
      action: 'watch_alert_candidate',
      score: drop.tier === 'unicorn' ? 145 : drop.tier === 'allocated' ? 130 : 108,
      reliabilityScore: drop.tier === 'unicorn' ? 90 : drop.tier === 'allocated' ? 86 : 80,
      eligibleForDelivery: true,
      eligibleForOnSite: true,
      eligibleForEmail: ['unicorn', 'allocated'].includes(String(drop.tier || '')),
      eligibleForSms: String(drop.tier || '') === 'unicorn',
      actionabilityClass: 'board_or_county_lead',
      priorityClass: drop.tier === 'limited' ? 'standard' : 'major',
      deliveryChannel: 'watch_candidate',
      sendRecommendation: 'send_to_matching_testers',
      signalAt: dropSignalAt(drop),
      freshnessHours: Number(dropAgeHours(drop).toFixed(2)),
      bootstrap: false,
      changeType: 'current_regional_watch_signal',
      dedupeKey: stableId(['regional_watch_alert', drop.state, drop.canonicalId || drop.bottleName, drop.locationPrecision, drop.locationName, drop.quantity || 0, drop.warehouseQty || 0]),
      matchKey: stableId([drop.state, drop.canonicalId || drop.bottleName, drop.locationPrecision, drop.locationName || 'regional']),
      gates: ['current_public_drop', 'regional_watch', 'positive_quantity'],
      blockers: [],
      cautions: ['regional_not_store_level', 'verify_before_driving'],
      state: drop.state,
      bottle: drop.bottleName || drop.canonicalName,
      canonicalBottleId: drop.canonicalBottleId || drop.canonicalId || null,
      tier: drop.tier,
      eventType: drop.type,
      source: drop.source,
      sourceUrl: drop.sourceUrl,
      locationPrecision: drop.locationPrecision,
      locationName: drop.locationName,
      storeName: drop.storeName,
      storeAddress: drop.storeAddress,
      quantity: drop.quantity || 0,
      availabilityStatus: drop.availabilityStatus,
      availabilityLabel: drop.availabilityLabel,
      warehouseQty: drop.warehouseQty || 0,
      price: drop.price || 0,
      confidence: drop.confidence,
      policyMode: drop.policyMode,
      inventorySemantics: safeString(drop.inventorySemantics, 700),
      reason: 'Current source-backed regional shipment/warehouse signal eligible for member watch alert matching.',
      evidence: safeString(drop.evidence, 700)
    }));
}

export function buildHistoricalTrends(historicalSignals, currentSignals, bible) {
  const byKey = new Map();
  for (const signal of historicalSignals || []) {
    if (signal?.archivedSourceAlertBlocked === true || signal?.raw?.archivedSourceAlertBlocked === true) continue;
    if (!isSafePublicSignal(signal)) continue;
    const state = signal.state;
    if (!state) continue;
    const bottle = findBibleRecord(signal, bible)?.canonical || signal.canonicalName || signal.rawName || 'Unknown bottle';
    const source = signal.storeName || signal.locationName || signal.sourceLabel || 'Unknown source';
    const key = [state, bottle, source].join('|');
    const cur = byKey.get(key) || {
      state,
      bottleName: bottle,
      source,
      locationPrecision: signal.locationPrecision || null,
      inventoryObservations: 0,
      watchObservations: 0,
      positiveQuantities: 0,
      firstObservedAt: null,
      lastObservedAt: null,
      sampleSignalIds: []
    };
    const observedAt = signal.observedAt || signal.fetchedAt || null;
    if (signalCanAlertAsInventory(signal) || /store_inventory|warehouse_stock|shipment_snapshot/i.test(String(signal.eventType || ''))) cur.inventoryObservations += 1;
    if (signalCanAlertAsWatch(signal) || /release|lottery|allocated|barrel|event/i.test(String(signal.eventType || ''))) cur.watchObservations += 1;
    if (Number(signal.quantity || signal.storeQty || 0) > 0) cur.positiveQuantities += 1;
    if (observedAt && (!cur.firstObservedAt || observedAt < cur.firstObservedAt)) cur.firstObservedAt = observedAt;
    if (observedAt && (!cur.lastObservedAt || observedAt > cur.lastObservedAt)) cur.lastObservedAt = observedAt;
    if (cur.sampleSignalIds.length < 5) cur.sampleSignalIds.push(signal.key || signal.id || signal.sourceSignalId || null);
    byKey.set(key, cur);
  }
  return [...byKey.values()]
    .filter((trend) => trend.inventoryObservations + trend.watchObservations >= 2 || trend.positiveQuantities >= 2)
    .sort((a, b) => b.positiveQuantities - a.positiveQuantities
      || (b.inventoryObservations + b.watchObservations) - (a.inventoryObservations + a.watchObservations)
      || String(b.lastObservedAt || '').localeCompare(String(a.lastObservedAt || '')))
    .slice(0, 100)
    .map((trend) => ({
      ...trend,
      observationCount: trend.inventoryObservations + trend.watchObservations,
      current: (currentSignals || []).some((signal) => signal.state === trend.state && (signal.canonicalName === trend.bottleName || signal.rawName === trend.bottleName) && (signal.storeName || signal.locationName || signal.sourceLabel) === trend.source),
      trendLabel: trend.inventoryObservations >= 2 ? 'repeated_inventory_or_shipment_signal' : 'repeated_release_watch_signal',
    }));
}

function stateCoverageTier(state) {
  const lifecycle = getStateLifecycle(state.state);
  if (lifecycle?.coverageTier) return lifecycle.coverageTier;
  if (state.coverageTier) return state.coverageTier;
  const precision = state.bestLocationPrecision || state.targetLocationPrecision || 'blocked';
  const strategy = String(state.strategy || '');
  const status = String(state.status || '');
  if (/failed|blocked/i.test(status)) return 'blocked';
  if (/retailer_store_inventory/i.test(strategy) && precision === 'store_level') return 'live_store_inventory';
  if (/license_spine/i.test(strategy)) return 'store_location_watch';
  if (precision === 'store_level') return 'live_store_inventory';
  if (/shipment|warehouse|board_inventory|public_data_portal/i.test(strategy) || precision === 'board_warehouse' || precision === 'board_county') return 'shipment_drop_intelligence';
  if (/catalog|price|brand|product|wholesale_listing/i.test(strategy) || precision === 'statewide_catalog') return 'catalog_watch';
  return 'policy_source_discovery';
}

function stateCoverageTesterValue(coverageTier) {
  if (coverageTier === 'live_store_inventory') return 'Live/store inventory where public source permits.';
  if (coverageTier === 'sparse_live_store_inventory') return 'Sparse exact-store orderability from reviewed first-party retailers; verify before driving.';
  if (coverageTier === 'store_availability_status') return 'Official store availability status; verify before driving.';
  if (coverageTier === 'store_delivery_leads') return 'Official delivery/allocation leads; useful leads, not live shelf stock.';
  if (coverageTier === 'aggregate_inventory_watch') return 'Aggregate inventory, warehouse, or program-watch data; useful context, not exact store shelf stock.';
  if (coverageTier === 'distillery_release_watch') return 'Official distillery gift-shop drops and release-watch pages; distinct from retailer store inventory.';
  if (coverageTier === 'store_location_watch') return 'Licensed store/location coverage and retailer-watch infrastructure; useful for routing users, not bottle inventory yet.';
  if (coverageTier === 'shipment_drop_intelligence') return 'Shipment, warehouse, board, or release intelligence; useful leads but not exact shelf stock.';
  if (coverageTier === 'catalog_watch') return 'Catalog, product, price, brand, or license-document watch; useful context, not inventory.';
  return 'Policy/source-discovery only.';
}

function buildStateCoverage(summary, options = {}) {
  const stateFilter = options.stateFilter || null;
  const states = (summary.states || [])
    .filter((state) => !stateFilter || stateFilter.has(state.state))
    .map((state) => {
      const lifecycle = getStateLifecycle(state.state);
      const coverageTier = stateCoverageTier(state);
      return {
        state: state.state,
        label: lifecycle?.customerLabel || state.label,
        sourceLabel: lifecycle?.sourceLabel || state.sourceLabel || state.label,
        tier: state.tier,
        status: state.status,
        publicStatus: lifecycle?.publicStatus || state.publicStatus || null,
        lifecycle: lifecycle?.lifecycle || state.lifecycle || null,
        signalCount: state.signalCount || 0,
        roadblockCount: state.roadblockCount || 0,
        targetLocationPrecision: state.targetLocationPrecision || null,
        bestLocationPrecision: state.bestLocationPrecision || null,
        strategy: state.strategy || null,
        refinementLevel: lifecycle?.refinementLevel || state.refinementLevel || null,
        customerAreaLabel: lifecycle?.customerAreaLabel || state.customerAreaLabel || null,
        areaOptions: lifecycle?.areaOptions || [],
        customerSummary: lifecycle?.customerSummary || state.customerSummary || null,
        coverageTier
      };
    });
  const counts = states.reduce((acc, state) => {
    acc[state.coverageTier] = (acc[state.coverageTier] || 0) + 1;
    return acc;
  }, {});
  return { counts, states };
}

const SOUTHEAST_STATES = new Set(['NC', 'VA', 'AL', 'WV', 'TN', 'MS', 'KY', 'SC', 'GA', 'FL']);

function publicSignalSummary(signal) {
  return {
    id: signal.id || signal.key || stableId([signal.state, signal.eventType, signal.sourceUrl, signal.rawName || signal.canonicalName]),
    state: signal.state,
    type: signal.eventType || signal.signalType || 'signal',
    source: signal.sourceLabel || signal.source || null,
    sourceUrl: signal.sourceUrl || null,
    bottle: signal.canonicalName || signal.bottleName || signal.rawName || null,
    rawName: signal.rawName || null,
    locationPrecision: signal.locationPrecision || null,
    locationName: signal.locationName || signal.storeName || signal.county || signal.city || null,
    quantity: signal.quantity || signal.warehouseQty || 0,
    confidence: signal.confidence || 0,
    canAlertAsInventory: Boolean(signal.canAlertAsInventory),
    canAlertAsWatch: Boolean(signal.canAlertAsWatch),
    summary: safeString(signal.evidence || signal.readableSummary || signal.inventorySemantics || '', 420)
  };
}

function topSignals(signals, predicate, limit = 5) {
  return signals
    .filter(predicate)
    .sort((a, b) => Boolean(b.canAlertAsInventory) - Boolean(a.canAlertAsInventory) || (b.confidence || 0) - (a.confidence || 0) || (b.quantity || b.warehouseQty || 0) - (a.quantity || a.warehouseQty || 0) || String(b.observedAt || b.fetchedAt || '').localeCompare(String(a.observedAt || a.fetchedAt || '')))
    .slice(0, limit)
    .map(publicSignalSummary);
}

function buildSoutheastReadiness(summary, signals) {
  const stateCoverage = buildStateCoverage(summary, { stateFilter: SITE_ACTIVE_STATE_IDS }).states.filter((state) => SOUTHEAST_STATES.has(state.state));
  const southeastSignals = signals.filter((signal) => SITE_ACTIVE_STATE_IDS.has(signal.state) && SOUTHEAST_STATES.has(signal.state));
  const stateNotes = Object.fromEntries(stateCoverage.map((state) => [state.state, {
    label: state.label,
    status: state.status,
    coverageTier: state.coverageTier,
    signalCount: state.signalCount,
    bestLocationPrecision: state.bestLocationPrecision,
    testerValue: stateCoverageTesterValue(state.coverageTier),
    customerAreaLabel: state.customerAreaLabel || null,
    customerSummary: state.customerSummary || null
  }]));

  return {
    generatedAt: new Date().toISOString(),
    focusStates: stateCoverage.map((state) => state.state),
    counts: stateCoverage.reduce((acc, state) => {
      acc[state.coverageTier] = (acc[state.coverageTier] || 0) + 1;
      return acc;
    }, {}),
    stateNotes,
    bestCurrentSignals: {
      vaStoreInventory: topSignals(southeastSignals, (s) => s.state === 'VA' && s.locationPrecision === 'store_level' && s.canAlertAsInventory, 8),
      ncShipmentAndWarehouse: topSignals(southeastSignals, (s) => s.state === 'NC' && /nc_board_shipment_snapshot|nc_statewide_warehouse_stock/i.test(String(s.eventType || '')), 8),
      alReleaseIntel: topSignals(southeastSignals, (s) => s.state === 'AL' && /release|allocated/i.test(String(s.eventType || '')), 5),
      wvBarrelPicks: topSignals(southeastSignals, (s) => s.state === 'WV' && /barrel|release|allocated/i.test(String(s.eventType || '')), 5),
      tnStoreInventory: topSignals(southeastSignals, (s) => s.state === 'TN' && s.locationPrecision === 'store_level' && s.canAlertAsInventory, 8),
      tnSourceDiscovery: topSignals(southeastSignals, (s) => s.state === 'TN' && /license|policy|document/i.test(String(s.eventType || '')), 5)
    },
    caveat: 'Southeast readiness distinguishes live inventory from shipment/release leads and catalog/license context. Non-inventory sources must not be presented as exact bottle/store availability.'
  };
}

async function exportSiteContractAttempt(rejectedQualityStates) {
  await mkdir(SITE_OUT, { recursive: true });
  const snapshot = await readJson(path.join(OUT, 'current-snapshot.json'), { signals: [] });
  const snapshots = await recentSnapshots();
  console.log(`Site export loaded ${snapshots.length} historical snapshots within the working-set budget.`);
  const summary = await readJson(path.join(OUT, 'summary.json'), {});
  const rejected = new Set(rejectedQualityStates.map((row) => row.state));
  summary.fallbackStateIds = [...new Set([...(summary.fallbackStateIds || []), ...rejected])];
  summary.freshStateIds = (summary.freshStateIds || []).filter((state) => !rejected.has(state));
  summary.states = (summary.states || []).map((state) => rejected.has(state.state)
    ? { ...state, stale: true, status: 'stale_useful_quality_fallback', staleReason: 'State quality admission failed; only prior nonalertable evidence is retained.' }
    : state);
  const biblePayload = await readJson(path.join(OUT, 'bourbon-bible.json'), { records: [] });
  const bible = bibleLookup(biblePayload.records || []);
  const alerts = await readJson(path.join(OUT, 'alert-candidates.json'), { candidates: [] });
  const location = await readJson(path.join(OUT, 'location-hardening.json'), {});
  const officialLocationBible = await readJson(path.join(OUT, 'location-bible-official.json'), { locations: [], sourceReports: [] });
  const rare = await readJson(path.join(OUT, 'rare-signals.json'), {});
  const ncIntelligenceRaw = await readJson(path.join(OUT, 'nc-board-intelligence.json'), null);

  const rawSignals = (snapshot.signals || [])
    .filter((signal) => SITE_ACTIVE_STATE_IDS.has(signal.state))
    .map(enforceArchivedSourceAlertPolicy);
  const activeStateIds = SITE_ACTIVE_STATE_IDS;
  const activeOfficialLocations = (officialLocationBible.locations || []).filter((location) => activeStateIds.has(location.state));
  const signals = enrichNcSingleStoreShipmentSignals(rawSignals, activeOfficialLocations);
  const activeOfficialSourceReports = (officialLocationBible.sourceReports || []).filter((report) => !report.state || activeStateIds.has(report.state));
  const historicalSignals = uniqueHistoricalSignals(snapshots, signals)
    .filter((signal) => activeStateIds.has(signal.state))
    .map(enforceArchivedSourceAlertPolicy);
  const bottles = buildBottles(signals, bible, biblePayload.records || []);
  const currentStores = buildStores(signals);
  const { buildLocationBible } = await import('./location-bible.mjs');
  const currentLocations = buildLocationBible(signals, activeOfficialLocations);
  const previousDrops = await readJson(path.join(PREVIOUS_SITE_OUT, 'drops.json'), []);
  const previousAlertCandidates = await readJson(path.join(PREVIOUS_SITE_OUT, 'alerts.json'), []);
  const currentWvLocationIds = new Set(currentLocations
    .filter((location) => String(location?.state || location?.state_code || '').toUpperCase() === 'WV'
      && (location?.type === 'store' || location?.locationType === 'store'))
    .map((location) => String(location.id)));
  // Partial refreshes replace unattempted projections with the published partitions.
  // Budget only the merged fleet, after its required current evidence is known.
  const deferByteBudget = { enforceByteBudget: false };
  const candidateDrops = buildDrops(historicalSignals, bible, signals, previousDrops, historicalSignals, deferByteBudget);
  const currentDrops = buildDrops(signals, bible, signals, previousDrops, historicalSignals, deferByteBudget);
  const previousLocations = await readJson(path.join(PREVIOUS_SITE_OUT, 'locations.json'), []);
  const previousStores = await readJson(path.join(PREVIOUS_SITE_OUT, 'stores.json'), []);
  const previousEvents = await readJson(path.join(PREVIOUS_SITE_OUT, 'events.json'), []);
  const bootstrapDrops = await readJson(path.join(OUT, 'historical-bootstrap', 'drops.json'), []);
  const previousStateQuality = await loadComparableStateQualityBaseline(PREVIOUS_SITE_OUT);
  const previousStateHealth = await readJson(path.join(PREVIOUS_SITE_OUT, 'state-health.json'), null);
  const detectedFallbackStateIds = detectDropCollapseFallbacks(previousStateQuality, currentDrops, summary.attemptedStateIds || []);
  const tennesseeStateReport = detectedFallbackStateIds.includes('TN')
    ? await readJson(path.join(OUT, 'states', 'TN.json'), null)
    : null;
  const tennesseePartialFallbackStateIds = detectedFallbackStateIds.includes('TN')
    && (summary.attemptedStateIds || []).includes('TN')
    && canPublishTennesseePartialEvidenceFallback({
      stateReport: tennesseeStateReport,
      drops: currentDrops.filter((drop) => String(drop.state || drop.state_code || '').toUpperCase() === 'TN'),
    })
      ? ['TN']
      : [];
  const partialFallbackStateIds = [...new Set([
    ...(summary.partialFallbackStateIds || []).map((state) => String(state).toUpperCase()),
    ...tennesseePartialFallbackStateIds,
  ])].sort();
  const fullFallbackStateIds = detectedFallbackStateIds.filter((state) => !partialFallbackStateIds.includes(state));
  if (process.env.BOURBON_SIGNAL_DEBUG_PARTIAL_REFRESH === '1') {
    const debugCounts = Object.fromEntries([...new Set((summary.attemptedStateIds || []).map((state) => String(state).toUpperCase()))].map((state) => [state, currentDrops.filter((drop) => String(drop.state || drop.state_code || '').toUpperCase() === state).length]));
    console.warn(JSON.stringify({ attemptedStateIds: summary.attemptedStateIds, previousDropCounts: Object.fromEntries((previousStateQuality?.states || []).map((state) => [state.state, state.dropCount ?? state.input?.dropCount ?? 0])), currentDropCounts: debugCounts, detectedFallbackStateIds }));
  }
  if (fullFallbackStateIds.length) console.warn(`Site export preserved last-good customer lanes after drop collapse: ${fullFallbackStateIds.join(', ')}`);
  if (partialFallbackStateIds.length) console.warn(`Site export published bounded current evidence and retained missing prior rows as stale context: ${partialFallbackStateIds.join(', ')}`);
  summary.fallbackStateIds = [...new Set([...(summary.fallbackStateIds || []), ...fullFallbackStateIds])].sort();
  summary.partialFallbackStateIds = partialFallbackStateIds;
  const fallbackStateIds = new Set(summary.fallbackStateIds);
  const freshRunDrops = selectFreshRunDrops({ drops: currentDrops, freshStateIds: summary.freshStateIds });
  const customerEvidenceAsOf = Date.now();
  const refreshedDrops = mergePartialRefreshDrops({
    previousDrops,
    currentDrops: candidateDrops,
    currentSourceDrops: currentDrops,
    partialRefresh: summary.partialRefresh === true,
    attemptedStateIds: summary.attemptedStateIds || [],
    fallbackStateIds: summary.fallbackStateIds,
    partialFallbackStateIds: summary.partialFallbackStateIds,
    now: customerEvidenceAsOf,
    isSafePartialRetainedRow: (drop) => String(drop.state || drop.state_code || '').toUpperCase() !== 'TN'
      || isTennesseeRetailerSignalIdentity(drop),
  });
  let budgetOmittedFallbackStateIds = [...(refreshedDrops.budgetOmittedFallbackStateIds || [])];
  const locations = mergePartialRefreshLocations({
    previousLocations,
    currentLocations,
    partialRefresh: summary.partialRefresh === true,
    attemptedStateIds: summary.attemptedStateIds || [],
    fallbackStateIds: summary.fallbackStateIds || [],
    isSafeRetainedLocation: (location) => String(location?.state || location?.state_code || '').toUpperCase() !== 'WV'
      || currentWvLocationIds.has(String(location?.id)),
  }).filter((location) => isActiveCustomerStateRow(location, activeStateIds));
  const stores = mergePartialRefreshStores({
    previousStores,
    currentStores,
    partialRefresh: summary.partialRefresh === true,
    attemptedStateIds: summary.attemptedStateIds || [],
    fallbackStateIds: summary.fallbackStateIds || [],
  }).filter((store) => isActiveCustomerStateRow(store, activeStateIds));
  const historicalBoardDrops = mergeHistoricalBoardShipmentDrops({
    currentDrops: refreshedDrops,
    currentSourceDrops: freshRunDrops,
    previousDrops,
    bootstrapDrops,
    historyDays: HISTORY_DAYS,
    // History enrichment can grow a nearly full payload. Apply the final budget
    // after both merges, when fresh evidence and whole fallback partitions can
    // be prioritized over optional history.
    enforceByteBudget: false,
  });
  const timelineDrops = mergeHistoricalTimelineDrops({
    previousDrops,
    historyDays: HISTORY_DAYS,
    currentDrops: historicalBoardDrops,
    enforceByteBudget: false,
  })
    .filter((drop) => isActiveCustomerStateRow(drop, activeStateIds) && !unsafeNcStoreIdentity(drop));
  const publishableDrops = filterPublishableTennesseeInventory(timelineDrops, { now: new Date(customerEvidenceAsOf).toISOString() });
  const drops = enforceCustomerDropByteBudget(publishableDrops, {
    fallbackStateIds: summary.fallbackStateIds || [],
    omittedFallbackStateIds: budgetOmittedFallbackStateIds,
    now: customerEvidenceAsOf,
  });
  budgetOmittedFallbackStateIds = [...(drops.budgetOmittedFallbackStateIds || [])];
  summary.budgetOmittedFallbackStateIds = budgetOmittedFallbackStateIds;
  if (budgetOmittedFallbackStateIds.length) {
    console.warn(`Complete stale fallback drop partitions omitted to keep current evidence within the customer byte budget: ${budgetOmittedFallbackStateIds.join(', ')}.`);
  }
  const events = mergeScheduledFallbackEvents({
    previousEvents,
    currentEvents: buildEvents(historicalSignals, bible),
    fallbackStateIds: summary.fallbackStateIds || [],
    partialRefresh: summary.partialRefresh === true,
    attemptedStateIds: summary.attemptedStateIds || [],
  }).filter((event) => isActiveCustomerStateRow(event, activeStateIds));
  const alertableCurrentDrops = freshRunDrops.filter((drop) => !fallbackStateIds.has(String(drop.state || drop.state_code || '').toUpperCase()));
  const freshReportedAlertCandidates = selectFreshRunDrops({ drops: alerts.candidates, freshStateIds: summary.freshStateIds });
  const reportedAlertCandidates = bindReportedInventoryAlertsToPublicDrops(buildAlerts({ candidates: freshReportedAlertCandidates.filter((candidate) => activeStateIds.has(candidate.state) && !fallbackStateIds.has(String(candidate.state).toUpperCase())) }), alertableCurrentDrops);
  const currentInventoryAlertCandidates = buildCurrentInventoryAlertsFromDrops(alertableCurrentDrops);
  const regionalWatchAlertCandidates = buildRegionalWatchAlertsFromDrops(alertableCurrentDrops);
  const alertCandidates = uniqueBy([...reportedAlertCandidates, ...regionalWatchAlertCandidates, ...buildAnnouncementAlerts(events).filter(c => activeStateIds.has(c.state) && !fallbackStateIds.has(c.state)), ...currentInventoryAlertCandidates].map(applyAlertPolicyToCandidate), (candidate) => candidate.dedupeKey || candidate.id)
    .filter((candidate) => candidate.eligibleForDelivery)
    .sort(alertCandidateSort);
  const cappedAlertCandidates = preservePartialRefreshOpportunities({
    previousCandidates: previousAlertCandidates,
    currentCandidates: capAlertCandidatesByState(alertCandidates, 1000, 200),
    currentDrops,
    partialRefresh: summary.partialRefresh === true,
    attemptedStateIds: summary.attemptedStateIds || [],
  });
  const historicalTrends = buildHistoricalTrends(historicalSignals, signals, bible);
  const generatedAt = new Date().toISOString();
  const engineGeneratedAt = summary.generatedAt || snapshot.generatedAt || generatedAt;
  const runIdentity = {
    runId: stableId(['site-export', engineGeneratedAt, generatedAt, signals.length]),
    generatedAt,
    engineGeneratedAt,
  };
  const previousStats = await readJson(path.join(PREVIOUS_SITE_OUT, 'stats.json'), {});
  const summaryStatesById = new Map((summary.states || []).filter((state) => activeStateIds.has(state.state)).map((state) => [state.state, state]));
  const activeSummaryStates = [...activeStateIds].map((stateId) => summaryStatesById.get(stateId) || {
    state: stateId,
    label: getStateLifecycle(stateId)?.customerLabel || stateId,
    sourceLabel: getStateLifecycle(stateId)?.sourceLabel || stateId,
    tier: null,
    status: 'awaiting_current_source_run',
    stale: false,
    sourceCount: 0,
    signalCount: 0,
    roadblockCount: 0,
    targetLocationPrecision: null,
    bestLocationPrecision: null,
    strategy: getStateLifecycle(stateId)?.lifecycle || null,
    publicStatus: getStateLifecycle(stateId)?.publicStatus || null,
    lifecycle: getStateLifecycle(stateId)?.lifecycle || null,
    coverageTier: getStateLifecycle(stateId)?.coverageTier || null,
    refinementLevel: getStateLifecycle(stateId)?.refinementLevel || null,
    customerAreaLabel: getStateLifecycle(stateId)?.customerAreaLabel || null,
    customerSummary: getStateLifecycle(stateId)?.customerSummary || null
  });
  const stateCoverage = buildStateCoverage({ ...summary, states: activeSummaryStates }, { stateFilter: activeStateIds });
  const southeastReadiness = buildSoutheastReadiness({ ...summary, states: activeSummaryStates }, signals);
  const stateQualityInputs = buildStateQualityInputs({ stateCoverage, drops: currentDrops, alerts: cappedAlertCandidates });
  const candidateStateQuality = buildStateQualityScorecard(stateQualityInputs, { generatedAt });
  const qualityFallbackStateIds = [...new Set(summary.fallbackStateIds || [])].sort();
  const qualitySummary = { ...summary, fallbackStateIds: qualityFallbackStateIds };
  let stateQuality = mergePartialRefreshStateQuality(previousStateQuality, candidateStateQuality, qualitySummary);
  if (budgetOmittedFallbackStateIds.length) {
    stateQuality = { ...stateQuality, budgetOmittedFallbackStateIds };
  }
  if (partialFallbackStateIds.length) {
    const currentByState = new Map((candidateStateQuality.states || []).map((state) => [String(state.state).toUpperCase(), state]));
    stateQuality = {
      ...stateQuality,
      partialFallbackStateIds,
      states: (stateQuality.states || []).map((state) => {
        const stateId = String(state.state).toUpperCase();
        if (!partialFallbackStateIds.includes(stateId)) return state;
        const current = currentByState.get(stateId);
        return {
          ...state,
          status: 'partial_fallback_current_plus_stale',
          partialFallback: true,
          currentScore: current?.score ?? null,
          currentInput: current?.input ?? null,
        };
      }),
    };
  }
  const comparisonFallbackStateIds = [...new Set([
    ...qualityFallbackStateIds,
    ...partialFallbackStateIds,
  ])].sort();
  const comparisonAttemptedStateIds = (summary.attemptedStateIds || [])
    .map((state) => String(state).toUpperCase())
    .filter((state) => !comparisonFallbackStateIds.includes(state));
  const comparisonSummary = {
    ...summary,
    attemptedStateIds: comparisonAttemptedStateIds,
    fallbackStateIds: comparisonFallbackStateIds,
  };
  const attemptedQualityStates = summary.partialRefresh === true
    ? new Set(comparisonAttemptedStateIds)
    : null;
  const scopedStateQuality = scopeStateQualityForRefresh(stateQuality, comparisonSummary);
  const comparableStateQuality = comparisonFallbackStateIds.length
    ? {
        ...scopedStateQuality,
        states: (scopedStateQuality.states || []).filter((state) =>
          !comparisonFallbackStateIds.includes(String(state.state).toUpperCase())),
      }
    : scopedStateQuality;
  const stateQualityRegression = compareStateQuality(previousStateQuality, comparableStateQuality);
  if (previousStateQuality?.baselineMigration) stateQuality.baselineMigration = previousStateQuality.baselineMigration;
  if (attemptedQualityStates) {
    stateQualityRegression.warnings.push(`Partial refresh quality comparison limited to attempted states: ${[...attemptedQualityStates].sort().join(', ') || 'none'}.`);
  }
  stateQuality.regression = stateQualityRegression;
  stateQuality.runId = runIdentity.runId;
  stateQuality.engineGeneratedAt = runIdentity.engineGeneratedAt;
  stateQuality.rejectedPartitions = rejectedQualityStates;
  if (!stateQualityRegression.ok) {
    const failures = rejectedStateQualityPartitions(previousStateQuality, comparableStateQuality);
    if (!failures.length || failures.some((row) => rejected.has(row.state))) {
      throw new Error(`State quality regression could not be isolated: ${stateQualityRegression.failures.join(' ')}`);
    }
    const excluded = new Set([...comparisonFallbackStateIds, ...failures.map(row => row.state)]);
    const attempted = summary.attemptedStateIds || summary.freshStateIds || [];
    if (!attempted.some(state => !excluded.has(String(state).toUpperCase()))) {
      throw new Error(`State quality regression blocked site export: no admitted attempted partition. ${stateQualityRegression.failures.join(' ')}`);
    }
    console.warn(`State quality rejected candidate partitions; retaining stale last-good evidence: ${failures.map((row) => row.state).join(', ')}.`);
    // Nothing has been written yet. Return only the rejected states so the
    // next attempt can rebuild without retaining this attempt's artifacts.
    return failures;
  }
  const historicalSignalCount = Math.max(historicalSignals.length, Number(previousStats.historicalSignalCount || 0));
  const ncBoardCoverageSummary = buildNcBoardCoverageSummary(locations, ncIntelligenceRaw);
  const ncSourceLedger = buildNcSourceLedger(locations, ncIntelligenceRaw);
  const stateReports = (await Promise.all([...activeStateIds]
    .sort()
    .map((state) => readJson(path.join(OUT, 'states', `${state}.json`), null))))
    .filter(Boolean);
  const scheduledVerification = await readJson(path.join(OUT, 'scheduled-state-verification.json'), null);
  const operatingInput = {
    activeStateIds,
    summary,
    stateCoverage,
    drops,
    quality: stateQuality,
    previousQuality: previousStateQuality,
    stateReports,
    scheduledVerification,
    previous: previousStateHealth,
    generatedAt,
    previousPublishedAt: previousStats.generatedAt || null,
  };
  let stateOperating = buildStateOperatingContract({ ...operatingInput, alerts: cappedAlertCandidates });
  const nonAlertableStateIds = new Set(stateOperating.states
    .filter(requiresStateAlertSuppression)
    .map((state) => state.state));
  const publishedAlertCandidates = cappedAlertCandidates.filter((candidate) => !nonAlertableStateIds.has(String(candidate.state).toUpperCase()));
  if (publishedAlertCandidates.length !== cappedAlertCandidates.length) {
    stateOperating = buildStateOperatingContract({ ...operatingInput, alerts: publishedAlertCandidates });
  }
  stateOperating = attachRunIdentity(stateOperating, runIdentity);
  const operatingHealthCounts = stateOperating.summary.healthCounts;
  const operatingDegradedStates = stateOperating.states.filter((state) => state.health !== 'healthy');
  const stats = {
    contractVersion: CONTRACT_VERSION,
    ...runIdentity,
    stateCount: activeSummaryStates.length,
    signalCount: signals.length,
    historicalSignalCount,
    historyDays: HISTORY_DAYS,
    snapshotCount: snapshots.length,
    bottleCount: bottles.length,
    bibleRecordCount: biblePayload.count || (biblePayload.records || []).length,
    storeCount: stores.length,
    locationCount: locations.length,
    officialLocationCount: activeOfficialLocations.length,
    preloadedLocationCount: locations.filter((location) => !location.hasSignals).length,
    dropCount: drops.length,
    eventCount: events.length,
    historicalTrendCount: historicalTrends.length,
    alertCandidateCount: publishedAlertCandidates.length,
    roadblockCount: summary.roadblockCount || 0,
    refreshHealth: {
      contractVersion: stateOperating.contractVersion,
      degradedStateCount: operatingHealthCounts.degraded + operatingHealthCounts.stale_useful + operatingHealthCounts.blocked,
      staleStateCount: operatingHealthCounts.stale_useful,
      failedStateCount: operatingHealthCounts.blocked,
      healthCounts: operatingHealthCounts,
      retryStateIds: stateOperating.summary.retryStateIds,
      blockedStateIds: stateOperating.summary.blockedStateIds,
      budgetOmittedFallbackStateIds,
      states: stateOperating.states,
      degradedStates: operatingDegradedStates.map((state) => ({
        state: state.state,
        status: state.health,
        stale: state.health === 'stale_useful',
        staleReason: state.fallback.reason || state.anomalyCodes.join(', ') || null,
        reasons: [...state.anomalyCodes],
        previousFinishedAt: state.collection.lastSuccessAt,
        staleFallbackAt: state.lastPublicationAt,
      }))
    },
    statesAtTargetPrecision: activeSummaryStates.filter((state) => precisionRank(state.bestLocationPrecision || 'blocked') >= precisionRank(state.targetLocationPrecision || 'blocked')).length,
    rareStatesVerified: Array.isArray(rare.states) ? rare.states.filter((s) => s.status === 'verified_3_rare_signals').length : null,
    stateCoverage,
    stateQuality: stateQuality.summary,
    southeastReadiness,
    ncBoardIntelligence: ncBoardCoverageSummary,
    locationBibleSources: activeOfficialSourceReports,
    historicalTrends: historicalTrends.slice(0, 25),
    sourceCaveat: 'Standalone engine export only. Candidate alerts are not sent to users until app integration and alert policy are explicitly enabled.'
  };

  const manifest = {
    contractVersion: CONTRACT_VERSION,
    ...runIdentity,
    files: {
      stats: 'stats.json',
      bottles: 'bottles.json',
      stores: 'stores.json',
      locations: 'locations.json',
      drops: 'drops.json',
      stateDrops: 'states/index.json',
      events: 'events.json',
      alerts: 'alerts.json',
      stateHealth: 'state-health.json',
      stateQuality: 'state-quality.json',
      historicalTrends: 'historical-trends.json',
      ncIntelligence: 'nc-intelligence.json'
    },
    historyDays: HISTORY_DAYS,
    snapshotCount: snapshots.length,
    schemas: {
      bottle: Object.keys(bottles[0] || {}),
      store: Object.keys(stores[0] || {}),
      location: Object.keys(locations[0] || {}),
      drop: Object.keys(drops[0] || {}),
      event: Object.keys(events[0] || {}),
      alert: Object.keys(publishedAlertCandidates[0] || {}),
      historicalTrend: Object.keys(historicalTrends[0] || {})
    }
  };

  const stateDropPartitions = buildStateDropPartitions(drops, {
    contractVersion: CONTRACT_VERSION,
    generatedAt,
    activeStates: [...activeStateIds],
  });
  Object.assign(stateDropPartitions.index, runIdentity);
  for (const payload of stateDropPartitions.payloads.values()) Object.assign(payload, runIdentity);
  const partitionVerification = verifyStateDropPartitions(drops, stateDropPartitions);
  if (!partitionVerification.ok) {
    throw new Error(`State drop partition verification failed: ${partitionVerification.errors.join(' ')}`);
  }
  manifest.statePartitions = stateDropPartitions.index.states;

  const artifactPayloads = {
    manifest,
    stats,
    bottles: attachRunIdentity({ contractVersion: CONTRACT_VERSION, count: bottles.length, bottles }, runIdentity),
    stores: attachRunIdentity({ contractVersion: CONTRACT_VERSION, count: stores.length, stores }, runIdentity),
    locations: attachRunIdentity({ contractVersion: CONTRACT_VERSION, count: locations.length, locations }, runIdentity),
    drops: attachRunIdentity({ contractVersion: CONTRACT_VERSION, count: drops.length, drops }, runIdentity),
    events: attachRunIdentity({ contractVersion: CONTRACT_VERSION, count: events.length, events }, runIdentity),
    alerts: attachRunIdentity({ contractVersion: CONTRACT_VERSION, count: publishedAlertCandidates.length, alerts: publishedAlertCandidates }, runIdentity),
    stateHealth: stateOperating,
    stateQuality,
    historicalTrends: attachRunIdentity({ contractVersion: CONTRACT_VERSION, historyDays: HISTORY_DAYS, count: historicalTrends.length, trends: historicalTrends }, runIdentity),
    stateIndex: stateDropPartitions.index,
  };
  if (ncIntelligenceRaw) artifactPayloads.ncIntelligence = attachRunIdentity({ contractVersion: CONTRACT_VERSION, ...ncIntelligenceRaw, sourceLedger: ncSourceLedger }, runIdentity);
  const coherence = verifyRunCoherence(artifactPayloads, runIdentity);
  if (!coherence.ok) throw new Error(`Site artifact run coherence failed: ${coherence.errors.join(' ')}`);

  await rm(path.join(SITE_OUT, 'states'), { recursive: true, force: true });
  await mkdir(path.join(SITE_OUT, 'states'), { recursive: true });
  await writeFile(path.join(SITE_OUT, 'states', 'index.json'), JSON.stringify(stateDropPartitions.index, null, 2));
  for (const [state, payload] of stateDropPartitions.payloads) {
    const stateDir = path.join(SITE_OUT, 'states', state);
    await mkdir(stateDir, { recursive: true });
    await writeFile(path.join(stateDir, 'drops.json'), JSON.stringify(payload, null, 2));
  }
  await writeFile(path.join(SITE_OUT, 'manifest.json'), JSON.stringify(artifactPayloads.manifest, null, 2));
  await writeFile(path.join(SITE_OUT, 'stats.json'), JSON.stringify(artifactPayloads.stats, null, 2));
  await writeFile(path.join(SITE_OUT, 'bottles.json'), JSON.stringify(artifactPayloads.bottles, null, 2));
  await writeFile(path.join(SITE_OUT, 'stores.json'), JSON.stringify(artifactPayloads.stores, null, 2));
  await writeFile(path.join(SITE_OUT, 'locations.json'), JSON.stringify(artifactPayloads.locations, null, 2));
  await writeFile(path.join(SITE_OUT, 'drops.json'), serializeCustomerDropPayload(artifactPayloads.drops));
  await writeFile(path.join(SITE_OUT, 'events.json'), JSON.stringify(artifactPayloads.events, null, 2));
  await writeFile(path.join(SITE_OUT, 'alerts.json'), JSON.stringify(artifactPayloads.alerts, null, 2));
  await writeFile(path.join(SITE_OUT, 'state-health.json'), JSON.stringify(artifactPayloads.stateHealth, null, 2));
  await writeFile(path.join(SITE_OUT, 'state-quality.json'), JSON.stringify(artifactPayloads.stateQuality, null, 2));
  await writeFile(path.join(SITE_OUT, 'historical-trends.json'), JSON.stringify(artifactPayloads.historicalTrends, null, 2));
  if (artifactPayloads.ncIntelligence) await writeFile(path.join(SITE_OUT, 'nc-intelligence.json'), JSON.stringify(artifactPayloads.ncIntelligence, null, 2));

  console.log(`Site contract export: ${bottles.length} bottles, ${stores.length} stores, ${locations.length} locations, ${drops.length} drops, ${events.length} events, ${publishedAlertCandidates.length} alert candidates -> out/site/`);
}

async function main() {
  const rejectedQualityStates = [];
  for (;;) {
    const failures = await exportSiteContractAttempt(rejectedQualityStates);
    if (!failures) return;
    rejectedQualityStates.push(...failures);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  main().catch((error) => { console.error(error); process.exit(1); });
}
