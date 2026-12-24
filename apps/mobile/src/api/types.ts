import type { OnboardingCoverageState } from '../../../../shared/mobile-onboarding';

export interface MobileCoverageState extends OnboardingCoverageState {
  coverageStrengthLabel: string;
  healthLabel: string;
  freshness: { observedInventoryStores: number; currentInventoryStores: number; currentInventoryCities: number };
}

export interface Signal {
  contractVersion: "bourbon-signal/signal@1";
  id: string;
  availabilityEpisodeId?: string;
  historical?: boolean;
  shipment?: { boardId: string; reportedAt?: string; quantity?: number; unit: "units"; stores?: import("../../../../shared/nearby").BoardMember[] };
  kind: "availability" | "release" | "event";
  source: {
    type: "member" | "retailer" | "trusted_source" | "release_source";
    label: string;
    url?: string;
    reportMode?: "seen_in_store" | "reported_online";
    actor?: { kind: "founder" | "member"; number: number; label: string; displayName?: string; badges?: string[] };
  };
  bottle: { id?: string; catalogId?: string; name: string; rarity?: "limited" | "allocated" | "unicorn"; scarcity?: import("../../../../shared/sighting-bottle-rarity").SightingBottleRarity; rarityPending?: boolean };
  location: {
    scope: "exact_store" | "area" | "board" | "state" | "online" | "unknown";
    label?: string;
    state?: string;
    store?: { id?: string; name?: string; address?: string; city?: string; state?: string; zip?: string; phone?: string };
  };
  listingChange?: "first_detection" | "restock" | "price_drop" | "price_change";
  timing: { observedAt?: string; reportedAt?: string; displayAt: string; firstSpottedAt?: string; lastCheckedAt?: string; scheduledFor?: string; expiresAt?: string };
  evidence: { summary?: string; photo: boolean; photoUrl?: string; corroborationCount: number; helpfulCount: number; retailerReported: boolean; sourceBacked: boolean };
  strength: "best" | "more_activity";
  availability?: {
    status: "available_now" | "upcoming" | "reported" | "unknown";
    quantity?: number;
    quantityLabel?: string;
    price?: number;
    sizeMl?: number;
    priceObservedAt?: string;
    label?: string;
    caveat?: string;
  };
  alertEligibility: { inventory: boolean; watch: boolean };
  actions: Array<"watch_bottle" | "watch_store" | "confirm" | "correct" | "helpful" | "report">;
}

export interface MarketSummary {
  state: string;
  areaLabel: string;
  signalCount: number;
  bottleNames: string[];
}

export interface SignalFeedPage {
  contractVersion: "bourbon-signal/signal@1";
  view: "market" | "community" | "all";
  signals: Signal[];
  marketSummaries: MarketSummary[];
  total: number;
  nextCursor: string | null;
  hasMore: boolean;
  degraded: boolean;
  lastUpdated?: string;
  access: { previewLocked: boolean; requiresAccountForFullFeed: boolean; memberSignalsAvailable: boolean; marketDetailsLocked: boolean };
}

export type HuntOutcome = "found_it" | "gone_when_checked" | "didnt_go";

export interface HuntOutcomeRecord {
  signalId: string;
  availabilityEpisodeId: string;
  outcome: HuntOutcome;
  sourceType: Signal["source"]["type"];
  stateCode: string | null;
  submittedAt: string;
  updatedAt: string;
}

export interface HuntOutcomeResponse {
  reward?: { points: number; balance: number } | { pending: true };
  contractVersion: "bourbon-signal/mobile-api@1";
  outcome: HuntOutcomeRecord | null;
}

export interface MemberProfile {
  contractVersion: "bourbon-signal/mobile-api@1";
  profile: {
    identity: { kind: "founder" | "member"; number: number; label: string } | null;
    displayName: string;
    customDisplayName: string | null;
    homeState?: string | null;
    shoppingCity?: string | null;
    feedAreas: {
      states: Array<{
        code: string;
        label: string;
        areaLabel: "Board" | "City";
        options: Array<{ value: string; label: string; displayName?: string; subtitle?: string }>;
        monitoringLevels?: MonitoringScopeType[];
        engineCoverage?: "active" | "expanding";
      }>;
    };
    membership: { tier: "free" | "standard" | "barrel" | "bottled-in-bond"; label: string; paid: boolean; hasBetaAccess: boolean; grandfatheredRate?: string };
    entitlements: { fullFeed: boolean; canSubmitSignals: boolean };
  };
}

export interface MemberProfilePatch {
  displayName: string | null;
}

export interface MobileOnboardingRequest {
  displayName?: string;
  city?: string;
  age21Affirmed: true;
  homeState: string;
  action?: "profile" | "complete" | "quick_start";
  draft?: import('../../../../shared/mobile-onboarding').OnboardingDraft;
}

export interface MobileOnboardingResponse {
  contractVersion: "bourbon-signal/mobile-api@1";
  completed: boolean;
}

export interface MobileOnboardingStatusResponse {
  contractVersion: "bourbon-signal/mobile-api@1";
  completed: boolean;
  draft?: import('../../../../shared/mobile-onboarding').OnboardingDraft | null;
  age21Affirmed?: boolean;
  discovery?: (import('../../../../shared/local-discovery').DiscoveryRegion & {
    intent: 'watch' | 'check' | 'browse'; bottleId: string; bottle: string;
  }) | null;
}
export interface OnboardingDiscovery {
  suggestions: Array<{ id: string; name: string; proof?: number; msrp?: number | null; reason: string; description?: string; notes?: string[] }>;
  signals: Signal[];
  signalsUnavailable: boolean;
}

export interface AccountDeletionResponse {
  contractVersion: "bourbon-signal/mobile-api@1";
  status: "cleanup_queued" | "completed";
  requestId: string;
  accessRevoked: boolean;
  identityDeleted: boolean;
  remainingCleanup: string[];
}

export interface MembershipTrialEligibility {
  standardMonthly: { eligible: boolean; reason: string };
  barrelMonthly: { eligible: boolean; reason: string };
}

export type AppleMembershipProductId =
  | "com.bourbonsignal.app.standard.monthly"
  | "com.bourbonsignal.app.standard.annual"
  | "com.bourbonsignal.app.barrel.monthly"
  | "com.bourbonsignal.app.barrel.annual";

export type AppleMembershipStatus =
  | "trialing"
  | "active"
  | "canceled_period_end"
  | "grace_period"
  | "billing_issue"
  | "expired"
  | "refunded"
  | "revoked";

export interface AppleMembershipSummary {
  productId: AppleMembershipProductId;
  status: AppleMembershipStatus;
  environment: "sandbox" | "production";
  expiresAt: string | null;
  offerState: "none" | "introductory_trial" | "introductory_offer" | "promotional_offer" | "unknown";
  updatedAt: string;
}

export interface AppleMembershipReadinessResponse {
  contractVersion: "bourbon-signal/mobile-api@1";
  available: boolean;
  reason: "ready" | "backend_not_configured" | "account_ineligible" | "provider_unavailable";
  eligibleProductIds: AppleMembershipProductId[];
  restoreAvailable: boolean;
  membership: AppleMembershipSummary | null;
  trialPolicy?: "intro_offers_disabled";
}

export type AppleMembershipReconciliationRequest =
  | { action: "sync"; productId?: never }
  | { action: "purchase"; productId: AppleMembershipProductId }
  | { action: "restore"; productId?: never };

export interface AppleMembershipReconciliationResponse {
  contractVersion: "bourbon-signal/mobile-api@1";
  status: "reconciled";
  effectiveTier: "free" | "standard" | "barrel" | "bottled-in-bond";
  membership: AppleMembershipSummary;
}

export interface MemberCollectionBottle {
  bottleId: string;
  bottleName: string;
  canonicalKey: string;
  rating: number;
  isRated: boolean;
  ratedAt?: string;
  tasteTags?: string[];
  wouldBuyAgain?: boolean;
  opened?: boolean;
  sealedQuantity: number;
  openedQuantity: number;
  finishedCount: number;
  tastedOnly: boolean;
  pricePaid?: number;
  store?: string;
  purchaseDate?: string;
  tastingContext?: "bar" | "bottle_share" | "friend" | "event" | "other";
  notes?: string;
  pendingCanonicalMatch?: boolean;
  bottleContributionId?: string;
  addedAt: string;
  updatedAt: string;
}

export interface RadarAreaPreferences {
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

export type MonitoringScopeType = "state" | "county" | "city" | "board" | "store";
export interface MonitoringScope { type: MonitoringScopeType; id: string; state: string; label: string }

export interface CellarAccessPolicy {
  canRead: boolean;
  canEditExisting: boolean;
  canAdd: boolean;
  limit: number | null;
  remaining: number | null;
  showCapacityNotice: boolean;
}

export interface MemberPreferences {
  mutedBottles?: { bottles: Array<{ bottleId?: string; bottleName: string }>; version: number };
  collectionValue?: import('../cellar/collection-value').CollectionValue | null;
  entitlements?: {
    canUseCollection?: boolean;
    canUseRecommendations?: boolean;
    collectionBottleLimit?: number | null;
    alertAreaLimit?: number | null;
    trackedBottleLimit?: number | null;
    canReceiveSmsAlerts?: boolean;
  };
  collectionAccess: CellarAccessPolicy;
  areaPreferences: RadarAreaPreferences;
  monitoringScopes: MonitoringScope[];
  notificationPreferences: {
    rarityTiers: Array<"unicorn" | "allocated" | "limited">;
    onSite: { enabled: boolean };
    push: { enabled: boolean; instantFollowedBottles?: boolean };
    email: { enabled: boolean; mode: "all" | "major_only" };
    sms: { enabled: boolean; available: boolean; verified: boolean; mode: "major_only" | "specific_bottles"; phone?: string };
    sightings: { enabled: boolean };
  };
  alertMode: "specific_bottles" | "anything_notable";
  bottleAlertPreferences: { bottleNames: string[]; bottleKeys: string[]; version?: number };
  collectionPreferences: { bottles: MemberCollectionBottle[]; version: number; shelfStyle?: "amber" | "walnut" | "black" };
}

export interface MemberPreferencesPatch {
  bottleMuteMutation?: { bottleId?: string; bottleName: string; muted: boolean };
  areaPreferences?: RadarAreaPreferences;
  monitoringScopes?: MonitoringScope[];
  notificationPreferences?: {
    rarityTiers?: Array<"unicorn" | "allocated" | "limited">;
    onSite?: Partial<MemberPreferences["notificationPreferences"]["onSite"]>;
    push?: Partial<MemberPreferences["notificationPreferences"]["push"]>;
    email?: Partial<MemberPreferences["notificationPreferences"]["email"]>;
    sms?: Partial<MemberPreferences["notificationPreferences"]["sms"]>;
    sightings?: Partial<MemberPreferences["notificationPreferences"]["sightings"]>;
  };
  alertMode?: MemberPreferences["alertMode"];
  bottleAlertPreferences?: MemberPreferences["bottleAlertPreferences"];
  watchlistMutation?: { bottleName: string; bottleKey?: string; watched: boolean };
  collectionPreferences?: MemberPreferences["collectionPreferences"] | { shelfStyle: "amber" | "walnut" | "black" };
}

export interface MemberAlert {
  id: string;
  signalId?: string;
  bottleName: string;
  bottleNames?: string[];
  state: string;
  storeLabel: string;
  matchedArea: string;
  eventType: string;
  rarityTier: "limited" | "allocated" | "unicorn" | null;
  quantity: number | null;
  score: number;
  priorityClass: "major" | "standard";
  signalAt?: string;
  freshnessLimitHours?: number;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
  sourceType?: "engine" | "community";
  sourceLabel?: string;
}

export interface MemberAlertsResponse {
  alerts: MemberAlert[];
  unreadCount: number;
}

export interface RadarBottleOption {
  id: string;
  name: string;
  rarity?: "limited" | "allocated" | "unicorn";
  aliases?: string[];
  brand?: string;
  producer?: string;
  proof?: number;
  ageStatement?: string | null;
  nationalTier?: 'regular' | 'limited' | 'allocated' | 'highly_allocated' | 'unicorn';
  rarityPending?: boolean;
}

export interface BottleContributionResponse {
  ok: true;
  contribution: { id: string; [key: string]: unknown };
}

export interface PushDeviceStatus {
  inboxChosen?: boolean;
  supported: boolean;
  enabled: boolean;
  registeredDeviceCount: number;
  currentDeviceRegistered?: boolean;
  requestId?: string;
  revocationToken?: string;
  preferenceProjection?: "saved" | "deferred";
  warning?: { code: string; message: string; requestId: string };
}

export interface GeographySearchResponse {
  contractVersion: "bourbon-signal/mobile-api@1";
  states: Array<{ id: string; code: string; name: string }>;
  results: Array<{
    id: string;
    level: MonitoringScopeType;
    state: string;
    name: string;
    displayName?: string; badges?: string[];
    subtitle?: string | null;
    storeId?: string;
    address?: string;
    city?: string;
    zip?: string;
    coverage: { engine: { status: "active" | "expanding" }; community: { active: boolean; recentSightings: number; windowDays: number } };
    message: string | null;
  }>;
  offset: number;
  limit: number;
  hasMore: boolean;
  total?: number;
}

export interface ReferralSummary {
  code: string;
  referralLink: string;
  referralPoints: number;
  founderGlassesEarned: number;
  founderGlassesAwaitingAddress: number;
  program: {
    pointsByTier: { free: number; standard: number; barrel: number; "bottled-in-bond": number };
    freeAwardLimit: number;
    upgradeAwardsDifferenceOnly: boolean;
  };
  referrals: { total: number; awarded?: number; free: number; standard: number; barrel: number; founder: number };
}

export interface MembershipMonthDelivery { provider: "stripe" | "apple" | "earned_access"; code?: string; redeemUrl?: string; expiresAt?: string }

export interface SignalRewardItem {
  redemptionEligible?: boolean;
  unavailableReason?: string;
  membershipMonthProvider?: MembershipMonthDelivery["provider"];
  key: string;
  name: string;
  points: number;
  fulfillmentType: "physical" | "digital";
  inventoryRemaining?: number | null;
  options?: { usShippingIncluded?: boolean; glassQuantity?: number; engravingPointsPerGlass?: number; membershipCredit?: boolean; requiresAge21Attestation?: boolean };
}

export interface SignalPointsSummary {
  balance: number;
  debt: number;
  activity?: Array<{ id: string; kind: string; points: number; balanceDelta: number; debtDelta: number; sourceType: string; reason: string; createdAt: string }>;
  catalog: SignalRewardItem[];
  redemptions: Array<{ id: string; itemKey: string; pointsSpent: number; status: string; createdAt: string; updatedAt: string; carrier?: string | null; trackingNumber?: string | null; itemSnapshot?: { name?: string }; membershipMonth?: MembershipMonthDelivery | null }>;
  tier: MemberProfile["profile"]["membership"]["tier"];
  redemptionEligible: boolean;
}

export interface SightingSubmission {
  bottleName: string;
  bottleId?: string;
  rarityTier?: "limited" | "allocated" | "unicorn";
  storeId: string;
  storeName: string;
  storeAddress: string;
  storeCity: string;
  storeState: string;
  storeZip?: string;
  quantityEstimate?: string;
  price?: number | null;
  notes?: string;
  sightingType?: "seen_in_store" | "online_social";
  reviewState?: {
    needsBottleReview?: boolean;
    manualBottleName?: string;
    needsStoreReview?: boolean;
    manualStoreName?: string;
    manualStoreCity?: string;
    manualStoreState?: string;
    manualStoreZip?: string;
  };
}

export interface SightingSubmissionResponse {
  ok: true;
  created: boolean;
  duplicate?: boolean;
  sighting: { id: string; bottleName?: string; storeName?: string };
}

export interface AchievementSummary {
  founderNumber?: number;
  points: number;
  currentWeeklyStreak: number;
  longestWeeklyStreak: number;
  eligibleSightings: number;
  helpfulSightings: number;
  photoSightings: number;
  badges: Array<{ id: string; label: string; tier?: string; earnedAt: string; pointsAwarded: number }>;
  badgeProgress: Array<{ id: string; label: string; tier?: string; current: number; target: number; earned: boolean; description?: string; category?: string; unit?: string; rules?: string; pointsAwarded?: number; context?: string }>;
  featuredBadgeIds?: string[];
  metricsAvailable?: boolean;
}
export interface RewardShipping {
  recipientName: string; addressLine1: string; addressLine2: string | null;
  city: string; stateCode: string; postalCode: string; phone: string;
  status?: string;
}
export interface RewardRedemptionRequest {
  itemKey: string; idempotencyKey: string; confirmSavedAddress: boolean; platform?: "ios" | "android" | "web";
  details: { glassStyle?: 'standard' | 'personal'; engravingText?: string; age21Attested?: boolean };
}
