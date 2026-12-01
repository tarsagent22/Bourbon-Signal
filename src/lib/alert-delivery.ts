import { standardBottleName } from "../../shared/standard-bottle-identity.ts";
import { RADAR_GROUPED_PUSH_MIN_WATCHED_AREAS } from "../../shared/radar-grouped-push";
import { readOwnerBottleRecords } from "@/lib/owner-admin-repository";
import { expandCorrectedWatchNames } from "@/lib/admin-watch-aliases";
import { createBottleMuteMatcher } from "@/lib/bottle-mutes";
import { readBottleMutes } from "@/lib/bottle-mutes-repository";
import { getBourbonBible } from "@/lib/bourbonBible";
import { createHash, randomUUID } from "node:crypto";
import { render } from "@react-email/render";
import { invokeSourceProvider } from "@/lib/source-lane";
import { pollRuntimeSourceLanes, mergeRuntimeSourceCandidates, runtimeSourceCandidatesStillValid, traceRuntimeSourceCandidates, persistRuntimeSourceDemand } from "@/lib/source-lane-runtime";
import { classifyCompanyMember } from "@/lib/company-control-room";
import { clerkClient } from "@clerk/nextjs/server";
import { PaidDropAlertEmail } from "@/components/emails/PaidDropAlertEmail";
import { ALERT_FROM, ALERT_REPLY_TO, getResendClient } from "@/lib/email-alerts";
import { getServerEntitlements } from "@/lib/server-entitlements";
import { alertRarityIsSelected, buildAlertId, normalizeAlertRarityTier, normalizeNotificationPreferences, type EmailAlertMode, type MemberAlertRecord, type SmsAlertMode } from "@/lib/notification-preferences";
import { readSiteExport, readSiteExportResult } from "@/lib/site-engine-contract";
import {
  ALERT_FRESHNESS_HARD_CAP_HOURS,
  COMMUNITY_ALERT_FRESHNESS_HARD_CAP_HOURS,
  alertFreshnessIsDeliverable,
  evaluateAlertSnapshotSafety,
  resolveAlertFreshnessCapHours,
  signalFreshnessHoursAt,
} from "@/lib/alert-run-safety";
import { getActiveEngineStateName } from "@/lib/activeStates";
import { geographyState } from "@/lib/geography-directory";
import { locationMatchesAny, normalizeStateCodeParam } from "@/lib/location-normalization";
import { formatSmsAlert, isExactStoreSmsLocation } from "@/lib/sms-alert-copy";
import {
  enumerateUnderlyingAlertChildren,
  selectUnseenUnderlyingAlertChildren,
  stableGroupedAlertDedupeKey,
  stableUnderlyingAlertKey,
  withAvailabilityEpisodeIdentity,
} from "@/lib/alert-dedupe";
import { alertQueueDatabaseConfigured, createProductionAlertQueueRepository } from "@/lib/alert-queue/runtime";
import { durablePushTicketBindings, ownedPushDevices, sendOwnedExpoPushMessages } from "@/lib/push-ownership";
import { reserveAlertDeliveryBatch, type AlertQueueMode } from "@/lib/alert-queue/delivery-gate";
import type { AlertCandidateRecord, AlertChannel } from "@/lib/alert-queue/repository";
import { ensureAlertDeliveryIdentityV2 } from "@/lib/alert-queue/clerk-migration";
import { compactClerkAlertDelivery } from "@/lib/alert-queue/clerk-alert-metadata";
import { alertDeliveryWindowStatus, isWithinMemberAlertDeliveryWindow, memberAlertLocalDay, normalizeAlertDeliveryTimeZone } from "@/lib/alert-delivery-window";
import { californiaAreaMatchesFields, matchedCaliforniaArea, normalizeCaliforniaAreas } from "@/lib/california-area";
import { nevadaAreaMatchesFields, normalizeNevadaAreas } from "@/lib/nevada-area";
import { matchedNewYorkArea, newYorkAreaMatchesFields, normalizeNewYorkAreas } from "@/lib/new-york-area";
import { matchedColoradoArea, coloradoAreaMatchesFields, normalizeColoradoAreas } from "@/lib/colorado-area";
import { firstAlertCreatedMetadata } from "@/lib/member-activation";
import { buildExpoPushMessages, disablePushTokens, enabledPushTokens, pushPreferenceProjectionAllowsDelivery, sendExpoPushMessages } from "@/lib/push-devices";
import { createProductionPushOutbox, drainPushOutbox } from "@/lib/alert-queue/push-outbox";
import { readUnqueuedGroupedMemberAlerts } from "@/lib/alert-queue/grouped-member-inbox";
import {
  CHARLOTTE_METRO_BOARD_GROUP,
  demandMetroAreaMatchesFields,
  demandMetroBoardGroupMatchesFields,
  normalizeDemandMetroAreas,
  normalizeNcBoardPreferences,
} from "@/lib/demand-metro-areas";
import { matchedNcAbcBoardPreference, ncAbcBoardPreferencesMatch } from "@/lib/nc-abc-boards";
import { buildCommunityAlertCandidates, canonicalCommunityStoreKey, COMMUNITY_ALERT_FRESHNESS_HOURS, qualifyCommunitySighting, type CanonicalCommunityStore } from "@/lib/community-alert-candidates";
import { createCommunitySightingsRepository } from "@/lib/community-sightings-repository";
import { CommunitySafetyRepository } from "@/lib/community-safety";
import { candidateMatchesMonitoringScopes } from "@/lib/monitoring-scope-matcher";
import { monitoringScopesFromPreferences, type MonitoringScope } from "@/lib/monitoring-scopes";
import { readSightingStoreDirectory } from "@/lib/sighting-store-directory";
import { normalizeDropSignal } from "@/lib/signals/signal-contract";

export interface AreaPreferences {
  states: string[];
  ncBoards: string[];
  gaAreas: string[];
  tnAreas: string[];
  vaCities: string[];
  ohCities: string[];
  iaCities: string[];
  idCities: string[];
  scAreas: string[];
  caAreas: string[];
  nvAreas: string[];
  nyAreas: string[];
  coAreas: string[];
  paCounties: string[];
  paStores: string[];
  monitoringScopes?: MonitoringScope[];
}

export interface BottleAlertPreferences {
  bottleNames: string[];
  bottleKeys: string[];
}

type CandidateAlert = Record<string, unknown>;

type DeliveryRecord = {
  dedupeKey: string;
  underlyingStableKeys?: string[];
  deliveredAt: string;
  channel?: "email" | "sms";
  emailMode?: EmailAlertMode | null;
  smsMode?: SmsAlertMode | null;
  messageId: string | null;
  status?: string | null;
};

type AlertDeliveryMetadata = {
  dedupeIdentityVersion?: number;
  recent?: DeliveryRecord[];
  onSiteBaselineDedupeKeys?: string[];
  emailBaselineDedupeKeys?: string[];
  smsBaselineDedupeKeys?: string[];
  lastOnSiteBaselineAt?: string;
  lastEmailBaselineAt?: string;
  lastSmsBaselineAt?: string;
  lastRunAt?: string;
};

type AlertInboxMetadata = {
  recent: MemberAlertRecord[];
  lastSyncedAt?: string;
};

const MAX_RECENT_DELIVERIES_PER_USER = 250;
const MAX_RECENT_ONSITE_ALERTS_PER_USER = 100;
const configuredDeliveryUsers = Number(process.env.ALERT_DELIVERY_MAX_USERS ?? 500);
const MAX_DELIVERY_USERS = Number.isFinite(configuredDeliveryUsers) ? Math.min(5000, Math.max(0, Math.floor(configuredDeliveryUsers))) : 0;
const MAX_RECIPIENT_SCAN_USERS = 5000;
const MAX_EMAILS_PER_RUN = Number(process.env.ALERT_DELIVERY_MAX_EMAILS_PER_RUN || 250);
const MAX_EMAILS_PER_USER = Number(process.env.ALERT_DELIVERY_MAX_EMAILS_PER_USER || 1);
const MAX_SMS_PER_RUN = Number(process.env.ALERT_DELIVERY_MAX_SMS_PER_RUN || 25);
const MAX_SMS_PER_USER = Number(process.env.ALERT_DELIVERY_MAX_SMS_PER_USER || 1);
const MAX_ONSITE_ALERTS_PER_USER = Number(process.env.ALERT_DELIVERY_MAX_ONSITE_ALERTS_PER_USER || 1);
const CANDIDATE_POOL_PER_USER = Number(process.env.ALERT_DELIVERY_CANDIDATE_POOL_PER_USER || 25);
const ALERT_DELIVERY_ENABLED = process.env.ALERT_DELIVERY_ENABLED === "1";
const ALERT_ONSITE_DELIVERY_ENABLED = ALERT_DELIVERY_ENABLED || process.env.ALERT_ONSITE_DELIVERY_ENABLED === "1";
const ALERT_EMAIL_DELIVERY_ENABLED: boolean = retiredAlertDeliveryEnabled();
const ALERT_SMS_DELIVERY_ENABLED: boolean = retiredAlertDeliveryEnabled();
function retiredAlertDeliveryEnabled(): boolean { return false; }
const ALERT_REALTIME_MAX_FRESHNESS_CONFIGURED_HOURS = Number(process.env.ALERT_REALTIME_MAX_FRESHNESS_HOURS);
const ALERT_REALTIME_MAX_FRESHNESS_HOURS = resolveAlertFreshnessCapHours(ALERT_REALTIME_MAX_FRESHNESS_CONFIGURED_HOURS);
const ALERT_EMAIL_MAX_FRESHNESS_HOURS = resolveAlertFreshnessCapHours(Number(process.env.ALERT_EMAIL_MAX_FRESHNESS_HOURS || ALERT_REALTIME_MAX_FRESHNESS_HOURS));
const ALERT_SMS_MAX_FRESHNESS_HOURS = resolveAlertFreshnessCapHours(Number(process.env.ALERT_SMS_MAX_FRESHNESS_HOURS || ALERT_REALTIME_MAX_FRESHNESS_HOURS));
const ALERT_EMAIL_ALLOWED_RECIPIENTS = toStrings(process.env.ALERT_EMAIL_ALLOWED_RECIPIENTS?.split(",")).map((email) => email.toLowerCase());
const ALERT_SMS_ALLOWED_RECIPIENTS = toStrings(process.env.ALERT_SMS_ALLOWED_RECIPIENTS?.split(",")).map(normalizePhoneNumber).filter(Boolean);
const ALERT_SAFE_SUBJECT_PREFIX = "fresh signal detected";

function asString(value: unknown, fallback = "") {
  return typeof value === "string" ? value : fallback;
}

function asNumber(value: unknown, fallback = 0) {
  return typeof value === "number" && Number.isFinite(value) ? value : fallback;
}

function asBoolean(value: unknown) {
  return value === true;
}

export async function isolatePushChannelFailure(
  stage: "initialize" | "drain" | "enqueue",
  operation: () => Promise<void>,
  report: (message: string) => void,
) {
  try {
    await operation();
    return true;
  } catch (error) {
    report(`push ${stage} failed: ${error instanceof Error ? error.message : String(error)}`);
    return false;
  }
}

function toStrings(value: unknown) {
  return Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
}

export function normalizeAreaPrefs(input: unknown, explicitScopes?: unknown): AreaPreferences {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const normalized: AreaPreferences = {
    states: Array.from(new Set(toStrings(source.states).map((state) => normalizeStateCodeParam(state)).filter((state): state is string => Boolean(state && geographyState(state))))),
    ncBoards: normalizeNcBoardPreferences(source.ncBoards),
    gaAreas: normalizeDemandMetroAreas("GA", source.gaAreas),
    tnAreas: normalizeDemandMetroAreas("TN", source.tnAreas),
    vaCities: toStrings(source.vaCities),
    ohCities: toStrings(source.ohCities),
    iaCities: toStrings(source.iaCities),
    idCities: toStrings(source.idCities),
    scAreas: toStrings(source.scAreas),
    caAreas: normalizeCaliforniaAreas(source.caAreas),
    nvAreas: normalizeNevadaAreas(source.nvAreas),
    nyAreas: normalizeNewYorkAreas(source.nyAreas),
    coAreas: normalizeColoradoAreas(source.coAreas),
    paCounties: toStrings(source.paCounties),
    paStores: toStrings(source.paStores),
  };
  normalized.monitoringScopes = monitoringScopesFromPreferences(normalized, explicitScopes);
  return normalized;
}

export function normalizeBottleAlertPreferences(input: unknown): BottleAlertPreferences {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  return {
    bottleNames: uniqueStrings(toStrings(source.bottleNames)).slice(0, 100),
    bottleKeys: uniqueStrings(toStrings(source.bottleKeys).map(normalizeBottleKey)).slice(0, 100),
  };
}

function uniqueStrings(values: string[]) {
  return Array.from(new Set(values.map((value) => value.trim()).filter(Boolean)));
}

function stableHash(value: string) {
  return createHash("sha256").update(value).digest("hex").slice(0, 24);
}

function normalizePhoneNumber(value: string) {
  const trimmed = value.trim();
  if (!trimmed) return "";
  const digits = trimmed.replace(/\D/g, "");
  if (trimmed.startsWith("+") && digits.length >= 10 && digits.length <= 15) return `+${digits}`;
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return "";
}

function normalizeBottleKey(value: string) {
  return value.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function stateLabel(state: string) {
  return geographyState(state)?.name || getActiveEngineStateName(state) || state || "your area";
}

export async function readAlertCandidates() {
  return (await readAlertCandidateBatch()).candidates;
}

export async function readAlertCandidateBatch(dryRun = true) {
  const result = await readSiteExportResult("alerts");
  let communityCandidates: CandidateAlert[] = [];
  try {
    const storeRows = await readSightingStoreDirectory();
    const canonicalStores = new Map<string, CanonicalCommunityStore>();
    for (const store of storeRows) {
      const address = asString(store.address);
      const state = geographyState(asString(store.state))?.state || "";
      const city = asString(store.city);
      const name = asString(store.name);
      if (!address || !state || !city || !name) continue;
      for (const id of [asString(store.id)]) {
        canonicalStores.set(canonicalCommunityStoreKey(state, id), { id, address, state, city, name, board: store.board, county: store.county });
      }
    }
    const now = new Date();
    const since = new Date(now.getTime() - COMMUNITY_ALERT_FRESHNESS_HOURS * 3_600_000).toISOString();
    const repository = createCommunitySightingsRepository();
    const recentCommunitySightings = await repository.listRecentAlertSightings(since, now.toISOString());
    const provisionallyEligibleIds = recentCommunitySightings
      .filter((input) => qualifyCommunitySighting({ ...input, alertAllowance: true }, now.toISOString(), canonicalStores).qualified)
      .map((input) => input.sighting.id);
    // Read-only runs never consume community authority. They conservatively omit
    // unreserved community candidates rather than simulate a live authority grant.
    const authorizedSightingIds = dryRun ? new Set<string>() : await repository.reserveAlertAuthority(provisionallyEligibleIds, now.toISOString());
    const authorizedCommunitySightings = recentCommunitySightings.map((input) => ({
      ...input,
      alertAllowance: authorizedSightingIds.has(input.sighting.id),
    }));
    communityCandidates = buildCommunityAlertCandidates(authorizedCommunitySightings, now.toISOString(), canonicalStores);
  } catch (error) {
    if (process.env.NODE_ENV !== "test") console.warn("community alert candidates unavailable", error instanceof Error ? error.message : "unknown error");
  }
  return {
    candidates: (await mergeRuntimeSourceCandidates([
      ...(Array.isArray(result.payload?.alerts)
        ? (result.payload.alerts as CandidateAlert[]).map(withAvailabilityEpisodeIdentity)
        : []),
      ...communityCandidates,
    ], result)).map((candidate): CandidateAlert => ({ ...candidate, bottle: standardBottleName(asString(candidate.bottle, "Bottle signal")) })),
    snapshot: result,
  };
}

function candidateAreaLocationFields(candidate: CandidateAlert) {
  return [
    asString(candidate.boardName),
    asString(candidate.board_name),
    asString(candidate.locationName),
    asString(candidate.location_name),
    asString(candidate.displayLocation),
    asString(candidate.display_location),
    asString(candidate.storeName),
    asString(candidate.store_name),
    asString(candidate.storeAddress),
    asString(candidate.store_address),
    asString(candidate.storeCity),
    asString(candidate.store_city),
    asString(candidate.storeCounty),
    asString(candidate.store_county),
    asString(candidate.city),
    asString(candidate.county),
  ];
}

export function candidateMatchesArea(candidate: CandidateAlert, areaPrefs: AreaPreferences) {
  if (areaPrefs.monitoringScopes) return candidateMatchesMonitoringScopes(candidate, areaPrefs.monitoringScopes);
  const state = normalizeStateCodeParam(asString(candidate.state));
  if (!state) return false;
  if (areaPrefs.states.length && !areaPrefs.states.includes(state)) return false;

  const locationFields = candidateAreaLocationFields(candidate);

  if (state === "NC" && areaPrefs.ncBoards.length) {
    const ordinaryBoards = areaPrefs.ncBoards.filter((value) => value !== CHARLOTTE_METRO_BOARD_GROUP);
    return demandMetroBoardGroupMatchesFields(locationFields, areaPrefs.ncBoards)
      || (ordinaryBoards.length > 0 && ncAbcBoardPreferencesMatch(locationFields, ordinaryBoards));
  }
  if (state === "GA" && areaPrefs.gaAreas.length) return demandMetroAreaMatchesFields(state, locationFields, areaPrefs.gaAreas);
  if (state === "TN" && areaPrefs.tnAreas.length) return demandMetroAreaMatchesFields(state, locationFields, areaPrefs.tnAreas);
  if (state === "VA" && areaPrefs.vaCities.length) return locationMatchesAny(locationFields, areaPrefs.vaCities);
  if (state === "OH" && areaPrefs.ohCities.length) return locationMatchesAny(locationFields, areaPrefs.ohCities);
  if (state === "IA" && areaPrefs.iaCities.length) return locationMatchesAny(locationFields, areaPrefs.iaCities);
  if (state === "ID" && areaPrefs.idCities.length) return locationMatchesAny(locationFields, areaPrefs.idCities);
  if (state === "SC" && areaPrefs.scAreas.length) return locationMatchesAny(locationFields, areaPrefs.scAreas);
  if (state === "CA" && areaPrefs.caAreas.length) return californiaAreaMatchesFields(locationFields, areaPrefs.caAreas);
  if (state === "NV" && areaPrefs.nvAreas.length) return nevadaAreaMatchesFields(locationFields, areaPrefs.nvAreas);
  if (state === "NY" && areaPrefs.nyAreas.length) return newYorkAreaMatchesFields(locationFields, areaPrefs.nyAreas);
  if (state === "CO" && areaPrefs.coAreas.length) return coloradoAreaMatchesFields(locationFields, areaPrefs.coAreas);
  if (state === "PA" && (areaPrefs.paCounties.length || areaPrefs.paStores.length)) {
    const countyMatch = areaPrefs.paCounties.length > 0 && locationMatchesAny(locationFields, areaPrefs.paCounties);
    const storeMatch = areaPrefs.paStores.length > 0
      && locationMatchesAny([asString(candidate.storeId), asString(candidate.store_id)], areaPrefs.paStores);
    return countyMatch || storeMatch;
  }
  return true;
}

export function candidateMatchesBottlePrefs(candidate: CandidateAlert, alertMode: unknown, bottlePrefs: BottleAlertPreferences) {
  if (alertMode !== "specific_bottles") return true;
  const wanted = [...bottlePrefs.bottleKeys, ...bottlePrefs.bottleNames.map(normalizeBottleKey)].filter(Boolean);
  if (!wanted.length) return false;
  const candidateName = normalizeBottleKey(asString(candidate.bottle) || asString(candidate.rawName) || asString(candidate.canonicalName));
  if (!candidateName) return false;
  return wanted.some((bottle) => candidateName === bottle || candidateName.includes(bottle) || bottle.includes(candidateName));
}

function useGroupedRadarPush(areas: AreaPreferences) {
  return (areas.monitoringScopes?.length || 0) >= RADAR_GROUPED_PUSH_MIN_WATCHED_AREAS;
}

function pushReleaseKey(candidate: CandidateAlert) {
  return normalizeBottleKey(standardBottleName(asString(candidate.canonicalName)
    || asString(candidate.bottle) || asString(candidate.rawName)));
}

function instantFollowedBottleMatcher(enabled: boolean | undefined, bottles: BottleAlertPreferences) {
  const keys = new Set(enabled ? [...bottles.bottleNames, ...bottles.bottleKeys]
    .map(name => normalizeBottleKey(standardBottleName(name))).filter(Boolean) : []);
  return (candidate: CandidateAlert) => keys.has(pushReleaseKey(candidate));
}

function summarizeRadarPush(children: CandidateAlert[], areas: AreaPreferences) {
  const releases = new Set(children.map(pushReleaseKey).filter(Boolean));
  const areaIds = new Set(areas.monitoringScopes?.filter(scope =>
    children.some(child => candidateMatchesMonitoringScopes(child, [scope]))).map(scope => scope.id));
  return { releaseCount: releases.size, areaCount: areaIds.size };
}

function groupedPushExpiry(candidate: CandidateAlert) {
  return Date.parse(asString(candidate.signalAt)) + freshnessPolicyHours(candidate, "onSite", ALERT_EMAIL_MAX_FRESHNESS_HOURS) * 3_600_000;
}

function candidateMatchesEmailMode(candidate: CandidateAlert, mode: EmailAlertMode) {
  if (mode === "all") return true;
  if (mode === "major_only") return candidate.priorityClass === "major";
  return false;
}

function candidateMatchesSmsMode(candidate: CandidateAlert, mode: SmsAlertMode, bottlePrefs: BottleAlertPreferences) {
  if (mode === "major_only") return candidate.priorityClass === "major";
  return candidateMatchesBottlePrefs(candidate, "specific_bottles", bottlePrefs);
}

function hasSavedAreaPreferences(areaPrefs: AreaPreferences) {
  return Boolean(
    areaPrefs.states.length ||
    areaPrefs.ncBoards.length ||
    areaPrefs.gaAreas.length ||
    areaPrefs.tnAreas.length ||
    areaPrefs.vaCities.length ||
    areaPrefs.ohCities.length ||
    areaPrefs.iaCities.length ||
    areaPrefs.idCities.length ||
    areaPrefs.scAreas.length ||
    areaPrefs.caAreas.length ||
    areaPrefs.nvAreas.length ||
    areaPrefs.nyAreas.length ||
    areaPrefs.coAreas.length ||
    areaPrefs.paCounties.length ||
    areaPrefs.paStores.length
  );
}

function candidateAlertRank(candidate: CandidateAlert) {
  const priorityClass = asString(candidate.priorityClass).toLowerCase();
  const tier = asString(candidate.tier).toLowerCase();
  const deliveryChannel = asString(candidate.deliveryChannel).toLowerCase();
  const locationPrecision = asString(candidate.locationPrecision).toLowerCase();
  const eventType = asString(candidate.eventType).toLowerCase();
  const quantity = asNumber(candidate.quantity) || asNumber(candidate.warehouseQty);
  const reliability = asNumber(candidate.reliabilityScore, asNumber(candidate.score));
  const freshnessHours = asNumber(candidate.freshnessHours, 999);

  let rank = reliability;
  if (priorityClass === "major") rank += 1000;
  if (tier === "unicorn") rank += 700;
  if (tier === "allocated") rank += 450;
  if (deliveryChannel === "watch_candidate") rank += 175;
  if (locationPrecision === "store_level") rank += 150;
  if (/board_shipment|shipment_snapshot|warehouse_stock|limited_release_store_drop/.test(eventType)) rank += 100;
  if (quantity > 0) rank += Math.min(quantity, 75);
  if (Number.isFinite(freshnessHours)) rank -= Math.min(freshnessHours, 72) * 2;
  return rank;
}

function sortCandidatesForMember(a: CandidateAlert, b: CandidateAlert) {
  return candidateAlertRank(b) - candidateAlertRank(a);
}

export function candidateCanSendEmail(candidate: CandidateAlert) {
  if (candidate.eligibleForEmail === true) return true;
  if (candidate.eligibleForEmail === false) return false;

  const deliveryChannel = asString(candidate.deliveryChannel);
  const eventType = asString(candidate.eventType).toLowerCase();
  const state = asString(candidate.state).toUpperCase();
  const locationPrecision = asString(candidate.locationPrecision).toLowerCase();
  const quantity = asNumber(candidate.quantity) || asNumber(candidate.warehouseQty);
  const status = `${asString(candidate.availabilityStatus)} ${asString(candidate.availabilityLabel)}`.toLowerCase();
  const priorityClass = asString(candidate.priorityClass).toLowerCase();
  const tier = asString(candidate.tier).toLowerCase();
  const isRareBottle = priorityClass === "major" || tier === "unicorn" || tier === "allocated";
  const isActionableWatch = deliveryChannel === "watch_candidate"
    && isRareBottle
    && quantity > 0
    && /board_shipment|shipment_snapshot|warehouse_stock|limited_release_store_drop/i.test(eventType)
    && ["store_level", "board_county", "board_warehouse", "store_aggregate"].includes(locationPrecision);

  if (state === "IA" && /store_delivery_snapshot|store_allocation_snapshot|statewide_product_delivery_snapshot|statewide_product_inventory_snapshot/.test(eventType)) return false;
  if ((state === "MD-MONTGOMERY" || state === "UT") && /county_inventory_aggregate|board_inventory_aggregate|county_product|county_allocated|catalog_row|release_document|allocated_release/.test(eventType)) return false;
  if (deliveryChannel === "watch_candidate" && !isActionableWatch) return false;
  if (eventType.includes("release_surface") || eventType.includes("release-watch")) return false;
  if (eventType.includes("policy") || eventType.includes("license")) return false;
  if (eventType.includes("raffle") || eventType.includes("tasting")) return false;
  if (isActionableWatch) return true;
  if (locationPrecision === "store_level") return true;
  if (quantity > 0) return true;
  return /in_stock|limited|available|on_hand/.test(status);
}

export function candidateCanUseOnSite(candidate: CandidateAlert) {
  if (candidate.eligibleForOnSite === true) return true;
  if (candidate.eligibleForOnSite === false) return false;
  return candidateCanSendEmail(candidate);
}

function candidateCanSendSms(candidate: CandidateAlert) {
  if (candidate.eligibleForSms === true) return true;
  if (candidate.eligibleForSms === false) return false;
  const actionabilityClass = asString(candidate.actionabilityClass).toLowerCase();
  const tier = asString(candidate.tier).toLowerCase();
  const priorityClass = asString(candidate.priorityClass).toLowerCase();
  if (actionabilityClass === "board_or_county_lead") return priorityClass === "major" || tier === "unicorn" || tier === "allocated";
  if (["retailer_warehouse_watch", "store_delivery_lead", "distillery_release_watch"].includes(actionabilityClass)) return tier === "unicorn";
  return candidateCanSendEmail(candidate);
}

function candidateFreshnessHardCapHours(candidate: CandidateAlert) {
  return asString(candidate.sourceType).toLowerCase() === "community"
    ? COMMUNITY_ALERT_FRESHNESS_HARD_CAP_HOURS
    : ['board_or_county_lead', 'distillery_release_watch'].includes(asString(candidate.actionabilityClass))
      ? 168 : ALERT_FRESHNESS_HARD_CAP_HOURS;
}

function freshnessPolicyHours(candidate: CandidateAlert, channel: "onSite" | "email" | "sms", fallback: number) {
  const policy = candidate.freshnessPolicyHours && typeof candidate.freshnessPolicyHours === "object" ? candidate.freshnessPolicyHours as Record<string, unknown> : null;
  const value = asNumber(policy?.[channel], Number.NaN);
  const candidateLimit = Number.isFinite(value) && value > 0 ? value : fallback;
  return Math.min(
    candidateLimit,
    resolveAlertFreshnessCapHours(
      candidateFreshnessHardCapHours(candidate) > 2 ? candidateFreshnessHardCapHours(candidate) : ALERT_REALTIME_MAX_FRESHNESS_CONFIGURED_HOURS,
      candidateFreshnessHardCapHours(candidate),
    ),
  );
}

function candidateDeliveryBlockers(candidate: CandidateAlert) {
  return toStrings(candidate.blockers).map((blocker) => blocker.toLowerCase());
}

function candidateDeliveryCautions(candidate: CandidateAlert) {
  return toStrings(candidate.cautions).map((caution) => caution.toLowerCase());
}

function candidateFreshnessHoursAtDelivery(candidate: CandidateAlert, now: string = new Date().toISOString()) {
  return signalFreshnessHoursAt(asString(candidate.signalAt), now);
}

export function candidatePassesFreshOnSiteGuardrails(candidate: CandidateAlert, now?: string) {
  const blockers = candidateDeliveryBlockers(candidate);
  const cautions = candidateDeliveryCautions(candidate);
  const freshnessHours = candidateFreshnessHoursAtDelivery(candidate, now);

  if (candidate.opportunityExpiresAt && (!Number.isFinite(Date.parse(asString(candidate.opportunityExpiresAt))) || Date.parse(asString(candidate.opportunityExpiresAt)) <= Date.parse(now || new Date().toISOString()))) return false;
  if (!candidateCanUseOnSite(candidate)) return false;
  if (["standard", "regular", "common", "core"].includes(asString(candidate.tier).toLowerCase())) return false;
  if (asBoolean(candidate.bootstrap)) return false;
  if (blockers.includes("bootstrap_run_not_sendable")) return false;
  if (blockers.includes("manual_refresh_quarantine")) return false;
  if (blockers.includes("stale_observation")) return false;
  if (cautions.includes("unknown_freshness")) return false;
  return alertFreshnessIsDeliverable(
    freshnessHours,
    freshnessPolicyHours(candidate, "onSite", ALERT_EMAIL_MAX_FRESHNESS_HOURS),
    candidateFreshnessHardCapHours(candidate),
  );
}

export function candidatePassesFreshEmailGuardrails(candidate: CandidateAlert, now?: string) {
  const blockers = candidateDeliveryBlockers(candidate);
  const cautions = candidateDeliveryCautions(candidate);
  const freshnessHours = candidateFreshnessHoursAtDelivery(candidate, now);

  if (!candidateCanSendEmail(candidate)) return false;
  if (["standard", "regular", "common", "core"].includes(asString(candidate.tier).toLowerCase())) return false;
  if (asBoolean(candidate.bootstrap)) return false;
  if (blockers.includes("bootstrap_run_not_sendable")) return false;
  if (blockers.includes("manual_refresh_quarantine")) return false;
  if (blockers.includes("stale_observation")) return false;
  if (cautions.includes("unknown_freshness")) return false;
  return alertFreshnessIsDeliverable(
    freshnessHours,
    freshnessPolicyHours(candidate, "email", ALERT_EMAIL_MAX_FRESHNESS_HOURS),
    candidateFreshnessHardCapHours(candidate),
  );
}

export function candidatePassesFreshSmsGuardrails(candidate: CandidateAlert, now?: string) {
  if (!candidateCanSendSms(candidate)) return false;
  if (!candidatePassesFreshEmailGuardrails(candidate, now)) return false;
  const freshnessHours = candidateFreshnessHoursAtDelivery(candidate, now);
  return alertFreshnessIsDeliverable(
    freshnessHours,
    freshnessPolicyHours(candidate, "sms", ALERT_SMS_MAX_FRESHNESS_HOURS),
    candidateFreshnessHardCapHours(candidate),
  );
}

function candidateTimestampLabel(candidate: CandidateAlert) {
  const hours = asNumber(candidate.freshnessHours, NaN);
  if (Number.isFinite(hours)) {
    if (hours < 1) return "within the last hour";
    if (hours < 24) return `${Math.round(hours)} hour${Math.round(hours) === 1 ? "" : "s"} ago`;
    const days = Math.round(hours / 24);
    return `${days} day${days === 1 ? "" : "s"} ago`;
  }
  return "recently";
}

function candidateQuantityLabel(candidate: CandidateAlert) {
  const qty = asNumber(candidate.quantity) || asNumber(candidate.warehouseQty);
  if (qty > 0) return `${qty} bottle${qty === 1 ? "" : "s"} reported`;
  const label = asString(candidate.availabilityLabel) || asString(candidate.availabilityStatus);
  return label || null;
}

function compactJoin(parts: Array<string | null | undefined>, separator = ", ") {
  return parts
    .map((part) => asString(part).trim())
    .filter(Boolean)
    .filter((part, index, rows) => rows.findIndex((other) => other.toLowerCase() === part.toLowerCase()) === index)
    .join(separator);
}

function normalizeLocationLookupKey(value: string) {
  return value.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

type LocationLookupRecord = {
  state: string;
  name: string;
  address: string;
  city: string;
  county: string;
  zip: string;
  sourceStoreId: string;
  id: string;
};

let locationLookupCache: LocationLookupRecord[] | null = null;

async function loadSiteLocationLookupRecords() {
  if (locationLookupCache) return locationLookupCache;
  const records: LocationLookupRecord[] = [];
  for (const exportName of ["stores", "locations"] as const) {
    try {
      const payload = await readSiteExport(exportName);
      const rows = Array.isArray(payload?.[exportName]) ? payload[exportName] as Array<Record<string, unknown>> : [];
      for (const row of rows) {
        records.push({
          state: asString(row.state).toUpperCase(),
          name: asString(row.name),
          address: asString(row.address),
          city: asString(row.city),
          county: asString(row.county),
          zip: asString(row.zip),
          sourceStoreId: asString(row.sourceStoreId),
          id: asString(row.id),
        });
      }
    } catch {
      // Alert delivery must remain resilient if optional lookup exports are unavailable.
    }
  }
  locationLookupCache = records.filter((row) => row.state && row.name && row.address);
  return locationLookupCache;
}

function siteLocationLookupRecords() {
  return locationLookupCache || [];
}

function candidateLocationLookupRecord(candidate: CandidateAlert) {
  const state = asString(candidate.state).toUpperCase();
  const names = [
    asString(candidate.storeName),
    asString(candidate.locationName),
    asString(candidate.displayLocation),
    asString(candidate.boardName),
  ].map(normalizeLocationLookupKey).filter(Boolean);
  const ids = [asString(candidate.storeId), asString(candidate.store_id), asString(candidate.locationId), asString(candidate.id)]
    .map(normalizeLocationLookupKey)
    .filter(Boolean);
  if (!state || (!names.length && !ids.length)) return null;
  return siteLocationLookupRecords().find((row) => {
    if (row.state !== state) return false;
    const rowName = normalizeLocationLookupKey(row.name);
    const rowIds = [row.id, row.sourceStoreId].map(normalizeLocationLookupKey).filter(Boolean);
    return names.some((name) => rowName === name || rowName.includes(name) || name.includes(rowName))
      || ids.some((id) => rowIds.includes(id));
  }) || null;
}

function candidateLocationPrecision(candidate: CandidateAlert) {
  return asString(candidate.locationPrecision).toLowerCase();
}

function candidateIsStoreLevel(candidate: CandidateAlert) {
  return isExactStoreSmsLocation({
    locationPrecision: candidate.locationPrecision,
    actionabilityClass: candidate.actionabilityClass,
    eventType: candidate.eventType,
  });
}

function candidateAddressLabel(candidate: CandidateAlert) {
  const direct = asString(candidate.storeAddress) || asString(candidate.address) || asString(candidate.locationAddress);
  if (direct) return direct;
  const lookup = candidateLocationLookupRecord(candidate);
  if (lookup?.address) return lookup.address;
  const composed = compactJoin([
    asString(candidate.streetAddress) || asString(candidate.storeStreet) || asString(candidate.address1),
    asString(candidate.storeCity) || asString(candidate.city),
    asString(candidate.storeCounty) || asString(candidate.county),
    asString(candidate.state).toUpperCase()
  ]);
  return composed || null;
}

function candidateSubjectLocationLabel(candidate: CandidateAlert) {
  return asString(candidate.storeName) || asString(candidate.locationName) || asString(candidate.boardName) || asString(candidate.displayLocation) || stateLabel(asString(candidate.state));
}

function candidateBoardLevelLabel(candidate: CandidateAlert) {
  const base = asString(candidate.boardName) || asString(candidate.locationName) || asString(candidate.displayLocation) || stateLabel(asString(candidate.state));
  const precision = candidateLocationPrecision(candidate);
  if (precision === "board_warehouse" || /warehouse/.test(asString(candidate.eventType))) {
    return `${base} — board/warehouse signal, not a specific store address`;
  }
  if (precision === "board_county") {
    return `${base} — board/county signal; check the linked source for receiving stores`;
  }
  return base;
}

function candidateStoreLabel(candidate: CandidateAlert) {
  if (!candidateIsStoreLevel(candidate)) return candidateBoardLevelLabel(candidate);
  const store = candidateSubjectLocationLabel(candidate);
  const address = candidateAddressLabel(candidate);
  if (address && !store.toLowerCase().includes(address.toLowerCase())) return `${store} — ${address}`;
  if (address) return store;
  return `${store} — address unavailable; check source before driving`;
}

function candidateBottleNames(candidate: CandidateAlert) {
  const grouped = Array.isArray(candidate.__groupCandidates) ? candidate.__groupCandidates as CandidateAlert[] : [candidate];
  return uniqueStrings(grouped.map((item) => asString(item.bottle, "Bottle signal")));
}

function candidateBottleSummary(candidate: CandidateAlert) {
  const bottles = candidateBottleNames(candidate);
  if (bottles.length <= 2) return bottles.join(" and ");
  return `${bottles.slice(0, -1).join(", ")}, and ${bottles[bottles.length - 1]}`;
}

function candidateLocationGroupKey(candidate: CandidateAlert) {
  const state = asString(candidate.state).toUpperCase();
  const sourceType = asString(candidate.sourceType) || "engine";
  const precision = candidateLocationPrecision(candidate);
  const locationId = asString(candidate.storeId) || asString(candidate.store_id) || asString(candidate.locationId) || asString(candidate.boardId);
  const locationLabel = candidateStoreLabel(candidate);
  return [sourceType, state, precision, locationId || normalizeLocationLookupKey(locationLabel)].filter(Boolean).join("|");
}

export function groupCandidatesByLocation(candidates: CandidateAlert[], bottlePrefs?: BottleAlertPreferences) {
  // Ordering only, after caller eligibility/area/consent filtering. Watchlist
  // membership never authorizes an otherwise excluded candidate.
  const explicitlyWatched = (candidate: CandidateAlert) => Boolean(bottlePrefs &&
    enumerateUnderlyingAlertChildren(candidate).some((child) => candidateMatchesBottlePrefs(child, "specific_bottles", bottlePrefs)));
  const relevanceSort = (a: CandidateAlert, b: CandidateAlert) =>
    Number(explicitlyWatched(b)) - Number(explicitlyWatched(a)) || sortCandidatesForMember(a, b);
  const community = candidates.filter((candidate) => asString(candidate.sourceType) === "community");
  const groups = new Map<string, CandidateAlert[]>();
  for (const candidate of candidates.filter((row) => asString(row.sourceType) !== "community")) {
    const key = candidateLocationGroupKey(candidate);
    groups.set(key, [...(groups.get(key) || []), candidate]);
  }

  const groupedEngine = Array.from(groups.entries()).map(([locationKey, rows]) => {
    // Keep the policy-bearing primary and child order unchanged. Relevance
    // only orders complete groups; it must not change inherited channel gates.
    const sorted = [...rows].sort(sortCandidatesForMember);
    const primary = sorted[0] || rows[0];
    const freshnessHours = Math.max(...sorted.map((candidate) => asNumber(candidate.freshnessHours, Number.NEGATIVE_INFINITY)).filter(Number.isFinite));
    const signalAt = sorted
      .map((candidate) => asString(candidate.signalAt))
      .filter(Boolean)
      .sort((a, b) => Date.parse(a) - Date.parse(b))[0] || asString(primary.signalAt);
    const quantity = sorted.reduce((sum, candidate) => sum + (asNumber(candidate.quantity) || asNumber(candidate.warehouseQty)), 0);
    const groupDedupeKey = stableGroupedAlertDedupeKey(locationKey, sorted);
    return {
      ...primary,
      __groupCandidates: sorted,
      bottle: candidateBottleSummary({ __groupCandidates: sorted }),
      quantity,
      signalAt,
      freshnessHours: Number.isFinite(freshnessHours) ? freshnessHours : primary.freshnessHours,
      dedupeKey: groupDedupeKey,
      matchKey: `location-group:${stableHash(locationKey)}`,
    } as CandidateAlert;
  });
  return [...community, ...groupedEngine].sort(relevanceSort);
}

function underlyingStableKeys(candidate: CandidateAlert) {
  return enumerateUnderlyingAlertChildren(candidate).map(stableUnderlyingAlertKey).filter(Boolean);
}

function candidateWithUnderlyingChildren(candidate: CandidateAlert, children: CandidateAlert[]) {
  if (!children.length) return null;
  if (asString(candidate.sourceType) === "community" && children.length === 1) {
    return { ...children[0], __groupCandidates: children } as CandidateAlert;
  }
  const locationKey = candidateLocationGroupKey(candidate);
  const regrouped = groupCandidatesByLocation(children);
  return regrouped.find((grouped) => candidateLocationGroupKey(grouped) === locationKey)
    || regrouped[0]
    || null;
}

function selectUnseenCandidate(
  candidate: CandidateAlert,
  seenStableKeys: ReadonlySet<string>,
  seenLegacyGroupKeys: ReadonlySet<string>,
) {
  const legacyGroupKey = asString(candidate.dedupeKey, asString(candidate.id));
  if (legacyGroupKey && seenLegacyGroupKeys.has(legacyGroupKey)) return null;
  return candidateWithUnderlyingChildren(
    candidate,
    selectUnseenUnderlyingAlertChildren(candidate, seenStableKeys),
  );
}

function flattenUnderlyingStableKeys(candidates: CandidateAlert[]) {
  return uniqueStrings(candidates.flatMap(underlyingStableKeys));
}

function matchedLocationFromOptions(candidate: CandidateAlert, options: string[]) {
  const values = [
    asString(candidate.locationName),
    asString(candidate.displayLocation),
    asString(candidate.storeName),
    asString(candidate.storeAddress),
    asString(candidate.storeCity),
    asString(candidate.storeCounty),
    asString(candidate.boardName),
    asString(candidate.location_name),
    asString(candidate.display_location),
    asString(candidate.store_name),
    asString(candidate.store_address),
    asString(candidate.store_city),
    asString(candidate.store_county),
    asString(candidate.board_name),
  ];
  return options.find((option) => locationMatchesAny(values, [option]));
}

function candidateMatchedArea(candidate: CandidateAlert, areaPrefs: AreaPreferences) {
  const rawState = asString(candidate.state);
  const state = geographyState(rawState)?.state || normalizeStateCodeParam(rawState) || rawState.toUpperCase();
  if (areaPrefs.monitoringScopes) {
    const matching = areaPrefs.monitoringScopes.find((scope) => scope.state === state && candidateMatchesMonitoringScopes(candidate, [scope]));
    return matching?.label || stateLabel(state);
  }
  const locationName = asString(candidate.locationName) || asString(candidate.storeName) || asString(candidate.storeAddress);
  const locationFields = candidateAreaLocationFields(candidate);
  if (state === "NC" && areaPrefs.ncBoards.length) {
    if (demandMetroBoardGroupMatchesFields(locationFields, areaPrefs.ncBoards)) return CHARLOTTE_METRO_BOARD_GROUP;
    const ordinaryBoards = areaPrefs.ncBoards.filter((value) => value !== CHARLOTTE_METRO_BOARD_GROUP);
    return matchedNcAbcBoardPreference(locationFields, ordinaryBoards) || locationName || stateLabel(state);
  }
  if (state === "GA" && areaPrefs.gaAreas.length && demandMetroAreaMatchesFields(state, locationFields, areaPrefs.gaAreas)) return "Atlanta Metro";
  if (state === "TN" && areaPrefs.tnAreas.length && demandMetroAreaMatchesFields(state, locationFields, areaPrefs.tnAreas)) return "Nashville Metro";
  if (state === "VA" && areaPrefs.vaCities.length) return matchedLocationFromOptions(candidate, areaPrefs.vaCities) || locationName || stateLabel(state);
  if (state === "OH" && areaPrefs.ohCities.length) return matchedLocationFromOptions(candidate, areaPrefs.ohCities) || locationName || stateLabel(state);
  if (state === "IA" && areaPrefs.iaCities.length) return matchedLocationFromOptions(candidate, areaPrefs.iaCities) || locationName || stateLabel(state);
  if (state === "ID" && areaPrefs.idCities.length) return matchedLocationFromOptions(candidate, areaPrefs.idCities) || locationName || stateLabel(state);
  if (state === "SC" && areaPrefs.scAreas.length) return matchedLocationFromOptions(candidate, areaPrefs.scAreas) || locationName || stateLabel(state);
  if (state === "CA" && areaPrefs.caAreas.length) return matchedCaliforniaArea(locationFields, areaPrefs.caAreas) || locationName || stateLabel(state);
  if (state === "NV" && areaPrefs.nvAreas.length) return areaPrefs.nvAreas.find((area) => nevadaAreaMatchesFields([locationName, asString(candidate.storeAddress), asString(candidate.storeCity)], [area])) || locationName || stateLabel(state);
  if (state === "NY" && areaPrefs.nyAreas.length) return matchedNewYorkArea(locationFields, areaPrefs.nyAreas) || locationName || stateLabel(state);
  if (state === "CO" && areaPrefs.coAreas.length) return matchedColoradoArea(locationFields, areaPrefs.coAreas) || locationName || stateLabel(state);
  if (state === "PA" && areaPrefs.paCounties.length) return matchedLocationFromOptions(candidate, areaPrefs.paCounties) || locationName || stateLabel(state);
  if (locationName) return locationName;
  return stateLabel(state);
}

function normalizeDeliveryMetadata(input: unknown): AlertDeliveryMetadata {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const recent = Array.isArray(source.recent)
    ? source.recent
        .filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))
        .map((item) => ({
          dedupeKey: asString(item.dedupeKey),
          underlyingStableKeys: uniqueStrings(toStrings(item.underlyingStableKeys)),
          deliveredAt: asString(item.deliveredAt),
          channel: (item.channel === "sms" ? "sms" : "email") as "email" | "sms",
          emailMode: (item.emailMode === "all" ? "all" : "major_only") as EmailAlertMode,
          smsMode: (item.smsMode === "specific_bottles" ? "specific_bottles" : "major_only") as SmsAlertMode,
          messageId: asString(item.messageId) || null,
          status: asString(item.status) || null,
        }))
        .filter((item) => item.dedupeKey && item.deliveredAt)
    : [];
  return {
    dedupeIdentityVersion: source.dedupeIdentityVersion === 2 ? 2 : undefined,
    recent,
    onSiteBaselineDedupeKeys: uniqueStrings(toStrings(source.onSiteBaselineDedupeKeys)),
    emailBaselineDedupeKeys: uniqueStrings(toStrings(source.emailBaselineDedupeKeys)),
    smsBaselineDedupeKeys: uniqueStrings(toStrings(source.smsBaselineDedupeKeys)),
    lastOnSiteBaselineAt: asString(source.lastOnSiteBaselineAt) || undefined,
    lastEmailBaselineAt: asString(source.lastEmailBaselineAt) || undefined,
    lastSmsBaselineAt: asString(source.lastSmsBaselineAt) || undefined,
    lastRunAt: asString(source.lastRunAt) || undefined
  };
}

function deliveryDedupeToken(dedupeKey: string, channel: "email" | "sms") {
  return `${dedupeKey}:${channel}`;
}

function recentDeliverySet(metadata: AlertDeliveryMetadata, channel: "email" | "sms") {
  return new Set((metadata.recent || [])
    .filter((record) => (record.channel || "email") === channel)
    .map((record) => deliveryDedupeToken(record.dedupeKey, channel)));
}

function recentUnderlyingDeliverySet(metadata: AlertDeliveryMetadata, channel: "email" | "sms") {
  return new Set((metadata.recent || [])
    .filter((record) => (record.channel || "email") === channel)
    .flatMap((record) => record.underlyingStableKeys || []));
}

function normalizeMemberAlertRecord(input: unknown): MemberAlertRecord | null {
  if (!input || typeof input !== "object") return null;
  const source = input as Record<string, unknown>;
  const id = asString(source.id);
  const userId = asString(source.userId);
  const dedupeKey = asString(source.dedupeKey);
  const bottleName = asString(source.bottleName);
  const createdAt = asString(source.createdAt);
  if (!id || !userId || !dedupeKey || !bottleName || !createdAt) return null;
  return {
    id,
    userId,
    dedupeKey,
    signalId: asString(source.signalId) || undefined,
    bottleName: standardBottleName(bottleName),
    bottleNames: Array.isArray(source.bottleNames) ? uniqueStrings(source.bottleNames.map((value) => standardBottleName(asString(value)))) : undefined,
    underlyingStableKeys: uniqueStrings(toStrings(source.underlyingStableKeys)),
    state: asString(source.state),
    storeLabel: asString(source.storeLabel, "Tracked location"),
    matchedArea: asString(source.matchedArea, asString(source.state)),
    eventType: asString(source.eventType, "signal"),
    rarityTier: asString(source.rarityTier) || null,
    quantity: typeof source.quantity === "number" && Number.isFinite(source.quantity) ? source.quantity : null,
    quantityEstimate: asString(source.quantityEstimate) || undefined,
    price: typeof source.price === "number" && Number.isFinite(source.price) ? source.price : null,
    storeCity: asString(source.storeCity) || undefined,
    storeName: asString(source.storeName) || undefined,
    allBottlesAllocated: source.allBottlesAllocated === true,
    score: asNumber(source.score),
    priorityClass: source.priorityClass === "major" ? "major" : "standard",
    signalAt: asString(source.signalAt) || undefined,
    freshnessLimitHours: Number.isFinite(Number(source.freshnessLimitHours)) ? Number(source.freshnessLimitHours) : undefined,
    sourceType: source.sourceType === "community" ? "community" : "engine",
    sourceLabel: asString(source.sourceLabel) || undefined,
    createdAt,
    readAt: asString(source.readAt) || null,
    archivedAt: asString(source.archivedAt) || null,
    emailDeliveredAt: asString(source.emailDeliveredAt) || null,
    emailModeAtSend: source.emailModeAtSend === "all" || source.emailModeAtSend === "major_only" ? source.emailModeAtSend : null,
  };
}

export function normalizeAlertInboxMetadata(input: unknown): AlertInboxMetadata {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const recent = Array.isArray(source.recent)
    ? source.recent.map(normalizeMemberAlertRecord).filter((alert): alert is MemberAlertRecord => Boolean(alert))
    : [];
  return { recent, lastSyncedAt: asString(source.lastSyncedAt) || undefined };
}

export function candidateToMemberAlert(userId: string, candidate: CandidateAlert, createdAt: string, areaPrefs?: AreaPreferences): MemberAlertRecord {
  const dedupeKey = asString(candidate.dedupeKey, asString(candidate.id));
  const candidateId = asString(candidate.id);
  const signalId = asString(candidate.sourceType) === "community"
    ? (candidateId.startsWith("community:") ? `member:${candidateId.slice("community:".length)}` : "")
    : normalizeDropSignal({ ...candidate, id: asString(candidate.reportDropId) || candidateId }).id;
  return {
    id: buildAlertId(userId, dedupeKey, createdAt),
    userId,
    dedupeKey,
    ...(signalId ? { signalId } : {}),
    bottleName: asString(candidate.bottle, "Bottle signal"),
    bottleNames: candidateBottleNames(candidate),
    underlyingStableKeys: underlyingStableKeys(candidate),
    state: asString(candidate.state).toUpperCase(),
    storeLabel: candidateStoreLabel(candidate),
    matchedArea: areaPrefs ? candidateMatchedArea(candidate, areaPrefs) : asString(candidate.locationName) || asString(candidate.state),
    eventType: asString(candidate.eventType, asString(candidate.action, "signal")),
    rarityTier: normalizeAlertRarityTier(candidate.tier ?? candidate.rarityTier),
    quantity: asNumber(candidate.quantity) || asNumber(candidate.warehouseQty) || null,
    quantityEstimate: asString(candidate.quantityEstimate) || undefined,
    price: typeof candidate.price === "number" && Number.isFinite(candidate.price) ? candidate.price : null,
    storeCity: asString(candidate.storeCity) || undefined,
    storeName: asString(candidate.sourceType) === "community"
      ? candidateSubjectLocationLabel(candidate)
      : asString(candidate.boardName) || candidateSubjectLocationLabel(candidate),
    allBottlesAllocated: enumerateUnderlyingAlertChildren(candidate).every(child => normalizeAlertRarityTier(child.tier ?? child.rarityTier) === "allocated"),
    score: asNumber(candidate.reliabilityScore, asNumber(candidate.score)),
    priorityClass: candidate.priorityClass === "major" ? "major" : "standard",
    signalAt: asString(candidate.signalAt),
    freshnessLimitHours: freshnessPolicyHours(candidate, "onSite", ALERT_EMAIL_MAX_FRESHNESS_HOURS),
    sourceType: asString(candidate.sourceType) === "community" ? "community" : "engine",
    sourceLabel: candidateSourceLabel(candidate) || (asString(candidate.sourceType) === "community" ? "Community sighting" : "Bourbon Signal"),
    createdAt,
    readAt: null,
    archivedAt: null,
    emailDeliveredAt: null,
    emailModeAtSend: null,
  };
}

function memberAlertPassesFinalFreshness(alert: MemberAlertRecord, now: string = new Date().toISOString()) {
  return alertFreshnessIsDeliverable(
    signalFreshnessHoursAt(alert.signalAt, now),
    alert.freshnessLimitHours,
    Math.min(168, Math.max(1, alert.freshnessLimitHours || 1)),
  );
}

function deliveryAuthorized(req: Request) {
  const expectedSecrets = [process.env.ALERT_DELIVERY_SECRET, process.env.CRON_SECRET].filter(Boolean);
  if (!expectedSecrets.length) return process.env.NODE_ENV !== "production";
  const auth = req.headers.get("authorization") || "";
  const headerSecret = req.headers.get("x-alert-delivery-secret") || "";
  return expectedSecrets.some((expected) => auth === `Bearer ${expected}` || headerSecret === expected);
}

export function assertAlertDeliveryAuthorized(req: Request) {
  if (!deliveryAuthorized(req)) {
    throw new Error("Unauthorized alert delivery request");
  }
}

async function getUsersPage(client: Awaited<ReturnType<typeof clerkClient>>, offset: number) {
  const usersApi = client.users as unknown as {
    getUserList: (params: { limit: number; offset: number; orderBy: string }) => Promise<{ data?: unknown[]; totalCount?: number } | unknown[]>;
  };
  const result = await usersApi.getUserList({ limit: 100, offset, orderBy: "+created_at" });
  if (Array.isArray(result)) return { data: result, totalCount: undefined };
  const totalCount = typeof result.totalCount === "number" && Number.isSafeInteger(result.totalCount) && result.totalCount >= 0 ? result.totalCount : undefined;
  return { data: Array.isArray(result.data) ? result.data : [], totalCount };
}

function primaryEmailForUser(user: Record<string, unknown>) {
  const emails = Array.isArray(user.emailAddresses) ? user.emailAddresses as Array<Record<string, unknown>> : [];
  const primaryId = asString(user.primaryEmailAddressId);
  const primary = emails.find((email) => asString(email.id) === primaryId) || emails[0];
  return asString(primary?.emailAddress);
}

function emailRecipientAllowed(email: string) {
  if (!ALERT_EMAIL_ALLOWED_RECIPIENTS.length) return true;
  return ALERT_EMAIL_ALLOWED_RECIPIENTS.includes(email.toLowerCase());
}

function smsRecipientAllowed(phone: string) {
  if (!ALERT_SMS_ALLOWED_RECIPIENTS.length) return true;
  return ALERT_SMS_ALLOWED_RECIPIENTS.includes(phone);
}

function candidateEvidenceLabel(candidate: CandidateAlert) {
  return asString(candidate.evidence) || asString(candidate.reason) || null;
}

function candidateSourceLabel(candidate: CandidateAlert) {
  return asString(candidate.source) || null;
}

function candidateSourceUrl(candidate: CandidateAlert) {
  const url = asString(candidate.sourceUrl);
  return /^https?:\/\//.test(url) ? url : null;
}

function maskPhone(phone: string) {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 4) return "configured phone";
  return `***${digits.slice(-4)}`;
}

function smsBodyForCandidate(candidate: CandidateAlert, storeLabel: string) {
  const storeLevel = candidateIsStoreLevel(candidate);
  const quantity = storeLevel ? candidateQuantityLabel(candidate) : null;
  const timestamp = candidateTimestampLabel(candidate);
  const sourceCaveat = storeLevel
    ? "Verify before driving."
    : "Board-level signal; check source before driving.";
  return formatSmsAlert({
    bottleNames: candidateBottleNames(candidate),
    storeLabel: storeLevel ? storeLabel : candidateSubjectLocationLabel(candidate),
    state: asString(candidate.state).toUpperCase(),
    locationScope: storeLevel ? "store" : "board",
    quantityLabel: quantity || undefined,
    timestampLabel: timestamp,
    sourceCaveat,
  });
}

class DefinitiveSmsSendError extends Error {}

function assertTwilioSmsConfigured() {
  if (!process.env.TWILIO_ACCOUNT_SID || !process.env.TWILIO_AUTH_TOKEN) throw new DefinitiveSmsSendError("Twilio credentials are not configured.");
  if (!process.env.TWILIO_MESSAGING_SERVICE_SID && !process.env.TWILIO_FROM_NUMBER) throw new DefinitiveSmsSendError("Set TWILIO_MESSAGING_SERVICE_SID or TWILIO_FROM_NUMBER before enabling SMS alerts.");
}

async function sendTwilioSms(to: string, body: string) {
  if (!ALERT_SMS_DELIVERY_ENABLED) throw new DefinitiveSmsSendError("SMS alerts have been retired.");
  assertTwilioSmsConfigured();
  const accountSid = process.env.TWILIO_ACCOUNT_SID || "";
  const authToken = process.env.TWILIO_AUTH_TOKEN || "";
  const messagingServiceSid = process.env.TWILIO_MESSAGING_SERVICE_SID || "";
  const from = process.env.TWILIO_FROM_NUMBER || "";


  const bodyParams = new URLSearchParams({ To: to, Body: body });
  if (messagingServiceSid) bodyParams.set("MessagingServiceSid", messagingServiceSid);
  else bodyParams.set("From", from);

  const response = await fetch(`https://api.twilio.com/2010-04-01/Accounts/${accountSid}/Messages.json`, {
    method: "POST",
    headers: {
      authorization: `Basic ${Buffer.from(`${accountSid}:${authToken}`).toString("base64")}`,
      "content-type": "application/x-www-form-urlencoded",
    },
    body: bodyParams,
  });
  const payload = await response.json().catch(() => ({})) as Record<string, unknown>;
  if (!response.ok) throw new DefinitiveSmsSendError(asString(payload.message, `Twilio SMS send failed with HTTP ${response.status}`));
  return { sid: asString(payload.sid) || null, status: asString(payload.status) || null };
}

function maskEmail(email: string) {
  const [name, domain] = email.split("@");
  if (!name || !domain) return "configured recipient";
  return `${name.slice(0, 2)}***@${domain}`;
}

function operationalTestRecipient() {
  const explicit = asString(process.env.ALERT_EMAIL_TEST_RECIPIENT).trim().toLowerCase();
  if (explicit) return explicit;
  const allowlisted = ALERT_EMAIL_ALLOWED_RECIPIENTS[0];
  return allowlisted ? allowlisted.trim().toLowerCase() : "";
}

export async function sendOperationalTestAlertEmail(req: Request) {
  assertAlertDeliveryAuthorized(req);
  if (!ALERT_EMAIL_DELIVERY_ENABLED) throw new Error("Email alerts have been retired.");

  const recipient = operationalTestRecipient();
  if (!recipient || !recipient.includes("@")) {
    throw new Error("Set ALERT_EMAIL_TEST_RECIPIENT or ALERT_EMAIL_ALLOWED_RECIPIENTS before sending an operational test email.");
  }

  const resend = getResendClient();
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.bourbonsignal.com";
  const sentAt = new Date().toISOString();
  const result = await resend.emails.send({
    from: ALERT_FROM,
    to: [recipient],
    replyTo: ALERT_REPLY_TO,
    subject: "[Test] Bourbon Signal alert delivery check",
    react: PaidDropAlertEmail({
      firstName: "Bourbon Signal tester",
      bottleName: "Bourbon Signal alert pipeline test",
      storeLabel: "Operational readiness check",
      matchedArea: "Production delivery route",
      state: "TEST",
      timestampLabel: "test generated now",
      quantityLabel: "No bottle availability implied",
      evidenceLabel: "Operational test only. This verifies the production delivery route, Resend provider, sender domain, and email template rendering; it is not a real bourbon availability alert.",
      sourceLabel: "Bourbon Signal ops test",
      dashboardUrl: `${appUrl}/dashboard`,
    }),
    headers: {
      "X-Entity-Ref-ID": `ops-email-test-${Date.now()}`,
    },
  });

  if (result.error) throw new Error(result.error.message);

  return {
    ok: true,
    testEmail: true,
    provider: "resend",
    messageId: result.data?.id || null,
    recipient: maskEmail(recipient),
    sentAt,
  };
}

export async function deliverPreferenceAlerts(req: Request, options: {
  dryRun?: boolean;
  baselineOnSiteOnly?: boolean;
  baselineEmailOnly?: boolean;
  baselineSmsOnly?: boolean;
  queueMode?: "off" | AlertQueueMode;
} = {}) {
  assertAlertDeliveryAuthorized(req);

  const requestedQueueMode = options.queueMode || "off";
  // Shadow mode is observational by definition. Force the entire delivery path into dry-run
  // even if an environment toggle is accidentally changed; no queue or other writes.
  const dryRun = options.dryRun === true || requestedQueueMode === "shadow";
  const queueMode = dryRun && requestedQueueMode === "active" ? "shadow" : requestedQueueMode;
  const baselineOnSiteOnly = options.baselineOnSiteOnly === true;
  const baselineEmailOnly = options.baselineEmailOnly === true;
  const baselineSmsOnly = options.baselineSmsOnly === true;
  const appUrl = process.env.NEXT_PUBLIC_APP_URL || "https://www.bourbonsignal.com";
  await pollRuntimeSourceLanes(dryRun || baselineOnSiteOnly || baselineEmailOnly || baselineSmsOnly);
  const now = new Date().toISOString();
  const batch = await readAlertCandidateBatch(dryRun);
  const allCandidates = batch.candidates;
  if (!dryRun) await traceRuntimeSourceCandidates(allCandidates, "considered");
  const snapshotSafety = evaluateAlertSnapshotSafety({
    generatedAt: batch.snapshot.generatedAt,
    now,
    maxAgeMinutes: Number(process.env.ALERT_SNAPSHOT_MAX_AGE_MINUTES || 45),
  });
  await loadSiteLocationLookupRecords();
  const rawEligibleCandidateCount = allCandidates
    .filter((candidate) => asBoolean(candidate.eligibleForDelivery))
    .filter(candidateCanUseOnSite).length;
  const candidates = (snapshotSafety.safe ? allCandidates : allCandidates.filter((candidate) => asString(candidate.sourceType) === "community" || Boolean(candidate.sourcePollId) || Boolean(candidate.sourceLaneId)))
    .filter((candidate) => asBoolean(candidate.eligibleForDelivery))
    .filter(candidateCanUseOnSite)
    .filter((candidate) => candidatePassesFreshOnSiteGuardrails(candidate))
    .sort((a, b) => asNumber(b.reliabilityScore) - asNumber(a.reliabilityScore));

  const summary = {
    ok: true,
    dryRun,
    deliveryEnabled: ALERT_DELIVERY_ENABLED,
    onSiteDeliveryEnabled: ALERT_ONSITE_DELIVERY_ENABLED,
    emailDeliveryEnabled: ALERT_EMAIL_DELIVERY_ENABLED,
    smsDeliveryEnabled: ALERT_SMS_DELIVERY_ENABLED,
    emailClientConfigured: Boolean(process.env.RESEND_API_KEY),
    smsClientConfigured: Boolean(process.env.TWILIO_ACCOUNT_SID && process.env.TWILIO_AUTH_TOKEN && (process.env.TWILIO_MESSAGING_SERVICE_SID || process.env.TWILIO_FROM_NUMBER)),
    snapshotId: batch.snapshot.snapshotId,
    snapshotSource: batch.snapshot.source,
    snapshotGeneratedAt: batch.snapshot.generatedAt,
    snapshotFresh: snapshotSafety.safe,
    snapshotAgeMinutes: snapshotSafety.ageMinutes,
    snapshotFreshnessReason: snapshotSafety.reason,
    rawEligibleCandidateCount,
    candidateCount: candidates.length,
    skippedSafetyGuardrail: rawEligibleCandidateCount - candidates.length,
    usersConsidered: 0,
    paidUsersConsidered: 0,
    skippedFreeUsers: 0,
    skippedNoAreaPreferences: 0,
    usersWithOnSiteEnabled: 0,
    usersWithPushEnabled: 0,
    usersWithEmailEnabled: 0,
    usersWithSmsEnabled: 0,
    usersMatched: 0,
    onSiteAlertsCreated: 0,
    pushNotificationsSent: 0,
    pushNotificationsWouldSend: 0,
    pushFailures: 0,
    emailsSent: 0,
    emailsWouldSend: 0,
    smsSent: 0,
    smsWouldSend: 0,
    skippedEmailDeliveryDisabled: 0,
    skippedSmsDeliveryDisabled: 0,
    skippedEmailRecipientNotAllowed: 0,
    skippedSmsRecipientNotAllowed: 0,
    skippedEmailBaseline: 0,
    skippedSmsBaseline: 0,
    onSiteBaselinesCreated: 0,
    emailBaselinesCreated: 0,
    smsBaselinesCreated: 0,

    skippedNoEmail: 0,
    skippedDedupe: 0,
    skippedOnSiteDedupe: 0,
    skippedFinalOnSiteFreshness: 0,
    skippedFinalEmailFreshness: 0,
    skippedFinalSmsFreshness: 0,
    skippedOutsideDeliveryHours: 0,
    skippedMissingDeliveryTimeZone: 0,
    skippedSpecificBottlePrefs: 0,
    queueMode,
    queueIntentsObserved: 0,
    queueClaimsGranted: 0,
    queueSuppressed: 0,
    queueDuplicatesSkipped: 0,
    queueFailures: 0,
    queueStaleClaimsRecovered: 0,
    dedupeIdentityMigrations: 0,
    dedupeIdentityMigrationFailures: 0,
    errors: [] as Array<{ userId?: string; email?: string; message: string }>,
  };

  const queueRepository = dryRun || queueMode === "off" ? null : createProductionAlertQueueRepository();
  const memberLeaseRepository = queueRepository || (alertQueueDatabaseConfigured() ? createProductionAlertQueueRepository() : null);
  const queueSnapshotId = batch.snapshot.snapshotId || `bundled-${createHash("sha256")
    .update(`${batch.snapshot.generatedAt || "unknown"}:${batch.snapshot.source}`)
    .digest("hex")
    .slice(0, 24)}`;
  const queueWorkerId = `${process.env.VERCEL_DEPLOYMENT_ID || "local"}:${randomUUID()}`;
  if (queueRepository) {
    await queueRepository.registerSnapshot({
      snapshotId: queueSnapshotId,
      appCommit: batch.snapshot.appCommit || process.env.VERCEL_GIT_COMMIT_SHA || "bundled",
      engineCommit: batch.snapshot.engineCommit || "bundled",
      collectionRunId: batch.snapshot.collectionRunId || batch.snapshot.generatedAt || "unknown",
      generatedAt: batch.snapshot.generatedAt || now,
      activatedAt: batch.snapshot.snapshotActivatedAt || undefined,
      manifest: {
        source: batch.snapshot.source,
        snapshotUploadedAt: batch.snapshot.snapshotUploadedAt || null,
        snapshotActivatedAt: batch.snapshot.snapshotActivatedAt || null,
      },
    });
    if (queueMode === "active") {
      const staleBefore = new Date(Date.parse(now) - 10 * 60_000).toISOString();
      summary.queueStaleClaimsRecovered = await queueRepository.recoverStaleClaims(staleBefore);
    }
  }

  async function persistDurableBaselines(userId: string, channel: AlertChannel, stableMatchKeys: string[]) {
    if (!memberLeaseRepository) throw new Error("Durable alert baseline repository is required.");
    for (const stableMatchKey of uniqueStrings(stableMatchKeys)) {
      await memberLeaseRepository.baseline({ userId, channel, stableMatchKey, createdAt: now });
    }
  }

  async function reserveQueuedGroup(
    userId: string,
    channel: AlertChannel,
    candidate: CandidateAlert,
    payload: (child: CandidateAlert) => Record<string, unknown>,
  ) {
    const children = enumerateUnderlyingAlertChildren(candidate);
    if (!await runtimeSourceCandidatesStillValid(children)) return null;
    if (!queueRepository) return { candidate, queueCandidates: [] as AlertCandidateRecord[] };
    const reservation = await reserveAlertDeliveryBatch(queueRepository, {
      snapshotId: queueSnapshotId,
      userId,
      channel,
      locationKey: candidateLocationGroupKey(candidate),
      alertWindow: "stable-v2",
      createdAt: now,
      children: children.map((child) => ({
        stableMatchKey: stableUnderlyingAlertKey(child),
        payload: { ...payload(child), sourceLaneId: child.sourceLaneId, sourceRunId: child.sourceRunId, sourceRevision: child.sourceRevision, availabilityEpisodeId: child.availabilityEpisodeId, sourceSubjectId: child.sourceSubjectId, observedAt: child.observedAt, sourcePolicySnapshotId: child.sourcePolicySnapshotId },
      })),
    }, { mode: queueMode as AlertQueueMode, workerId: queueWorkerId, now });
    summary.queueIntentsObserved += children.length;
    if (!dryRun && reservation.claimed.length) await traceRuntimeSourceCandidates(reservation.claimed.map(row => row.payload || {}), "reserved", channel);
    summary.queueClaimsGranted += reservation.claimed.length;
    if (queueMode === "active") summary.queueDuplicatesSkipped += children.length - reservation.claimed.length;
    if (queueMode === "shadow") return { candidate, queueCandidates: [] as AlertCandidateRecord[] };
    const claimedKeys = new Set(reservation.claimed.map((row) => row.stableMatchKey));
    const claimedCandidate = candidateWithUnderlyingChildren(
      candidate,
      children.filter((child) => claimedKeys.has(stableUnderlyingAlertKey(child))),
    );
    return claimedCandidate ? { candidate: claimedCandidate, queueCandidates: reservation.claimed } : null;
  }

  async function failQueuedIntents(candidates: AlertCandidateRecord[], error: unknown) {
    if (!queueRepository || !candidates.length || queueMode !== "active") return;
    const attemptCount = Math.max(...candidates.map((candidate) => candidate.attemptCount || 0));
    const retryAt = attemptCount < 2 ? new Date(Date.parse(now) + (attemptCount + 1) * 5 * 60_000).toISOString() : undefined;
    await queueRepository.markBatchFailed(
      candidates.map((candidate) => candidate.id),
      createHash("sha256").update(error instanceof Error ? error.message : String(error)).digest("hex").slice(0, 16),
      now,
      retryAt,
    );
    summary.queueFailures += 1;
  }

  async function suppressQueuedIntents(candidates: AlertCandidateRecord[], reason: "stale_at_final_delivery_boundary" | "outside_member_delivery_window") {
    if (!queueRepository || !candidates.length || queueMode !== "active") return;
    await queueRepository.markBatchFailed(
      candidates.map((candidate) => candidate.id),
      createHash("sha256").update(reason).digest("hex").slice(0, 16),
      new Date().toISOString(),
      undefined,
    );
    summary.queueFailures += 1;
  }

  async function suppressStaleQueuedIntents(candidates: AlertCandidateRecord[]) {
    await suppressQueuedIntents(candidates, "stale_at_final_delivery_boundary");
  }

  if (!dryRun && !baselineOnSiteOnly && !baselineEmailOnly && !baselineSmsOnly && queueMode === "off" && !ALERT_ONSITE_DELIVERY_ENABLED && !ALERT_EMAIL_DELIVERY_ENABLED && !ALERT_SMS_DELIVERY_ENABLED) {
    return {
      ...summary,
      deliveryDisabled: true,
      reason: "Set ALERT_ONSITE_DELIVERY_ENABLED=1 for on-site inbox sync, ALERT_EMAIL_DELIVERY_ENABLED=1 for live email delivery, and/or ALERT_SMS_DELIVERY_ENABLED=1 for live SMS delivery. ALERT_DELIVERY_ENABLED=1 enables on-site/email legacy full-delivery mode.",
    };
  }
  if (!dryRun && !baselineOnSiteOnly && !baselineEmailOnly && !baselineSmsOnly && queueMode === "off"
    && (ALERT_ONSITE_DELIVERY_ENABLED || ALERT_EMAIL_DELIVERY_ENABLED || ALERT_SMS_DELIVERY_ENABLED)) {
    throw new Error("Durable alert queue active mode is required for live delivery.");
  }

  const resend = !dryRun && ALERT_EMAIL_DELIVERY_ENABLED ? getResendClient() : null;
  const client = await clerkClient();
  const correctedBottleRecords = await readOwnerBottleRecords();
  const muteCatalog = await getBourbonBible();

  // Observational/baseline runs must not consume the live recipient cursor.
  const continueLiveScan = !dryRun && !baselineOnSiteOnly && !baselineEmailOnly && !baselineSmsOnly;
  if (continueLiveScan && !memberLeaseRepository) {
    return { ...summary, ok: false, deliveryDisabled: true, reason: "Durable recipient continuation requires the alert queue database and recipient-cursor migration." };
  }
  const scanLeaseKey = "recipient-scan:v1";
  if (continueLiveScan && !await memberLeaseRepository!.acquireLease(scanLeaseKey, queueWorkerId, now, new Date(Date.parse(now) + 10 * 60_000).toISOString())) {
    return { ...summary, scanBusy: true };
  }
  try {
  let offset = continueLiveScan ? await memberLeaseRepository!.readRecipientCursor() : 0;
  const demandScanStartedAtZero = offset === 0;
  const demandMembers: Array<{ id: string; areas: string[]; watchlist: string[] }> = [];
  let demandComplete = false;
  let demandTruncated = false;
  let demandExpectedTotal: number | undefined;
  let demandTotalStable = true;
  let globalEmailCount = 0;
  while (summary.paidUsersConsidered < MAX_DELIVERY_USERS && summary.usersConsidered < MAX_RECIPIENT_SCAN_USERS) {
    const page = await getUsersPage(client, offset);
    if (demandExpectedTotal === undefined) demandExpectedTotal = page.totalCount;
    else if (page.totalCount !== demandExpectedTotal) demandTotalStable = false;
    if (!page.data.length) {
      demandComplete = demandScanStartedAtZero && demandTotalStable && (page.totalCount === undefined || offset >= page.totalCount);
      if (continueLiveScan) await memberLeaseRepository!.writeRecipientCursor(0, queueWorkerId);
      break;
    }
    const pageEndOffset = offset + page.data.length;

    for (const rawUser of page.data) {
      if (summary.paidUsersConsidered >= MAX_DELIVERY_USERS || summary.usersConsidered >= MAX_RECIPIENT_SCAN_USERS) break;
      try {
      let user = rawUser as Record<string, unknown>;
      const userId = asString(user.id);
      if (!dryRun && demandMembers.length >= 5000) demandTruncated = true;
      if (!dryRun && demandMembers.length < 5000) {
        const member = classifyCompanyMember(user);
        const pub = (user.publicMetadata || {}) as Record<string, unknown>;
        if (!member.isOwner && !member.isRetailer && pub.isTestAccount !== true) {
          const areas = normalizeAreaPrefs(pub.areaPreferences, pub.monitoringScopes);
          const watches = normalizeBottleAlertPreferences(pub.bottleAlertPreferences);
          const local = candidateMatchesArea({ state: "SC", city: "North Myrtle Beach", storeName: "Liquor Library", storeAddress: "270 Hwy 17 N, North Myrtle Beach, SC 29582", locationPrecision: "store_level" }, areas);
          demandMembers.push({ id: userId, areas: local ? ["SC:north-myrtle-beach"] : [], watchlist: [...watches.bottleNames, ...watches.bottleKeys] });
        }
      }
      summary.usersConsidered += 1;

      const initialPublicMetadata = (user.publicMetadata && typeof user.publicMetadata === "object" ? user.publicMetadata : {}) as Record<string, unknown>;
      const initialEntitlements = await getServerEntitlements(initialPublicMetadata);
      if (initialEntitlements.tier === "free") {
        summary.skippedFreeUsers += 1;
        continue;
      }
      summary.paidUsersConsidered += 1;

      const memberLeaseKey = `member:${userId}`;
      let memberLeaseAcquired = false;
      if (memberLeaseRepository && !dryRun) {
        try {
          memberLeaseAcquired = await memberLeaseRepository.acquireLease(
            memberLeaseKey,
            queueWorkerId,
            now,
            new Date(Date.parse(now) + 10 * 60_000).toISOString(),
          );
        } catch (error) {
          summary.queueFailures += 1;
          summary.errors.push({ userId, message: `member delivery lease failed: ${error instanceof Error ? error.message : String(error)}` });
          continue;
        }
        if (!memberLeaseAcquired) {
          summary.queueDuplicatesSkipped += 1;
          continue;
        }
      }

      try {
      if (memberLeaseAcquired) {
        user = await client.users.getUser(userId) as unknown as Record<string, unknown>;
      }
      const publicMetadata = (user.publicMetadata && typeof user.publicMetadata === "object" ? user.publicMetadata : {}) as Record<string, unknown>;
      const privateMetadata = (user.privateMetadata && typeof user.privateMetadata === "object" ? user.privateMetadata : {}) as Record<string, unknown>;
      const entitlements = await getServerEntitlements(publicMetadata);
      if (entitlements.tier === "free") {
        summary.skippedFreeUsers += 1;
        continue;
      }
      const notificationPrefs = normalizeNotificationPreferences(publicMetadata.notificationPreferences);
      const alertDeliveryTimeZone = normalizeAlertDeliveryTimeZone(privateMetadata.lifecycleTimeZone);
      const deliveryWindow = alertDeliveryWindowStatus(now, privateMetadata.lifecycleTimeZone);
      const memberDeliveryWindowOpen = isWithinMemberAlertDeliveryWindow(now, alertDeliveryTimeZone);
      const areaPrefs = normalizeAreaPrefs(publicMetadata.areaPreferences, publicMetadata.monitoringScopes);
      const groupedRadar = notificationPrefs.push.enabled && useGroupedRadarPush(areaPrefs) && (dryRun || queueMode === "active");
      let currentPushDevices = privateMetadata.pushDevices;
      const livePushRun = memberDeliveryWindowOpen && !dryRun && !baselineOnSiteOnly && !baselineEmailOnly && !baselineSmsOnly && ALERT_ONSITE_DELIVERY_ENABLED;
      let pushOutbox = livePushRun && notificationPrefs.push.enabled
        ? createProductionPushOutbox()
        : null;
      const reportPushFailure = (message: string) => {
        summary.pushFailures += 1;
        summary.errors.push({ userId, message });
      };
      let pushTraceChildren: CandidateAlert[] = [];
      const drainMemberPush = async (includeSummaries: boolean) => {
        if (!pushOutbox) return;
        const memberPushOutbox = pushOutbox;
        await drainPushOutbox(memberPushOutbox, userId, queueWorkerId, {
          resolve: async (intent) => {
            // Refresh policy and devices for EVERY attempt, under the existing member lease.
            const latest = await client.users.getUser(userId);
            const pub = latest.publicMetadata as Record<string, unknown>;
            const priv = latest.privateMetadata as Record<string, unknown>;
            const entitlement = await getServerEntitlements(pub);
            const prefs = normalizeNotificationPreferences(pub.notificationPreferences);
            const areas = normalizeAreaPrefs(pub.areaPreferences, pub.monitoringScopes);
            if (entitlement.tier === "free" || !prefs.push.enabled || !pushPreferenceProjectionAllowsDelivery(priv.pushPreferenceProjection) || !hasSavedAreaPreferences(areas)) return null;
            const storedBottles = normalizeBottleAlertPreferences(pub.bottleAlertPreferences);
            const bottles = { ...storedBottles, bottleNames: expandCorrectedWatchNames(
              [...storedBottles.bottleNames, ...storedBottles.bottleKeys], correctedBottleRecords, normalizeBottleKey,
            ) };
            const isInstantFollowedBottle = instantFollowedBottleMatcher(prefs.push.instantFollowedBottles, bottles);
            const grouped = useGroupedRadarPush(areas);
            const isSummary = Boolean(intent.summaryDay);
            const isMuted = createBottleMuteMatcher(await readBottleMutes(userId), muteCatalog);
            const attemptAt = new Date().toISOString();
            if (!isWithinMemberAlertDeliveryWindow(attemptAt, priv.lifecycleTimeZone)) return null;
            if (isSummary && (!grouped || intent.summaryDay !== memberAlertLocalDay(attemptAt, priv.lifecycleTimeZone))) return null;
            const snapshotFresh = evaluateAlertSnapshotSafety({ generatedAt: batch.snapshot.generatedAt, now: attemptAt, maxAgeMinutes: Number(process.env.ALERT_SNAPSHOT_MAX_AGE_MINUTES || 45) }).safe;
            const wanted = new Set(intent.stableKeys);
            const wantedChildren = [...new Map(candidates.flatMap(enumerateUnderlyingAlertChildren)
              .map(child => [stableUnderlyingAlertKey(child), child] as const)
              .filter(([key]) => wanted.has(key))).values()];
            if (!isSummary && wantedChildren.length !== wanted.size) return null;
            const unmuted = wantedChildren.filter(child => !isMuted(child));
            if (!unmuted.length || (!isSummary && grouped && !unmuted.every(isInstantFollowedBottle))) return null;
            const hidden = unmuted.some(child => child.sourceType === "community")
              ? await new CommunitySafetyRepository().hiddenFor(userId)
              : { blocked: new Set<string>(), reported: new Set<string>() };
            const eligible = unmuted
              .filter(child => CommunitySafetyRepository.candidateVisible(child, hidden))
              .filter((child) => asString(child.sourceType) === "community" ? entitlement.canReceiveSightingsAlerts && prefs.sightings.enabled : snapshotFresh || Boolean(child.sourcePollId) || Boolean(child.sourceLaneId))
              .filter((child) => candidatePassesFreshOnSiteGuardrails(child, attemptAt))
              .filter((child) => alertRarityIsSelected(child.tier ?? child.rarityTier, prefs.rarityTiers))
              .filter((child) => candidateMatchesArea(child, areas) && candidateMatchesBottlePrefs(child, pub.alertMode, bottles));
            if (!eligible.length || (!isSummary && eligible.length !== unmuted.length)) return null;
            let groups = groupCandidatesByLocation(eligible);
            if (!await runtimeSourceCandidatesStillValid(eligible)) {
              if (!isSummary) return null;
              const valid = await Promise.all(groups.map(group => runtimeSourceCandidatesStillValid(enumerateUnderlyingAlertChildren(group))));
              groups = groups.filter((_, index) => valid[index]);
            }
            if (!groups.length || (!isSummary && groups.length !== 1)) return null;
            const children = groups.flatMap(enumerateUnderlyingAlertChildren);
            const counts = isSummary ? summarizeRadarPush(children, areas) : undefined;
            if (counts && (!counts.releaseCount || !counts.areaCount)) return null;
            const alert = {
              ...candidateToMemberAlert(userId, groups[0], attemptAt, areas), id: intent.alertId,
              ...(counts ? { summary: counts } : {}),
            };
            if (!memberAlertPassesFinalFreshness(alert, attemptAt)) return null;
            currentPushDevices = await ownedPushDevices(userId, priv.pushDevices);
            if (!memberAlertPassesFinalFreshness(alert) || children.some(child => !candidatePassesFreshOnSiteGuardrails(child)) || !await runtimeSourceCandidatesStillValid(children)) return null;
            pushTraceChildren = children;
            return { devices: currentPushDevices, messages: buildExpoPushMessages(enabledPushTokens(currentPushDevices), alert) };
          },
          send: (owner, devices, messages) => sendOwnedExpoPushMessages(owner, devices, messages, {
            send: async chunk => {
              const outcome = await invokeSourceProvider({
                validate: async () => isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone)
                  && await runtimeSourceCandidatesStillValid(pushTraceChildren)
                  && pushTraceChildren.every(child => candidatePassesFreshOnSiteGuardrails(child)),
                send: () => sendExpoPushMessages(chunk),
                recordAttempt: at => traceRuntimeSourceCandidates(pushTraceChildren, "provider_attempt", "push", at),
                recordFailed: at => traceRuntimeSourceCandidates(pushTraceChildren, "provider_failed", "push", at),
              });
              if (!outcome.suppressed && outcome.result.rejected) await traceRuntimeSourceCandidates(pushTraceChildren, "provider_failed", "push");
              // Zero accounted destinations is conservatively held by the existing
              // outbox, never described as a provider rejection or auto-retried.
              return outcome.suppressed ? { accepted: 0, rejected: 0, tickets: [], invalidTokens: [] } : outcome.result;
            },
          }),
          durableTickets: (result, devices) => durablePushTicketBindings(devices, result.tickets),
          accepted: async (result) => {
            if (result.accepted) await traceRuntimeSourceCandidates(pushTraceChildren, "provider_accepted", "push");
            summary.pushNotificationsSent += result.accepted;
            // Never overwrite the full Clerk device list with an ownership-filtered subset.
            const latest = await client.users.getUser(userId);
            currentPushDevices = disablePushTokens(latest.privateMetadata.pushDevices, result.invalidTokens, new Date().toISOString());
            await memberPushOutbox.assertHeld(userId, queueWorkerId);
            await client.users.updateUserMetadata(userId, {
              privateMetadata: { pushDevices: currentPushDevices },
            });
          },
        }, includeSummaries);
      };
      // Push is additive. A missing/unavailable push schema must never block the
      // established on-site, email, or SMS channels.
      const pushDrainReady = await isolatePushChannelFailure("drain", () => drainMemberPush(false), reportPushFailure);
      if (!pushDrainReady) pushOutbox = null;
      if (!hasSavedAreaPreferences(areaPrefs)) {
        summary.skippedNoAreaPreferences += 1;
        continue;
      }

      const storedBottlePrefs = normalizeBottleAlertPreferences(publicMetadata.bottleAlertPreferences);
      const bottlePrefs = {...storedBottlePrefs,bottleNames:expandCorrectedWatchNames([...storedBottlePrefs.bottleNames,...storedBottlePrefs.bottleKeys],correctedBottleRecords,normalizeBottleKey)};
      const alertMode = publicMetadata.alertMode;
      const isMuted = createBottleMuteMatcher(await readBottleMutes(userId), muteCatalog);
      const deliveryMetadata = normalizeDeliveryMetadata(privateMetadata.alertDelivery);
      const hidden = candidates.some(candidate=>enumerateUnderlyingAlertChildren(candidate).some(child=>child.sourceType === "community")) ? await new CommunitySafetyRepository().hiddenFor(userId) : {blocked:new Set<string>(),reported:new Set<string>()};
      const allMatchingPreferenceCandidates = groupCandidatesByLocation(candidates
        .flatMap(enumerateUnderlyingAlertChildren)
        .filter(candidate => !isMuted(candidate))
        .filter(candidate=>CommunitySafetyRepository.candidateVisible(candidate,hidden))
        .filter((candidate) => asString(candidate.sourceType) !== "community" || (entitlements.canReceiveSightingsAlerts && notificationPrefs.sightings.enabled))
        .filter((candidate) => alertRarityIsSelected(candidate.tier ?? candidate.rarityTier, notificationPrefs.rarityTiers))
        .filter((candidate) => candidateMatchesArea(candidate, areaPrefs))
        .filter((candidate) => {
          const matches = candidateMatchesBottlePrefs(candidate, alertMode, bottlePrefs);
          if (!matches && alertMode === "specific_bottles") summary.skippedSpecificBottlePrefs += 1;
          return matches;
        })
        .sort(sortCandidatesForMember), bottlePrefs);
      const matchingPreferenceCandidates = allMatchingPreferenceCandidates
        .slice(0, Math.max(1, CANDIDATE_POOL_PER_USER));

      if (!dryRun) {
        const enabledChannels: AlertChannel[] = [];
        if (notificationPrefs.onSite.enabled || notificationPrefs.push.enabled) enabledChannels.push("onSite");
        if (notificationPrefs.email.enabled) enabledChannels.push("email");
        if (notificationPrefs.sms.enabled) enabledChannels.push("sms");
        const migration = await ensureAlertDeliveryIdentityV2({
          userId,
          alertDelivery: privateMetadata.alertDelivery,
          enabledChannels,
          currentStableKeys: {
            onSite: enabledChannels.includes("onSite")
              ? flattenUnderlyingStableKeys(allMatchingPreferenceCandidates.filter((candidate) => candidatePassesFreshOnSiteGuardrails(candidate)))
              : [],
            email: enabledChannels.includes("email")
              ? flattenUnderlyingStableKeys(allMatchingPreferenceCandidates
                .filter((candidate) => candidatePassesFreshEmailGuardrails(candidate))
                .filter((candidate) => candidateMatchesEmailMode(candidate, notificationPrefs.email.mode)))
              : [],
            sms: enabledChannels.includes("sms")
              ? flattenUnderlyingStableKeys(allMatchingPreferenceCandidates
                .filter((candidate) => candidatePassesFreshSmsGuardrails(candidate))
                .filter((candidate) => candidateMatchesSmsMode(candidate, notificationPrefs.sms.mode, bottlePrefs)))
              : [],
          },
          createdAt: now,
          baseline: async (baseline) => {
            if (!memberLeaseRepository) throw new Error("Durable alert baseline repository is required for identity migration.");
            await memberLeaseRepository.baseline(baseline);
          },
          persist: async (alertDelivery) => {
            await client.users.updateUserMetadata(userId, { privateMetadata: { alertDelivery } });
          },
        });
        if (migration.error) {
          summary.dedupeIdentityMigrationFailures += 1;
          summary.errors.push({ userId, message: `alert delivery identity migration failed: ${migration.error instanceof Error ? migration.error.message : String(migration.error)}` });
        } else if (migration.migrated) {
          summary.dedupeIdentityMigrations += 1;
        }
        if (!migration.sendCurrentPass) continue;
      }

      if (matchingPreferenceCandidates.length) {
        summary.usersMatched += 1;
      }
      if (!baselineOnSiteOnly && !baselineEmailOnly && !baselineSmsOnly && matchingPreferenceCandidates.length && !memberDeliveryWindowOpen) {
        if (deliveryWindow.reason === "missing_time_zone" || deliveryWindow.reason === "invalid_time_zone") {
          summary.skippedMissingDeliveryTimeZone += 1;
        } else {
          summary.skippedOutsideDeliveryHours += 1;
        }
        continue;
      }

      let newOnSiteAlerts: MemberAlertRecord[] = [];
      const onSiteSourceCandidates = new Map<string, CandidateAlert[]>();
      let onSiteQueueGroups: Array<{ alertId: string; candidates: AlertCandidateRecord[] }> = [];
      const pruneStaleOnSiteAlerts = async () => {
        const sourceValidity = await Promise.all(newOnSiteAlerts.map((alert) => runtimeSourceCandidatesStillValid(onSiteSourceCandidates.get(alert.id) || [])));
        const windowOpen = isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone);
        const freshAlerts = windowOpen
          ? newOnSiteAlerts.filter((alert, index) => sourceValidity[index] && memberAlertPassesFinalFreshness(alert))
          : [];
        const removedAlertCount = newOnSiteAlerts.length - freshAlerts.length;
        const freshAlertIds = new Set(freshAlerts.map((alert) => alert.id));
        const staleQueueGroups = onSiteQueueGroups.filter((group) => !freshAlertIds.has(group.alertId));
        for (const group of staleQueueGroups) await suppressQueuedIntents(group.candidates, windowOpen ? "stale_at_final_delivery_boundary" : "outside_member_delivery_window");
        if (!windowOpen && newOnSiteAlerts.length) summary.skippedOutsideDeliveryHours += 1;
        else summary.skippedFinalOnSiteFreshness += removedAlertCount;
        summary.onSiteAlertsCreated = Math.max(0, summary.onSiteAlertsCreated - removedAlertCount);
        newOnSiteAlerts = freshAlerts;
        onSiteQueueGroups = onSiteQueueGroups.filter((group) => freshAlertIds.has(group.alertId));
      };
      const alertInbox = normalizeAlertInboxMetadata(privateMetadata.alertInbox);
      if (baselineOnSiteOnly) {
        const baselineDedupeKeys = flattenUnderlyingStableKeys(matchingPreferenceCandidates);
        summary.onSiteBaselinesCreated += baselineDedupeKeys.length;
        if (!dryRun && baselineDedupeKeys.length) {
          await persistDurableBaselines(userId, "onSite", baselineDedupeKeys);
          await client.users.updateUserMetadata(userId, {
            privateMetadata: {
              alertDelivery: compactClerkAlertDelivery({
                ...deliveryMetadata,
                dedupeIdentityVersion: 2,
                lastOnSiteBaselineAt: now,
              }),
            },
          });
        }
        continue;
      }

      if (notificationPrefs.onSite.enabled) {
        summary.usersWithOnSiteEnabled += 1;
      }
      if (notificationPrefs.push.enabled) summary.usersWithPushEnabled += 1;

      if ((notificationPrefs.onSite.enabled || notificationPrefs.push.enabled) && !baselineEmailOnly && !baselineSmsOnly && (dryRun || ALERT_ONSITE_DELIVERY_ENABLED)) {
        const existingOnSiteDedupe = new Set((alertInbox.recent || []).map((alert) => alert.dedupeKey));
        const existingOnSiteUnderlying = new Set((alertInbox.recent || []).flatMap((alert) => alert.underlyingStableKeys || []));
        const onSiteBaseline = new Set(deliveryMetadata.onSiteBaselineDedupeKeys || []);
        const draftOnSiteAlerts = matchingPreferenceCandidates
          .filter((candidate) => candidatePassesFreshOnSiteGuardrails(candidate))
          .map((candidate) => {
            const selected = selectUnseenCandidate(
              candidate,
              new Set([...existingOnSiteUnderlying, ...onSiteBaseline]),
              new Set([...existingOnSiteDedupe, ...onSiteBaseline]),
            );
            if (!selected) summary.skippedOnSiteDedupe += 1;
            return selected;
          })
          .filter((candidate): candidate is CandidateAlert => Boolean(candidate));

        for (const candidate of draftOnSiteAlerts) {
          // A deduped or baselined group does not spend the member's send limit.
          if (!groupedRadar && newOnSiteAlerts.length >= Math.max(1, MAX_ONSITE_ALERTS_PER_USER)) break;
          const storeLabel = candidateStoreLabel(candidate);
          const reservation = await reserveQueuedGroup(userId, "onSite", candidate, (child) => ({
            bottle: asString(child.bottle, "Bottle signal"),
            state: asString(child.state).toUpperCase(),
            location: storeLabel,
            eventType: asString(child.eventType, asString(child.action, "signal")),
          }));
          if (!reservation) continue;
          const alert = candidateToMemberAlert(userId, reservation.candidate, now, areaPrefs);
          onSiteSourceCandidates.set(alert.id, enumerateUnderlyingAlertChildren(reservation.candidate));
          newOnSiteAlerts.push(alert);
          if (reservation.queueCandidates.length) onSiteQueueGroups.push({ alertId: alert.id, candidates: reservation.queueCandidates });
        }

        if (newOnSiteAlerts.length) summary.onSiteAlertsCreated += newOnSiteAlerts.length;
        if (dryRun && notificationPrefs.push.enabled) {
          const isInstantFollowedBottle = instantFollowedBottleMatcher(notificationPrefs.push.instantFollowedBottles, bottlePrefs);
          summary.pushNotificationsWouldSend += newOnSiteAlerts
            .filter(alert => !groupedRadar || onSiteSourceCandidates.get(alert.id)?.some(isInstantFollowedBottle))
            .flatMap(alert => buildExpoPushMessages(enabledPushTokens(privateMetadata.pushDevices), alert)).length;
        }
      }

      if (pushOutbox && !groupedRadar && notificationPrefs.push.enabled && pushPreferenceProjectionAllowsDelivery(privateMetadata.pushPreferenceProjection)) {
        await pruneStaleOnSiteAlerts();
        const memberPushOutbox = pushOutbox;
        const pushEnqueueReady = await isolatePushChannelFailure("enqueue", async () => {
          for (const alert of newOnSiteAlerts) {
            await memberPushOutbox.enqueue(userId, queueWorkerId, {
              alertId: alert.id,
              stableKeys: alert.underlyingStableKeys || [],
              expiresAt: new Date(Math.min(Date.now() + 2 * 3_600_000, Date.parse(alert.signalAt || "") + (alert.freshnessLimitHours || 2) * 3_600_000)).toISOString(),
            });
          }
        }, reportPushFailure);
        if (!pushEnqueueReady) pushOutbox = null;
      }

      let newRecords: DeliveryRecord[] = [];
      if (notificationPrefs.email.enabled) {
        summary.usersWithEmailEnabled += 1;
      }

      if (notificationPrefs.email.enabled && !baselineEmailOnly && !dryRun && !ALERT_EMAIL_DELIVERY_ENABLED) {
        summary.skippedEmailDeliveryDisabled += matchingPreferenceCandidates.length;
      } else if (notificationPrefs.email.enabled) {
        const email = primaryEmailForUser(user);
        if (!email) {
          summary.skippedNoEmail += 1;
        } else if (!emailRecipientAllowed(email)) {
          summary.skippedEmailRecipientNotAllowed += matchingPreferenceCandidates.length;
        } else {
          const emailModeCandidates = matchingPreferenceCandidates.filter((candidate) => candidatePassesFreshEmailGuardrails(candidate)).filter((candidate) => candidateMatchesEmailMode(candidate, notificationPrefs.email.mode));
          if (baselineEmailOnly) {
            const baselineDedupeKeys = flattenUnderlyingStableKeys(emailModeCandidates);
            summary.emailBaselinesCreated += baselineDedupeKeys.length;
            if (!dryRun && baselineDedupeKeys.length) {
              await persistDurableBaselines(userId, "email", baselineDedupeKeys);
              await client.users.updateUserMetadata(userId, {
                privateMetadata: {
                  alertDelivery: compactClerkAlertDelivery({
                    ...deliveryMetadata,
                    dedupeIdentityVersion: 2,
                    lastEmailBaselineAt: now,
                  }),
                },
              });
            }
            continue;
          }

          const delivered = recentDeliverySet(deliveryMetadata, "email");
          const deliveredUnderlying = recentUnderlyingDeliverySet(deliveryMetadata, "email");
          const emailBaseline = new Set(deliveryMetadata.emailBaselineDedupeKeys || []);
          const matchedCandidates = emailModeCandidates
            .map((candidate) => {
              const dedupeKey = asString(candidate.dedupeKey, asString(candidate.id));
              const baselineDuplicate = emailBaseline.has(dedupeKey);
              const selected = selectUnseenCandidate(
                candidate,
                new Set([...deliveredUnderlying, ...emailBaseline]),
                new Set([
                  ...Array.from(delivered).map((token) => token.slice(0, -":email".length)),
                  ...emailBaseline,
                ]),
              );
              if (!selected && baselineDuplicate) summary.skippedEmailBaseline += 1;
              else if (!selected) summary.skippedDedupe += 1;
              return selected;
            })
            .filter((candidate): candidate is CandidateAlert => Boolean(candidate))
            .slice(0, Math.max(1, MAX_EMAILS_PER_USER));

          for (const selectedCandidate of matchedCandidates) {
            if (globalEmailCount >= MAX_EMAILS_PER_RUN) break;
            if (!isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone)) {
              summary.skippedOutsideDeliveryHours += 1;
              break;
            }
            const selectedStoreLabel = candidateStoreLabel(selectedCandidate);
            const reservation = await reserveQueuedGroup(userId, "email", selectedCandidate, (child) => ({
              bottle: asString(child.bottle, "Bottle signal"),
              state: asString(child.state).toUpperCase(),
              location: selectedStoreLabel,
              emailMode: notificationPrefs.email.mode,
              source: candidateSourceLabel(child),
            }));
            if (!reservation) continue;
            const candidate = reservation.candidate;
            const queuedCandidates = reservation.queueCandidates;
            const dedupeKey = asString(candidate.dedupeKey, asString(candidate.id));
            const bottleName = asString(candidate.bottle, "Bottle signal");
            const storeLabel = candidateStoreLabel(candidate);
            const matchedArea = candidateMatchedArea(candidate, areaPrefs);
            const state = asString(candidate.state).toUpperCase();
            if (!candidatePassesFreshEmailGuardrails(candidate) || !await runtimeSourceCandidatesStillValid(enumerateUnderlyingAlertChildren(candidate))) {
              summary.skippedFinalEmailFreshness += 1;
              await suppressStaleQueuedIntents(queuedCandidates);
              continue;
            }

            const claimedChildCandidateIds = queuedCandidates.map((queuedCandidate) => queuedCandidate.id).sort();
            try {
              let messageId: string | null = null;
              if (!dryRun && resend) {
                const emailPayload = {
                  from: ALERT_FROM,
                  to: [email],
                  replyTo: ALERT_REPLY_TO,
                  subject: `${ALERT_SAFE_SUBJECT_PREFIX.replace(/^./, (char) => char.toUpperCase())}: ${bottleName} at ${candidateSubjectLocationLabel(candidate)}`,
                  // Resend otherwise awaits React rendering after our final veto.
                  html: await render(PaidDropAlertEmail({
                    firstName: asString(user.firstName) || null,
                    bottleName,
                    storeLabel,
                    matchedArea,
                    state,
                    timestampLabel: candidateTimestampLabel(candidate),
                    quantityLabel: candidateQuantityLabel(candidate),
                    evidenceLabel: candidateEvidenceLabel(candidate),
                    sourceLabel: candidateSourceLabel(candidate),
                    sourceUrl: candidateSourceUrl(candidate),
                    dashboardUrl: `${appUrl}/dashboard`,
                  })),
                  headers: {
                    "X-Entity-Ref-ID": `alert-${userId}-${dedupeKey}`.slice(0, 190),
                  },
                };
                const emailOptions = {
                  idempotencyKey: claimedChildCandidateIds.length
                    ? `alert-group-${createHash("sha256").update(claimedChildCandidateIds.join(":"), "utf8").digest("hex")}`
                    : `alert-${createHash("sha256").update(`${userId}:${underlyingStableKeys(candidate).sort().join(":")}`).digest("hex")}`,
                };
                const outcome = await invokeSourceProvider({
                  validate: async () => isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone)
                    && await runtimeSourceCandidatesStillValid(enumerateUnderlyingAlertChildren(candidate))
                    && candidatePassesFreshEmailGuardrails(candidate),
                  recordAttempt: at => traceRuntimeSourceCandidates(enumerateUnderlyingAlertChildren(candidate), "provider_attempt", "email", at),
                  recordFailed: at => traceRuntimeSourceCandidates(enumerateUnderlyingAlertChildren(candidate), "provider_failed", "email", at),
                  send: async () => {
                    const result = await resend.emails.send(emailPayload, emailOptions);
                    if (result.error) throw new Error(result.error.message);
                    return result;
                  },
                });
                if (outcome.suppressed) {
                  const stillOpen = isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone);
                  if (stillOpen) summary.skippedFinalEmailFreshness += 1;
                  else summary.skippedOutsideDeliveryHours += 1;
                  await suppressQueuedIntents(queuedCandidates, stillOpen ? "stale_at_final_delivery_boundary" : "outside_member_delivery_window");
                  continue;
                }
                messageId = outcome.result.data?.id || null;
                if (messageId) await traceRuntimeSourceCandidates(enumerateUnderlyingAlertChildren(candidate), "provider_accepted", "email");
              }

              if (dryRun) {
                summary.emailsWouldSend += 1;
              } else {
                if (queuedCandidates.length && queueRepository) {
                  await queueRepository.markBatchDelivered(
                    queuedCandidates.map((queuedCandidate) => queuedCandidate.id),
                    messageId || `resend:${claimedChildCandidateIds.join(":")}`,
                    now,
                  );
                }
                newRecords.push({ dedupeKey, underlyingStableKeys: underlyingStableKeys(candidate), deliveredAt: now, channel: "email", emailMode: notificationPrefs.email.mode, messageId });
                newOnSiteAlerts = newOnSiteAlerts.map((alert) => alert.dedupeKey === dedupeKey
                  ? { ...alert, emailDeliveredAt: now, emailModeAtSend: notificationPrefs.email.mode }
                  : alert);
                summary.emailsSent += 1;
              }
              globalEmailCount += 1;
            } catch (error) {
              await failQueuedIntents(queuedCandidates, error);
              summary.errors.push({ userId, email, message: error instanceof Error ? error.message : String(error) });
            }
          }
        }
      }



      if (notificationPrefs.sms.enabled) {
        summary.usersWithSmsEnabled += 1;
      }

      if (notificationPrefs.sms.enabled && !notificationPrefs.sms.verified) {
        summary.skippedSmsDeliveryDisabled += matchingPreferenceCandidates.length;
      } else if (notificationPrefs.sms.enabled && !baselineEmailOnly) {
        const phone = normalizePhoneNumber(notificationPrefs.sms.phone || "");
        const smsCandidates = matchingPreferenceCandidates
          .filter((candidate) => candidatePassesFreshSmsGuardrails(candidate))
          .filter((candidate) => candidateMatchesSmsMode(candidate, notificationPrefs.sms.mode, bottlePrefs));

        if (!phone) {
          summary.skippedSmsRecipientNotAllowed += smsCandidates.length;
        } else if (!smsRecipientAllowed(phone)) {
          summary.skippedSmsRecipientNotAllowed += smsCandidates.length;
        } else if (baselineSmsOnly) {
          const baselineDedupeKeys = flattenUnderlyingStableKeys(smsCandidates);
          summary.smsBaselinesCreated += baselineDedupeKeys.length;
          if (!dryRun && baselineDedupeKeys.length) {
            await persistDurableBaselines(userId, "sms", baselineDedupeKeys);
            await client.users.updateUserMetadata(userId, {
              privateMetadata: {
                alertDelivery: compactClerkAlertDelivery({
                  ...deliveryMetadata,
                  dedupeIdentityVersion: 2,
                  lastSmsBaselineAt: now,
                }),
              },
            });
          }
          continue;
        } else if (!dryRun && !ALERT_SMS_DELIVERY_ENABLED) {
          summary.skippedSmsDeliveryDisabled += smsCandidates.length;
        } else {
          const delivered = recentDeliverySet(deliveryMetadata, "sms");
          const deliveredUnderlying = recentUnderlyingDeliverySet(deliveryMetadata, "sms");
          const smsBaseline = new Set(deliveryMetadata.smsBaselineDedupeKeys || []);
          const matchedSmsCandidates = smsCandidates
            .map((candidate) => {
              const dedupeKey = asString(candidate.dedupeKey, asString(candidate.id));
              const baselineDuplicate = smsBaseline.has(dedupeKey);
              const selected = selectUnseenCandidate(
                candidate,
                new Set([...deliveredUnderlying, ...smsBaseline]),
                new Set([
                  ...Array.from(delivered).map((token) => token.slice(0, -":sms".length)),
                  ...smsBaseline,
                ]),
              );
              if (!selected && baselineDuplicate) summary.skippedSmsBaseline += 1;
              else if (!selected) summary.skippedDedupe += 1;
              return selected;
            })
            .filter((candidate): candidate is CandidateAlert => Boolean(candidate))
            .slice(0, Math.max(1, MAX_SMS_PER_USER));

          for (const selectedCandidate of matchedSmsCandidates) {
            if (summary.smsSent + summary.smsWouldSend >= MAX_SMS_PER_RUN) break;
            if (!isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone)) {
              summary.skippedOutsideDeliveryHours += 1;
              break;
            }
            const selectedStoreLabel = candidateStoreLabel(selectedCandidate);
            const reservation = await reserveQueuedGroup(userId, "sms", selectedCandidate, (child) => ({
              bottle: asString(child.bottle, "Bottle signal"),
              state: asString(child.state).toUpperCase(),
              location: selectedStoreLabel,
              smsMode: notificationPrefs.sms.mode,
              source: candidateSourceLabel(child),
            }));
            if (!reservation) continue;
            const candidate = reservation.candidate;
            const queuedCandidates = reservation.queueCandidates;
            const dedupeKey = asString(candidate.dedupeKey, asString(candidate.id));
            const storeLabel = candidateStoreLabel(candidate);
            if (!candidatePassesFreshSmsGuardrails(candidate) || !await runtimeSourceCandidatesStillValid(enumerateUnderlyingAlertChildren(candidate))) {
              summary.skippedFinalSmsFreshness += 1;
              await suppressStaleQueuedIntents(queuedCandidates);
              continue;
            }
            let smsProviderAttempted = false;
            try {
              let messageId: string | null = null;
              let status: string | null = null;
              if (!dryRun) {
                // Configuration is preflight, not a failed provider attempt.
                assertTwilioSmsConfigured();
                const outcome = await invokeSourceProvider({
                  validate: async () => isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone)
                    && await runtimeSourceCandidatesStillValid(enumerateUnderlyingAlertChildren(candidate))
                    && candidatePassesFreshSmsGuardrails(candidate),
                  send: () => { smsProviderAttempted = true; return sendTwilioSms(phone, smsBodyForCandidate(candidate, storeLabel)); },
                  recordAttempt: at => traceRuntimeSourceCandidates(enumerateUnderlyingAlertChildren(candidate), "provider_attempt", "sms", at),
                  recordFailed: at => traceRuntimeSourceCandidates(enumerateUnderlyingAlertChildren(candidate), "provider_failed", "sms", at),
                });
                if (outcome.suppressed) {
                  const stillOpen = isWithinMemberAlertDeliveryWindow(new Date().toISOString(), alertDeliveryTimeZone);
                  if (stillOpen) summary.skippedFinalSmsFreshness += 1;
                  else summary.skippedOutsideDeliveryHours += 1;
                  await suppressQueuedIntents(queuedCandidates, stillOpen ? "stale_at_final_delivery_boundary" : "outside_member_delivery_window");
                  continue;
                }
                messageId = outcome.result.sid;
                status = outcome.result.status;
                await traceRuntimeSourceCandidates(enumerateUnderlyingAlertChildren(candidate), "provider_accepted", "sms");
              }
              if (dryRun) {
                summary.smsWouldSend += 1;
              } else {
                if (queuedCandidates.length && queueRepository) {
                  await queueRepository.markBatchDelivered(
                    queuedCandidates.map((queuedCandidate) => queuedCandidate.id),
                    messageId || `twilio:${queuedCandidates.map((queuedCandidate) => queuedCandidate.id).sort().join(":")}`,
                    now,
                  );
                }
                newRecords.push({ dedupeKey, underlyingStableKeys: underlyingStableKeys(candidate), deliveredAt: now, channel: "sms", smsMode: notificationPrefs.sms.mode, messageId, status });
                summary.smsSent += 1;
              }
            } catch (error) {
              if (!smsProviderAttempted || error instanceof DefinitiveSmsSendError) await failQueuedIntents(queuedCandidates, error);
              summary.errors.push({ userId, email: maskPhone(phone), message: error instanceof Error ? error.message : String(error) });
            }
          }
        }
      }

      await pruneStaleOnSiteAlerts();
      if ((newRecords.length || newOnSiteAlerts.length) && !dryRun) {
        const nextRecent = [...newRecords, ...(deliveryMetadata.recent || [])]
          .filter((record, index, rows) => rows.findIndex((item) => item.dedupeKey === record.dedupeKey && (item.channel || "email") === (record.channel || "email")) === index)
          .slice(0, MAX_RECENT_DELIVERIES_PER_USER);
        const newOnSiteDedupeKeys = uniqueStrings(newOnSiteAlerts.flatMap((alert) => alert.underlyingStableKeys || []));
        const newEmailDedupeKeys = uniqueStrings(newRecords
          .filter((record) => (record.channel || "email") === "email")
          .flatMap((record) => record.underlyingStableKeys || []));
        const newSmsDedupeKeys = uniqueStrings(newRecords
          .filter((record) => record.channel === "sms")
          .flatMap((record) => record.underlyingStableKeys || []));
        const nextAlertDelivery = compactClerkAlertDelivery({
          ...deliveryMetadata,
          dedupeIdentityVersion: 2,
          recent: nextRecent,
          lastOnSiteBaselineAt: deliveryMetadata.lastOnSiteBaselineAt,
          lastEmailBaselineAt: newEmailDedupeKeys.length ? now : deliveryMetadata.lastEmailBaselineAt,
          lastSmsBaselineAt: newSmsDedupeKeys.length ? now : deliveryMetadata.lastSmsBaselineAt,
          lastRunAt: now,
        });
        try {
          await client.users.updateUserMetadata(userId, {
            privateMetadata: {
              alertDelivery: nextAlertDelivery,
            },
          });
        } catch (error) {
          const primaryError = error instanceof Error ? error.message : String(error);
          try {
            // The durable queue is authoritative. Retry with only the newly accepted
            // provider records plus the compact identity marker.
            await client.users.updateUserMetadata(userId, {
              privateMetadata: {
                alertDelivery: compactClerkAlertDelivery({ ...nextAlertDelivery, recent: newRecords }),
              },
            });
          } catch (retryError) {
            summary.errors.push({
              userId,
              email: primaryEmailForUser(user),
              message: `alertDelivery metadata update failed after send: ${primaryError}; retry: ${retryError instanceof Error ? retryError.message : String(retryError)}`,
            });
          }
        }

        let createdRealAlert = newRecords.length > 0;
        await pruneStaleOnSiteAlerts();
        if (groupedRadar && queueRepository) {
          const records = new Map(newOnSiteAlerts.map(alert => [alert.id, alert]));
          for (const group of onSiteQueueGroups) {
            const alert = records.get(group.alertId);
            if (!alert) continue;
            try {
              await queueRepository.markBatchDelivered(group.candidates.map(candidate => candidate.id),
                `clerk:${userId}:${group.alertId}`, now, { ...alert, groupedInbox: true });
              createdRealAlert = true;
              await traceRuntimeSourceCandidates(onSiteSourceCandidates.get(alert.id) || [], "onsite_committed", "onSite");
            } catch (error) {
              summary.queueFailures += 1;
              summary.errors.push({ userId, message: `Radar inbox commit failed: ${error instanceof Error ? error.message : String(error)}` });
            }
          }
        } else if (newOnSiteAlerts.length) {
          let onSiteInboxWritten = false;
          const nextOnSiteAlerts = [...newOnSiteAlerts, ...(alertInbox.recent || [])]
            .filter((alert, index, rows) => rows.findIndex((item) => item.dedupeKey === alert.dedupeKey) === index)
            .slice(0, MAX_RECENT_ONSITE_ALERTS_PER_USER);
          try {
            await client.users.updateUserMetadata(userId, {
              privateMetadata: {
                alertInbox: {
                  recent: nextOnSiteAlerts,
                  lastSyncedAt: now,
                },
                alertDelivery: compactClerkAlertDelivery({
                  ...nextAlertDelivery,
                  lastOnSiteBaselineAt: newOnSiteDedupeKeys.length ? now : deliveryMetadata.lastOnSiteBaselineAt,
                }),
                // Record first_alert_created only in the same successful write that commits a real on-site alert.
                activation: firstAlertCreatedMetadata(privateMetadata, true, now).activation,
              },
            });
            onSiteInboxWritten = true;
          } catch (error) {
            const primaryError = error instanceof Error ? error.message : String(error);
            try {
              await pruneStaleOnSiteAlerts();
              if (!newOnSiteAlerts.length) throw new Error("all on-site alerts became stale before compaction retry");
              // Clerk rejects oversized/legacy-shaped private metadata with 422s. Do not let a stale
              // historical inbox block the current alert; retry with a compact inbox containing only
              // freshly-created records, still deduped by the candidate key.
              await client.users.updateUserMetadata(userId, {
                privateMetadata: {
                  alertInbox: {
                    recent: newOnSiteAlerts.slice(0, Math.max(1, MAX_ONSITE_ALERTS_PER_USER)),
                    lastSyncedAt: now,
                    compactionReason: "onsite_alert_metadata_retry",
                  },
                  alertDelivery: compactClerkAlertDelivery({
                    ...nextAlertDelivery,
                    lastOnSiteBaselineAt: newOnSiteDedupeKeys.length ? now : deliveryMetadata.lastOnSiteBaselineAt,
                  }),
                // Record first_alert_created only in the same successful write that commits a real on-site alert.
                activation: firstAlertCreatedMetadata(privateMetadata, true, now).activation,
                },
              });
              onSiteInboxWritten = true;
            } catch (retryError) {
              summary.errors.push({ userId, message: `On-site alert metadata update failed after compaction retry: ${primaryError}; retry: ${retryError instanceof Error ? retryError.message : String(retryError)}` });
            }
          }
          if (onSiteInboxWritten) {
            createdRealAlert = true;
            await traceRuntimeSourceCandidates(newOnSiteAlerts.flatMap(alert => onSiteSourceCandidates.get(alert.id) || []), "onsite_committed", "onSite");
          }
          // Push is drained separately below, whether inbox persistence succeeded or not.
          for (const group of onSiteQueueGroups) {
            if (onSiteInboxWritten && queueRepository) {
              await queueRepository.markBatchDelivered(
                group.candidates.map((candidate) => candidate.id),
                `clerk:${userId}:${group.alertId}`,
                now,
                newOnSiteAlerts.find(alert => alert.id === group.alertId),
              );
            } else {
              await failQueuedIntents(group.candidates, new Error("Clerk on-site inbox write failed"));
            }
          }
        }
        if (createdRealAlert) {
          try {
            await client.users.updateUserMetadata(userId, {
              privateMetadata: { activation: firstAlertCreatedMetadata(privateMetadata, true, now).activation },
            });
          } catch (error) {
            summary.errors.push({ userId, message: `first_alert_created milestone update failed after delivery: ${error instanceof Error ? error.message : String(error)}` });
          }
        }
      }
      if (groupedRadar && pushOutbox && pushPreferenceProjectionAllowsDelivery(privateMetadata.pushPreferenceProjection)) {
        const outbox = pushOutbox;
        await isolatePushChannelFailure("enqueue", async () => {
          const liveChildren = new Map(matchingPreferenceCandidates.flatMap(enumerateUnderlyingAlertChildren)
            .filter(child => candidatePassesFreshOnSiteGuardrails(child))
            .map(child => [stableUnderlyingAlertKey(child), child] as const));
          const isInstantFollowedBottle = instantFollowedBottleMatcher(notificationPrefs.push.instantFollowedBottles, bottlePrefs);
          const summaryDay = memberAlertLocalDay(now, alertDeliveryTimeZone);
          const summaryKeys: string[] = [];
          let summaryAlertId = "";
          let summaryExpiresAt = 0;
          // The durable inbox can recover from a worker stop between commit and enqueue.
          for (const row of await readUnqueuedGroupedMemberAlerts(userId)) {
            const alert = normalizeMemberAlertRecord(row.alert);
            if (!alert) continue;
            const instantKeys: string[] = [];
            let instantExpiresAt = 0;
            for (const key of row.stableKeys) {
              const child = liveChildren.get(key);
              if (!child) continue;
              const expiresAt = groupedPushExpiry(child);
              if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) continue;
              if (isInstantFollowedBottle(child)) {
                instantKeys.push(key);
                instantExpiresAt = Math.max(instantExpiresAt, expiresAt);
              } else {
                summaryAlertId ||= alert.id;
                summaryKeys.push(key);
                summaryExpiresAt = Math.max(summaryExpiresAt, expiresAt);
              }
            }
            if (instantKeys.length) await outbox.enqueue(userId, queueWorkerId, {
              alertId: alert.id, stableKeys: instantKeys, expiresAt: new Date(instantExpiresAt).toISOString(),
            });
          }
          if (summaryDay && summaryKeys.length) await outbox.enqueueSummary(userId, queueWorkerId, {
            alertId: summaryAlertId, stableKeys: summaryKeys, expiresAt: new Date(summaryExpiresAt).toISOString(), summaryDay,
          });
        }, reportPushFailure);
      }
      await drainMemberPush(true);
      } finally {
        if (memberLeaseAcquired && memberLeaseRepository) {
          try {
            await memberLeaseRepository.releaseLease(memberLeaseKey, queueWorkerId);
          } catch (error) {
            summary.queueFailures += 1;
            summary.errors.push({ userId, message: `member delivery lease release failed: ${error instanceof Error ? error.message : String(error)}` });
          }
        }
      }
      } finally {
        offset += 1;
        if (continueLiveScan && (offset >= pageEndOffset || summary.paidUsersConsidered >= MAX_DELIVERY_USERS || summary.usersConsidered >= MAX_RECIPIENT_SCAN_USERS)) {
          const nextOffset = page.totalCount !== undefined && offset >= page.totalCount ? 0 : offset;
          await memberLeaseRepository!.writeRecipientCursor(nextOffset, queueWorkerId);
        }
      }
    }

    if (page.totalCount !== undefined && offset >= page.totalCount) {
      demandComplete = demandScanStartedAtZero && demandTotalStable;
      break;
    }
  }

  if (continueLiveScan) await persistRuntimeSourceDemand(demandMembers, demandComplete && !demandTruncated);
  return summary;
  } finally {
    if (continueLiveScan) await memberLeaseRepository!.releaseLease(scanLeaseKey, queueWorkerId);
  }
}
