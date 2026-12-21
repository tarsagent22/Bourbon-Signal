import { NextRequest, NextResponse } from "next/server";
import { collectionDisplayWrite, readShelfStyle, type ShelfStyle } from "@/lib/collection-display-preferences";
import { withMemberAlertLease } from "@/lib/alert-queue/member-lease";
import { applyBottleMuteMutation, BottleMuteError, type BottleMuteState, type BottleMuteMutation } from "@/lib/bottle-mutes";
import { readBottleMutes, saveBottleMutes } from "@/lib/bottle-mutes-repository";
import { getBourbonBible } from "@/lib/bourbonBible";
import { applyWatchlistWrite, normalizeWatchlist, WatchlistError, type WatchlistMutation } from "@/lib/watchlist-state";
import { auth, clerkClient } from "@clerk/nextjs/server";
import {
  getDefaultNotificationPreferences,
  applyNotificationPreferencesPatch,
  normalizeNotificationPreferences,
  WeeklyIntelligencePreferenceConflict,
  type NotificationPreferencesPatch,
  type NotificationPreferences,
} from "@/lib/notification-preferences";
import { geographyState } from "@/lib/geography-directory";
import {
  compactMonitoringScopesForMetadata,
  legacyAreaPreferencesFromScopes,
  monitoringScopesFromPreferences,
  normalizeMonitoringScopes,
  trimMonitoringScopesToLimit,
  type MonitoringScope,
} from "@/lib/monitoring-scopes";
import type { MemberSighting, SignalReport, SignalReportKind, SightingVote, SightingVoteKind, SightingType, SightingsPreferences } from "@/lib/sightings";
import { getEntitlements, type TierEntitlements } from "@/lib/entitlements";
import { getServerEntitlements } from "@/lib/server-entitlements";
import { getQaPreviewTierFromRequest, isQaPreviewRequest, QA_PREVIEW_PREFERENCES } from "@/lib/preview-qa";
import { normalizeCaliforniaAreas } from "@/lib/california-area";
import { normalizeNevadaAreas } from "@/lib/nevada-area";
import { normalizeNewYorkAreas } from "@/lib/new-york-area";
import { normalizeColoradoAreas } from "@/lib/colorado-area";
import { deriveMemberActivation, mergeActivationMilestones, type ActivationMilestone } from "@/lib/member-activation";
import { buildSuppliedPreferenceMetadataPatch } from "@/lib/user-preference-patch";
import { normalizeDemandMetroAreas, normalizeNcBoardPreferences } from "@/lib/demand-metro-areas";
import {
  applyMemberProfilePreferencePatch,
  EMPTY_MEMBER_PROFILE_PREFERENCES,
  MemberProfilePreferenceValidationError,
  normalizeMemberProfilePreferences,
  type MemberProfilePreferences,
} from "@/lib/member-profile-preferences";
import {
  collectionFingerprint,
  normalizeCollectionBottles,
  type CollectionBottlePreference,
} from "@/lib/member-collection";
import {
  getMemberCollectionRepository,
  MemberCollectionConflictError,
  MemberCollectionLimitError,
} from "@/lib/member-collection-repository";
import { countDistinctTrackedBottles } from "@/lib/bottle-check-dossier";
import { getCellarAccessPolicy, type CellarAccessPolicy } from "@/lib/cellar-access-policy";
import { collectionValueForMember, type CollectionValue } from "@/lib/collection-value";
import { reviewedCollectionValue } from "@/lib/collection-price-repository";
import { summarizeCollectionValue } from '../../../../../shared/collection-history';

export type { CollectionBottlePreference } from "@/lib/member-collection";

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
}

export type AlertMode = "specific_bottles" | "anything_notable";

export interface UserAlertPreferences {
  mutedBottles?: BottleMuteState;
  collectionValue?: CollectionValue | null;
  entitlements?: {
    canUseCollection: boolean;
    canUseRecommendations: boolean;
    collectionBottleLimit: number | null;
    alertAreaLimit: number | null;
    trackedBottleLimit: number | null;
    canReceiveSmsAlerts: boolean;
  };
  collectionAccess: CellarAccessPolicy;
  areaPreferences: AreaPreferences;
  monitoringScopes?: MonitoringScope[];
  notificationPreferences: NotificationPreferences;
  alertMode: AlertMode;
  bottleAlertPreferences: {
    bottleNames: string[];
    bottleKeys: string[];
    version?: number;
  };
  collectionPreferences: {
    bottles: CollectionBottlePreference[];
    version?: number;
    shelfStyle?: ShelfStyle;
  };
  sightingsPreferences?: SightingsPreferences;
  memberProfile: MemberProfilePreferences;
  activation?: ReturnType<typeof deriveMemberActivation>;
}

export type UserAlertPreferencePatch = Omit<Partial<UserAlertPreferences>, "notificationPreferences"> & {
  notificationPreferences?: NotificationPreferencesPatch;
  watchlistMutation?: WatchlistMutation;
  bottleMuteMutation?: BottleMuteMutation;
};

const EMPTY_AREA_PREFERENCES: AreaPreferences = {
  states: [],
  ncBoards: [],
  gaAreas: [],
  tnAreas: [],
  vaCities: [],
  ohCities: [],
  iaCities: [],
  idCities: [],
  scAreas: [],
  caAreas: [],
  nvAreas: [],
  nyAreas: [],
  coAreas: [],
  paCounties: [],
  paStores: [],
};

const EMPTY_BOTTLE_ALERT_PREFERENCES: UserAlertPreferences["bottleAlertPreferences"] = {
  bottleNames: [],
  bottleKeys: [],
};

const EMPTY_COLLECTION_PREFERENCES: UserAlertPreferences["collectionPreferences"] = {
  bottles: [],
};

const EMPTY_SIGHTINGS_PREFERENCES: SightingsPreferences = {
  submittedSightings: [],
  signalReports: [],
  sightingVotes: [],
};

function normalizeAlertMode(input: unknown): AlertMode {
  return input === "specific_bottles" ? "specific_bottles" : "anything_notable";
}

function normalizeAreaPreferences(input: unknown): AreaPreferences {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;

  const toStringArray = (value: unknown) =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

  return {
    states: Array.from(new Set(toStringArray(source.states).map((state) => state.toUpperCase()).filter((state) => geographyState(state)))),
    ncBoards: normalizeNcBoardPreferences(source.ncBoards),
    gaAreas: normalizeDemandMetroAreas("GA", source.gaAreas),
    tnAreas: normalizeDemandMetroAreas("TN", source.tnAreas),
    vaCities: toStringArray(source.vaCities),
    ohCities: toStringArray(source.ohCities),
    iaCities: toStringArray(source.iaCities),
    idCities: toStringArray(source.idCities),
    scAreas: toStringArray(source.scAreas),
    caAreas: normalizeCaliforniaAreas(source.caAreas),
    nvAreas: normalizeNevadaAreas(source.nvAreas),
    nyAreas: normalizeNewYorkAreas(source.nyAreas),
    coAreas: normalizeColoradoAreas(source.coAreas),
    paCounties: toStringArray(source.paCounties),
    paStores: toStringArray(source.paStores),
  };
}


function trimAreaPreferencesToLimit(areaPreferences: AreaPreferences, limit: number | null): AreaPreferences {
  if (limit === null) return areaPreferences;
  if (limit <= 0) return { ...areaPreferences, states: [], ncBoards: [], gaAreas: [], tnAreas: [], vaCities: [], ohCities: [], iaCities: [], idCities: [], scAreas: [], caAreas: [], nvAreas: [], nyAreas: [], coAreas: [], paCounties: [], paStores: [] };

  let remaining = limit;
  const next: AreaPreferences = { ...EMPTY_AREA_PREFERENCES, states: [] };
  for (const state of areaPreferences.states) {
    if (remaining <= 0) break;
    next.states.push(state);
    const takeDetails = (values: string[]) => {
      const count = Math.max(1, values.length);
      const take = values.length ? values.slice(0, remaining) : [];
      remaining -= values.length ? take.length : count;
      return take;
    };
    if (state === "NC") next.ncBoards = takeDetails(areaPreferences.ncBoards);
    else if (state === "GA") next.gaAreas = takeDetails(areaPreferences.gaAreas);
    else if (state === "TN") next.tnAreas = takeDetails(areaPreferences.tnAreas);
    else if (state === "VA") next.vaCities = takeDetails(areaPreferences.vaCities);
    else if (state === "OH") next.ohCities = takeDetails(areaPreferences.ohCities);
    else if (state === "IA") next.iaCities = takeDetails(areaPreferences.iaCities);
    else if (state === "ID") next.idCities = takeDetails(areaPreferences.idCities);
    else if (state === "SC") next.scAreas = takeDetails(areaPreferences.scAreas);
    else if (state === "CA") next.caAreas = takeDetails(areaPreferences.caAreas);
    else if (state === "NV") next.nvAreas = takeDetails(areaPreferences.nvAreas);
    else if (state === "NY") next.nyAreas = takeDetails(areaPreferences.nyAreas);
    else if (state === "CO") next.coAreas = takeDetails(areaPreferences.coAreas);
    else if (state === "PA") {
      const paDetails = [...areaPreferences.paCounties, ...areaPreferences.paStores].slice(0, remaining);
      next.paCounties = areaPreferences.paCounties.filter((value) => paDetails.includes(value));
      next.paStores = areaPreferences.paStores.filter((value) => paDetails.includes(value));
      remaining -= paDetails.length || 1;
    } else {
      remaining -= 1;
    }
  }
  return next;
}

function normalizeBottleKey(value: string) {
  return value.toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, " ").replace(/\s+/g, " ").trim();
}

function normalizeBottleAlertPreferences(input: unknown): UserAlertPreferences["bottleAlertPreferences"] {
  return normalizeWatchlist(input);
}

function normalizeCollectionPreferences(input: unknown, version = 0): UserAlertPreferences["collectionPreferences"] {
  return { bottles: normalizeCollectionBottles(input), version: Math.max(0, Math.floor(version)) };
}

function normalizeSightingsPreferences(input: unknown): SightingsPreferences {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const rawSightings = Array.isArray(source.submittedSightings) ? source.submittedSightings : [];
  const rawReports = Array.isArray(source.signalReports) ? source.signalReports : [];

  const submittedSightings: MemberSighting[] = rawSightings.flatMap((raw) => {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const bottleName = typeof item.bottleName === "string" ? item.bottleName.trim().slice(0, 140) : "";
    const storeId = typeof item.storeId === "string" ? item.storeId.trim().slice(0, 160) : "";
    const storeName = typeof item.storeName === "string" ? item.storeName.trim().slice(0, 180) : "";
    const storeAddress = typeof item.storeAddress === "string" ? item.storeAddress.trim().slice(0, 220) : "";
    if (!bottleName || !storeId || !storeName || !storeAddress) return [];
    const price = typeof item.price === "number" && Number.isFinite(item.price) ? Math.max(0, Math.min(99999, item.price)) : null;
    const sightingSource: MemberSighting["source"] = item.source === "feed" || item.source === "finder" ? item.source : "custom";
    const rarityTier: MemberSighting["rarityTier"] = item.rarityTier === "unicorn" || item.rarityTier === "allocated" || item.rarityTier === "limited" ? item.rarityTier : "limited";
    const sightingType: SightingType = item.sightingType === "online_social" ? "online_social" : "seen_in_store";
    return [{
      id: typeof item.id === "string" ? item.id.slice(0, 120) : `sighting_${Date.now()}`,
      bottleName,
      bottleId: typeof item.bottleId === "string" ? item.bottleId.slice(0, 160) : undefined,
      rarityTier,
      storeId,
      storeName,
      storeAddress,
      storeCity: typeof item.storeCity === "string" ? item.storeCity.slice(0, 120) : undefined,
      storeState: typeof item.storeState === "string" ? item.storeState.slice(0, 10).toUpperCase() : undefined,
      storeZip: typeof item.storeZip === "string" ? item.storeZip.slice(0, 20) : undefined,
      quantityEstimate: typeof item.quantityEstimate === "string" ? item.quantityEstimate.slice(0, 80) : undefined,
      price,
      notes: typeof item.notes === "string" ? item.notes.slice(0, 500) : undefined,
      source: sightingSource,
      sightingType,
      reporterUserId: typeof item.reporterUserId === "string" ? item.reporterUserId.slice(0, 120) : undefined,
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
    }];
  }).slice(0, 100);

  const signalReports: SignalReport[] = rawReports.flatMap((raw) => {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const signalId = typeof item.signalId === "string" ? item.signalId.slice(0, 260) : "";
    const bottleName = typeof item.bottleName === "string" ? item.bottleName.trim().slice(0, 140) : "";
    const kind: SignalReportKind | null = item.kind === "not_seen" ? "not_seen" : item.kind === "seen" ? "seen" : null;
    if (!signalId || !bottleName || !kind) return [];
    return [{
      id: typeof item.id === "string" ? item.id.slice(0, 120) : `report_${Date.now()}`,
      signalId,
      bottleName,
      storeName: typeof item.storeName === "string" ? item.storeName.slice(0, 180) : undefined,
      storeAddress: typeof item.storeAddress === "string" ? item.storeAddress.slice(0, 220) : undefined,
      state: typeof item.state === "string" ? item.state.slice(0, 10).toUpperCase() : undefined,
      kind,
      createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString(),
    }];
  }).slice(0, 250);

  const rawVotes = Array.isArray(source.sightingVotes) ? source.sightingVotes : [];
  const sightingVotes: SightingVote[] = rawVotes.flatMap((raw) => {
    const item = (raw && typeof raw === "object" ? raw : {}) as Record<string, unknown>;
    const sightingId = typeof item.sightingId === "string" ? item.sightingId.slice(0, 160) : "";
    const kind: SightingVoteKind | null = item.kind === "down" ? "down" : item.kind === "up" ? "up" : null;
    if (!sightingId || !kind) return [];
    return [{ sightingId, kind, createdAt: typeof item.createdAt === "string" ? item.createdAt : new Date().toISOString() }];
  }).slice(0, 500);

  return { submittedSightings, signalReports, sightingVotes };
}

async function buildResponseFromMetadata(
  user: Awaited<ReturnType<Awaited<ReturnType<typeof clerkClient>>["users"]["getUser"]>>,
  collectionPreferences: UserAlertPreferences["collectionPreferences"] = EMPTY_COLLECTION_PREFERENCES,
  entitlements: TierEntitlements = getEntitlements(user.publicMetadata),
): Promise<UserAlertPreferences> {
  const monitoringScopes = monitoringScopesFromPreferences(user.publicMetadata?.areaPreferences, user.publicMetadata?.monitoringScopes);
  const areaPreferences = normalizeAreaPreferences(legacyAreaPreferencesFromScopes(monitoringScopes));
  const notificationPreferences = normalizeNotificationPreferences(user.publicMetadata?.notificationPreferences);
  const alertMode = normalizeAlertMode(user.publicMetadata?.alertMode);
  const bottleAlertPreferences = normalizeBottleAlertPreferences(user.publicMetadata?.bottleAlertPreferences);
  const collectionValue = await reviewedCollectionValue(entitlements.canUseRecommendations, collectionPreferences.bottles);
  return {
    mutedBottles: await readBottleMutes(user.id),
    entitlements: {
      canUseCollection: entitlements.canUseCollection,
      canUseRecommendations: entitlements.canUseRecommendations,
      collectionBottleLimit: entitlements.collectionBottleLimit,
      alertAreaLimit: entitlements.alertAreaLimit,
      trackedBottleLimit: entitlements.trackedBottleLimit,
      canReceiveSmsAlerts: entitlements.canReceiveSmsAlerts,
    },
    collectionAccess: getCellarAccessPolicy(entitlements, collectionPreferences.bottles.length),
    collectionValue,
    areaPreferences,
    monitoringScopes,
    notificationPreferences,
    alertMode,
    bottleAlertPreferences,
    collectionPreferences: { ...collectionPreferences, shelfStyle: readShelfStyle(user.publicMetadata?.collectionDisplayPreferences) },
    sightingsPreferences: normalizeSightingsPreferences(user.publicMetadata?.sightingsPreferences),
    memberProfile: normalizeMemberProfilePreferences(user.publicMetadata?.memberProfile),
    activation: deriveMemberActivation({
      tier: entitlements.tier,
      areas: areaPreferences.states,
      bottleKeys: bottleAlertPreferences.bottleKeys,
      alertMode,
      channels: { onSite: notificationPreferences.onSite.enabled, email: notificationPreferences.email.enabled, sms: notificationPreferences.sms.enabled },
    }),
  };
}

async function loadDurableCollection(
  user: Awaited<ReturnType<Awaited<ReturnType<typeof clerkClient>>["users"]["getUser"]>>,
) {
  try {
    const collection = await getMemberCollectionRepository().getForUser(user.id);
    const legacyCollection = normalizeCollectionPreferences(user.publicMetadata?.collectionPreferences);
    if (legacyCollection.bottles.length > 0 && collection.version < 1) {
      throw new Error("durable_collection_missing_for_legacy_user");
    }
    return { bottles: collection.bottles, version: collection.version };
  } catch (error) {
    console.error("durable member collection unavailable", error instanceof Error ? error.message : "unknown error");
    throw new Error("durable_member_collection_unavailable");
  }
}

function buildQaPreviewResponse(req: NextRequest, payload: Partial<UserAlertPreferences> = {}) {
  const tier = getQaPreviewTierFromRequest(req);
  const entitlements = getEntitlements(tier);
  let areaPreferences = normalizeAreaPreferences(payload.areaPreferences ?? QA_PREVIEW_PREFERENCES.areaPreferences);
  let monitoringScopes = payload.monitoringScopes !== undefined
    ? normalizeMonitoringScopes(payload.monitoringScopes)
    : monitoringScopesFromPreferences(payload.areaPreferences ?? QA_PREVIEW_PREFERENCES.areaPreferences);
  areaPreferences = normalizeAreaPreferences(legacyAreaPreferencesFromScopes(monitoringScopes));
  let notificationPreferences = normalizeNotificationPreferences(payload.notificationPreferences ?? QA_PREVIEW_PREFERENCES.notificationPreferences);
  const alertMode = payload.alertMode === undefined ? QA_PREVIEW_PREFERENCES.alertMode : normalizeAlertMode(payload.alertMode);
  let bottleAlertPreferences = normalizeBottleAlertPreferences(payload.bottleAlertPreferences ?? QA_PREVIEW_PREFERENCES.bottleAlertPreferences);
  const collectionPreferences = normalizeCollectionPreferences(payload.collectionPreferences ?? QA_PREVIEW_PREFERENCES.collectionPreferences);
  const sightingsPreferences = normalizeSightingsPreferences(payload.sightingsPreferences ?? QA_PREVIEW_PREFERENCES.sightingsPreferences);
  const memberProfile = payload.memberProfile === undefined
    ? EMPTY_MEMBER_PROFILE_PREFERENCES
    : applyMemberProfilePreferencePatch(EMPTY_MEMBER_PROFILE_PREFERENCES, payload.memberProfile);

  if (entitlements.alertAreaLimit === 0) {
    areaPreferences = { ...areaPreferences, states: [] };
    monitoringScopes = [];
    notificationPreferences = {
      ...notificationPreferences,
      onSite: { ...notificationPreferences.onSite, enabled: false },
      push: { ...notificationPreferences.push, enabled: false },
      email: { ...notificationPreferences.email, enabled: false },
      sms: { ...notificationPreferences.sms, enabled: false },
    };
    bottleAlertPreferences = { bottleNames: [], bottleKeys: [] };
  }

  if (!entitlements.canReceiveSmsAlerts) {
    notificationPreferences = {
      ...notificationPreferences,
      sms: { ...notificationPreferences.sms, enabled: false },
    };
  }

  if (!entitlements.canReceiveSightingsAlerts) {
    notificationPreferences = {
      ...notificationPreferences,
      sightings: { enabled: false },
    };
  }

  monitoringScopes = trimMonitoringScopesToLimit(monitoringScopes, entitlements.alertAreaLimit);
  areaPreferences = normalizeAreaPreferences(legacyAreaPreferencesFromScopes(monitoringScopes));

  if (typeof entitlements.trackedBottleLimit === "number") {
    bottleAlertPreferences = {
      bottleNames: bottleAlertPreferences.bottleNames.slice(0, entitlements.trackedBottleLimit),
      bottleKeys: bottleAlertPreferences.bottleKeys.slice(0, entitlements.trackedBottleLimit),
    };
  }

  return {
    ok: true,
    qaPreview: true,
    qaTier: tier,
    entitlements,
    collectionAccess: getCellarAccessPolicy(entitlements, collectionPreferences.bottles.length),
    collectionValue: collectionValueForMember(entitlements.canUseRecommendations, collectionPreferences.bottles),
    areaPreferences,
    monitoringScopes,
    notificationPreferences,
    alertMode,
    bottleAlertPreferences,
    collectionPreferences,
    sightingsPreferences,
    memberProfile,
  };
}

export async function GET(req: NextRequest) {
  if (isQaPreviewRequest(req)) return NextResponse.json(buildQaPreviewResponse(req));
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const client = await clerkClient();
  const user = await client.users.getUser(userId);
  const [collection, entitlements] = await Promise.all([loadDurableCollection(user).catch(() => null), getServerEntitlements(user.publicMetadata)]);
  if (!collection) {
    return NextResponse.json({ error: "Collection storage is temporarily unavailable." }, { status: 503 });
  }
  try { return NextResponse.json(await buildResponseFromMetadata(user, collection, entitlements)); }
  catch { return NextResponse.json({ error: "Alert preferences storage is temporarily unavailable." }, { status: 503 }); }
}

export async function POST(req: NextRequest) {
  if (isQaPreviewRequest(req)) {
    const payload = (await req.json().catch(() => ({}))) as Partial<UserAlertPreferences>;
    const attemptedAlertWrite = payload.areaPreferences !== undefined || payload.monitoringScopes !== undefined || payload.notificationPreferences !== undefined || payload.alertMode !== undefined || payload.bottleAlertPreferences !== undefined;
    const entitlements = getEntitlements(getQaPreviewTierFromRequest(req));
    if (attemptedAlertWrite && entitlements.alertAreaLimit === 0) {
      return NextResponse.json({ error: "Barrel Proof includes alert setup.", qaPreview: true, qaTier: entitlements.tier }, { status: 403 });
    }
    if (typeof entitlements.alertAreaLimit === "number" && (payload.areaPreferences !== undefined || payload.monitoringScopes !== undefined)) {
      const requestedScopes = payload.monitoringScopes !== undefined
        ? normalizeMonitoringScopes(payload.monitoringScopes)
        : monitoringScopesFromPreferences(payload.areaPreferences);
      if (trimMonitoringScopesToLimit(requestedScopes, entitlements.alertAreaLimit).length !== requestedScopes.length) {
        return NextResponse.json({
          error: "This alert-area selection exceeds your membership limit. Upgrade to add more markets.",
          code: "alert_area_limit_reached",
          qaPreview: true,
          qaTier: entitlements.tier,
        }, { status: 403 });
      }
    }
    if (typeof entitlements.trackedBottleLimit === "number" && payload.bottleAlertPreferences !== undefined) {
      const requestedBottles = normalizeBottleAlertPreferences(payload.bottleAlertPreferences);
      const requestedBottleCount = countDistinctTrackedBottles(requestedBottles);
      if (requestedBottleCount > entitlements.trackedBottleLimit) {
        return NextResponse.json({
          error: "This tracked-bottle selection exceeds your membership limit. Upgrade to track more bottles.",
          code: "tracked_bottle_limit_reached",
          qaPreview: true,
          qaTier: entitlements.tier,
        }, { status: 403 });
      }
    }
    try {
      return NextResponse.json(buildQaPreviewResponse(req, payload));
    } catch (error) {
      if (error instanceof MemberProfilePreferenceValidationError) {
        return NextResponse.json({ error: error.message, qaPreview: true, qaTier: entitlements.tier }, { status: 400 });
      }
      throw error;
    }
  }
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });

  const payload = (await req.json().catch(() => ({}))) as UserAlertPreferencePatch;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return NextResponse.json({ error: "Invalid preferences." }, { status: 400 });
  if (Object.prototype.hasOwnProperty.call(payload, "sightingsPreferences")) {
    return NextResponse.json({ error: "Sightings and votes must be saved through the Signals API.", code: "sightings_server_owned" }, { status: 400 });
  }
  // Read, CAS, validation and write share delivery's durable member lease.
  const write = async (assertHeld: () => Promise<void>) => {
  const client = await clerkClient();
  const user = await client.users.getUser(userId);
  const durableCollection = await loadDurableCollection(user).catch(() => null);
  if (!durableCollection) {
    return NextResponse.json({ error: "Collection storage is temporarily unavailable." }, { status: 503 });
  }
  const durableEntitlements = await getServerEntitlements(user.publicMetadata);
  const existing = await buildResponseFromMetadata(user, durableCollection, durableEntitlements);

  // Intent-based mutation, under the same lease as delivery. Old clients cannot replace this list.
  if (payload.bottleMuteMutation !== undefined) {
    if (Object.keys(payload).some(key => key !== "bottleMuteMutation")) return NextResponse.json({ error: "Save bottle muting separately from other preferences.", code: "ambiguous_mute_write" }, { status: 400 });
    try {
      const current = existing.mutedBottles!;
      const mutedBottles = applyBottleMuteMutation(current, payload.bottleMuteMutation, await getBourbonBible());
      await assertHeld();
      await saveBottleMutes(userId, mutedBottles, current.version);
      return NextResponse.json({ ...existing, mutedBottles });
    } catch (error) {
      if (error instanceof BottleMuteError) return NextResponse.json({ error: error.message, code: error.code }, { status: error.status });
      throw error;
    }
  }

  let displayWrite: ReturnType<typeof collectionDisplayWrite>;
  try { displayWrite = collectionDisplayWrite(payload); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : "Invalid shelf style." }, { status: 400 }); }
  if (displayWrite) {
    await assertHeld();
    await client.users.updateUserMetadata(userId, { publicMetadata: { collectionDisplayPreferences: displayWrite } });
    return NextResponse.json({ ...existing, collectionPreferences: { ...existing.collectionPreferences, ...displayWrite } });
  }

  let monitoringScopes = payload.monitoringScopes !== undefined
    ? normalizeMonitoringScopes(payload.monitoringScopes)
    : payload.areaPreferences !== undefined
      ? monitoringScopesFromPreferences(payload.areaPreferences)
      : existing.monitoringScopes || monitoringScopesFromPreferences(existing.areaPreferences);
  let areaPreferences = normalizeAreaPreferences(legacyAreaPreferencesFromScopes(monitoringScopes));
  let notificationPreferences = existing.notificationPreferences ?? getDefaultNotificationPreferences();
  let notificationPreferencesMetadataPatch: Record<string, unknown> = {};
  if (payload.notificationPreferences !== undefined) {
    let appliedNotificationPatch: ReturnType<typeof applyNotificationPreferencesPatch>;
    try {
      appliedNotificationPatch = applyNotificationPreferencesPatch({
        existing: notificationPreferences,
        requested: payload.notificationPreferences,
        now: new Date().toISOString(),
      });
    } catch (error) {
      if (error instanceof WeeklyIntelligencePreferenceConflict) {
        return NextResponse.json({
          error: error.message,
          code: "weekly_intelligence_version_conflict",
          currentVersion: error.currentVersion,
        }, { status: 409 });
      }
      throw error;
    }
    notificationPreferences = appliedNotificationPatch.preferences;
    notificationPreferencesMetadataPatch = appliedNotificationPatch.metadataPatch;
    const existingSms = existing.notificationPreferences?.sms;
    const savedPhone = notificationPreferences.sms.phone?.trim();
    const samePhone = Boolean(savedPhone && existingSms?.phone === savedPhone);
    const smsConsentedOnSave = Boolean(notificationPreferences.sms.enabled && savedPhone);
    notificationPreferences = {
      ...notificationPreferences,
      sms: {
        ...notificationPreferences.sms,
        phone: savedPhone || undefined,
        // The settings form is the SMS opt-in point: if a member enters a phone,
        // enables SMS, and saves, that phone is allowed to receive alerts. Every
        // SMS includes STOP opt-out copy; a future OTP flow can replace this flag
        // without silently blocking saved opted-in numbers today.
        verified: smsConsentedOnSave || Boolean(samePhone && existingSms?.verified),
      },
    };
    if (notificationPreferencesMetadataPatch.sms) notificationPreferencesMetadataPatch.sms = notificationPreferences.sms;
  }
  const alertMode = payload.alertMode === undefined ? existing.alertMode : normalizeAlertMode(payload.alertMode);
  const watchlistWrite = payload.bottleAlertPreferences !== undefined || payload.watchlistMutation !== undefined;
  let bottleAlertPreferences = existing.bottleAlertPreferences;
  if (watchlistWrite) {
    try {
      bottleAlertPreferences = applyWatchlistWrite(existing.bottleAlertPreferences, payload.bottleAlertPreferences, payload.watchlistMutation, durableEntitlements.trackedBottleLimit);
    } catch (error) {
      if (error instanceof WatchlistError) return NextResponse.json({ error: error.message, code: error.code, currentWatchlist: existing.bottleAlertPreferences }, { status: error.status });
      throw error;
    }
  }
  let collectionPreferences = normalizeCollectionPreferences(payload.collectionPreferences ?? existing.collectionPreferences ?? EMPTY_COLLECTION_PREFERENCES, existing.collectionPreferences.version || 0);
  const sightingsPreferences = normalizeSightingsPreferences(payload.sightingsPreferences ?? existing.sightingsPreferences ?? EMPTY_SIGHTINGS_PREFERENCES);
  let memberProfile = existing.memberProfile;
  if (payload.memberProfile !== undefined) {
    try {
      memberProfile = applyMemberProfilePreferencePatch(existing.memberProfile, payload.memberProfile);
    } catch (error) {
      if (error instanceof MemberProfilePreferenceValidationError) {
        return NextResponse.json({ error: error.message }, { status: 400 });
      }
      throw error;
    }
  }
  const entitlements = durableEntitlements;
  const attemptedAlertWrite = payload.areaPreferences !== undefined || payload.monitoringScopes !== undefined || payload.notificationPreferences !== undefined || payload.alertMode !== undefined || watchlistWrite;

  if (attemptedAlertWrite && entitlements.alertAreaLimit === 0) {
    return NextResponse.json({ error: "Barrel Proof includes alert setup." }, { status: 403 });
  }

  if (typeof entitlements.alertAreaLimit === "number" && (payload.areaPreferences !== undefined || payload.monitoringScopes !== undefined)) {
    const limitedScopes = trimMonitoringScopesToLimit(monitoringScopes, entitlements.alertAreaLimit);
    if (limitedScopes.length !== monitoringScopes.length) {
      return NextResponse.json({
        error: "This alert-area selection exceeds your membership limit. Upgrade to add more markets.",
        code: "alert_area_limit_reached",
      }, { status: 403 });
    }
  }



  if (!entitlements.canReceiveSmsAlerts) {
    notificationPreferences = {
      ...notificationPreferences,
      sms: { ...notificationPreferences.sms, enabled: false },
    };
    if (notificationPreferencesMetadataPatch.sms) notificationPreferencesMetadataPatch.sms = notificationPreferences.sms;
  }

  if (!entitlements.canReceiveSightingsAlerts) {
    notificationPreferences = {
      ...notificationPreferences,
      sightings: { enabled: false },
    };
    if (notificationPreferencesMetadataPatch.sightings) notificationPreferencesMetadataPatch.sightings = notificationPreferences.sightings;
  }

  monitoringScopes = trimMonitoringScopesToLimit(monitoringScopes, entitlements.alertAreaLimit);
  areaPreferences = normalizeAreaPreferences(legacyAreaPreferencesFromScopes(monitoringScopes));

  const activation = deriveMemberActivation({
    tier: entitlements.tier,
    areas: areaPreferences.states,
    bottleKeys: bottleAlertPreferences.bottleKeys,
    alertMode,
    channels: { onSite: notificationPreferences.onSite.enabled, email: notificationPreferences.email.enabled, sms: notificationPreferences.sms.enabled },
  });
  const milestones: ActivationMilestone[] = [];
  if (areaPreferences.states.length) milestones.push("alert_area_saved");
  if (alertMode === "anything_notable" || bottleAlertPreferences.bottleKeys.length) milestones.push("watchlist_saved");
  if (notificationPreferences.onSite.enabled || notificationPreferences.email.enabled || notificationPreferences.sms.enabled) milestones.push("notification_channel_enabled");
  // The default inbox is available even when the member has never chosen delivery.
  // Preserve explicit web preferences. Native confirmation verifies its device separately.
  const delivery = payload.notificationPreferences;
  if (activation.complete && (delivery?.onSite?.enabled === true ||
      delivery?.email?.enabled === true || delivery?.sms?.enabled === true)) {
    milestones.push("paid_activation_completed");
  }
  // All payload validation and entitlement checks must complete before Neon is mutated.
  if (payload.collectionPreferences !== undefined) {
    if (typeof payload.collectionPreferences.version !== "number" || !Number.isFinite(payload.collectionPreferences.version)) {
      return NextResponse.json({
        error: "Refresh before saving this collection.",
        code: "collection_version_required",
        currentVersion: existing.collectionPreferences.version || 0,
        currentCollection: existing.collectionPreferences,
      }, { status: 409 });
    }
    try {
      const savedCollection = await getMemberCollectionRepository().replaceForUser(
        userId,
        collectionPreferences.bottles,
        payload.collectionPreferences.version,
        { bottleLimit: entitlements.collectionBottleLimit, historyValue: summarizeCollectionValue(await reviewedCollectionValue(entitlements.canUseRecommendations, collectionPreferences.bottles)) },
      );
      collectionPreferences = { bottles: savedCollection.bottles, version: savedCollection.version };
    } catch (error) {
      if (error instanceof MemberCollectionLimitError) {
        return NextResponse.json({
          error: error.message,
          code: "collection_limit_reached",
          limit: error.limit,
          currentCount: error.currentCount,
        }, { status: 403 });
      }
      if (error instanceof MemberCollectionConflictError) {
        const current = await getMemberCollectionRepository().getForUser(userId);
        if (collectionFingerprint(current.bottles) === collectionFingerprint(collectionPreferences.bottles)) {
          collectionPreferences = { bottles: current.bottles, version: current.version };
        } else {
          return NextResponse.json({
            error: error.message,
            code: "collection_version_conflict",
            currentVersion: error.currentVersion,
            currentCollection: { bottles: current.bottles, version: current.version },
          }, { status: 409 });
        }
      } else {
        console.error("member collection save failed", error instanceof Error ? error.message : "unknown error");
        return NextResponse.json({ error: "Collection storage is temporarily unavailable." }, { status: 503 });
      }
    }
  }
  const publicMetadataPatch = buildSuppliedPreferenceMetadataPatch(payload, {
    areaPreferences,
    monitoringScopes,
    notificationPreferences: notificationPreferencesMetadataPatch,
    alertMode,
    bottleAlertPreferences,
    collectionPreferences,
    sightingsPreferences,
    memberProfile,
  });
  if (payload.areaPreferences !== undefined || payload.monitoringScopes !== undefined) {
    publicMetadataPatch.areaPreferences = areaPreferences;
    publicMetadataPatch.monitoringScopes = compactMonitoringScopesForMetadata(areaPreferences, monitoringScopes);
  }
  delete publicMetadataPatch.collectionPreferences;
  if (watchlistWrite) publicMetadataPatch.bottleAlertPreferences = bottleAlertPreferences;
  if (Object.keys(publicMetadataPatch).length > 0) {
    await assertHeld();
    await client.users.updateUserMetadata(userId, { publicMetadata: publicMetadataPatch });
  }

  const setupCompleted = payload.memberProfile !== undefined
    && typeof memberProfile.homeState === "string"
    && memberProfile.homeState.length > 0
    && typeof memberProfile.homeStateSelectedAt === "string"
    && memberProfile.homeStateSelectedAt.length > 0;
  if (milestones.length > 0 || setupCompleted) {
    try {
      const recordedAt = new Date().toISOString();
      const privateMetadataPatch: Record<string, unknown> = {};
      if (milestones.length > 0) {
        const milestoneMetadata = mergeActivationMilestones((user.privateMetadata || {}) as Record<string, unknown>, milestones, recordedAt);
        privateMetadataPatch.activation = milestoneMetadata.activation;
      }
      if (setupCompleted) {
        privateMetadataPatch.legacySetupPrompt = {
          ...((user.privateMetadata as Record<string, unknown> | null | undefined)?.legacySetupPrompt
            && typeof (user.privateMetadata as Record<string, unknown>).legacySetupPrompt === "object"
            ? (user.privateMetadata as Record<string, unknown>).legacySetupPrompt as Record<string, unknown>
            : {}),
          completedAt: recordedAt,
        };
      }
      await client.users.updateUserMetadata(userId, { privateMetadata: privateMetadataPatch });
    } catch (error) {
      console.warn("preference activation milestone update failed", error instanceof Error ? error.message : "unknown error");
    }
  }

  collectionPreferences = { ...collectionPreferences, shelfStyle: existing.collectionPreferences.shelfStyle };
  return NextResponse.json({ ok: true, entitlements: {
    canUseCollection: entitlements.canUseCollection,
    canUseRecommendations: entitlements.canUseRecommendations,
    collectionBottleLimit: entitlements.collectionBottleLimit,
    alertAreaLimit: entitlements.alertAreaLimit,
    trackedBottleLimit: entitlements.trackedBottleLimit,
    canReceiveSmsAlerts: entitlements.canReceiveSmsAlerts,
  }, collectionValue: await reviewedCollectionValue(entitlements.canUseRecommendations, collectionPreferences.bottles), collectionAccess: getCellarAccessPolicy(entitlements, collectionPreferences.bottles.length), areaPreferences, monitoringScopes, notificationPreferences, alertMode, bottleAlertPreferences, collectionPreferences, sightingsPreferences, memberProfile });
  };
  try {
    const leased = await withMemberAlertLease(userId, write, { requireDurable: true });
    return leased.acquired ? leased.result : NextResponse.json({ error: "Your preferences are being updated. Retry shortly.", code: "member_state_busy" }, { status: 409 });
  } catch {
    return NextResponse.json({ error: "Shared preference storage is temporarily unavailable.", code: "member_state_unavailable" }, { status: 503 });
  }
}
