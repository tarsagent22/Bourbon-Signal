import * as SecureStore from 'expo-secure-store';
import type { CoverageRequestItem } from '../../../../shared/coverage-requests';

function storageKey(userId: string) {
  return 'coverage-updates-seen.' + userId;
}

export function coverageUpdateTime(request: CoverageRequestItem) {
  const time = request.memberUpdate ? Date.parse(request.memberUpdateAt || '') : 0;
  return Number.isFinite(time) ? time : 0;
}

export async function readCoverageUpdatesSeenAt(userId?: string | null) {
  if (!userId) return 0;
  return Number(await SecureStore.getItemAsync(storageKey(userId))) || 0;
}

export async function markCoverageUpdatesRead(userId: string | null | undefined, timestamp: number) {
  if (!userId || !Number.isFinite(timestamp) || timestamp <= await readCoverageUpdatesSeenAt(userId)) return;
  await SecureStore.setItemAsync(storageKey(userId), String(timestamp));
}
