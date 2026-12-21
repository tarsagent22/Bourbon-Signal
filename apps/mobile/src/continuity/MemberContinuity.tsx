import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { MemberPreferences } from '../api/types';
import { useMobileApi } from '../hooks/useMobileApi';
import { useScreenRevalidation } from '../hooks/useScreenRevalidation';
import * as SecureStore from 'expo-secure-store';
import { recovery } from './watch-recovery';
import { radarPushDeviceId, radarPushPermission } from '../push/push-registration';
import { colors } from '../theme';

export function MemberContinuity({ paid, onPreferences }: { paid: boolean; onPreferences: (value: MemberPreferences | null) => void }) {
  const api = useMobileApi(); const router = useRouter();
  const [dismissed, setDismissed] = useState("");
  const [preferences, setPreferences] = useState<MemberPreferences | null>(null);
  const [setup, setSetup] = useState<ReturnType<typeof recovery>>(null);
  const dismissKey = 'watch-reminder.' + api.pushAccountId;
  const sequence = useRef(0); const notify = useRef(onPreferences); notify.current = onPreferences;
  const load = useCallback(async () => {
    const request = ++sequence.current;
    const result = await api.getMemberPreferences({ fresh: true }).catch(() => null);
    if (request !== sequence.current) return;
    setPreferences(result); notify.current(result);
    if (!paid || !result) { setSetup(null); return; }
    const [device, permission, hidden] = await Promise.all([
      radarPushDeviceId().then(id => api.getPushDeviceStatus(id, { fresh: true })).catch(() => null),
      radarPushPermission().catch(() => ""),
      SecureStore.getItemAsync(dismissKey).catch(() => null),
    ]);
    if (request !== sequence.current) return;
    const next = recovery(result, device, permission);
    setSetup(next && next.key !== hidden ? next : null);
  }, [api, paid, dismissKey]);
  useEffect(() => { setPreferences(null); notify.current(null); return () => { sequence.current += 1; }; }, [api]);
  useScreenRevalidation(load);
  const previousLoad = useRef(load);
  useEffect(() => { if (previousLoad.current !== load) { previousLoad.current = load; void load(); } }, [load]);
  if (!paid || !preferences || !setup || dismissed === setup.key) return null;
  return <View style={s.container}>
    <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/(app)/setup', params: { resume: '1' } })} style={s.setup}>
      <Text style={s.title}>{setup.label} →</Text>
      <Text style={{color:colors.muted,fontSize:14,lineHeight:20}}>{setup.detail}</Text>
    </Pressable>
    <Pressable accessibilityRole="button" accessibilityLabel="Dismiss setup reminder" onPress={() => {
      setDismissed(setup.key);
      void SecureStore.setItemAsync(dismissKey, setup.key).catch(() => {});
    }} style={{ minWidth: 44, minHeight: 44, justifyContent: "center", alignItems: "center" }}>
      <Text style={{ color: colors.muted, fontSize: 20 }}>×</Text>
    </Pressable></View>;
}
const s = StyleSheet.create({ container: { flexDirection: "row", alignItems: "center", paddingVertical: 10, gap: 8 }, setup: { flex: 1, minHeight: 44, justifyContent: "center" }, title: { color: colors.accent, fontSize: 16, fontWeight: '600', lineHeight: 20 } });
