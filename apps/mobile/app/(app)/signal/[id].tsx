import MaterialCommunityIcons from '@expo/vector-icons/MaterialCommunityIcons';
import * as Crypto from "expo-crypto";
import { COMMUNITY_TERMS_VERSION } from "../../../../../shared/legal-acceptance";
import { RadarAlertDetails } from "../../../src/radar/RadarAlertDetails";
import { memberAlertBottleNames } from "../../../src/radar/radar-preferences";
import type { MemberAlert } from "../../../src/api/types";
import { BoardStoreLinks } from "../../../src/components/BoardStoreLinks";
import { CommunityTermsGate } from "../../../src/components/CommunityTermsGate";
import { readReportPreview } from "../../../src/signals/report-preview";
import type { BottleProfile } from '../../../../../shared/bottle-profile';
import { BottleProfileHero, BottleProfileRating } from '../../../src/components/BottleProfileHero';
import { BottlePriceCheck } from '../../../src/components/BottlePriceCheck';
import { reportAge } from "../../../src/signals/report-age";
import { ErrorState } from "../../../src/components/MemberScreen";
import { useScreenRevalidation } from "../../../src/hooks/useScreenRevalidation";
import { useLocalSearchParams, useRouter } from "expo-router";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useRef, useState } from "react";
import { reportDateTime, signalStoreContact } from "../../../src/signals/store-contact";
import { ActivityIndicator, Alert, Image, Linking, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from "react-native";
import { MobileApiError } from "../../../src/api/client";
import { relativeSignalTime, presentSignal, signalMemberTagLabel, signalCardStatusLabel } from "../../../src/api/presentation";
import { FounderTag } from "../../../src/components/FounderBadge";
import { publicFounderSerial } from "../../../../../shared/founder-badge";
import type { HuntOutcome, MemberPreferences, Signal } from "../../../src/api/types";
import { useMobileApi } from "../../../src/hooks/useMobileApi";
import { addSignalBottleToCollection } from "../../../src/interactions/member-interactions";
import { bottleWatchMutation } from "../../../src/radar/radar-preferences";
import { bottleProfileState, collectionBottleForIdentity } from "../../../src/signals/bottle-profile";
import { colors, typeScale, fonts } from "../../../src/theme";
import { huntOutcomePromptStorageKey, shouldOfferHuntOutcomePrompt } from "../../../src/signals/hunt-outcome-prompt";
import { coverageContext, supportContext } from '../../../src/continuity/bottle-handoff';

const HUNT_OUTCOMES: ReadonlyArray<{ value: HuntOutcome; label: string }> = [
  { value: "found_it", label: "Found it" },
  { value: "gone_when_checked", label: "Gone when I checked" },
  { value: "didnt_go", label: "Didn’t go" },
];

export default function SignalDetailScreen() {
  const { id, alertId, fromSightingPin } = useLocalSearchParams<{ id: string; alertId?: string; fromSightingPin?: string }>();
  const api = useMobileApi();
  const router = useRouter();
  const [signal, setSignal] = useState<Signal | null>(() => readReportPreview(api, id));
  const [confirmedDetail, setConfirmedDetail] = useState(false);
  const catalogId = signal?.bottle.catalogId || signal?.bottle.id;
  const [catalog, setCatalog] = useState<{ id: string; details?: BottleProfile; failed?: boolean } | null>(null);
  const [catalogRetry, setCatalogRetry] = useState(0);
  const currentCatalog = catalog?.id === catalogId ? catalog : null;
  const bottleDetails = currentCatalog?.details ?? null;
  useEffect(() => {
    if (!catalogId) return;
    let active = true;
    setCatalog({ id: catalogId });
    void api.getBottleProfile(catalogId, { fresh: catalogRetry > 0 })
      .then(({ bottle }) => { if (active) setCatalog({ id: catalogId, details: bottle }); })
      .catch(() => { if (active) setCatalog({ id: catalogId, failed: true }); });
    return () => { active = false; };
  }, [api, catalogId, catalogRetry]);
  const [preferences, setPreferences] = useState<MemberPreferences | null>(null);
  const [error, setError] = useState("");
  const [preferencesError, setPreferencesError] = useState("");
  const [actionError, setActionError] = useState("");
  const [saving, setSaving] = useState(false);
  const [reporting, setReporting] = useState(false);
  const [safetyNotice, setSafetyNotice] = useState("");
  const [hidden, setHidden] = useState(false);
  const [photoFailed,setPhotoFailed]=useState(false);
  const [feedbackNotice,setFeedbackNotice]=useState('');

  async function saveFeedback(action:'helpful'|'no_longer_there') {
    if(!signal||saving)return;setSaving(true);setActionError('');
    try{const result=await api.actOnSignal(signal.id,action);setSignal(result.signal);setFeedbackNotice(result.action.active?(action==='helpful'?'Marked helpful. Thank you.':'Your availability correction was saved.'):'Your previous feedback was removed.');}
    catch(caught){setActionError(caught instanceof Error?caught.message:'Feedback could not be saved.');}
    finally{setSaving(false);}
  }

  async function saveSafety(action:"report"|"block",reason?:"spam"|"misleading"|"harassment"|"inappropriate"|"other") {
    if(!signal || saving)return;
    setSaving(true); setActionError("");
    try { await api.saveCommunitySafety({action,signalId:signal.id,reason}); setHidden(true); setReporting(false); setSafetyNotice(action === "block" ? "Member blocked. Their posts and future Community alerts are hidden. Manage blocked members from Account." : "Report sent for review. This post is hidden from your feed. Contact support@bourbonsignal.com if you need help."); }
    catch(caught){setActionError(caught instanceof Error?caught.message:"Your change could not be saved.");}
    finally{setSaving(false);}
  }
  const [huntOutcome, setHuntOutcomeState] = useState<HuntOutcome | null>(null);
  const [huntOutcomeVisible, setHuntOutcomeVisible] = useState(false);
  const [editingHuntOutcome, setEditingHuntOutcome] = useState(false);
  const [savingHuntOutcome, setSavingHuntOutcome] = useState(false);
  const [huntOutcomeError, setHuntOutcomeError] = useState("");
  const [huntFoundAt, setHuntFoundAt] = useState("");
  const [sharing, setSharing] = useState(false);
  const shareInFlight = useRef(false);
  const [shared, setShared] = useState(false);
  const [showShareTerms, setShowShareTerms] = useState(false);
  const [shareTermsAccepted, setShareTermsAccepted] = useState(false);
  const [shareError, setShareError] = useState("");

  const [savedAlert, setSavedAlert] = useState<MemberAlert | null>(null);
  const sequence = useRef(0);
  const [refreshing, setRefreshing] = useState(false);
  const load = useCallback(async (fresh = false) => {
    if (!id) return;
    const request = ++sequence.current;
    setRefreshing(true);setPhotoFailed(false); setSavedAlert(null);
    await Promise.allSettled([
      api.getSignal(id, { fresh }).then(result => {
        if (request === sequence.current) { setSignal(result.signal); setConfirmedDetail(true); setError(""); }
      }).catch(async caught => {
        if (request === sequence.current) {
          if (caught instanceof MobileApiError && [401, 403, 404].includes(caught.status)) { setSignal(null); setConfirmedDetail(false); }
          if (caught instanceof MobileApiError && caught.status === 404 && alertId) {
            const response = await api.getMemberAlerts({ alertId, fresh: true }).catch(() => undefined);
            if (request !== sequence.current) return;
            const saved = response?.alerts.find(item => item.id === alertId && item.signalId === id && item.sourceType !== 'community');
            if (saved) { setSavedAlert(saved); setError(""); return; }
          }
          setError(caught instanceof MobileApiError ? caught.message : "This Signal is temporarily unavailable.");
        }
      }),
      api.getMemberPreferences({ fresh }).then(result => {
        if (request === sequence.current) { setPreferences(result); setPreferencesError(""); }
      }).catch(() => {
        if (request === sequence.current) setPreferencesError("Member actions couldn’t refresh. Try again here.");
      }),
    ]);
    if (request === sequence.current) setRefreshing(false);
  }, [api, id, alertId]);
  useEffect(() => { setSignal(readReportPreview(api, id)); setConfirmedDetail(false); setShared(false); setShowShareTerms(false); setShareTermsAccepted(false); setShareError(""); setHuntOutcomeState(null); setHuntFoundAt(""); setHuntOutcomeVisible(false); setError(""); setHidden(false);setSafetyNotice('');setPhotoFailed(false);setFeedbackNotice('');void load(); return () => { sequence.current += 1; }; }, [api, id, load]);
  useScreenRevalidation(load);

  useEffect(() => {
    let active = true;
    if (!id || !signal || !confirmedDetail) return;
    const promptSignal = { kind: signal.kind, displayAt: signal.timing.displayAt, expiresAt: signal.timing.expiresAt };
    const now = Date.now();
    if (!shouldOfferHuntOutcomePrompt({ signal: promptSignal, now, lastPromptedAt: null })) return;
    void api.getHuntOutcome(id).then(async (response) => {
      if (!active) return;
      if (response.outcome) {
        setHuntOutcomeState(response.outcome.outcome);
        setHuntFoundAt(response.outcome.updatedAt);
        setHuntOutcomeVisible(true);
        return;
      }
      const storageKey = huntOutcomePromptStorageKey(id);
      const lastPromptedAt = Number(await SecureStore.getItemAsync(storageKey).catch(() => null));
      if (!active || !shouldOfferHuntOutcomePrompt({ signal: promptSignal, now, lastPromptedAt })) return;
      await SecureStore.setItemAsync(storageKey, String(now)).catch(() => undefined);
      if (!active) return;
      setHuntOutcomeVisible(true);
      setEditingHuntOutcome(true);
    }).catch(() => {
      // A missing session or inaccessible historical Signal stays quiet.
    });
    return () => { active = false; };
  }, [api, confirmedDetail, id, signal]);

  const presented = signal ? presentSignal(signal) : null;
  const reportedAt = signal ? reportAge(signal).value : null;
  const memberTag = signal ? signalMemberTagLabel(signal) : "";
  const serial = publicFounderSerial(signal?.source.actor);
  const bottleProfile = signal && preferences ? bottleProfileState(signal.bottle, preferences) : null;
  const inCellar = bottleProfile?.inCellar === true;
  const shelfEntry = signal && preferences ? collectionBottleForIdentity(signal.bottle, preferences.collectionPreferences.bottles) : null;
  const isWatched = bottleProfile?.isWatched === true;
  const { address, destination, phone } = signalStoreContact(signal);
  const canWatch = Boolean(signal?.actions.includes("watch_bottle"));
  const collectionAccess = preferences?.collectionAccess;
  const canReadCellar = collectionAccess?.canRead === true;
  const canAddToCellar = collectionAccess?.canAdd === true;

  async function toggleRadarWatch() {
    if (!signal || !preferences || saving) return;
    setSaving(true); setActionError("");
    try {
      const saved = await api.updateMemberPreferences({ watchlistMutation: bottleWatchMutation(signal.bottle.name, !isWatched), ...(!isWatched ? { alertMode: "specific_bottles" as const } : {}) });
      setPreferences(saved);
    } catch (caught) {
      setActionError(caught instanceof Error ? caught.message : "This Radar watch could not be changed.");
    } finally { setSaving(false); }
  }

  async function addToCellar() {
    if (!signal || !preferences || inCellar || !collectionAccess?.canAdd || saving) return;
    setSaving(true); setActionError("");
    try {
      const bottles = addSignalBottleToCollection(preferences.collectionPreferences.bottles, signal.bottle, new Date().toISOString());
      const saved = await api.updateMemberPreferences({ collectionPreferences: { bottles, version: preferences.collectionPreferences.version } });
      setPreferences(saved);
    } catch (caught) {
      setActionError(caught instanceof MobileApiError && caught.status === 409 ? "My Shelf changed elsewhere. Open My Shelf and refresh before adding this bottle." : caught instanceof Error ? caught.message : "This bottle could not be added to My Shelf.");
    } finally { setSaving(false); }
  }

  async function openMaps(target = destination) {
    if (!target) return;
    const url = Platform.OS === "ios" ? `https://maps.apple.com/?daddr=${encodeURIComponent(target)}` : `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(target)}`;
    try { await Linking.openURL(url); }
    catch { setActionError("Maps could not be opened for this location."); }
  }

  async function chooseHuntOutcome(outcome: HuntOutcome) {
    if (!id || savingHuntOutcome) return;
    setSavingHuntOutcome(true);
    setHuntOutcomeError("");
    try {
      const response = await api.setHuntOutcome(id, outcome);
      setHuntOutcomeState(response.outcome?.outcome || outcome);
      setHuntFoundAt(response.outcome?.updatedAt || new Date().toISOString());
      setShared(false); setShareError("");
      setEditingHuntOutcome(false);
      if (response.reward) setHuntOutcomeError('pending' in response.reward ? 'Update saved. Reward processing is pending; reopen this Signal to retry.' : response.reward.points > 0 ? 'Update saved · 5 points credited for this availability episode. Repeated updates do not earn again.' : 'Update saved. Points apply to the first 3 qualifying retailer/source updates per day.');
    } catch (caught) {
      setHuntOutcomeError(caught instanceof Error ? caught.message : "That outcome could not be saved.");
    } finally {
      setSavingHuntOutcome(false);
    }
  }

  const shareStore = signal?.location.scope === "exact_store" && !signal.shipment ? signal.location.store : null;
  const canShare = Boolean(confirmedDetail && signal?.bottle.id && shareStore?.id && shareStore.name
    && shareStore.address && shareStore.city && shareStore.state && destination && huntOutcome === "found_it"
    && Date.now() - Date.parse(huntFoundAt) < 48 * 3_600_000);
  async function shareSighting() {
    if (!canShare || !signal || !shareStore?.id || !shareStore.name || !shareStore.address || !shareStore.city || !shareStore.state || shareInFlight.current) return;
    shareInFlight.current = true;
    setSharing(true); setShareError("");
    const request = sequence.current;
    try {
      if (!shareTermsAccepted) {
        const legal = await api.getLegalAcceptance();
        if (request !== sequence.current) return;
        if (legal.acceptance?.termsVersion !== COMMUNITY_TERMS_VERSION) { setShowShareTerms(true); return; }
      }
      const key = await Crypto.digestStringAsync(Crypto.CryptoDigestAlgorithm.SHA256, "hunt:" + signal.id + ":" + huntFoundAt);
      if (request !== sequence.current) return;
      await api.submitSighting({
        bottleName: signal.bottle.name, bottleId: signal.bottle.id, storeId: shareStore.id,
        storeName: shareStore.name, storeAddress: shareStore.address, storeCity: shareStore.city,
        storeState: shareStore.state, storeZip: shareStore.zip, sightingType: "seen_in_store",
      }, key);
      if (request === sequence.current) setShared(true);
    } catch (caught) {
      if (request === sequence.current) setShareError(caught instanceof Error ? caught.message : "This sighting couldn’t be shared.");
    } finally { shareInFlight.current = false; setSharing(false); }
  }


  return <ScrollView contentContainerStyle={styles.container} refreshControl={<RefreshControl refreshing={refreshing && Boolean(signal)} onRefresh={() => void load(true)} tintColor={colors.accent} />}>
    {!signal && savedAlert && savedAlert.id === alertId && savedAlert.signalId === id ? <View style={styles.signalSection}>
      <Text accessibilityRole="header" style={styles.sectionTitle}>Saved Radar alert</Text>
      <Text style={styles.disclaimer}>{savedAlert.storeLabel}</Text>
      <Text style={styles.disclaimer}>The live report is unavailable. These are the details recorded when the alert was sent.</Text>
      <RadarAlertDetails alert={savedAlert} bottles={memberAlertBottleNames(savedAlert, [])} stale />
    </View> : null}
    {!signal && !savedAlert && !error ? <View style={styles.signalSection}><Text style={styles.disclaimer}>Loading bottle report…</Text><ActivityIndicator color={colors.accent} /></View> : null}
    {error ? <ErrorState message={error} onRetry={() => void load(true)} /> : null}
    {safetyNotice ? <Text accessibilityRole="alert" style={styles.disclaimer}>{safetyNotice}</Text> : null}
    {signal && !hidden ? <>
      <BottleProfileHero
        identity={signal.bottle}
        details={bottleDetails}
        tier={signal.bottle.rarity}
        compact
        catalogStatus={currentCatalog?.failed ? "Catalog details unavailable" : catalogId && !bottleDetails ? "Loading catalog details…" : undefined}
      />
      {currentCatalog?.failed ? <ActionButton quiet label="Retry catalog details" onPress={() => setCatalogRetry(value => value + 1)} /> : null}
      <View style={styles.reportCard}>
        <View style={styles.reportHeader}>
          <Text accessibilityRole="header" style={styles.reportLabel}>{signal.shipment ? "ABC shipment" : signal.historical ? "Last reported availability" : signal.kind === "availability" ? "Store report" : signal.kind === "release" ? "Release" : "Event"}</Text>
          {!signal.shipment && signal.source.type !== "member" && signal.kind === "availability" ? <Text style={styles.reportStatus}>{signalCardStatusLabel(signal)}</Text> : null}
        </View>
        <View style={styles.reportHeadline}>
          <Text style={styles.storeName}>{signal.location.store?.name || signal.location.label || presented?.location || "Location not specified"}</Text>
          {presented?.price && presented.price !== "Price unknown" ? <View style={styles.priceGroup}>
            <Text style={styles.reportPrice}>{presented.price}</Text>
            <Text style={styles.reportMeta}>Reported price</Text>
          </View> : null}
        </View>
        {reportedAt ? <Text style={styles.reportMeta}>{signal.historical ? "Last reported " : signal.evidence.retailerReported || signal.source.type === "trusted_source" ? "Checked " : "Reported "}{reportDateTime(reportedAt)}</Text> : null}
        {presented?.quantity && presented.quantity !== "Quantity unknown" ? <Text style={styles.reportMeta}>{signal.historical ? "Reported then · " : ""}{presented.quantity}</Text> : null}
        {signal.historical ? <Text style={styles.reportMeta}>This report is historical. Confirm with the store before traveling.</Text> : null}
        {address || destination || phone ? <View style={styles.contactRow}>
          {address ? <Text style={styles.address}>{address}</Text> : null}
          <View style={styles.storeActions}>
            {destination ? <ContactAction label="Directions" icon="directions" onPress={() => void openMaps()} /> : null}
            {phone ? <ContactAction label="Call store" icon="phone-outline" onPress={() => { void Linking.openURL("tel:" + phone).catch(() => setActionError("This phone could not open the dialer.")); }} /> : null}
          </View>
        </View> : null}
        {signal.source.type === "member" ? <View style={styles.authorRow}>
          {fromSightingPin === "1" && signal.source.reportMode === "seen_in_store"
            ? <Text style={styles.reporter}>Seen by {presented?.reporter || "a member"} {relativeSignalTime(signal.timing.reportedAt || signal.timing.displayAt)}</Text>
            : presented?.reporter ? <Text style={styles.reporter}>Reported by {presented.reporter}</Text> : null}
          {serial ? <FounderTag serial={serial} /> : memberTag ? <View style={styles.memberTag}><Text style={styles.memberTagText}>{memberTag}</Text></View> : null}
          {!presented?.reporter && !memberTag ? <Text style={styles.source}>Community report</Text> : null}
          {signal?.source.actor?.badges?.length?<View style={{flexDirection:"row",flexWrap:"wrap",gap:8}}>{signal.source.actor.badges.map(badge=><Text key={badge} style={{color:colors.accent,fontSize: typeScale.small}}>{badge}</Text>)}</View>:null}
        </View> : null}
        {signal.source.url && (signal.kind !== "availability" || signal.location.scope === "online") ? <ActionButton label="Open source report" onPress={() => { void Linking.openURL(signal.source.url!).catch(() => setActionError("The source could not open.")); }} /> : null}
        {signal.timing.firstSpottedAt && Date.parse(signal.timing.firstSpottedAt) !== Date.parse(reportedAt || "") ? <Text style={styles.reportMeta}>First spotted {reportDateTime(signal.timing.firstSpottedAt)}</Text> : null}
        {presented?.summary && (signal.source.type === "member" || signal.kind !== "availability") ? <Detail label="Note" value={presented.summary} /> : null}
        {signal.evidence.photoUrl ? photoFailed?<Text style={styles.disclaimer}>The approved photo could not load. Pull to refresh to try again.</Text>:<Image source={{uri:signal.evidence.photoUrl}} onError={()=>setPhotoFailed(true)} accessibilityLabel="Member sighting photo approved for public display" resizeMode="contain" style={{width:"100%",height:240,borderRadius:12}} /> : null}
        {signal.shipment ? <>
          <Text style={styles.disclaimer}>{signal.location.label ? signal.location.label + " reported this shipment. " : ""}Receiving stores are unconfirmed.</Text>
          <BoardStoreLinks key={signal.shipment.boardId} stores={signal.shipment.stores || []} boardId={signal.shipment.boardId} owner={api} onDirections={destination => void openMaps(destination)} />
        </> : presented?.caveat && !/stale|not alertable|last.known|before driving/i.test(presented.caveat) ? <Detail label="Source note" value={presented.caveat} /> : null}
      </View>
      <View style={styles.bottleActions}>
        {bottleDetails && signal.location.scope === "exact_store" && signal.location.store?.state ? (
          <ActionButton compact quiet label="Check buying score" onPress={() => router.push({ pathname: "/(app)/bottle-check", params: {
            bottleId: bottleDetails.id, bottleName: bottleDetails.name, state: signal.location.store?.state, area: signal.location.store?.city,
          } })} />
        ) : null}
        {!canWatch && preferences?.entitlements?.trackedBottleLimit === 0 && (signal.bottle.catalogId || signal.bottle.id) ? <ActionButton compact
          label="Save this bottle in Radar" onPress={() => router.push({ pathname: '/(app)/(tabs)/radar', params: {
            section: 'settings', watchBottle: signal.bottle.name, saveBottleId: signal.bottle.catalogId || signal.bottle.id || '',
            state: signal.location.state || '', city: signal.location.store?.city || '',
          } })} /> : null}
        {canWatch ? <ActionButton compact primary={!isWatched} disabled={!preferences || saving} label={saving ? "Saving…" : isWatched ? "Remove from Radar" : "Watch in Radar"} onPress={() => void toggleRadarWatch()} /> : null}
        {canReadCellar ? <ActionButton quiet disabled={(!inCellar && !canAddToCellar) || saving} label={inCellar ? "Edit your shelf" : !canAddToCellar ? "Free shelf is full" : saving ? "Adding to My Shelf…" : "Add to My Shelf"} onPress={() => shelfEntry ? router.push({pathname:"/(app)/(tabs)/cellar",params:{editBottleId:shelfEntry.bottleId}}) : signal.bottle.id ? router.push({pathname:"/(app)/cellar/add",params:{bottleId:signal.bottle.id}}) : void addToCellar()} /> : null}
      </View>
      {actionError ? <Text accessibilityRole="alert" style={styles.error}>{actionError}</Text> : null}
      {bottleDetails?.msrp != null ? <BottlePriceCheck key={signal.id} msrp={bottleDetails.msrp} initialPrice={signal.availability?.price?.toFixed(2) || ''} /> : null}
      {signal.source.type === "member" ? <View style={styles.actions}>
        <Text style={styles.actionsTitle}>Community feedback</Text>
        {signal.actions.includes('helpful')?<ActionButton disabled={saving} label={`Helpful (${signal.evidence.helpfulCount})`} onPress={()=>void saveFeedback('helpful')}/>:null}
        {signal.actions.includes('correct')?<ActionButton disabled={saving} label="No longer there" onPress={()=>Alert.alert('Did you check this store?','Only mark this if you checked the reported bottle at this store.',[{text:'Cancel',style:'cancel'},{text:'I checked',onPress:()=>void saveFeedback('no_longer_there')}])}/>:null}
        {feedbackNotice?<Text accessibilityLiveRegion="polite" style={styles.disclaimer}>{feedbackNotice}</Text>:null}
        <Text style={styles.actionsTitle}>Community safety</Text>
        <ActionButton disabled={saving} label="Report this post" onPress={()=>setReporting(value=>!value)} />
        {reporting ? <View style={styles.actions}>{([{value:"spam",label:"Spam"},{value:"misleading",label:"Misleading availability"},{value:"harassment",label:"Harassment"},{value:"inappropriate",label:"Inappropriate content"},{value:"other",label:"Other concern"}] as const).map(reason=><ActionButton key={reason.value} disabled={saving} label={reason.label} onPress={()=>void saveSafety("report",reason.value)} />)}</View> : null}
        <ActionButton disabled={saving} label="Block this member" onPress={()=>Alert.alert("Block this member?","Their posts and future Community alerts will be hidden. You can unblock them from Account.",[{text:"Cancel",style:"cancel"},{text:"Block member",style:"destructive",onPress:()=>void saveSafety("block")}])} />
        <Text style={styles.disclaimer}>Need help? support@bourbonsignal.com</Text>
      </View> : null}
      {huntOutcomeVisible ? <View accessibilityLabel="Hunt Outcome" style={styles.huntOutcome}>
        {huntOutcome && !editingHuntOutcome ? <View style={styles.huntOutcomeSaved}>
          <Text style={styles.huntOutcomeSavedText}>Hunt Outcome: <Text style={styles.huntOutcomeSavedValue}>{HUNT_OUTCOMES.find((item) => item.value === huntOutcome)?.label}</Text></Text>
          <Pressable accessibilityRole="button" onPress={() => setEditingHuntOutcome(true)} style={styles.huntOutcomeEdit}><Text style={styles.huntOutcomeEditText}>Edit</Text></Pressable>
        </View> : <>
          <Text accessibilityRole="header" style={styles.huntOutcomeTitle}>How did this hunt go?</Text>
          <Text style={styles.huntOutcomeDetail}>Optional and private. Choose once, then this row gets out of the way.</Text>
          <View style={styles.huntOutcomeChoices}>{HUNT_OUTCOMES.map((item) => <Pressable accessibilityRole="button" disabled={savingHuntOutcome} key={item.value} onPress={() => void chooseHuntOutcome(item.value)} style={[styles.huntOutcomeChoice, huntOutcome === item.value && styles.huntOutcomeChoiceActive, savingHuntOutcome && styles.actionDisabled]}><Text style={styles.huntOutcomeChoiceText}>{item.label}</Text></Pressable>)}</View>
          {huntOutcomeError ? <Text accessibilityRole="alert" style={styles.error}>{huntOutcomeError}</Text> : null}
        </>}
        {canShare && !editingHuntOutcome ? <View style={styles.actions}>
          <Text style={styles.disclaimer}>{shared ? "Sighting shared with members." : "Share that you saw " + signal.bottle.name + " at " + shareStore?.name + "."}</Text>
          {showShareTerms ? <CommunityTermsGate onAccepted={setShareTermsAccepted} /> : null}
          {!shared ? <ActionButton label={sharing ? "Sharing…" : "Share sighting"} disabled={sharing || (showShareTerms && !shareTermsAccepted)} onPress={() => void shareSighting()} /> : null}
          {shareError ? <Text accessibilityRole="alert" style={styles.error}>{shareError}</Text> : null}
        </View> : null}
      </View> : null}
      <BottleProfileRating personal={bottleProfile} onRate={canReadCellar && (inCellar || canAddToCellar) && !saving ? () => shelfEntry ? router.push({ pathname: "/(app)/(tabs)/cellar", params: { editBottleId: shelfEntry.bottleId } }) : signal.bottle.id ? router.push({ pathname: "/(app)/cellar/add", params: { bottleId: signal.bottle.id } }) : void addToCellar() : undefined} />
      <View style={styles.actions}>
        {!signal.shipment && signal.location.scope !== "exact_store" ? <ActionButton footer label="Request coverage for this area or store" onPress={() => router.push({ pathname: '/(app)/account/coverage', params: coverageContext({ state: signal.location.state, area: signal.location.store?.city, store: signal.location.store?.name, address: signal.location.store?.address }) })} /> : null}
        <ActionButton footer label="Get help with this Signal" onPress={() => router.push({ pathname: '/(app)/account/support', params: supportContext({ screen: 'Signal detail', bottle: signal.bottle.name, signalId: signal.id, state: signal.location.state, area: signal.location.store?.city }) })} />
      </View>
      {preferencesError ? <ErrorState message={preferencesError} onRetry={() => void load(true)} /> : null}
    </> : null}
  </ScrollView>;
}

function ActionButton({ label, onPress, disabled = false, primary = false, footer = false, compact = false, quiet = false }: { label: string; onPress: () => void; disabled?: boolean; primary?: boolean; footer?: boolean; compact?: boolean; quiet?: boolean }) { return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={({ pressed }) => [styles.action, primary && styles.primary, footer && styles.footerAction, compact && styles.compactAction, quiet && styles.quietAction, disabled && styles.actionDisabled, pressed && !disabled && styles.actionPressed]}><Text style={[styles.actionText, primary && { color: colors.background }, footer && { fontSize: typeScale.small }, disabled && styles.actionTextDisabled]}>{label}</Text></Pressable>; }
function Detail({ label, value }: { label: string; value: string }) { return <View style={styles.detail}><Text style={styles.label}>{label}</Text><Text style={styles.value}>{value}</Text></View>; }
function ContactAction({ label, icon, onPress }: { label: string; icon: "directions" | "phone-outline"; onPress: () => void }) {
  return <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={onPress}
    style={({ pressed }) => [styles.contactAction, pressed && styles.actionPressed]}>
    <MaterialCommunityIcons name={icon} size={18} color={colors.accent} />
    <Text style={styles.contactText}>{label}</Text>
  </Pressable>;
}

const styles = StyleSheet.create({
  reportCard: { backgroundColor: colors.surface, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: 16, padding: 14, gap: 9 },
  reportHeader: { flexDirection: "row", flexWrap: "wrap", alignItems: "baseline", justifyContent: "space-between", gap: 6 },
  reportLabel: { color: colors.text, fontSize: 13, fontWeight: "800" },
  reportStatus: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  reportHeadline: { flexDirection: "row", alignItems: "center", gap: 10 },
  storeName: { flex: 1, minWidth: 0, color: colors.text, fontFamily: fonts.heading, fontSize: 22, lineHeight: 27 },
  priceGroup: { alignItems: "flex-end" },
  reportPrice: { color: colors.accent, fontSize: 27, lineHeight: 30, fontWeight: "800", fontVariant: ["tabular-nums"] },
  reportMeta: { color: colors.muted, fontSize: 12, lineHeight: 17 },
  address: { flex: 1, minWidth: 116, color: colors.text, fontSize: 14, lineHeight: 20 },
  contactRow: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", gap: 10, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 5 },
  contactAction: { flexDirection: "row", alignItems: "center", justifyContent: "center", gap: 5, minHeight: 44, paddingHorizontal: 9, borderRadius: 8 },
  contactText: { color: colors.accent, fontSize: 13, fontWeight: "800" },
  bottleActions: { flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 10 },
  compactAction: { flexGrow: 1, paddingHorizontal: 13, minHeight: 46 },
  quietAction: { minHeight: 44, backgroundColor: "transparent", borderWidth: 0, paddingHorizontal: 9, alignSelf: "flex-start" },
  container: { flexGrow: 1, padding: 16, paddingBottom: 42, gap: 14, backgroundColor: colors.background }, source: { color: colors.accent, fontSize: typeScale.small, fontWeight: "700", letterSpacing: 0.8, textTransform: "uppercase" }, authorRow: { minHeight: 28, flexDirection: "row", alignItems: "center", flexWrap: "wrap", gap: 8 }, reporter: { color: colors.text, fontSize: typeScale.body, lineHeight: 19, fontWeight: "700" }, memberTag: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderWidth: 1, borderRadius: 999, paddingHorizontal: 9, paddingVertical: 5 }, memberTagText: { color: colors.text, fontSize: typeScale.caption, lineHeight: 13, fontWeight: "800", letterSpacing: 0.4 }, title: { color: colors.text, fontSize: typeScale.title, fontFamily: fonts.heading, fontWeight: "700" }, sectionTitle: { color: colors.text, fontSize: typeScale.subheading, lineHeight: 23, fontWeight: "800" }, profileCard: { gap: 12, borderRadius: 16, borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, backgroundColor: colors.surface, padding: 15 }, profileGrid: { flexDirection: "row", flexWrap: "wrap", rowGap: 13 }, profileDetail: { width: "50%", gap: 3, paddingRight: 8 }, profileLabel: { color: colors.muted, fontSize: typeScale.caption, fontWeight: "700", letterSpacing: 0.6, textTransform: "uppercase" }, profileValue: { color: colors.text, fontSize: typeScale.body, lineHeight: 19, fontWeight: "700" }, signalSection: { gap: 14, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, paddingTop: 18 }, detail: { gap: 5 }, label: { color: colors.muted, fontSize: typeScale.small, textTransform: "uppercase", letterSpacing: 0.7 }, value: { color: colors.text, fontSize: typeScale.input, lineHeight: 23 }, error: { color: colors.danger, fontSize: typeScale.small, lineHeight: 18 }, disclaimer: { color: colors.muted, fontSize: typeScale.small, lineHeight: 18, marginTop: 4 },
  primary: { backgroundColor: colors.accent },
  footerAction: { borderWidth: 0, backgroundColor: "transparent", alignItems: "flex-start" },
  storeActions: { flexDirection: "row", flexWrap: "wrap", gap: 2 },
  actions: { gap: 10, marginTop: 4 }, actionsTitle: { color: colors.text, fontSize: typeScale.subheading, fontWeight: "800" }, action: { minHeight: 50, borderColor: colors.accent, borderWidth: 1, borderRadius: 12, alignItems: "center", justifyContent: "center", backgroundColor: colors.surface }, actionPressed: { backgroundColor: colors.surfaceRaised }, actionDisabled: { borderColor: colors.border }, actionText: { color: colors.accent, fontSize: typeScale.body, fontWeight: "800" }, actionTextDisabled: { color: colors.muted },
  huntOutcome: { gap: 10, marginTop: 8, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 18 }, huntOutcomeTitle: { color: colors.text, fontSize: typeScale.subheading, fontWeight: "800" }, huntOutcomeDetail: { color: colors.muted, fontSize: typeScale.small, lineHeight: 18 }, huntOutcomeChoices: { flexDirection: "row", flexWrap: "wrap", gap: 8 }, huntOutcomeChoice: { minHeight: 44, justifyContent: "center", borderColor: colors.border, borderWidth: 1, borderRadius: 999, backgroundColor: colors.surface, paddingHorizontal: 12 }, huntOutcomeChoiceActive: { borderColor: colors.accent, backgroundColor: colors.surfaceRaised }, huntOutcomeChoiceText: { color: colors.text, fontSize: typeScale.small, fontWeight: "700" }, huntOutcomeSaved: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 }, huntOutcomeSavedText: { flex: 1, color: colors.muted, fontSize: typeScale.small }, huntOutcomeSavedValue: { color: colors.text, fontWeight: "800" }, huntOutcomeEdit: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 }, huntOutcomeEditText: { color: colors.accent, fontWeight: "800" },
});
