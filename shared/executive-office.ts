// This contract contains aggregate values only. The runner supplies the private
// dashboard URL at runtime, never in app configuration or in a public build.
export const officeOptions = {
  focus: ["auto", "retention", "growth", "recovery"],
  pause: ["on", "off"],
  models: ["on", "off"],
} as const;

export type OfficeKey = keyof typeof officeOptions;
export type OfficePolicy = { [K in OfficeKey]: (typeof officeOptions)[K][number] };
export type OfficeSummary = {
  updated: number;
  title: string;
  why: string;
  held: boolean;
  attempts: number;
  finance: null | {
    at: number;
    apple: number;
    google: number;
    ending: number;
    soon: number;
    web: number;
    lifetime: number;
    resumed: number;
    expired: number;
    flags: number;
    joined: number;
    previous: number;
    mobile: number;
  };
  operations: null | { live: number; markets: number; ready: string[]; gaps: string[] };
  campaign: null | { title: string; caption: string; market: string; reported: number };
  changes: { role: string; text: string; at: number }[];
  dashboard: string;
};
export type OfficeView = {
  summary: OfficeSummary;
  policy: OfficePolicy;
  pending: OfficeKey[];
  revision: number;
};

function record(x: unknown): x is Record<string, unknown> {
  return !!x && typeof x === "object" && !Array.isArray(x);
}
const count = (x: unknown) => Number.isSafeInteger(x) && Number(x) >= 0;
const text = (x: unknown) => typeof x === "string" && x.length > 0 && x.length <= 1000;
const labels = (x: unknown) => Array.isArray(x) && x.length <= 60 && x.every(text);
export function isOfficeKey(k: unknown): k is OfficeKey {
  return typeof k === "string" && Object.prototype.hasOwnProperty.call(officeOptions, k);
}
export function validSetting(k: unknown, value: unknown) {
  return isOfficeKey(k) && typeof value === "string" && (officeOptions[k] as readonly string[]).includes(value);
}
export function validOfficeView(x: unknown): x is OfficeView {
  if (!record(x) || !record(x.summary) || !record(x.policy) || !count(x.revision)) return false;
  const p = x.policy, s = x.summary, f = s.finance, o = s.operations, c = s.campaign;
  return Object.keys(officeOptions).every(k => validSetting(k,p[k])) &&
    Array.isArray(x.pending) && x.pending.every(isOfficeKey) &&
    count(s.updated) && text(s.title) && text(s.why) && typeof s.held === "boolean" && count(s.attempts) &&
    typeof s.dashboard === "string" && /^https:\/\/bourbon-signal-office\.[a-z0-9-]+\.chatgpt\.site$/.test(s.dashboard) &&
    (f === null || (record(f) && ["at","apple","google","ending","soon","web","lifetime","resumed","expired","flags","joined","previous","mobile"].every(k=>count(f[k])))) &&
    (o === null || (record(o) && count(o.live) && count(o.markets) && labels(o.ready) && labels(o.gaps))) &&
    (c === null || (record(c) && text(c.title) && text(c.caption) && text(c.market) && count(c.reported))) &&
    Array.isArray(s.changes) && s.changes.length <= 8 && s.changes.every(e=>record(e)&&text(e.role)&&text(e.text)&&count(e.at));
}
