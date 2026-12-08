import { withMemberAlertLease } from './alert-queue/member-lease';
import { normalizeNotificationPreferences } from './notification-preferences';
import { buildCoverageUpdatePushMessages, enabledPushTokens, pushPreferenceProjectionAllowsDelivery } from './push-devices';
import { sendOwnedExpoPushMessages } from './push-ownership';

type CoveragePushMember = {
  publicMetadata?: Record<string, unknown> | null;
  privateMetadata?: Record<string, unknown> | null;
};

type CoveragePushOutcome = 'inAppOnly' | 'accepted' | 'unconfirmed';

export async function sendCoverageUpdatePush(
  userId: string,
  requestId: string,
  loadMember: (userId: string) => Promise<CoveragePushMember>,
): Promise<CoveragePushOutcome> {
  try {
    const lease = await withMemberAlertLease(userId, async (assertHeld): Promise<CoveragePushOutcome> => {
      const member = await loadMember(userId);
      const preferences = normalizeNotificationPreferences(member.publicMetadata?.notificationPreferences);
      const metadata = member.privateMetadata;
      if (!preferences.push.enabled || !pushPreferenceProjectionAllowsDelivery(metadata?.pushPreferenceProjection)) {
        return 'inAppOnly';
      }
      const devices = metadata?.pushDevices;
      const messages = buildCoverageUpdatePushMessages(enabledPushTokens(devices), requestId);
      if (!messages.length) return 'inAppOnly';
      await assertHeld();
      const sent = await sendOwnedExpoPushMessages(userId, devices, messages);
      if (sent.accepted > 0) return 'accepted';
      return sent.rejected > 0 ? 'unconfirmed' : 'inAppOnly';
    }, { requireDurable: true });
    return lease.acquired ? lease.result : 'unconfirmed';
  } catch {
    // The private in-app update remains available even when a provider result is ambiguous.
    return 'unconfirmed';
  }
}
