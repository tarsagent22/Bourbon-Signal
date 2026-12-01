export type EmailAlertMode = "all" | "major_only";
export type SmsAlertMode = "major_only" | "specific_bottles";
export type AlertRarityTier = "unicorn" | "allocated" | "limited";
export const ALERT_RARITY_TIERS: AlertRarityTier[] = ["unicorn", "allocated", "limited"];

export interface WeeklyIntelligencePreference {
  emailEnabled: boolean;
  optedInAt: string | null;
  unsubscribedAt: string | null;
  version: number;
}

export type WeeklyIntelligencePreferenceAction = "subscribe" | "unsubscribe";

export interface WeeklyIntelligencePreferenceActionRequest {
  action: WeeklyIntelligencePreferenceAction;
  expectedVersion: number;
}

export interface NotificationPreferences {
  rarityTiers: AlertRarityTier[];
  onSite: {
    enabled: boolean;
  };
  push: {
    enabled: boolean;
    instantFollowedBottles?: boolean;
  };
  email: {
    enabled: boolean;
    mode: EmailAlertMode;
  };
  sms: {
    enabled: boolean;
    available: boolean;
    mode: SmsAlertMode;
    phone?: string;
    verified: boolean;
  };
  sightings: {
    enabled: boolean;
  };
  weeklyIntelligence: WeeklyIntelligencePreference;
}

export interface NotificationPreferencesPatch {
  rarityTiers?: AlertRarityTier[];
  onSite?: Partial<NotificationPreferences["onSite"]>;
  push?: Partial<NotificationPreferences["push"]>;
  email?: Partial<NotificationPreferences["email"]>;
  sms?: Partial<NotificationPreferences["sms"]>;
  sightings?: Partial<NotificationPreferences["sightings"]>;
  weeklyIntelligence?: Partial<WeeklyIntelligencePreference> & Partial<WeeklyIntelligencePreferenceActionRequest>;
}

export type NotificationPreferencesMetadataPatch = {
  [Key in Exclude<keyof NotificationPreferences, "weeklyIntelligence">]?: NotificationPreferences[Key];
} & {
  weeklyIntelligence?: Partial<WeeklyIntelligencePreference>;
};

export class WeeklyIntelligencePreferenceConflict extends Error {
  readonly currentVersion: number;

  constructor(currentVersion: number) {
    super("Weekly intelligence preference changed; refresh before trying again.");
    this.name = "WeeklyIntelligencePreferenceConflict";
    this.currentVersion = currentVersion;
  }
}

export interface MemberAlertRecord {
  id: string;
  userId: string;
  dedupeKey: string;
  signalId?: string;
  bottleName: string;
  bottleNames?: string[];
  underlyingStableKeys?: string[];
  state: string;
  storeLabel: string;
  matchedArea: string;
  eventType: string;
  rarityTier: string | null;
  quantity: number | null;
  quantityEstimate?: string;
  price?: number | null;
  storeCity?: string;
  storeName?: string;
  allBottlesAllocated?: boolean;
  score: number;
  priorityClass: "major" | "standard";
  signalAt?: string;
  freshnessLimitHours?: number;
  sourceType?: "engine" | "community";
  sourceLabel?: string;
  createdAt: string;
  readAt: string | null;
  archivedAt: string | null;
  emailDeliveredAt: string | null;
  emailModeAtSend: EmailAlertMode | null;
}

const DEFAULT_NOTIFICATION_PREFERENCES: NotificationPreferences = {
  rarityTiers: [...ALERT_RARITY_TIERS],
  onSite: { enabled: true },
  push: { enabled: false },
  email: { enabled: false, mode: "major_only" },
  sms: { enabled: false, available: false, mode: "major_only", verified: false },
  sightings: { enabled: false },
  weeklyIntelligence: { emailEnabled: false, optedInAt: null, unsubscribedAt: null, version: 0 },
};

export function getDefaultNotificationPreferences(): NotificationPreferences {
  return JSON.parse(JSON.stringify(DEFAULT_NOTIFICATION_PREFERENCES)) as NotificationPreferences;
}

export function normalizeAlertRarityTier(rarity: unknown): AlertRarityTier | null {
  const normalized = typeof rarity === "string" ? rarity.trim().toLowerCase() : "";
  if (normalized === "highly_allocated" || normalized === "highly allocated") return "unicorn";
  return ALERT_RARITY_TIERS.includes(normalized as AlertRarityTier) ? normalized as AlertRarityTier : null;
}

export function alertRarityIsSelected(rarity: unknown, selected: AlertRarityTier[]) {
  const normalized = normalizeAlertRarityTier(rarity);
  if (!normalized) return ALERT_RARITY_TIERS.every((tier) => selected.includes(tier));
  return selected.includes(normalized);
}

export function normalizeNotificationPreferences(input: unknown): NotificationPreferences {
  const source = (input && typeof input === "object" ? input : {}) as Record<string, unknown>;
  const onSite = (source.onSite && typeof source.onSite === "object" ? source.onSite : {}) as Record<string, unknown>;
  const push = (source.push && typeof source.push === "object" ? source.push : {}) as Record<string, unknown>;
  const email = (source.email && typeof source.email === "object" ? source.email : {}) as Record<string, unknown>;
  const sms = (source.sms && typeof source.sms === "object" ? source.sms : {}) as Record<string, unknown>;
  const sightings = (source.sightings && typeof source.sightings === "object" ? source.sightings : {}) as Record<string, unknown>;
  const weeklyIntelligence = (source.weeklyIntelligence && typeof source.weeklyIntelligence === "object" ? source.weeklyIntelligence : {}) as Record<string, unknown>;

  const mode = email.mode === "all" || email.mode === "major_only"
    ? email.mode
    : DEFAULT_NOTIFICATION_PREFERENCES.email.mode;
  const optedInAt = typeof weeklyIntelligence.optedInAt === "string" ? weeklyIntelligence.optedInAt : null;
  const unsubscribedAt = typeof weeklyIntelligence.unsubscribedAt === "string" ? weeklyIntelligence.unsubscribedAt : null;
  const optedInTime = optedInAt ? Date.parse(optedInAt) : Number.NaN;
  const unsubscribedTime = unsubscribedAt ? Date.parse(unsubscribedAt) : Number.NaN;
  const emailEnabled = unsubscribedAt
    ? Number.isFinite(optedInTime) && Number.isFinite(unsubscribedTime) && optedInTime > unsubscribedTime
    : weeklyIntelligence.emailEnabled === true;
  const sourceRarityTiers = Array.isArray(source.rarityTiers) ? source.rarityTiers : [];
  const requestedRarityTiers = ALERT_RARITY_TIERS.filter((tier) => sourceRarityTiers.includes(tier));

  return {
    rarityTiers: requestedRarityTiers.length ? requestedRarityTiers : [...DEFAULT_NOTIFICATION_PREFERENCES.rarityTiers],
    onSite: {
      enabled: typeof onSite.enabled === "boolean" ? onSite.enabled : DEFAULT_NOTIFICATION_PREFERENCES.onSite.enabled,
    },
    push: {
      enabled: typeof push.enabled === "boolean" ? push.enabled : DEFAULT_NOTIFICATION_PREFERENCES.push.enabled,
      ...(typeof push.instantFollowedBottles === "boolean" ? { instantFollowedBottles: push.instantFollowedBottles } : {}),
    },
    email: {
      // Keep compatibility fields for old clients and historical delivery records.
      enabled: false, // Radar email delivery is retired, including saved opt-ins.
      mode,
    },
    sms: {
      enabled: false, // Old clients cannot re-enable a retired channel.
      available: DEFAULT_NOTIFICATION_PREFERENCES.sms.available,
      mode: sms.mode === "specific_bottles" ? "specific_bottles" : DEFAULT_NOTIFICATION_PREFERENCES.sms.mode,
      phone: typeof sms.phone === "string" ? sms.phone.trim().slice(0, 32) : undefined,
      verified: sms.verified === true,
    },
    sightings: {
      enabled: typeof sightings.enabled === "boolean" ? sightings.enabled : DEFAULT_NOTIFICATION_PREFERENCES.sightings.enabled,
    },
    weeklyIntelligence: {
      emailEnabled,
      optedInAt,
      unsubscribedAt,
      version: Number.isInteger(weeklyIntelligence.version) && Number(weeklyIntelligence.version) >= 0
        ? Number(weeklyIntelligence.version)
        : 0,
    },
  };
}

export function applyWeeklyIntelligencePreferenceTransition(input: {
  existing: WeeklyIntelligencePreference;
  requested: WeeklyIntelligencePreferenceActionRequest;
  now: string;
}): WeeklyIntelligencePreference {
  if (!Number.isInteger(input.requested.expectedVersion) || input.requested.expectedVersion !== input.existing.version) {
    throw new WeeklyIntelligencePreferenceConflict(input.existing.version);
  }
  if (input.requested.action === "subscribe") {
    return {
      emailEnabled: true,
      optedInAt: input.now,
      unsubscribedAt: input.existing.unsubscribedAt,
      version: input.existing.version + 1,
    };
  }
  return applyWeeklyIntelligenceUnsubscribe(input.existing, input.now);
}

export function weeklyIntelligenceExplicitlyEnabled(preference: WeeklyIntelligencePreference) {
  const optedInAt = preference.optedInAt ? Date.parse(preference.optedInAt) : Number.NaN;
  if (!Number.isFinite(optedInAt)) return false;
  if (!preference.unsubscribedAt) return preference.emailEnabled === true;
  const unsubscribedAt = Date.parse(preference.unsubscribedAt);
  return Number.isFinite(unsubscribedAt) && optedInAt > unsubscribedAt;
}

export function applyWeeklyIntelligenceUnsubscribe(
  existing: WeeklyIntelligencePreference,
  occurredAt: string,
): WeeklyIntelligencePreference {
  if (existing.unsubscribedAt && !weeklyIntelligenceExplicitlyEnabled(existing)) return existing;
  return {
    ...existing,
    emailEnabled: false,
    unsubscribedAt: occurredAt,
    version: existing.version + 1,
  };
}

function nestedRecord(value: unknown) {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : null;
}

function supplied(source: Record<string, unknown>, field: string) {
  return Object.prototype.hasOwnProperty.call(source, field) && nestedRecord(source[field]) !== null;
}

export function applyNotificationPreferencesPatch(input: {
  existing: NotificationPreferences;
  requested: NotificationPreferencesPatch | unknown;
  now: string;
}) {
  const existing = normalizeNotificationPreferences(input.existing);
  const source = nestedRecord(input.requested) || {};
  const merged = {
    ...existing,
    rarityTiers: Array.isArray(source.rarityTiers) ? source.rarityTiers : existing.rarityTiers,
    onSite: { ...existing.onSite, ...(nestedRecord(source.onSite) || {}) },
    push: { ...existing.push, ...(nestedRecord(source.push) || {}) },
    email: { ...existing.email, ...(nestedRecord(source.email) || {}) },
    sms: { ...existing.sms, ...(nestedRecord(source.sms) || {}) },
    sightings: { ...existing.sightings, ...(nestedRecord(source.sightings) || {}) },
    weeklyIntelligence: existing.weeklyIntelligence,
  };
  let preferences = normalizeNotificationPreferences(merged);
  const metadataPatch: NotificationPreferencesMetadataPatch = {};

  if (supplied(source, "onSite")) metadataPatch.onSite = preferences.onSite;
  if (supplied(source, "push")) metadataPatch.push = preferences.push;
  if (supplied(source, "email")) metadataPatch.email = preferences.email;
  if (supplied(source, "sms")) metadataPatch.sms = preferences.sms;
  if (supplied(source, "sightings")) metadataPatch.sightings = preferences.sightings;
  if (Object.prototype.hasOwnProperty.call(source, "rarityTiers")) metadataPatch.rarityTiers = preferences.rarityTiers;

  const weeklyRequest = nestedRecord(source.weeklyIntelligence);
  if (weeklyRequest && (weeklyRequest.action === "subscribe" || weeklyRequest.action === "unsubscribe")) {
    const weeklyIntelligence = applyWeeklyIntelligencePreferenceTransition({
      existing: existing.weeklyIntelligence,
      requested: {
        action: weeklyRequest.action,
        expectedVersion: typeof weeklyRequest.expectedVersion === "number" ? weeklyRequest.expectedVersion : Number.NaN,
      },
      now: input.now,
    });
    preferences = { ...preferences, weeklyIntelligence };
    metadataPatch.weeklyIntelligence = weeklyRequest.action === "subscribe"
      ? {
          emailEnabled: true,
          optedInAt: weeklyIntelligence.optedInAt,
          version: weeklyIntelligence.version,
        }
      : {
          emailEnabled: false,
          unsubscribedAt: weeklyIntelligence.unsubscribedAt,
          version: weeklyIntelligence.version,
        };
  }

  return { preferences, metadataPatch };
}

export function buildAlertId(userId: string, dedupeKey: string, createdAt: string) {
  return Buffer.from(`${userId}:${dedupeKey}:${createdAt}`).toString("base64url");
}
