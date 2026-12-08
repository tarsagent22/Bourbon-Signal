import { useAuth } from '@clerk/expo';
import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useMobileApi } from '../hooks/useMobileApi';
import { useScreenRevalidation } from '../hooks/useScreenRevalidation';
import { colors } from '../theme';
import { coverageUpdateTime, readCoverageUpdatesSeenAt } from './coverage-update-read';

export function CoverageUpdateBanner() {
  const { userId } = useAuth();
  const api = useMobileApi();
  const router = useRouter();
  const sequence = useRef(0);
  const [unreadFor, setUnreadFor] = useState<string | null>(null);

  useScreenRevalidation(async () => {
    if (!userId) return;
    const request = ++sequence.current;
    try {
      const [{ requests }, seenAt] = await Promise.all([
        api.getCoverageRequests(),
        readCoverageUpdatesSeenAt(userId).catch(() => 0),
      ]);
      if (request === sequence.current) {
        setUnreadFor(requests.some(row => coverageUpdateTime(row) > seenAt) ? userId : null);
      }
    } catch {
      // Keep the last known indicator while coverage updates are unavailable.
    }
  });
  useEffect(() => () => { sequence.current += 1; }, [api, userId]);

  if (!userId || unreadFor !== userId) return null;
  return (
    <Pressable
      accessibilityRole="button"
      style={styles.banner}
      onPress={() => router.push({ pathname: '/(app)/account/coverage', params: { updates: '1' } })}
    >
      <Text accessibilityLiveRegion="polite" style={styles.title}>New coverage update</Text>
      <Text style={styles.link}>View update ›</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  banner: { minHeight: 48, alignItems: 'center', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8, paddingHorizontal: 14, paddingVertical: 9, borderRadius: 12, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.accentPressed },
  title: { fontSize: 15, fontWeight: '700', color: colors.text },
  link: { fontSize: 14, fontWeight: '600', color: colors.accent },
});
