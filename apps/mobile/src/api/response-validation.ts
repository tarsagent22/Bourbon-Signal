import { validOfficeView } from "../../../../shared/executive-office";
import { COMMUNITY_TERMS_VERSION, currentLegalAcceptance } from '../../../../shared/legal-acceptance';
// Runtime wire contracts. Unknown additive fields are allowed; required fields never default
// to success. Keep these aligned with types.ts and the canonical server responses.
type Check = (value: unknown) => boolean;
const record = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const str: Check = v => typeof v === 'string';
const num: Check = v => typeof v === 'number' && Number.isFinite(v);
const bool: Check = v => typeof v === 'boolean';
const one = (...values: unknown[]): Check => v => values.includes(v);
const nullable = (check: Check): Check => v => v === null || check(v);
const optional = (check: Check): Check => v => v === undefined || check(v);
const arr = (check: Check): Check => v => Array.isArray(v) && v.every(check);
const obj = (shape: Record<string, Check>): Check => v => record(v) && Object.entries(shape).every(([k, check]) => check(v[k]));
const strings = arr(str);
const tier = one('free', 'standard', 'barrel', 'bottled-in-bond');
const appleProductId = one('com.bourbonsignal.app.standard.monthly', 'com.bourbonsignal.app.standard.annual', 'com.bourbonsignal.app.barrel.monthly', 'com.bourbonsignal.app.barrel.annual');
const appleMembership = obj({ productId: appleProductId, status: one('trialing','active','canceled_period_end','grace_period','billing_issue','expired','refunded','revoked'),
  environment: one('sandbox','production'), expiresAt: nullable(str), offerState: one('none','introductory_trial','introductory_offer','promotional_offer','unknown'), updatedAt: str });
const membershipMonth = obj({ provider:one("stripe","apple","earned_access"),code:optional(str),redeemUrl:optional(str),expiresAt:optional(str) });
const mobileVersion = one('bourbon-signal/mobile-api@1');
const signalVersion = one('bourbon-signal/signal@1');
const scope = obj({ type: one('state', 'county', 'city', 'board', 'store'), id: str, state: str, label: str });
const signal = obj({ contractVersion: signalVersion, id: str, kind: one('availability', 'release', 'event'),
  source: obj({ type: one('member', 'retailer', 'trusted_source', 'release_source'), label: str }),
  bottle: obj({ name: str }), location: obj({ scope: one('exact_store', 'area', 'board', 'state', 'online', 'unknown') }),
  timing: obj({ displayAt: str }), evidence: obj({ photo: bool, corroborationCount: num, helpfulCount: num, retailerReported: bool, sourceBacked: bool }),
  strength: one('best', 'more_activity'), alertEligibility: obj({ inventory: bool, watch: bool }), actions: arr(one('watch_bottle', 'watch_store', 'confirm', 'correct', 'helpful', 'report')) });
const collectionBottle = obj({ bottleId: str, bottleName: str, canonicalKey: str, rating: num, isRated: bool,
  sealedQuantity: num, openedQuantity: num, finishedCount: num, tastedOnly: bool, addedAt: str, updatedAt: str });
const nonnegative: Check = v => typeof v === 'number' && Number.isFinite(v) && v >= 0;
const sourceUrl: Check = v => typeof v === 'string' && /^https:\/\//.test(v);
const priceSource = { date: str, source: sourceUrl, label: str, confidence:optional(one('low','medium','high')), evidenceKind:optional(one('completed_sales','market_reference')), observations:optional(arr(obj({amount:nonnegative,date:str,source:sourceUrl}))) };
const collectionValue = obj({ currency: one('USD'), reviewedAt: str, ownedCount: nonnegative, sealedCount: nonnegative, openedCount: nonnegative,
  msrp: obj({ total: nullable(nonnegative), pricedCount: nonnegative }),
  secondary: obj({ low: nullable(nonnegative), high: nullable(nonnegative), pricedCount: nonnegative }),
  entries: arr(obj({ bottleId: str, name: str, sealedQuantity: nonnegative, openedQuantity: nonnegative,
    msrp: nullable(obj({ ...priceSource, amount: nonnegative })), secondary: nullable(obj({ ...priceSource, low: nonnegative, high: nonnegative })) })) });
export const preferencesResponse = obj({
  collectionValue: optional(nullable(collectionValue)),
  collectionAccess: obj({ canRead: bool, canEditExisting: bool, canAdd: bool, limit: nullable(num), remaining: nullable(num), showCapacityNotice: bool }),
  areaPreferences: obj(Object.fromEntries(['states','ncBoards','gaAreas','tnAreas','vaCities','ohCities','iaCities','idCities','scAreas','caAreas','nvAreas','nyAreas','coAreas','paCounties','paStores'].map(k => [k, strings]))),
  monitoringScopes: arr(scope), notificationPreferences: obj({ rarityTiers: arr(one('unicorn','allocated','limited')),
    onSite: obj({ enabled: bool }), push: obj({ enabled: bool }), email: obj({ enabled: bool, mode: one('all','major_only') }),
    sms: obj({ enabled: bool, available: bool, verified: bool, mode: one('major_only','specific_bottles'), phone: optional(str) }), sightings: obj({ enabled: bool }) }),
  alertMode: one('specific_bottles','anything_notable'), bottleAlertPreferences: obj({ bottleNames: strings, bottleKeys: strings }),
  collectionPreferences: obj({ bottles: arr(collectionBottle), version: num, shelfStyle: optional(one('amber', 'walnut', 'black')) }),
});
const profile = obj({ contractVersion: mobileVersion, profile: obj({ identity: nullable(obj({ kind: one('founder','member'), number: num, label: str })),
  displayName: str, customDisplayName: nullable(str), feedAreas: obj({ states: arr(obj({ code: str, label: str, areaLabel: one('Board','City'), options: arr(obj({ value: str, label: str })) })) }),
  membership: obj({ tier, label: str, paid: bool, hasBetaAccess: bool }), entitlements: obj({ fullFeed: bool, canSubmitSignals: bool }) }) });
const alerts = obj({ alerts: arr(obj({ id: str, signalId: optional(str), bottleName: str, state: str, storeLabel: str, matchedArea: str, eventType: str,
  rarityTier: nullable(one('limited','allocated','unicorn')), quantity: nullable(num), score: num, priorityClass: one('major','standard'), createdAt: str, readAt: nullable(str), archivedAt: nullable(str) })), unreadCount: num });
const bottles = obj({ bottles: arr(v => record(v) && [v.canonicalName, v.name, v.bottle].some(str)) });
const outcome = obj({ contractVersion: mobileVersion, outcome: nullable(obj({ signalId: str, availabilityEpisodeId: str, outcome: one('found_it','gone_when_checked','didnt_go'), sourceType: one('member','retailer','trusted_source','release_source'), stateCode: nullable(str), submittedAt: str, updatedAt: str })) });
const shipping = obj({ recipientName: str, addressLine1: str, addressLine2: nullable(str), city: str, stateCode: str, postalCode: str, phone: str });
const achievement = obj({ points: num, currentWeeklyStreak: num, longestWeeklyStreak: num, eligibleSightings: num, helpfulSightings: num, photoSightings: num,
  founderNumber: optional(num),
  featuredBadgeIds: optional(v=>strings(v)&&Array.isArray(v)&&v.length<=3), metricsAvailable: optional(bool),
  badges: arr(obj({ id: str, label: str, tier: optional(str), earnedAt: str, pointsAwarded: num })),
  badgeProgress: arr(obj({ id: str, label: str, tier: optional(str), current: num, target: num, earned: bool, description: optional(str),category:optional(str),unit:optional(str),rules:optional(str),pointsAwarded:optional(num),context:optional(str) })) });
const adminServiceHealth = obj({
  health: obj({ checkedAt: str, engine: obj({ status: str }), cron: obj({ status: str }), release: obj({ status: str }) }),
  states: nullable(arr(obj({ state: str, health: str }))),
});
const adminMemberSetup = obj({
  setup: obj({
    windowDays: nonnegative, complete: bool, accounts: nonnegative, appOpened: nonnegative,
    areaSaved: nonnegative, watchlistSaved: nonnegative, alertMembers: nonnegative,
    setupComplete: nonnegative, missingArea: nonnegative, missingWatchlist: nonnegative, missingPush: nonnegative,
    eligibleForLaterActivity: nonnegative, activityAfter24Hours: nonnegative,
  }),
});
const adminChangeHistory = obj({ audit: arr(record) });
const adminNativeDiagnostics = obj({
  diagnostics: arr(obj({
    metadata: obj({
      fingerprint: str, platform: one('ios', 'android'),
      errorKind: one('Error', 'TypeError', 'ReferenceError', 'RangeError', 'SyntaxError'),
      build: str, runtime: str, update: str,
    }),
    occurrences: nonnegative,
    lastSeenAt: str,
  })),
});

const checks: Record<string, Check> = {
  '/api/admin/executive-office': validOfficeView,
  '/api/admin/access': obj({allowed:bool,office:optional(bool)}),
  '/api/admin/catalog': v=>obj({bottles:arr(obj({id:str,canonicalName:str,version:num})),total:num,nextOffset:nullable(num)})(v)||obj({ok:one(true)})(v),
  '/api/admin/posts': v=>obj({sightings:arr(obj({id:str,bottleName:str,expected:record})),total:num,nextOffset:nullable(num)})(v)||obj({ok:one(true)})(v),
  '/api/admin/member-detail': v=>obj({member:obj({id:str,email:str,name:str}),unavailable:strings})(v)||obj({ok:one(true)})(v),
  '/api/admin/shipping': v=>obj({shipments:arr(obj({userId:str,status:str,updatedAt:str}))})(v)||obj({ok:one(true)})(v),
  '/api/admin/operations': obj({health:record,states:arr(record),audit:arr(record)}),
  '/api/admin/native-diagnostics': adminNativeDiagnostics,
  '/api/admin/pricing': v=>obj({bottles:arr(obj({id:str,name:str})),history:arr(record),health:nullable(record)})(v)||obj({ok:one(true)})(v),
  '/api/admin/overview': obj({checkedAt:str,unavailable:strings,coverage:nullable(num),community:nullable(num),bottles:nullable(num),rewards:nullable(num),founderShipping:nullable(num)}),
  '/api/admin/coverage': v=>obj({requests:arr(obj({id:str,userId:str,stateCode:str,areaLabel:str,status:one('requested','on_radar','improved','closed'),canonicalTargetKey:str,updatedAt:str,review:nullable(obj({internal_note:str,member_update:str,priority:one('normal','high')}))})),automation:record})(v)||obj({ok:one(true)})(v),
  '/api/admin/members': obj({members:arr(obj({id:str,email:str,name:str,tier:str,status:str}))}),
  '/api/admin/sightings': v=>obj({sightings:arr(obj({id:str,reporterUserId:str,bottleName:str,reporterName:str,reviewReasons:strings}))})(v)||obj({ok:one(true)})(v),
  '/api/admin/bottle-contributions': v=>obj({contributions:arr(obj({id:str,status:str}))})(v)||obj({ok:one(true)})(v),
  '/api/admin/signal-points': v=>obj({queue:arr(obj({id:str,status:str,itemKey:str,accountEmail:str,pointsSpent:num,fulfillmentType:one("physical","digital"),carrier:nullable(str),trackingNumber:nullable(str),shippingAddress:nullable(record)}))})(v)||obj({ok:one(true)})(v),
  '/api/coverage/requests': v=>obj({requests:arr(obj({id:str,stateCode:str,areaLabel:str,updatedAt:str,status:one('requested','on_radar','improved','closed'),memberUpdate:optional(nullable(str)),memberUpdateAt:optional(nullable(str))}))})(v)||obj({request:obj({id:str,status:str})})(v),
  '/api/member/shipping': obj({ record: nullable(shipping), defaultRecipientName: optional(str) }),
  '/api/signal-points/redemptions': obj({ ok: one(true), redemptionId: optional(str), status: optional(str), balance: optional(num), membershipMonth:optional(nullable(membershipMonth)) }),
  '/api/user/preferences': preferencesResponse,
  '/api/v1/me/profile': profile,
  '/api/v1/me/saved-bottle': obj({ saved: nullable(obj({ state: str, city: str, bottleId: str, bottle: str, savedAt: str })) }),
  '/api/v1/me/badges': obj({ok:one(true),featuredBadgeIds:strings}),
  '/api/v1/me/onboarding': obj({ contractVersion: mobileVersion, completed: bool, age21Affirmed: optional(bool) }),
  '/api/v1/me/onboarding/discovery': obj({ suggestions: arr(obj({ id: str, name: str, proof: optional(num), msrp: optional(nullable(num)), reason: str })), signals: arr(signal), signalsUnavailable: bool }),
  '/api/coverage': obj({ contractVersion: one('bourbon-signal/coverage@3'), states: arr(obj({ code: str, coverageStrength: one('strong','moderate','sparse','none'), coverageStrengthLabel: str, coverageStatus: one('available','not-available'), health: one('current','intermittent','temporarily-limited','no-recent-update'), healthLabel: str, summary: str, customerSummary: optional(str), freshness: obj({ observedInventoryStores: nonnegative, currentInventoryStores: nonnegative, currentInventoryCities: nonnegative }) })) }),
  '/api/v1/me/account': obj({ contractVersion: mobileVersion, status: one('cleanup_queued','completed'), requestId: str, accessRevoked: bool, identityDeleted: bool, remainingCleanup: strings }),
  '/api/alerts': alerts,
  '/api/bottles': bottles, '/api/bottle-catalog': bottles,
  '/api/stores': obj({ stores: arr(obj({ city: optional(str), state: optional(str) })) }),
  '/api/membership-trial': obj({ standardMonthly: obj({ eligible: bool, reason: str }), barrelMonthly: obj({ eligible: bool, reason: str }) }),
  '/api/v1/me/apple-membership': v => record(v) && v.contractVersion === 'bourbon-signal/mobile-api@1' && (
    (typeof v.available === 'boolean' && one('ready','backend_not_configured','account_ineligible','provider_unavailable')(v.reason) && arr(appleProductId)(v.eligibleProductIds) && typeof v.restoreAvailable === 'boolean' && nullable(appleMembership)(v.membership))
    || (v.status === 'reconciled' && tier(v.effectiveTier) && appleMembership(v.membership))
  ),
  '/api/member-retention/feedback': obj({ ok: one(true) }),
  '/api/v1/me/watch-check': obj({ result: one('accepted','confirmed') }),
  '/api/v1/me/push-devices': obj({ inboxChosen: optional(bool), supported: bool, enabled: bool, registeredDeviceCount: num, currentDeviceRegistered: optional(bool), revocationToken: optional(str) }),
  '/api/sightings': obj({ ok: one(true), created: bool, sighting: obj({ id: str }) }),
  '/api/sightings/photo': obj({ ok: one(true), photoProof: obj({ url: str, pathname: str, uploadedAt: str, status: one('verified_public') }) }),
  '/api/bottle-contributions': obj({ ok: one(true), contribution: obj({ id: str }) }),
  '/api/signal-points': obj({ activity: optional(arr(obj({id:str,kind:str,points:num,balanceDelta:num,debtDelta:num,sourceType:str,reason:str,createdAt:str}))), balance: num, debt: num, tier, redemptionEligible: bool, catalog: arr(obj({ key: str, name: str, points: num, redemptionEligible:optional(bool),unavailableReason:optional(str),membershipMonthProvider:optional(one("stripe","apple","earned_access")), fulfillmentType: one('physical','digital'), inventoryRemaining: optional(nullable(num)), options: optional(obj({glassQuantity:optional(num),engravingPointsPerGlass:optional(num),usShippingIncluded:optional(bool),membershipCredit:optional(bool),requiresAge21Attestation:optional(bool)})) })), redemptions: arr(obj({ id: str, itemKey: str, pointsSpent: num, status: str, createdAt: str, updatedAt: str,membershipMonth:optional(nullable(membershipMonth)) })) }),
  '/api/v1/geography': obj({ contractVersion: mobileVersion, states: arr(obj({ id: str, code: str, name: str })), results: arr(obj({ id: str, level: one('state','county','city','board','store'), state: str, name: str, message: nullable(str), coverage: obj({ engine: obj({ status: one('active','expanding') }), community: obj({ active: bool, recentSightings: num, windowDays: num }) }) })), offset: num, limit: num, hasMore: bool }),
  '/api/v1/signals': obj({ contractVersion: signalVersion, view: one('market','community','all'), signals: arr(signal), marketSummaries: arr(obj({ state: str, areaLabel: str, signalCount: num, bottleNames: strings })), total: num, nextCursor: nullable(str), hasMore: bool, degraded: bool, access: obj({ previewLocked: bool, requiresAccountForFullFeed: bool, memberSignalsAvailable: bool, marketDetailsLocked: bool }) }),
};
export function validApiResponse(path: string, value: unknown): boolean {
  const [rawPathname, query] = path.split('?');
  const pathname = rawPathname === '/api/v1/me/google-membership' ? '/api/v1/me/apple-membership' : rawPathname;
  if (pathname === '/api/admin/operations') {
    const view = new URLSearchParams(query).get('view');
    if (view === 'health') return adminServiceHealth(value);
    if (view === 'setup') return adminMemberSetup(value);
    if (view === 'history') return adminChangeHistory(value);
    if (view !== null) return false;
  }
  if (pathname === '/api/v1/nearby') {
    const store = obj({id:str,name:str,address:str,city:str,state:str,latitude:num,longitude:num,distance:nonnegative,signals:arr(signal)});
    return obj({stores:arr(store),sightingPins:optional(arr(store)),partial:bool,unmapped:nonnegative,previewLocked:bool})(value);
  }
  if (pathname === '/api/drops') {
    const report = nullable(obj({ bottle: str, bottleId: nullable(str), location: str, source: str,
      kind: one('inventory','shipment','release'), reportedAt: str, price: nullable(nonnegative), alertsAvailable: bool }));
    const params = new URLSearchParams(query);
    if (params.has('previewState')) return obj({ region: obj({ state: str, city: str }), report })(value);
    if (params.has('previewWatch')) return obj({ status: one('unavailable','waiting','ready','shown','used'), report })(value);
  }
  if (pathname === '/api/v1/me/legal') return record(value) && value.termsVersion === COMMUNITY_TERMS_VERSION && (value.acceptance === null || currentLegalAcceptance(value.acceptance) !== null);
  if (pathname === '/api/v1/me/collection-history') return obj({ collectionVersion: nonnegative, value: collectionValue, history: obj({ firstRecordedAt: nullable(str), hasMore: bool, points: arr(obj({ id: str, observedAt: str, collectionVersion: nonnegative, kind: one('inventory','valuation'), value: obj({ currency: one('USD'), reviewedAt: str, ownedCount: nonnegative, sealedCount: nonnegative, openedCount: nonnegative, msrp: obj({ total: nullable(nonnegative), pricedCount: nonnegative }), secondary: obj({ low: nullable(nonnegative), high: nullable(nonnegative), pricedCount: nonnegative }) }) })) }) })(value);
  if (/^\/api\/v1\/bottles\/[^/]+$/.test(pathname)) return obj({ bottle: obj({ id: str, name: str, producer: nullable(str), category: str, proof: nullable(nonnegative), age: nullable(str), msrp: nullable(nonnegative), rarity: obj({ label: str, tier: str, pending: bool, reviewedAt: nullable(str) }), marketRarity: optional(nullable(obj({ state: str, tier: str, label: str, reason: str, reviewedAt: str, sources: arr(obj({ label: str, url: v => typeof v === 'string' && /^https:\/\//.test(v) })) }))) }) })(value);
  if (pathname === '/api/billing-portal') return obj({provider:one('stripe','apple','google','none'),url:optional(str)})(value);
  if (pathname === '/api/v1/me/feedback') return obj({ok:one(true),id:str})(value);
  if (pathname === '/api/admin/feedback') return obj({items:arr(obj({id:str,userId:str,kind:one('problem','suggestion'),message:str,steps:str,screen:str,context:obj({platform:one('ios','android','web'),version:str,build:str,runtime:str,update:str}),memberName:str,email:str,status:one('new','reviewed','planned','resolved'),internalNote:str,createdAt:str,updatedAt:str})),nextOffset:nullable(num)})(value)||obj({ok:one(true)})(value);
  if (pathname === '/api/v1/me/diagnostics') return obj({ok:one(true)})(value);
  if (pathname === '/api/v1/growth') return (query ? obj({enabled:bool}) : obj({ok:one(true)}))(value);
  if (pathname === '/api/v1/me/mobile-activity') return obj({ok:one(true)})(value);
  if (pathname === '/api/user/time-zone') return obj({ok:one(true)})(value);
  if (pathname === '/api/community/safety') return obj({ok:one(true)})(value) || obj({blocks:arr(obj({id:str,label:str,createdAt:str}))})(value);
  if (/^\/api\/v1\/signals\/[^/]+\/actions$/.test(pathname)) return obj({contractVersion:mobileVersion,signal,action:obj({type:one('helpful','confirm','correct','no_longer_there'),active:bool})})(value);
  if (pathname === '/api/sightings' && path.includes('rewards=1')) return obj({ rewards: achievement })(value);
  if (pathname === '/api/referrals/me') return true; // Dedicated referral parser supplies its existing typed error.
  const check = checks[pathname] || (/^\/api\/v1\/signals\/[^/]+\/outcome$/.test(pathname) ? outcome : /^\/api\/v1\/signals\/[^/]+$/.test(pathname) ? obj({ contractVersion: mobileVersion, signal }) : null);
  return !!check && check(value);
}
