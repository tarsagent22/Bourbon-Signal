export const MOBILE_CONVERSION_EVENTS = [
  'first_open', 'app_active', 'signup_started', 'verification_sent', 'signup_verified', 'local_report_seen',
  'area_saved', 'bottle_check_completed', 'bottle_saved', 'paywall_viewed', 'checkout_started',
  'checkout_canceled', 'checkout_pending', 'checkout_error', 'membership_confirmed',
  'watch_ready', 'push_ready', 'alert_opened', 'preview_report_opened', 'radar_offer_seen',
] as const;
export type MobileConversionEvent = typeof MOBILE_CONVERSION_EVENTS[number];
export type RadarOfferEntry = 'saved_bottle_card' | 'saved_bottle_link';
export type ConversionEntry = 'welcome' | 'local_preview' | 'first_run' | 'account' | 'local_feed' | 'saved_bottle' | 'report' | 'setup' | 'radar' | 'bottle_check' | RadarOfferEntry;
const entries = new Set<ConversionEntry>(['welcome','local_preview','first_run','account','local_feed','saved_bottle','report','setup','radar','bottle_check','saved_bottle_card','saved_bottle_link']);
const guest = new Set<MobileConversionEvent>(['first_open','app_active','signup_started','verification_sent','signup_verified','local_report_seen']);
export type ConversionContext = { entry?: ConversionEntry; coverage?: 'current' | 'limited' | 'unknown' };
export function radarOfferEntry(installation: string): RadarOfferEntry {
  return parseInt(installation[0], 16) < 8 ? 'saved_bottle_card' : 'saved_bottle_link';
}
export function normalizeConversionEntry(value: unknown): ConversionEntry {
  return typeof value === 'string' && entries.has(value as ConversionEntry) ? value as ConversionEntry : 'account';
}

export function parseMobileConversion(input: unknown, signedIn: boolean) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null;
  const row = input as Record<string, unknown>;
  const event = row.event as MobileConversionEvent;
  if (!MOBILE_CONVERSION_EVENTS.includes(event) || (!signedIn && !guest.has(event))) return null;
  if (typeof row.installation !== 'string' || !/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/i.test(row.installation)) return null;
  if (row.platform !== 'ios' && row.platform !== 'android') return null;
  const installation = row.installation.toLowerCase();
  const entry = normalizeConversionEntry(row.entry);
  if (event === 'radar_offer_seen' && (entry !== radarOfferEntry(installation) || row.coverage !== 'current')) return null;
  return { event, installation, platform: row.platform, entry,
    coverage: row.coverage === 'current' || row.coverage === 'limited' ? row.coverage : 'unknown' };
}
