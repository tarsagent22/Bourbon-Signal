import { useConversionTracking } from "../../../src/activity/useConversionTracking";
import { normalizeConversionEntry } from "../../../../../shared/mobile-conversion";
import { discoveryRegion } from '../../../../../shared/local-discovery';
import { LocalReportCard, RegionFields, regionLabel, useLocalReport } from '../../../src/onboarding/LocalPreview';
import { membershipBillingPresentation } from "../../../src/membership/membership-billing";
import { Stack, useLocalSearchParams, useRouter } from "expo-router";
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useCallback, useEffect, useRef, useState } from "react";
import { ActivityIndicator, Linking, Platform, Pressable, ScrollView, StyleSheet, Text, useWindowDimensions, View } from "react-native";
import { useSubscriptionManagement } from "../../../src/hooks/useSubscriptionManagement";
import type { MemberProfile } from "../../../src/api/types";
import { ErrorState } from "../../../src/components/MemberScreen";
import { MembershipTierIcon } from "../../../src/components/MembershipTierIcon";
import { useMobileApi } from "../../../src/hooks/useMobileApi";
import { MEMBERSHIP_PLANS, membershipActionFor, type MembershipTier } from "../../../src/membership/membership-plans";
import { usePurchases } from "../../../src/membership/PurchasesProvider";
import { deriveMobileMembershipLifecycle } from "../../../src/membership/membership-lifecycle";
import { membershipDisplayPrice } from "../../../src/membership/membership-price";
import { productIdFor } from "../../../src/membership/purchases";
import { colors, typeScale, fonts } from "../../../src/theme";
import { SignalMotionScreen } from '../../../src/components/SignalMotionBackdrop';
import { routeText } from '../../../src/continuity/bottle-handoff';

const cards = [
  { tier: "barrel" as const, name: "Barrel Proof", description: "Watch the bottles and areas you choose. When a matching report comes in, get an alert on your phone.", features: ["Phone alerts for watched bottles and areas", "Full local feed and advanced search", "Unlimited Bottle Checks and shelf space"] },
];

export default function MembershipScreen() {
  const api = useMobileApi();
  const track = useConversionTracking();
  const management = useSubscriptionManagement();
  const router = useRouter();
  const headerHeight = useHeaderHeight();
  const { welcome, watchBottle: requestedBottle, watchBottleId, state, city, entry } = useLocalSearchParams<{
    welcome?: string; watchBottle?: string; watchBottleId?: string; state?: string; city?: string; entry?: string;
  }>();
  const [profile, setProfile] = useState<MemberProfile["profile"] | null>(null);
  const [chosen, setChosen] = useState<ReturnType<typeof discoveryRegion>>(null);
  const [editing, setEditing] = useState(false);
  const [draftState, setDraftState] = useState("");
  const [draftCity, setDraftCity] = useState("");
  const region = chosen || discoveryRegion(state, city) || discoveryRegion(profile?.homeState, profile?.shoppingCity || "");
  const { result, retry } = useLocalReport(profile?.membership.paid ? "" : region?.state || "", region?.city);
  const [feedback, setFeedback] = useState<"closed"|"open"|"sending"|"sent"|"error">("closed");
  const submitReason = async (reason: string) => {
    setFeedback("sending");
    try { await api.sendRenewalFeedback(reason); setFeedback("sent"); }
    catch { setFeedback("error"); }
  };
  const pendingBottle = routeText(requestedBottle);
  const continueMembership = () => {
    if (pendingBottle && profile?.membership.paid) {
      router.replace({ pathname: '/(app)/setup', params: { state: region?.state, area: region?.city, bottle: pendingBottle, confirmWatch: '1' } });
    } else if (pendingBottle) {
      router.replace({ pathname: '/(app)/(tabs)/radar', params: { section: 'settings', watchBottle: pendingBottle, saveBottleId: routeText(watchBottleId), state: region?.state, city: region?.city } });
    } else {
      router.replace(isWelcome ? '/(app)/setup' : '/(app)/(tabs)');
    }
  };
  const isWelcome = welcome === "1";
  const purchases = usePurchases();
  const refreshPurchases = purchases.refresh;
  useEffect(() => { void refreshPurchases(); }, [refreshPurchases]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const [attempted, setAttempted] = useState(false);
  const [operationBusy, setOperationBusy] = useState(false);
  const operationLock = useRef(false);
  const { width } = useWindowDimensions();
  const pageWidth = Math.min(width, 520);
  const cardWidth = pageWidth - 40;

  const load = useCallback(async (fresh = false) => {
    setLoading(true);
    try { const response = await api.getMemberProfile({ fresh }); setProfile(response.profile); setError(""); }
    catch { setProfile(null); setError("We couldn’t load your membership. Please try again."); }
    finally { setLoading(false); }
  }, [api]);
  useEffect(() => { void load(); }, [load]);
  useEffect(() => { if (purchases.profile) setProfile(purchases.profile); }, [purchases.profile]);
  const checkoutStarted = useRef(false);
  const purchasedHere = useRef(false);
  const conversionEntry = normalizeConversionEntry(entry);
  const example = result?.report?.kind === "inventory" && result.report.alertsAvailable ? result.report : null;
  const matches = Boolean(example && pendingBottle && example.bottleId && example.bottleId === routeText(watchBottleId));
  const coverage = example ? 'current' : result && !result.failed ? 'limited' : 'unknown';
  const free = profile?.membership.tier === 'free';
  useEffect(() => {
    if (free && (!region || result)) track('paywall_viewed', { entry: conversionEntry, coverage });
  }, [free, conversionEntry, coverage, region?.state, result, track]);
  useEffect(() => {
    if (!checkoutStarted.current) return;
    const context = { entry: conversionEntry, coverage } as const;
    if (purchases.profile?.membership.paid) {
      track('membership_confirmed', context);
      checkoutStarted.current = false;
    } else if (purchases.status === 'pending' || purchases.status === 'cancelled' || purchases.status === 'error') {
      track(purchases.status === 'pending' ? 'checkout_pending' : purchases.status === 'cancelled' ? 'checkout_canceled' : 'checkout_error', context);
    }
  }, [purchases.status, purchases.profile?.membership.paid, conversionEntry, coverage, region?.state, track]);
  const wentToSetup = useRef(false);
  useEffect(() => {
    if (!attempted || !purchases.profile?.membership.paid || (!pendingBottle && !purchasedHere.current) || wentToSetup.current) return;
    wentToSetup.current = true;
    router.replace({ pathname: '/(app)/setup', params: { state: region?.state, area: region?.city, ...(pendingBottle ? { bottle: pendingBottle, confirmWatch: '1' } : {}) } });
  }, [attempted, pendingBottle, purchases.profile?.membership.paid, region?.state, region?.city, router]);
  const currentTier = profile ? profile.membership.tier as MembershipTier : null;
  const billing = membershipBillingPresentation(currentTier, management.provider, Platform.OS);
  const { founder, managementOnly } = billing;
  const lifecycle = profile ? deriveMobileMembershipLifecycle({ profile, purchaseStatus: purchases.status, appleMembership: purchases.membership, store: Platform.OS === "android" ? "google" : "apple" }) : null;
  const busy = operationBusy || ["configuring", "purchasing", "restoring"].includes(purchases.status);
  const showLifecycle = lifecycle && !["free", "active", "founder", "provider_unavailable"].includes(lifecycle.state);

  async function run(action: () => Promise<void>) {
    if (operationLock.current) return;
    operationLock.current = true;
    setOperationBusy(true); setError("");
    try { await action(); } catch (caught) { setError(caught instanceof Error ? caught.message : "That couldn’t be completed. Please try again."); }
    finally { operationLock.current = false; setOperationBusy(false); }
  }
  async function choose(tier: "standard" | "barrel") {
    if (founder) return;
    const productId = productIdFor(tier, "monthly");
    const action = profile ? membershipActionFor(profile.membership.tier as MembershipTier, tier) : null;
    if (managementOnly) { await management.manage(); return; }
    if (!management.provider || busy || !productId || action?.kind !== "upgrade" || Platform.OS === "web") return;
    if (!purchases.products.some(product => product.productId === productId) || !purchases.eligibleProductIds.includes(productId)) {
      await run(refreshPurchases);
      return;
    }
    setAttempted(true);
    checkoutStarted.current = true;
    purchasedHere.current = true;
    track('checkout_started', { entry: conversionEntry, coverage });
    await run(async () => {
      await purchases.purchase(productId);
    });
  }
  async function restore() {
    if (busy || Platform.OS === "web") return;
    setAttempted(true);
    await run(async () => {
      await purchases.restore();
    });
  }
  const statusText = purchases.status === "pending" ? `${Platform.OS === "android" ? "Google Play" : "Apple"} is processing your purchase. Your current access is unchanged.`
    : purchases.status === "cancelled" ? "Purchase canceled. You haven’t been charged."
        : attempted && !busy ? purchases.message
        : "";

  return <SignalMotionScreen style={styles.screen}>
    <Stack.Screen options={{ title: "Bourbon Signal", headerBackTitle: "Account", headerTransparent: true, headerStyle: { backgroundColor: 'transparent' }, ...(isWelcome ? { headerBackVisible: false, gestureEnabled: false } : {}) }} />
    <ScrollView contentInsetAdjustmentBehavior="never" contentContainerStyle={[styles.content, { width: pageWidth, paddingTop: headerHeight + 14 }]}>
      {profile ? <View style={styles.hero}>
        <Text accessibilityRole="header" style={styles.title}>{founder ? "You’re a founding member." : pendingBottle && (profile.membership.paid || matches)
          ? `Get an alert for ${pendingBottle}${region ? ` near ${regionLabel(region)}` : ''}.`
          : "Find your next bottle."}</Text>
        {founder || !pendingBottle ? <Text style={styles.subtitle}>{founder ? "Thank you for being here from the start." : "Get phone alerts for bottles and areas you choose."}</Text> : null}
        {!founder && !isWelcome && currentTier ? <Text style={styles.current}>YOUR MEMBERSHIP · {currentTier === "standard" ? "Barrel Proof" : MEMBERSHIP_PLANS.find(p => p.tier === currentTier)?.name}</Text> : null}
        {pendingBottle && profile.membership.paid ? <Text style={styles.subtitle}>Your membership includes alerts. Continue to confirm this watch.</Text> : null}
        {free ? <View style={{ gap: 10 }}>
          {editing ? <>
            <RegionFields state={draftState} city={draftCity} onState={code => { setDraftState(code); setDraftCity(""); }} onCity={setDraftCity} />
            <Pressable accessibilityRole="button" style={styles.freeButton}
              disabled={!discoveryRegion(draftState, draftCity)}
              onPress={() => { setChosen(discoveryRegion(draftState, draftCity)); setEditing(false); retry(); }}>
              <Text style={styles.freeText}>Check this area</Text>
            </Pressable>
            <Pressable accessibilityRole="button" style={styles.link} onPress={() => setEditing(false)}><Text style={styles.linkText}>Cancel</Text></Pressable>
          </> : <>
            {region && <Text style={styles.current}>{regionLabel(region)}</Text>}
            {region ? !result ? <Text style={styles.subtitle}>Checking recent store reports…</Text>
              : result.failed ? <Pressable accessibilityRole="button" onPress={retry} style={styles.link}><Text style={styles.linkText}>Store reports unavailable. Try again</Text></Pressable>
              : example ? <>
                <Text style={styles.subtitle}>{matches ? "Recent report for this bottle" : pendingBottle ? "Local example · Exact bottle match unconfirmed" : "Recent report from a local store"}</Text>
                <LocalReportCard report={example} />
              </> : <Text style={styles.subtitle}>No recent inventory reports here. Save a bottle for free or try a wider area.</Text>
              : <Text style={styles.subtitle}>Check store reports where you shop before subscribing.</Text>}
            <Pressable accessibilityRole="button" onPress={() => { setDraftState(region?.state || ""); setDraftCity(region?.city || ""); setEditing(true); }} style={styles.link}>
              <Text style={styles.linkText}>{region ? "Change area" : "Choose a shopping area"}</Text>
            </Pressable>
            {(!example || !matches) && <Pressable accessibilityRole="button" style={styles.freeButton} onPress={() =>
              router.push({ pathname: '/(app)/(tabs)/radar', params: { section: 'settings', state: region?.state, city: region?.city,
                watchBottle: pendingBottle || example?.bottle || '', saveBottleId: pendingBottle ? routeText(watchBottleId) : example?.bottleId || '' } })}>
              <Text style={styles.freeText}>Save a bottle for free →</Text>
            </Pressable>}
          </>}
        </View> : null}
      </View> : null}
      {loading && !profile ? <ActivityIndicator accessibilityLabel="Loading membership" color={colors.accent} /> : null}
      {founder ? <View style={styles.track}>
        <View style={[styles.card, styles.premium, styles.founderCard]}>
          <Text accessibilityRole="header" style={styles.founderTitle}>Lifetime access</Text>
          <Text style={styles.founderDetail}>Every paid feature is included with your membership, for life.</Text>
        </View>
      </View> : profile ? <View style={styles.track}>
        {cards.map((card, index) => {
          const productId = productIdFor(card.tier, "monthly");
          const product = founder || managementOnly ? undefined : purchases.products.find(p => p.productId === productId);
          const action = profile ? membershipActionFor(profile.membership.tier as MembershipTier, card.tier) : null;
          const included = action?.kind === "current" || action?.kind === "included";
          const disabled = founder || busy || (free && (editing || Boolean(region && !result))) || management.busy || !management.provider || !profile || (!managementOnly && (included || Platform.OS === "web"));
          const ready = purchases.status === "ready" && Boolean(product && productId && purchases.eligibleProductIds.includes(productId));
          const label = founder ? "Included for life" : managementOnly ? "Manage membership" : included ? action?.label : busy ? "Please wait…"
            : Platform.OS === "web" ? "Available in the app" : ready && product
              ? `Get Barrel Proof · ${membershipDisplayPrice(product.localizedPrice)}/${product.localizedPeriod}`
              : "Check store options";
          return <View key={card.tier} style={[styles.card, { width: cardWidth }, styles.premium]}
            >
            <View style={styles.cardHeading}><Text accessibilityRole="header" style={styles.cardTitle}>{founder ? "Founder" : card.name}</Text><MembershipTierIcon tier={card.tier} /></View>
            <Text style={styles.cardDescription}>{founder ? "Every Barrel Proof benefit is included with your Founder membership." : card.description}</Text>
            <View style={styles.priceRow}>{founder ? <Text style={styles.pricePlaceholder}>Lifetime access</Text> : product ? <><Text style={styles.price}>{membershipDisplayPrice(product.localizedPrice)}</Text><Text style={styles.period}>/ {product.localizedPeriod}</Text></> : <Text style={styles.pricePlaceholder}>Monthly membership</Text>}</View>
            <Text style={styles.billing}>{billing.cardBilling}</Text>
            {!founder && profile?.membership.grandfatheredRate ? <Text style={styles.billing}>Your early-member billing rate: {profile.membership.grandfatheredRate}/month. Full access is included. Keep this rate while your subscription continues.</Text> : null}
            <View style={styles.divider} />
            <View style={styles.features}>{card.features.map(feature => <View key={feature} style={styles.featureRow}><View style={[styles.checkCircle, styles.goldCheck]}><Text accessible={false} style={[styles.check, styles.goldCheckText]}>✓</Text></View><Text style={styles.feature}>{feature}</Text></View>)}</View>
            <Pressable accessibilityRole="button" accessibilityLabel={!founder && !managementOnly && ready && !included ? `Purchase ${card.name} for ${product?.localizedPrice} per ${product?.localizedPeriod}` : label}
              accessibilityState={{ disabled, busy }} disabled={disabled} onPress={() => void choose(card.tier)}
              style={({ pressed }) => [styles.subscribe, styles.subscribeGold, disabled && styles.disabled, pressed && styles.pressed]}>
              <Text style={[styles.subscribeText, styles.subscribeGoldText]}>{label}</Text>
            </Pressable>
            {statusText || error ? <Text accessibilityRole="alert" style={styles.status}>{error || statusText}</Text> : null}
          </View>;
        })}
      </View> : null}
      {!profile && error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      <View style={styles.footer}>
        <Pressable accessibilityRole="button" onPress={continueMembership} style={styles.freeButton}><Text style={styles.freeText}>{pendingBottle && profile?.membership.paid ? 'Continue to watch this bottle' : currentTier && currentTier !== "free" ? "Continue to Bourbon Signal" : "Keep browsing free"} <Text style={styles.gold}> →</Text></Text></Pressable>
        {!founder && profile ? <Text style={styles.fine}>{billing.disclosure}</Text> : null}
        <View style={styles.links}>
          {!founder && Platform.OS !== "web" ? <Pressable accessibilityRole="button" disabled={busy} onPress={() => void restore()} style={styles.link}><Text style={styles.linkText}>{purchases.status === "restoring" ? "Restoring…" : "Restore purchases"}</Text></Pressable> : null}
          <Pressable accessibilityRole="button" accessibilityLabel="Terms of Service" onPress={() => router.push("/(app)/account/terms")} style={styles.link}><Text style={styles.linkText}>Terms</Text></Pressable>
          <Pressable accessibilityRole="button" onPress={() => router.push("/(app)/account/privacy")} style={styles.link}><Text style={styles.linkText}>Privacy</Text></Pressable>
        </View>
        {lifecycle?.state === "canceled_at_period_end" && profile?.membership.paid ? <View style={styles.lifecycle}>
          <Pressable accessibilityRole="button" style={styles.freeButton} onPress={() => router.push({pathname:"/(app)/setup",params:{resume:"1"}})}>
            <Text style={styles.freeText}>Check my watch settings →</Text>
          </Pressable>
          {feedback === "sent" ? <Text style={styles.status}>Thanks for letting us know.</Text> :
           feedback === "closed" ? <Pressable accessibilityRole="button" style={styles.link} onPress={() => setFeedback("open")}><Text style={styles.linkText}>Share why you turned off renewal</Text></Pressable> :
           <><Text style={styles.status}>What was the main reason? Optional. Your subscription stays unchanged.</Text>
             {feedback === "error" && <Text style={styles.status}>Couldn’t save your answer. Try again.</Text>}
             {([["local_coverage","Local coverage"],["too_few_alerts","Too few alerts"],["price","Price"],["technical_issue","Technical issue"],["temporary_break","Taking a break"],["other","Other"]]).map(([key,label]) =>
               <Pressable accessibilityRole="button" disabled={feedback==="sending"} key={key} style={styles.link} onPress={() => void submitReason(key)}><Text style={styles.linkText}>{label}</Text></Pressable>)}
             <Pressable accessibilityRole="button" disabled={feedback==="sending"} style={styles.link} onPress={() => setFeedback("closed")}><Text style={styles.linkText}>Skip</Text></Pressable></>}
        </View> : null}
        {showLifecycle ? <View style={styles.lifecycle}><Text style={styles.freeText}>{lifecycle.title}</Text><Text style={styles.status}>{lifecycle.detail}</Text></View> : null}
        <View style={styles.links}>
          {!founder && !managementOnly && management.provider && management.provider !== "none" ? <Pressable accessibilityRole="button" disabled={busy || management.busy} onPress={() => void management.manage()} style={styles.link}><Text style={styles.linkText}>{management.busy ? "Opening…" : billing.managementLabel}</Text></Pressable> : null}
          {!founder && management.error ? <Text accessibilityRole="alert" style={styles.status}>{management.error}</Text> : null}
          <Pressable accessibilityRole="button" onPress={() => router.push("/(app)/account/support")} style={styles.link}><Text style={styles.linkText}>Membership support</Text></Pressable>
        </View>
      </View>
    </ScrollView>
  </SignalMotionScreen>;
}
const styles = StyleSheet.create({
  founderCard: { minHeight: 0, paddingVertical: 30, gap: 12 },
  founderTitle: { fontFamily: fonts.heading, fontSize: 28, lineHeight: 34, color: colors.text },
  founderDetail: { fontSize: typeScale.body, lineHeight: 23, color: colors.muted },
  screen:{flex:1,backgroundColor:colors.background},content:{alignSelf:"center",paddingTop:14,paddingBottom:28},
  hero:{paddingHorizontal:20,alignItems:"center",gap:8},title: {fontFamily: fonts.heading, fontSize: typeScale.title,lineHeight: 40,fontWeight: "700",letterSpacing:-1,color:colors.text,textAlign:"center"},subtitle:{fontSize: typeScale.small,lineHeight:20,color:colors.muted,textAlign:"center"},current:{fontSize: typeScale.caption,color:colors.muted,marginTop:2},
  tabs:{marginHorizontal:24,marginTop:15,marginBottom:16,padding:4,flexDirection:"row",gap:4,borderWidth:1,borderColor:colors.border,borderRadius:12,backgroundColor:"#12100e"},tab:{flex:1,minHeight:40,justifyContent:"center",alignItems:"center",borderRadius:8,padding:4},tabSelected:{backgroundColor:"#31281f"},tabText:{fontSize: typeScale.small,fontWeight:"600",color:colors.muted},tabTextSelected:{color:colors.text},
  track:{paddingHorizontal:20,paddingTop:20,paddingBottom:12},card:{borderRadius:22,borderWidth:1,borderColor:"#493b2f",padding:23,minHeight:416,backgroundColor:"#1c1713"},premium:{borderColor:colors.accent,backgroundColor:"#241c13"},cardHeading:{flexDirection:"row",alignItems:"center",justifyContent:"space-between",gap:8},cardTitle:{fontSize:23,lineHeight:29,fontWeight:"600",letterSpacing:-0.6,color:colors.text,flexShrink:1},medallion:{width:29,height:29,borderRadius:9,borderWidth:1,borderColor:"#62503a",alignItems:"center",justifyContent:"center"},glassBowl:{width:11,height:12,borderWidth:1,borderColor:colors.accent,borderBottomLeftRadius:6,borderBottomRightRadius:6},glassStem:{width:1,height:4,backgroundColor:colors.accent},glassFoot:{width:9,height:1,backgroundColor:colors.accent},cardDescription:{fontSize: typeScale.small,lineHeight:19,color:colors.muted,marginTop:10,marginBottom:12,minHeight:38},
  priceRow:{flexDirection:"row",alignItems:"baseline",flexWrap:"wrap",minHeight:64},price:{fontFamily:fonts.heading,fontSize:56,lineHeight:64,letterSpacing:-2,color:colors.text},period:{fontSize: typeScale.small,color:colors.muted,marginLeft:6},pricePlaceholder:{fontSize:24,lineHeight:34,color:colors.text},billing:{fontSize: typeScale.caption,lineHeight:16,color:colors.muted,marginTop:7},divider:{height:1,backgroundColor:"#55443266",marginTop:14,marginBottom:14},features:{gap:10,marginBottom:18},featureRow:{flexDirection:"row",alignItems:"flex-start",gap:9},checkCircle:{height:16,width:16,borderRadius:8,backgroundColor:"#51443688",alignItems:"center",justifyContent:"center",marginTop:1},goldCheck:{backgroundColor:colors.accent},check:{fontSize: typeScale.caption,color:"#cfb89b"},goldCheckText:{color:"#1b130a"},feature:{flex:1,fontSize: typeScale.small,lineHeight:18,color:"#e4dace"},subscribe:{marginTop:"auto",minHeight:47,padding:10,borderWidth:1,borderColor:"#816342",borderRadius:12,backgroundColor:"#30261c",alignItems:"center",justifyContent:"center"},subscribeGold:{backgroundColor:colors.accent,borderColor:"#e1ad68"},subscribeText:{fontSize: typeScale.small,lineHeight:18,fontWeight:"600",color:colors.text,textAlign:"center"},subscribeGoldText:{color:"#21160a"},disabled:{opacity:0.5},pressed:{opacity:0.75},
  dots:{flexDirection:"row",justifyContent:"center",gap:6,paddingTop:1,paddingBottom:7},dot:{height:5,width:5,borderRadius:5,backgroundColor:"#5a4b3a"},dotSelected:{width:17,backgroundColor:colors.accent},footer:{paddingHorizontal:21,alignItems:"center"},freeButton:{minHeight:44,justifyContent:"center",paddingHorizontal:12},freeText:{fontSize: typeScale.small,fontWeight:"600",color:colors.text,textAlign:"center"},gold:{color:colors.accent},fine:{fontSize: typeScale.caption,lineHeight:16,color:colors.muted,textAlign:"center",marginTop:2,marginBottom:3},links:{flexDirection:"row",justifyContent:"center",flexWrap:"wrap",columnGap:19},link:{minHeight:44,justifyContent:"center"},linkText:{fontSize: typeScale.caption,color:"#bfa785",textAlign:"center"},status:{fontSize: typeScale.small,lineHeight:18,color:colors.muted,textAlign:"center",marginVertical:8},lifecycle:{padding:12,borderRadius:12,backgroundColor:colors.surfaceRaised},
});
