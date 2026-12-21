import type { MemberPreferences, PushDeviceStatus } from "../api/types";

export function missingStep(p: MemberPreferences) {
  if (!p.monitoringScopes.length) return 0;
  if (p.alertMode === "specific_bottles" && !p.bottleAlertPreferences.bottleNames.length &&
      !p.bottleAlertPreferences.bottleKeys.length) return 1;
  return 2;
}

export function watchSummary(p: MemberPreferences) {
  const scopes = p.monitoringScopes;
  const locations = scopes.length > 1 ? scopes.length + " areas" : scopes[0]?.label;
  const list = p.bottleAlertPreferences;
  const count = Math.max(list.bottleKeys.length, list.bottleNames.length);
  const target = p.alertMode === "anything_notable" ? "Notable bottles" :
    count === 1 && list.bottleNames[0] ? list.bottleNames[0] : count ? count + " bottles" : "";
  return [target, locations].filter(Boolean).join(" · ");
}

export function recovery(p: MemberPreferences, device: PushDeviceStatus | null, permission: string) {
  const step = missingStep(p);
  const summary = watchSummary(p);
  if (step === 0) return { key: "area", label: "Choose where to watch",
    detail: summary ? summary + " · Add an alert area to get matches." : "Save a shopping area for local alerts." };
  if (step === 1) return { key: "bottle", label: "Choose bottles to watch", detail: summary + " · Your areas are saved." };
  if (!device || !device.supported || !permission) return null;
  if (device.enabled && device.currentDeviceRegistered && !device.warning && permission === "granted") return null;
  if (device.inboxChosen && p.notificationPreferences.onSite.enabled) return null;
  return { key: "delivery", label: "Choose how to get alerts",
    detail: summary + (permission === "denied" ? " · Phone notifications are off." : " · Your watch is saved.") };
}
