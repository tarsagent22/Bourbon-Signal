import { useState } from "react";
import { Image, Modal, Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { colors, fonts } from "../theme";

// Artwork is shared with the site. Keep the number as live, accessible text.
const seal = require("../../../../shared/founder-seal.png");
const mark = require("../../../../shared/founder-mark.png");
function asset(source: number | string) {
  return typeof source === "string" ? { uri: source } : source;
}

function Medal({ serial, size }: { serial: string; size: number }) {
  return (
    <View style={{ width: size, height: size }} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
      <Image source={asset(seal)} style={{ width: size, height: size }} accessible={false} />
      <Text allowFontScaling={false} style={[s.serial, {
        fontSize: size * .165, lineHeight: size * .22, top: size * .42, letterSpacing: -size * .005,
      }]}>#{serial}</Text>
    </View>
  );
}

export function FounderTag({ serial }: { serial: string }) {
  return <View style={s.tag} accessible accessibilityLabel={`Founding member number ${serial}`}>
    <Image source={asset(mark)} style={{ width: 18, height: 18 }} accessible={false} />
    <Text style={s.tagText}>Founder #{serial}</Text>
  </View>;
}

export function FounderBadge({ serial, collection = false }: { serial: string; collection?: boolean }) {
  const [open, setOpen] = useState(false);
  return <>
    <Pressable accessibilityRole="button" accessibilityLabel={`Founding member number ${serial}. View gold badge`}
      onPress={() => setOpen(true)} style={({ pressed }) => [s.row, collection && s.collection, pressed && s.pressed]}>
      <Medal serial={serial} size={collection ? 110 : 94} />
      <View style={s.copy}>
        <Text style={s.kicker}>FOUNDING MEMBER</Text>
        <Text style={s.title}>Founder #{serial}</Text>
        <Text style={s.detail}>{collection ? "Always shown on your Community posts." : "Lifetime access"}</Text>
      </View>
    </Pressable>
    <Modal visible={open} transparent animationType="fade" onRequestClose={() => setOpen(false)}>
      <View style={s.scrim} accessibilityViewIsModal onAccessibilityEscape={() => setOpen(false)}>
        <Pressable style={StyleSheet.absoluteFill} onPress={() => setOpen(false)} accessible={false} />
        <ScrollView style={s.sheet} contentContainerStyle={s.inside} bounces={false}>
          <Medal serial={serial} size={216} />
          <Text accessibilityRole="header" style={s.title}>Founder #{serial}</Text>
          <Text style={[s.detail, { textAlign: "center" }]}>
            You’re one of 100 Bourbon Signal Founders. Your gold badge appears on your Community posts and leaves all three featured badge slots free.
          </Text>
          <Pressable accessibilityRole="button" onPress={() => setOpen(false)} style={s.close}><Text style={s.closeText}>Done</Text></Pressable>
        </ScrollView>
      </View>
    </Modal>
  </>;
}

const s = StyleSheet.create({
  serial: { position: "absolute", width: "100%", textAlign: "center", includeFontPadding: false,
    color: "#291805", fontFamily: fonts.heading, fontVariant: ["lining-nums", "tabular-nums"],
    textShadowColor: "#fff0a5", textShadowOffset: { width: 0, height: 1 }, textShadowRadius: 0 },
  tag: { alignSelf: "flex-start", flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 2,
    paddingLeft: 3, paddingRight: 8, borderRadius: 16, backgroundColor: "#2D200F", borderColor: "#93672B", borderWidth: StyleSheet.hairlineWidth },
  tagText: { color: "#FFDB8F", fontWeight: "800", fontSize: 11, lineHeight: 15, fontVariant: ["tabular-nums"] },
  row: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 14 },
  collection: { backgroundColor: "#201910", borderColor: "#85612F", borderWidth: 1, borderRadius: 16, padding: 16 },
  copy: { flexGrow: 1, flexBasis: 126, gap: 5 },
  pressed: { opacity: .8 },
  kicker: { color: "#E8BE74", fontWeight: "800", fontSize: 10, letterSpacing: 1.3 },
  title: { color: colors.text, fontFamily: fonts.heading, fontSize: 21, lineHeight: 27 },
  detail: { color: colors.muted, fontSize: 14, lineHeight: 20 },
  scrim: { flex: 1, justifyContent: "center", alignItems: "center", backgroundColor: "rgba(0,0,0,.78)", padding: 16 },
  sheet: { flexGrow: 0, width: "100%", maxWidth: 350, maxHeight: "90%", backgroundColor: colors.surface,
    borderWidth: 1, borderColor: "#85612F", borderRadius: 24 },
  inside: { padding: 24, gap: 16, alignItems: "center" },
  close: { width: "100%", minHeight: 48, alignItems: "center", justifyContent: "center", backgroundColor: "#E9B960", borderRadius: 12 },
  closeText: { fontWeight: "800", fontSize: 15, color: "#211506" },
});
