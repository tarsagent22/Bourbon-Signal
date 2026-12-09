import { useCallback, useEffect, useState } from 'react';
import { Platform } from 'react-native';
import { randomUUID } from 'expo-crypto';
import * as SecureStore from 'expo-secure-store';
import { radarOfferEntry, type ConversionContext, type MobileConversionEvent, type RadarOfferEntry } from '../../../../shared/mobile-conversion';
import { useMobileApi } from '../hooks/useMobileApi';

const storageKey = 'bourbonsignal.conversion.installation.v1';
let installation: Promise<string> | null = null;
type ConversionConfig = { enabled: boolean; radarOfferExperiment?: boolean };
let collection: { until: number; config: Promise<ConversionConfig> } | null = null;
function conversionConfig(api: ReturnType<typeof useMobileApi>, platform: 'android' | 'ios') {
  if (!collection || collection.until <= Date.now()) {
    collection = { until: Date.now() + 60_000, config: api.getConversionConfig(platform).catch(() => ({ enabled: false })) };
  }
  return collection.config;
}
function installationId() {
  installation ||= (async () => {
    const existing = await SecureStore.getItemAsync(storageKey);
    if (existing) return existing;
    const created = randomUUID();
    await SecureStore.setItemAsync(storageKey, created);
    return created;
  })().catch(error => { installation = null; throw error; });
  return installation;
}
export function useConversionTracking() {
  const api = useMobileApi();
  return useCallback((event: MobileConversionEvent, context: ConversionContext = {}) => {
    const platform = Platform.OS;
    if (platform !== 'android' && platform !== 'ios') return;
    void conversionConfig(api, platform).then(async ({ enabled }) => {
      if (enabled) await api.recordConversion({ ...context, event, installation: await installationId(), platform });
    }).catch(() => {});
  }, [api]);
}

export function useRadarOfferEntry(eligible: boolean) {
  const api = useMobileApi();
  const [entry, setEntry] = useState<RadarOfferEntry | 'saved_bottle' | null>(null);
  useEffect(() => {
    if (!eligible) { setEntry(null); return; }
    const platform = Platform.OS;
    if (platform !== 'ios' && platform !== 'android') { setEntry('saved_bottle'); return; }
    let active = true;
    void conversionConfig(api, platform).then(async config =>
      config.enabled && config.radarOfferExperiment ? radarOfferEntry(await installationId()) : 'saved_bottle'
    ).catch(() => 'saved_bottle' as const).then(value => { if (active) setEntry(value); });
    return () => { active = false; };
  }, [api, eligible]);
  return entry;
}
