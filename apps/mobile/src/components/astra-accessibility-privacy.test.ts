import assert from 'node:assert/strict';
import test from 'node:test';
import fs from 'node:fs';
import React from 'react';
import { loadWithMocks } from '../astra-test-harness';
import { preferencesFixture, profileFixture } from '../api/astra-fixtures';

const native = new Proxy({ StyleSheet: { create: (v: unknown) => v }, Platform: { OS: 'ios' }, Keyboard: { dismiss() {} }, AccessibilityInfo: { announceForAccessibility() {} } } as any, { get: (o,k) => o[k] || String(k) });
function nodes(tree: any): any[] {
  if (!tree || typeof tree !== 'object') return [];
  if (Array.isArray(tree)) return tree.flatMap(nodes);
  if (typeof tree.type === 'function') return nodes(tree.type(tree.props));
  return [tree, ...nodes(tree.props?.children)];
}
function renderSignIn(strategy: string | null = null) {
  let index = 0;
  const state = ['entered@example.invalid','secret','123456', strategy];
  const module = loadWithMocks('app/(auth)/sign-in.tsx', {
    '@clerk/expo': { useAuth: () => ({ isLoaded: true, isSignedIn: false }), useSignIn: () => ({ signIn: {}, fetchStatus: 'idle' }) },
    'expo-router': { Redirect: 'Redirect', useRouter: () => ({ push() {} }) }, 'react-native': native,
    '../../src/hooks/useAccessibleStatus': { useAccessibleStatus() {} },
    '../../src/onboarding/OnboardingUI': { OnboardingFrame: ({ children }: any) => React.createElement('Frame', {}, children), s: { input: {} } },
    react: { ...React, useState: (initial: unknown) => [index < state.length ? state[index++] : (index++, initial), () => {}], useEffect() {} },
  });
  return nodes(module.default());
}
test('M13: entered sign-in and MFA fields render persistent accessible names', () => {
  const fields = renderSignIn().filter(n => n.type === 'TextInput');
  assert.deepEqual(fields.map(f => f.props.accessibilityLabel), ['Email address','Password']);
  for (const strategy of ['totp','backup_code','email_code','phone_code']) {
    const field = renderSignIn(strategy).find(n => n.type === 'TextInput');
    assert.ok(field.props.accessibilityLabel); assert.ok(field.props.accessibilityHint);
  }
  for (const button of renderSignIn().filter(n => n.type === 'Pressable')) assert.equal(button.props.accessibilityRole, 'button');
});
test('M13: mounted Radar respects inbox opt-out independently of push and sightings', async () => {
  const changes: unknown[] = [];
  let index = 0;
  const prefs = preferencesFixture(); prefs.notificationPreferences.onSite.enabled = false; prefs.notificationPreferences.sms.available = true; prefs.notificationPreferences.sms.enabled = true;
  const states: any[] = ['settings',prefs,profileFixture({ feedAreas: { states: [{ code: 'AZ', label: 'Arizona', engineCoverage: 'active' }] } } as any)];
  const module = loadWithMocks('app/(app)/(tabs)/radar.tsx', {
    '../../../src/radar/WatchTest': { WatchTest: 'WatchTest' },
    '../../../src/onboarding/LocalPreview': {},
    '@expo/vector-icons/MaterialCommunityIcons': { default: 'MaterialCommunityIcons' },
    '../../../src/components/PreferenceSwitch': { PreferenceSwitch: ({ label, ...props }: any) => React.createElement('Switch', { accessibilityLabel: label, ...props }) },
    '../../../src/radar/RadarAlertRow': { RadarAlertRow: 'RadarAlertRow' },
    '../../../src/radar/SavedBottleOffer': { SavedBottleOffer: 'SavedBottleOffer' },
    '../../../src/radar/MutedBottles': { MutedBottles: 'MutedBottles' },
    'react-native': native, 'expo-router': { useLocalSearchParams: () => ({}), useRouter: () => ({ push() {} }) },
    'react-native-safe-area-context': { useSafeAreaInsets: () => ({}), SafeAreaView: 'SafeAreaView' },
    react: { ...React, useState: (initial: unknown) => { const slot = index++; if (!(slot in states)) states[slot] = typeof initial === 'function' ? (initial as Function)() : initial; return [states[slot], (value: unknown) => { states[slot] = typeof value === 'function' ? (value as Function)(states[slot]) : value; }]; }, useEffect() {}, useRef: (v: unknown) => ({ current: v }), useMemo: (f: () => unknown) => f(), useCallback: (f: unknown) => f },
    '../../../src/components/CellarBottleArtwork': { CellarBottleArtwork: 'CellarBottleArtwork' },
    '../../../src/components/MemberScreen': { MemberCard: 'MemberCard', SectionTitle: 'SectionTitle', memberScreenStyles: {} },
    '../../../src/hooks/useMobileApi': { useMobileApi: () => ({ updateMemberPreferences: async (patch: unknown) => { changes.push(patch); return prefs; } }) }, '../../../src/hooks/useScreenRevalidation': { useScreenRevalidation() {} }, '../../../src/push/push-registration': {},
    '../../../src/hooks/useBottleCatalog': { useBottleCatalog: () => ({ catalog: [], search: () => [], error: '', retry() {} }) },
    '../../../src/hooks/useAccessibleStatus': { useAccessibleStatus() {} },
  });
  index = 0;
  const rendered = nodes(module.default());
  const fields = rendered.filter(n => n.type === 'TextInput');
  assert.ok(fields.some(n => n.props.accessibilityLabel === 'Search watched bottles'));
  assert.ok(!fields.some(n => n.props.accessibilityLabel === 'Mobile number for SMS alerts'));
  for (const field of fields) assert.ok(field.props.accessibilityLabel, `Missing label for ${field.props.placeholder}`);
  assert.ok(!rendered.some(n => n.type === 'Switch' && ['Email','SMS'].includes(n.props.accessibilityLabel)));
  assert.deepEqual(rendered.filter(n => n.type === 'Switch').map(n => n.props.accessibilityLabel), ['Radar inbox','Push Notifications','Community sightings']);
  assert.equal(rendered.find(n => n.type === 'Switch' && n.props.accessibilityLabel === 'Radar inbox').props.value, false);
  const render = () => { index = 0; return nodes(module.default()); };
  const button = (label: string) => render().find(n => n.type === 'Pressable' && nodes(n).some(child => child.type === 'Text' && child.props.children === label));
  rendered.find(n => n.type === 'Pressable' && n.props.accessibilityLabel?.startsWith('Edit locations,')).props.onPress();
  button('ADD A STATE').props.onPress();
  assert.ok(render().some(n => n.type === 'TextInput' && n.props.accessibilityLabel === 'Search states'));
  button('Arizona').props.onPress();
  assert.equal(button('Entire state').props.accessibilityState.checked, false);
  assert.equal(button('Specific areas').props.accessibilityState.checked, false);
  assert.equal(button('Save locations').props.disabled, true);
  button('Entire state').props.onPress();
  assert.equal(button('Save locations').props.disabled, false);
  button('CANCEL').props.onPress();
  assert.deepEqual(prefs.monitoringScopes, []);
  assert.deepEqual(changes, []);
  await rendered.find(n => n.type === 'Switch' && n.props.accessibilityLabel === 'Radar inbox').props.onValueChange(true);
  assert.deepEqual(changes, [{ notificationPreferences: { onSite: { enabled: true } } }]);


});
test('M09: privacy inventory matches SMS collection, local identifiers and actual support UI', () => {
  const text = fs.readFileSync('store/app-privacy.md','utf8');
  for (const category of ['SMS', 'installation', 'push token', 'contribution receipt', 'photo retry', 'selectable']) assert.ok(text.toLowerCase().includes(category.toLowerCase()), category);
  assert.ok(!text.includes('does not solicit a new phone number'));
  assert.ok(!text.includes('app opens a member-composed email'));
});
