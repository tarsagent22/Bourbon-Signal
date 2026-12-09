import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import { StyleSheet, Text, View } from 'react-native';
import type { LocalReport, SavedBottle } from '../../../../shared/local-discovery';
import { LocalReportCard, regionLabel } from '../onboarding/LocalPreview';
import { OnboardingButton } from '../onboarding/OnboardingUI';
import { colors, layout, typography } from '../theme';

export function SavedBottleOffer({ saved, report, disabled, onUpgrade }: {
  saved: SavedBottle;
  report: LocalReport | null;
  disabled: boolean;
  onUpgrade: () => void;
}) {
  return <View style={styles.offer}>
    <Text style={styles.plan}>BARREL PROOF</Text>
    <Text accessibilityRole="header" style={styles.title}>Get alerts for this bottle</Text>
    <Text style={styles.copy}>Get a phone notification when a matching report comes in for {saved.bottle} in {regionLabel(saved)}.</Text>
    {report ? <LocalReportCard report={report} /> : <View style={styles.notification}>
      <View style={styles.notificationHeader}>
        <MaterialCommunityIcons accessible={false} name="bell-outline" color={colors.accent} size={15} />
        <Text style={styles.example}>Example notification</Text>
      </View>
      <Text style={styles.bottle}>{saved.bottle}</Text>
      <Text style={styles.example}>Matching retailer report · {regionLabel(saved)}</Text>
    </View>}
    <OnboardingButton label="See Barrel Proof" disabled={disabled} onPress={onUpgrade} />
    <Text style={styles.example}>Your bottle stays saved on Free.</Text>
  </View>;
}

const styles = StyleSheet.create({
  offer: { gap: 9, padding: 14, borderRadius: layout.cardRadius, borderWidth: 1, borderColor: colors.accentPressed, backgroundColor: colors.surfaceRaised },
  plan: { ...typography.eyebrow, color: colors.accent },
  title: { ...typography.section, color: colors.text },
  copy: { ...typography.body, color: colors.text },
  notification: { gap: 3, padding: 11, borderRadius: layout.controlRadius, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.surface },
  notificationHeader: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 5 },
  bottle: { ...typography.body, color: colors.text, fontWeight: '700' },
  example: { ...typography.caption, color: colors.muted },
});
