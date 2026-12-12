import { useAuth } from "@clerk/expo";
import { MaterialCommunityIcons } from "@expo/vector-icons";
import { useRouter, useLocalSearchParams } from "expo-router";
import { useScreenRevalidation } from "../../../src/hooks/useScreenRevalidation";
import * as SecureStore from "expo-secure-store";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { AccessibilityInfo, findNodeHandle, Alert, FlatList, KeyboardAvoidingView, Modal, Platform, Pressable, RefreshControl, ScrollView, StyleSheet, Switch, Text, TextInput, useWindowDimensions, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { MobileApiError } from "../../../src/api/client";
import type { MemberCollectionBottle, MemberPreferences } from "../../../src/api/types";
import {
  bottleContributionReceiptsStorageKey,
  mergeBottleContributionReceipt,
  parseBottleContributionReceipts,
  removeBottleContributionReceipts,
  serializeBottleContributionReceipts,
  type BottleContributionReceipts,
} from "../../../src/cellar/contribution-receipts";
import { buildBourbonDna } from "../../../src/cellar/bourbon-dna";
import { CellarBottleArtwork } from "../../../src/components/CellarBottleArtwork";
import { CellarGlencairnSilhouette } from "../../../src/components/CellarGlencairnSilhouette";
import { ShelfCabinet } from "../../../src/components/ShelfCabinet";
import { CollectionStatisticsSheet } from "../../../src/components/CollectionStatisticsSheet";
import { shelfBottleKey, shelfGridLayout } from "../../../src/cellar/shelf-cabinet";
import { EmptyState, ErrorState, LoadingState, memberScreenStyles } from "../../../src/components/MemberScreen";
import { ScoreSlider } from "../../../src/components/ScoreSlider";
import { useMobileApi } from "../../../src/hooks/useMobileApi";
import {
  activeCollectionRefinementCount,
  applyBottleContributionIds,
  applyCollectionInventoryAction,
  collectionDisplayKind,
  collectionInventoryLabel,
  collectionSummary,
  collectionStatistics,
  matchesCollectionBottle,
  DEFAULT_COLLECTION_FILTERS,
  DEFAULT_COLLECTION_SORT,
  filterAndSortCollection,
  formatCollectionRating,
  TASTE_TAG_OPTIONS,
  type CollectionBottlePatch,
  type CollectionFilters,
  type CollectionInventoryAction,
  type CollectionSort,
  type CollectionStatusFilter,
  updateCollectionBottle,
} from "../../../src/interactions/member-interactions";
import { colors, typeScale, fonts, layout, typography } from "../../../src/theme";
import { setBottleWatched } from "../../../src/radar/radar-preferences";
import { buildCellarHuntSuggestions } from "../../../src/cellar/cellar-hunt-suggestions";

const COMMON_CUES = TASTE_TAG_OPTIONS.slice(0, 5);
type CellarViewMode = "grid" | "list";

const QUICK_COLLECTION_FILTERS: readonly { key: CollectionStatusFilter; label: string }[] = [
  { key: "owned", label: "Owned" },
  { key: "tasted", label: "Tasted only" },
  { key: "all", label: "All" },
];

const COLLECTION_SORT_LABELS: Record<CollectionSort, string> = {
  recently_updated: "Recent",
  recently_acquired: "Recently added",
  recently_rated: "Recently rated",
  rating: "Highest rated",
  name: "Name",
};

function findBottle(bottles: MemberCollectionBottle[], selected: MemberCollectionBottle) {
  return bottles.find((bottle) => matchesCollectionBottle(bottle, selected)) || null;
}

async function readContributionReceipts(storageKey: string) {
  if (!storageKey) return { available: false, receipts: new Map<string, string>() };
  try {
    return {
      available: true,
      receipts: parseBottleContributionReceipts(await SecureStore.getItemAsync(storageKey)),
    };
  } catch {
    return { available: false, receipts: new Map<string, string>() };
  }
}

async function writeContributionReceipts(storageKey: string, receipts: BottleContributionReceipts) {
  if (!storageKey) return false;
  try {
    if (receipts.size) await SecureStore.setItemAsync(storageKey, serializeBottleContributionReceipts(receipts));
    else await SecureStore.deleteItemAsync(storageKey);
    return true;
  } catch {
    return false;
  }
}

export default function CellarScreen() {
  const { userId } = useAuth();
  // Keep API identity invalidation above the keyed local-state boundary.
  const api = useMobileApi();
  return <AccountCellarScreen key={userId || 'signed-out'} api={api} />;
}

function AccountCellarScreen({ api }: { api: ReturnType<typeof useMobileApi> }) {
  const { userId } = useAuth();
  const router = useRouter();
  const receiptStorageKey = bottleContributionReceiptsStorageKey(userId);
  const { width, fontScale } = useWindowDimensions();
  const [preferences, setPreferences] = useState<MemberPreferences | null>(null);
  const activeUser = useRef(userId);
  const mounted = useRef(true);
  const loadSequence = useRef(0);
  const shelfLoadInFlight = useRef(false);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);
  activeUser.current = userId;
  useEffect(() => { setPreferences(null); setSelected(null); }, [userId]);
  const [loading, setLoading] = useState(true);
  const [pullRefreshing, setPullRefreshing] = useState(false);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [viewMode, setViewMode] = useState<CellarViewMode>("grid");
  const [sort, setSort] = useState<CollectionSort>(DEFAULT_COLLECTION_SORT);
  const [filters, setFilters] = useState<CollectionFilters>({ ...DEFAULT_COLLECTION_FILTERS, status: "owned" });
  const [refineMode, setRefineMode] = useState<"filters" | "sort" | null>(null);
  const [selected, setSelected] = useState<MemberCollectionBottle | null>(null);
  const { editBottleId } = useLocalSearchParams<{ editBottleId?: string }>();
  const editRequest = useRef('');
  useEffect(() => {
    if (!editBottleId) { editRequest.current = ''; return; }
    if (!preferences || editRequest.current === editBottleId) return;
    const bottle = preferences.collectionPreferences.bottles.find(item => item.bottleId === editBottleId);
    if (bottle) { editRequest.current = editBottleId; setSelected(bottle); router.setParams({ editBottleId: '' }); }
  }, [editBottleId, preferences, router]);
  const [mutating, setMutating] = useState(false);
  const [savingWatchKey, setSavingWatchKey] = useState("");
  const [dnaExpanded, setDnaExpanded] = useState(false);
  const [statisticsOpen, setStatisticsOpen] = useState(false);
  const statisticsTrigger = useRef<View>(null);
  const afterStatisticsDismiss = useRef<(() => void) | null>(null);
  const restoreStatisticsFocus = () => {
    if (afterStatisticsDismiss.current) { const action = afterStatisticsDismiss.current; afterStatisticsDismiss.current = null; action(); return; }
    if (Platform.OS === 'web') { (statisticsTrigger.current as unknown as {focus?: () => void})?.focus?.(); return; }
    const node = findNodeHandle(statisticsTrigger.current);
    if (node != null) AccessibilityInfo.setAccessibilityFocus(node);
  };
  const closeStatistics = () => { setStatisticsOpen(false); };
  const leaveStatistics = (action: () => void) => {
    setStatisticsOpen(false);
    if (Platform.OS === 'ios') afterStatisticsDismiss.current = action;
    else action();
  };
  const reportedPendingBottleIds = useRef(new Set<string>());

  const acceptServerPreferences = useCallback((next: MemberPreferences) => {
    setPreferences(next);
    setSelected((current) => current ? findBottle(next.collectionPreferences.bottles, current) : null);
  }, []);

  const persistContributionIds = useCallback(async (snapshot: MemberPreferences, contributionIds: ReadonlyMap<string, string>) => {
    let base = snapshot;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const bottles = applyBottleContributionIds(base.collectionPreferences.bottles, contributionIds);
      if (bottles === base.collectionPreferences.bottles) return base;
      try {
        const saved = await api.updateMemberPreferences({ collectionPreferences: { bottles, version: base.collectionPreferences.version } });
        const next = { ...base, collectionPreferences: saved.collectionPreferences };
        setPreferences((current) => !current || current.collectionPreferences.version === base.collectionPreferences.version ? next : current);
        return next;
      } catch (caught) {
        if (attempt === 0 && caught instanceof MobileApiError && caught.status === 409) {
          try {
            base = await api.getMemberPreferences({ fresh: true });
            setPreferences((current) => !current || current.collectionPreferences.version <= base.collectionPreferences.version ? base : current);
          } catch {
            return base;
          }
        } else return base;
      }
    }
    return base;
  }, [api]);

  const retryPendingContributions = useCallback((snapshot: MemberPreferences, storedReceipts: ReadonlyMap<string, string>) => {
    void (async () => {
      let receipts = storedReceipts;
      let base = await persistContributionIds(snapshot, receipts);
      const alreadyPersisted = [...receipts]
        .filter(([bottleId, contributionId]) => base.collectionPreferences.bottles.some((bottle) => bottle.bottleId === bottleId && bottle.bottleContributionId === contributionId))
        .map(([bottleId]) => bottleId);
      if (alreadyPersisted.length) {
        const remaining = removeBottleContributionReceipts(receipts, alreadyPersisted);
        if (await writeContributionReceipts(receiptStorageKey, remaining)) receipts = remaining;
      }

      const pendingReports = base.collectionPreferences.bottles.filter((bottle) => bottle.pendingCanonicalMatch && !bottle.bottleContributionId && !receipts.has(bottle.bottleId) && !reportedPendingBottleIds.current.has(bottle.bottleId));
      pendingReports.forEach((bottle) => reportedPendingBottleIds.current.add(bottle.bottleId));
      const contributionIds = new Map<string, string>();
      for (const bottle of pendingReports) {
        try {
          const response = await api.submitBottleContribution(
            { rawName: bottle.bottleName.split(" · ")[0], source: "collection", context: { retry: true } },
            `cellar-${bottle.bottleId}`,
          );
          const nextReceipts = mergeBottleContributionReceipt(receipts, bottle.bottleId, response.contribution.id);
          contributionIds.set(bottle.bottleId, nextReceipts.get(bottle.bottleId)!);
          if (await writeContributionReceipts(receiptStorageKey, nextReceipts)) receipts = nextReceipts;
        } catch {
          reportedPendingBottleIds.current.delete(bottle.bottleId);
        }
      }
      if (!contributionIds.size) return;

      base = await persistContributionIds(base, contributionIds);
      const persisted = [...contributionIds]
        .filter(([bottleId, contributionId]) => base.collectionPreferences.bottles.some((bottle) => bottle.bottleId === bottleId && bottle.bottleContributionId === contributionId))
        .map(([bottleId]) => bottleId);
      if (persisted.length) {
        const remaining = removeBottleContributionReceipts(receipts, persisted);
        if (remaining !== receipts && await writeContributionReceipts(receiptStorageKey, remaining)) receipts = remaining;
      }
    })();
  }, [api, persistContributionIds, receiptStorageKey]);

  const load = useCallback(async (fresh = false) => {
    if (!fresh && shelfLoadInFlight.current) return;
    shelfLoadInFlight.current = true;
    const sequence = ++loadSequence.current;
    const current = () => mounted.current && activeUser.current === userId && sequence === loadSequence.current;
    setLoading(true);
    setError("");
    const receipts = readContributionReceipts(receiptStorageKey);
    try {
      const nextPreferences = await api.getMemberPreferences({ fresh });
      if (!mounted.current || activeUser.current !== userId || sequence !== loadSequence.current) return;
      acceptServerPreferences(nextPreferences);
      // SecureStore bookkeeping can finish after the shelf is visible.
      void receipts.then(receiptRead => {
        if (current()) retryPendingContributions(nextPreferences, receiptRead.receipts);
      }).catch(() => undefined);
    } catch (caught) {
      if (!current()) return;
      setError(caught instanceof MobileApiError && caught.status === 401
        ? "Your session could not be verified. Return to Signals and retry."
        : caught instanceof Error ? caught.message : "My Shelf is temporarily unavailable.");
    } finally {
      if (current()) { shelfLoadInFlight.current = false; setLoading(false); }
    }
  }, [acceptServerPreferences, api, receiptStorageKey, retryPendingContributions, userId]);

  useScreenRevalidation(() => { void load(); });

  const sourceBottles = preferences?.collectionPreferences.bottles || [];
  const collectionAccess = preferences?.collectionAccess;
  const canAddToCollection = collectionAccess?.canAdd === true;
  const summary = useMemo(() => collectionSummary(sourceBottles), [sourceBottles]);
  const statistics = useMemo(() => collectionStatistics(sourceBottles), [sourceBottles]);
  const bottles = useMemo(() => filterAndSortCollection(sourceBottles, query, sort, filters), [filters, query, sort, sourceBottles]);
  const { columns: numColumns, tileWidth } = shelfGridLayout(width, viewMode, fontScale);
  const refinementCount = activeCollectionRefinementCount(filters, sort);
  const moreFilterCount = Number(filters.status === "sealed") + Number(filters.rating !== "all") + Number(filters.minRating !== null) + Number(filters.buyAgainOnly);
  const cellarHuntSuggestions = useMemo(() => buildCellarHuntSuggestions({
    collection: sourceBottles,
    watchedBottleKeys: [
      ...(preferences?.bottleAlertPreferences.bottleKeys || []),
      ...(preferences?.bottleAlertPreferences.bottleNames || []),
    ],
  }).slice(0, 3), [preferences?.bottleAlertPreferences.bottleKeys, preferences?.bottleAlertPreferences.bottleNames, sourceBottles]);
  const canUseRecommendations = preferences?.entitlements?.canUseRecommendations === true;
  const trackedBottleLimit = preferences?.entitlements?.trackedBottleLimit;
  const canWatchCellarSuggestions = trackedBottleLimit === null || (typeof trackedBottleLimit === "number" && trackedBottleLimit > 0);
  const bourbonDna = useMemo(() => buildBourbonDna(sourceBottles), [sourceBottles]);


  const improveBourbonDna = useCallback(() => {
    const action = bourbonDna.nextAction;
    if (action.kind === "rate_another") {
      router.push("/(app)/cellar/add");
      return;
    }
    const target = sourceBottles.find((bottle) => bottle.bottleId === action.bottleId);
    if (target) setSelected(target);
  }, [bourbonDna.nextAction, router, sourceBottles]);

  const persistBottles = useCallback(async (nextBottles: MemberCollectionBottle[], version: number, conflictMessage: string) => {
    if (mutating) return null;
    setMutating(true);
    setError("");
    try {
      const saved = await api.updateMemberPreferences({ collectionPreferences: { bottles: nextBottles, version } });
      acceptServerPreferences(saved);
      return saved;
    } catch (caught) {
      if (caught instanceof MobileApiError && caught.status === 409) {
        await load(true);
        setError(conflictMessage);
        Alert.alert("My Shelf refreshed", conflictMessage);
        return null;
      }
      const message = caught instanceof Error ? caught.message : "That My Shelf change could not be saved.";
      setError(message);
      Alert.alert("My Shelf change not saved", message);
      return null;
    } finally {
      setMutating(false);
    }
  }, [acceptServerPreferences, api, load, mutating]);

  const saveBottle = useCallback(async (patch: CollectionBottlePatch) => {
    if (!preferences || !selected) return false;
    const next = updateCollectionBottle(preferences.collectionPreferences.bottles, selected, patch, new Date().toISOString());
    const saved = await persistBottles(next, preferences.collectionPreferences.version, "My Shelf changed elsewhere. It was refreshed before these details could be saved.");
    if (!saved) return false;
    setSelected(null);
    return true;
  }, [persistBottles, preferences, selected]);

  const undoInventoryAction = useCallback(async (priorBottles: MemberCollectionBottle[], serverVersion: number) => {
    if (mutating) return;
    setMutating(true);
    setError("");
    try {
      const restored = await api.updateMemberPreferences({ collectionPreferences: { bottles: priorBottles, version: serverVersion } });
      acceptServerPreferences(restored);
      Alert.alert("Change undone", "Your prior inventory has been restored.");
    } catch (caught) {
      if (caught instanceof MobileApiError && caught.status === 409) {
        await load(true);
        const message = "My Shelf changed again before Undo could be applied. It has been refreshed.";
        setError(message);
        Alert.alert("Undo not applied", message);
      } else {
        const message = caught instanceof Error ? caught.message : "Undo could not be saved.";
        setError(message);
        Alert.alert("Undo not applied", message);
      }
    } finally {
      setMutating(false);
    }
  }, [acceptServerPreferences, api, load, mutating]);

  const applyInventoryAction = useCallback((action: CollectionInventoryAction) => {
    if (!preferences || !selected || mutating) return;
    const execute = async () => {
      const priorBottles = preferences.collectionPreferences.bottles;
      const nextBottles = applyCollectionInventoryAction(priorBottles, selected, action, new Date().toISOString());
      if (nextBottles === priorBottles) return;
      const saved = await persistBottles(nextBottles, preferences.collectionPreferences.version, "My Shelf changed elsewhere. It was refreshed before that inventory action could be saved.");
      if (!saved) return;
      const messages: Record<CollectionInventoryAction, string> = {
        add_bottle: "One sealed bottle was added.",
        open_bottle: "One sealed bottle was marked open.",
        finish_bottle: "One open bottle was marked finished.",
        keep_tasted_only: "Inventory was removed while your rating and tasting history were kept.",
      };
      Alert.alert("My Shelf updated", messages[action], [
        { text: "Undo", onPress: () => void undoInventoryAction(priorBottles, saved.collectionPreferences.version) },
        { text: "Done", style: "cancel" },
      ]);
    };

    if (action === "keep_tasted_only" && selected.sealedQuantity + selected.openedQuantity > 0) {
      Alert.alert("Keep as tasted only?", "This removes all current bottle inventory but keeps your rating, tasting notes, and acquisition details.", [
        { text: "Cancel", style: "cancel" },
        { text: "Keep as tasted only", style: "destructive", onPress: () => void execute() },
      ]);
      return;
    }
    void execute();
  }, [mutating, persistBottles, preferences, selected, undoInventoryAction]);

  const requestDelete = useCallback(() => {
    if (!preferences || !selected || mutating) return;
    Alert.alert("Delete this My Shelf history?", `${selected.bottleName} and all inventory, rating, and tasting history will be removed.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void (async () => {
        const next = preferences.collectionPreferences.bottles.filter((bottle) => !matchesCollectionBottle(bottle, selected));
        const saved = await persistBottles(next, preferences.collectionPreferences.version, "My Shelf changed elsewhere. It was refreshed before deletion could be saved.");
        if (saved) setSelected(null);
      })() },
    ]);
  }, [mutating, persistBottles, preferences, selected]);

  const watchCellarSuggestion = useCallback(async (bottleName: string, canonicalKey: string) => {
    if (!preferences || savingWatchKey) return;
    if (!canWatchCellarSuggestions) {
      Alert.alert("Radar alerts are included with Barrel Proof", "Barrel Proof adds Radar alerts. My Shelf and Hunt next suggestions stay available.");
      return;
    }
    setSavingWatchKey(canonicalKey);
    setError("");
    try {
      const bottleAlertPreferences = setBottleWatched(preferences, bottleName, true);
      const saved = await api.updateMemberPreferences({ bottleAlertPreferences, alertMode: "specific_bottles" });
      acceptServerPreferences(saved);
    } catch (caught) {
      const message = caught instanceof Error ? caught.message : "That Radar watch could not be saved.";
      setError(message);
      Alert.alert("Radar watch not saved", message);
    } finally {
      setSavingWatchKey("");
    }
  }, [acceptServerPreferences, api, canWatchCellarSuggestions, preferences, savingWatchKey]);

  return <SafeAreaView edges={["top"]} style={{ flex: 1, backgroundColor: colors.background }}>
    <FlatList
      contentInsetAdjustmentBehavior="never"
      automaticallyAdjustContentInsets={false}
      key={`cellar-${viewMode}-${numColumns}`}
      numColumns={numColumns}
      columnWrapperStyle={viewMode === "grid" && numColumns > 1 ? styles.gridRow : undefined}
      contentContainerStyle={[memberScreenStyles.content, styles.cellarContent, viewMode === "grid" && numColumns > 1 && styles.gridContent]}
      data={bottles}
      initialNumToRender={viewMode === 'grid' ? 4 : 8}
      maxToRenderPerBatch={viewMode === 'grid' ? 3 : 6}
      windowSize={7}
      keyExtractor={shelfBottleKey}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"}
      refreshControl={<RefreshControl refreshing={pullRefreshing} onRefresh={() => { setPullRefreshing(true); void load(true).finally(() => setPullRefreshing(false)); }} tintColor={colors.accent} />}
      renderItem={({ item }) => viewMode === "grid" ? <WhiskeyTile bottle={item} onPress={() => item.bottleId.startsWith("local-") || item.pendingCanonicalMatch ? setSelected(item) : router.push({pathname:"/(app)/bottle/[id]",params:{id:item.bottleId,name:item.bottleName}})} width={tileWidth} /> : <WhiskeyListRow bottle={item} onPress={() => item.bottleId.startsWith("local-") || item.pendingCanonicalMatch ? setSelected(item) : router.push({pathname:"/(app)/bottle/[id]",params:{id:item.bottleId,name:item.bottleName}})} />}
      ItemSeparatorComponent={numColumns === 1 ? () => <View style={styles.gap} /> : undefined}
      ListHeaderComponent={<View style={styles.header}>
        <View style={styles.topRow}>
          <View style={styles.topCopy}>
            <Text accessibilityRole="header" style={styles.pageTitle}>My Shelf</Text>
            {preferences ? <View style={styles.statistics}>
              <Text style={styles.summaryDetail}>{statistics.ownedBottleCount} {statistics.ownedBottleCount === 1 ? "bottle" : "bottles"} · {summary.ownedWhiskeyCount} {summary.ownedWhiskeyCount === 1 ? "release" : "releases"}{statistics.averageRating == null ? "" : ` · ${(statistics.averageRating / 10).toFixed(1)} average`}</Text>
            </View> : null}
          </View>
          {preferences ? <Pressable accessibilityLabel={canAddToCollection ? "Add whiskey to My Shelf" : "Your free shelf is full"} accessibilityRole="button" accessibilityState={{ disabled: !canAddToCollection }} disabled={!canAddToCollection} onPress={() => router.push("/(app)/cellar/add")} style={({ pressed }) => [styles.addButton, !canAddToCollection && styles.addButtonDisabled, pressed && canAddToCollection && styles.addButtonPressed]}><Text style={[styles.addButtonText, !canAddToCollection && styles.addButtonTextDisabled]}>+ Add</Text></Pressable> : null}
        </View>
        {preferences ? <>
          <ShelfCabinet bottles={sourceBottles} onBottle={item => item.bottleId.startsWith("local-") || item.pendingCanonicalMatch ? setSelected(item) : router.push({pathname:"/(app)/bottle/[id]",params:{id:item.bottleId,name:item.bottleName}})} />
          <Pressable ref={statisticsTrigger} accessibilityLabel="Collection Statistics" accessibilityRole="button" accessibilityHint="View collection value, history and personal collection insights" onPress={() => { if (!selected && !refineMode) setStatisticsOpen(true); }} style={({ pressed }) => [styles.statisticsButton, pressed && { opacity: 0.75 }]}>
            <MaterialCommunityIcons accessible={false} name="chart-bar" size={24} color={colors.accent} />
            <Text style={styles.statisticsLink}>Collection stats</Text>
            <MaterialCommunityIcons accessible={false} name="chevron-right" size={22} color={colors.accent} />
          </Pressable>
        </> : null}
        {loading && !preferences ? <LoadingState label="Opening My Shelf…" /> : null}
        {error ? <ErrorState message={error} onRetry={() => void load(true)} /> : null}
        {collectionAccess?.showCapacityNotice ? <View accessibilityRole="summary" style={styles.capacityNotice}>
          <Text style={styles.capacityTitle}>{collectionAccess.limit !== null && sourceBottles.length > collectionAccess.limit
            ? "Existing bottles stay available."
            : collectionAccess.remaining === 0
              ? "Your free shelf is full."
              : `${collectionAccess.remaining} spaces left on your free shelf.`}</Text>
          <Text style={styles.capacityDetail}>{collectionAccess.limit !== null && sourceBottles.length > collectionAccess.limit
            ? "You can keep viewing, editing, or deleting every bottle. Barrel Proof gives you unlimited shelf space."
            : collectionAccess.remaining === 0
              ? "Keep managing every saved bottle here. Barrel Proof gives you unlimited shelf space."
              : "Capacity stays out of the way until you are close to full."}</Text>
        </View> : null}
        {preferences ? <>
          <View style={styles.controlRow}>
            <View accessibilityLabel="Filter My Shelf" accessibilityRole="radiogroup" style={styles.collectionTabs}>
              {QUICK_COLLECTION_FILTERS.map(item => <CollectionFilterChip active={filters.status === item.key} key={item.key} label={`${item.label} (${item.key === "owned" ? summary.ownedWhiskeyCount : item.key === "tasted" ? summary.tastedOnlyCount : sourceBottles.length})`} onPress={() => setFilters(current => ({ ...current, status: item.key }))} />)}
            </View>
          </View>
          <View style={styles.controlRow}>
            <View style={styles.searchField}><MaterialCommunityIcons accessible={false} name="magnify" size={18} color={colors.muted} /><TextInput accessibilityLabel="Search My Shelf" autoCapitalize="none" clearButtonMode="while-editing" onChangeText={setQuery} placeholder="Search" placeholderTextColor={colors.muted} style={styles.search} value={query} /></View>

            <Pressable accessibilityLabel={moreFilterCount ? `More filters, ${moreFilterCount} active` : "More filters"} accessibilityRole="button" onPress={() => setRefineMode("filters")} style={[styles.moreFiltersButton, moreFilterCount > 0 && styles.moreFiltersButtonActive]}><MaterialCommunityIcons accessible={false} name="tune-variant" size={18} color={moreFilterCount ? colors.accent : colors.muted} />{width >= 350 || fontScale <= 1.15 ? <Text style={styles.moreFiltersText}>Filters{moreFilterCount ? ` (${moreFilterCount})` : ""}</Text> : null}</Pressable>

            <View accessibilityLabel="My Shelf view" accessibilityRole="radiogroup" style={styles.viewToggle}><ViewModeButton active={viewMode === "grid"} label="Grid" onPress={() => setViewMode("grid")} /><ViewModeButton active={viewMode === "list"} label="List" onPress={() => setViewMode("list")} /></View>
          </View>
        </> : null}
      </View>}
      ListFooterComponent={preferences ? <View style={styles.footer}>
        {cellarHuntSuggestions.length ? <View style={styles.huntNext}>
          <View style={styles.huntNextHeader}><Text style={styles.huntNextTitle}>Hunt next</Text><Text style={styles.huntNextCount}>{cellarHuntSuggestions.length} suggestion{cellarHuntSuggestions.length === 1 ? "" : "s"}</Text></View>
          {cellarHuntSuggestions.map((suggestion) => <View key={suggestion.canonicalKey} style={styles.huntNextRow}>
            <View style={styles.huntNextCopy}><Text style={styles.huntNextName}>{suggestion.bottleName}</Text><Text style={styles.huntNextReason}>{suggestion.reason}</Text></View>
            {canWatchCellarSuggestions ? <Pressable accessibilityRole="button" accessibilityState={{ disabled: Boolean(savingWatchKey) }} disabled={Boolean(savingWatchKey)} onPress={() => void watchCellarSuggestion(suggestion.bottleName, suggestion.canonicalKey)} style={styles.huntNextButton}><Text style={styles.huntNextButtonText}>{savingWatchKey === suggestion.canonicalKey ? "Saving…" : "Watch for another"}</Text></Pressable> : <Text style={styles.huntNextReason}>Barrel Proof adds Radar alerts</Text>}
          </View>)}
        </View> : null}
        {canUseRecommendations ? <View style={styles.dnaCard}>
          <Pressable accessibilityRole="button" accessibilityState={{ expanded: dnaExpanded }} onPress={() => setDnaExpanded((current) => !current)} style={styles.dnaHeader}>
            <View style={styles.dnaCopy}><Text style={styles.dnaEyebrow}>BARREL & FOUNDER COLLECTION INTELLIGENCE</Text><Text style={styles.dnaTitle}>Your Bourbon DNA</Text><Text style={styles.dnaSummary}>{bourbonDna.supportedTraits.length ? bourbonDna.supportedTraits.map((trait) => trait.name).join(" · ") : "Add ratings and taste cues to reveal supported traits."}</Text></View>
            <Text style={styles.disclosureGlyph}>{dnaExpanded ? "−" : "+"}</Text>
          </Pressable>
          {dnaExpanded ? <View style={styles.dnaDetails}>
            <View style={styles.dnaConfidence}><Text style={styles.dnaConfidenceLabel}>{bourbonDna.confidence.label}</Text><Text style={styles.capacityDetail}>{bourbonDna.confidence.detail}</Text></View>
            <Text style={styles.dnaSectionLabel}>SUPPORTED TASTE TRAITS</Text>
            <Text style={styles.capacityDetail}>Traits come only from taste cues on bottles you rated 8.0 or higher.</Text>
            {bourbonDna.supportedTraits.length ? bourbonDna.supportedTraits.map((trait) => <View key={trait.name} style={styles.dnaTraitRow}><Text style={styles.dnaTraitName}>{trait.name}</Text><Text style={styles.dnaTraitEvidence}>{trait.ratingCount} favorite rating{trait.ratingCount === 1 ? "" : "s"} · {trait.averageRating.toFixed(1)} avg</Text></View>) : <Text style={styles.capacityDetail}>No supported traits yet. Repeated taste cues across strong ratings will start this view.</Text>}
            <View style={styles.dnaActionBlock}><Text style={styles.dnaSectionLabel}>ONE NEXT STEP</Text><Text style={styles.capacityDetail}>{bourbonDna.nextAction.detail}</Text><Pressable accessibilityRole="button" onPress={improveBourbonDna} style={({ pressed }) => [styles.dnaAction, pressed && styles.pressed]}><Text style={styles.dnaActionText}>{bourbonDna.nextAction.label}</Text></Pressable></View>
            <Text style={styles.dnaMethod}>Confidence reflects the amount and repetition in your saved ratings—not facts about bottle composition.</Text>
          </View> : null}
        </View> : null}
      </View> : null}
      ListEmptyComponent={preferences && !loading ? <EmptyState title={sourceBottles.length ? "No bottles match" : "No bottles on your shelf yet"} detail={sourceBottles.length ? "Try a broader search or clear your filters." : "Add a bottle you own or one you’ve tasted."} actionLabel={sourceBottles.length ? "Clear filters" : "Add your first bottle"} onAction={() => { if (sourceBottles.length) { setQuery(""); setFilters({ ...DEFAULT_COLLECTION_FILTERS, status: "all" }); } else router.push("/(app)/cellar/add"); }} /> : null}
      style={memberScreenStyles.screen}
    />
    <CollectionStatisticsSheet visible={statisticsOpen} statistics={statistics} bottles={sourceBottles} collectionVersion={preferences?.collectionPreferences.version || 0} advancedAccess={canUseRecommendations} collectionValue={preferences?.collectionValue} onClose={closeStatistics} onDismiss={restoreStatisticsFocus}
      onAdd={canAddToCollection ? () => leaveStatistics(() => router.push("/(app)/cellar/add")) : undefined}
      onOpenBottle={bottleId => leaveStatistics(() => router.push({ pathname: "/(app)/bottle/[id]", params: { id: bottleId } }))} />
    <RefineSheet filters={filters} mode={refineMode} onChange={setFilters} onClose={() => setRefineMode(null)} onSort={setSort} sort={sort} />
    <BottleEditor bottle={selected} busy={mutating} onClose={() => setSelected(null)} onDelete={requestDelete} onInventoryAction={applyInventoryAction} onSave={saveBottle} />
  </SafeAreaView>;
}

function WhiskeyTile({ bottle, onPress, width }: { bottle: MemberCollectionBottle; onPress: () => void; width?: number }) {
  const { width: viewportWidth, fontScale } = useWindowDimensions();
  const expandedText = fontScale > 1.15 || viewportWidth < 350;
  const kind = collectionDisplayKind(bottle);
  const kindLabel = kind === "owned" ? "Owned" : "Tasted only";
  const inventory = kind === "owned" ? collectionInventoryLabel(bottle) || "Inventory on hand" : "No bottles on hand";
  const rating = formatCollectionRating(bottle);
  return <Pressable
    accessibilityLabel={`${kindLabel}. ${bottle.bottleName}. Rating ${rating}. Inventory ${inventory}.`}
    accessibilityRole="button"
    onPress={onPress}
    style={({ pressed }) => [styles.tile, width !== undefined && { width }, pressed && styles.pressed]}
  >
    <View style={styles.tileArt}>{kind === "owned" ? <CellarBottleArtwork bottle={bottle} /> : <CellarGlencairnSilhouette />}</View>
    <View style={[styles.tileTitleZone, { minHeight: 26 * fontScale }]}><Text numberOfLines={expandedText ? undefined : 2} style={styles.tileName}>{bottle.bottleName}</Text></View>
    <Text style={[styles.tileRating, !bottle.isRated && styles.tileUnrated]}>{rating}{bottle.isRated ? <Text style={styles.ratingScale}> / 10</Text> : null}</Text>
    <View style={styles.inventoryBadges}>
      {kind === "owned" ? <>
        {bottle.sealedQuantity > 0 ? <View style={styles.inventoryBadge}><Text style={styles.inventory}>{bottle.sealedQuantity > 1 ? `${bottle.sealedQuantity} ` : ""}Sealed</Text></View> : null}
        {bottle.openedQuantity > 0 ? <View style={[styles.inventoryBadge, styles.openBadge]}><Text style={styles.inventory}>{bottle.openedQuantity > 1 ? `${bottle.openedQuantity} ` : ""}Open</Text></View> : null}
      </> : <View style={styles.inventoryBadge}><Text style={styles.inventory}>Tasted only</Text></View>}
    </View>
  </Pressable>;
}

function WhiskeyListRow({ bottle, onPress }: { bottle: MemberCollectionBottle; onPress: () => void }) {
  const kind = collectionDisplayKind(bottle);
  const inventory = kind === "owned" ? collectionInventoryLabel(bottle) || "On hand" : "";
  const statusLabel = kind === "owned" ? `Owned · ${inventory}` : "Tasted only";
  const rating = formatCollectionRating(bottle);
  return <Pressable
    accessibilityLabel={`${bottle.bottleName}. ${statusLabel}. ${bottle.isRated ? `Rated ${rating}` : "Unrated"}.`}
    accessibilityRole="button"
    onPress={onPress}
    style={({ pressed }) => [styles.listRow, pressed && styles.pressed]}
  >
    {kind === "owned" ? <CellarBottleArtwork bottle={bottle} size="list" /> : <CellarGlencairnSilhouette />}
    <View style={styles.listCopy}>
      <Text style={styles.listName}>{bottle.bottleName}</Text>
      <Text numberOfLines={1} style={styles.listInventory}>{statusLabel}</Text>
      <Text style={styles.listRating}>{bottle.isRated ? `Rated ${rating}` : "Unrated"}</Text>
    </View>
  </Pressable>;
}

function ViewModeButton({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  return <Pressable accessibilityLabel={`${label} view`} accessibilityRole="radio" accessibilityState={{ checked: active }} onPress={onPress} style={[styles.viewModeButton, active && styles.viewModeButtonActive]}><MaterialCommunityIcons accessible={false} name={label === "Grid" ? "view-grid" : "format-list-bulleted"} size={19} color={active ? colors.accent : colors.muted} /></Pressable>;
}

function CollectionFilterChip({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) {
  const parts = /^(.*) (\(\d+\))$/.exec(label);
  const { width, fontScale } = useWindowDimensions();
  const inline = width >= 350 && fontScale <= 1.15;
  return <Pressable accessibilityLabel={label} accessibilityRole="radio" accessibilityState={{ checked: active }} onPress={onPress} style={[styles.filterChip, inline && styles.filterChipInline, active && styles.filterChipActive]}><Text style={[styles.filterChipText, active && styles.filterChipTextActive]}>{parts?.[1] || label}</Text>{parts ? <Text style={[styles.tabCount, active && styles.filterChipTextActive]}>{parts[2]}</Text> : null}</Pressable>;
}

function RefineSheet({ filters, mode, onChange, onClose, onSort, sort }: { filters: CollectionFilters; mode: "filters" | "sort" | null; onChange: (next: CollectionFilters) => void; onClose: () => void; onSort: (next: CollectionSort) => void; sort: CollectionSort }) {
  const ratings = [{ key: "all", label: "All" }, { key: "rated", label: "Rated" }, { key: "unrated", label: "Unrated" }] as const;
  const sorts = (Object.entries(COLLECTION_SORT_LABELS) as [CollectionSort, string][]).map(([key, label]) => ({ key, label }));
  return <Modal animationType="slide" onRequestClose={onClose} presentationStyle="pageSheet" visible={mode !== null}>
    <SafeAreaView style={styles.modalFrame}>
      <ScrollView contentContainerStyle={styles.refineSheet} keyboardShouldPersistTaps="handled">
        <View style={styles.modalHeader}><Text accessibilityRole="header" style={styles.modalTitle}>{mode === "sort" ? "Sort My Shelf" : "More filters"}</Text><Pressable accessibilityRole="button" onPress={onClose} style={styles.modalTarget}><Text style={styles.modalAction}>Done</Text></Pressable></View>
        {mode === "sort" ? <Field label="Sort by"><View style={styles.toggleGrid}>{sorts.map((item) => <Toggle key={item.key} active={sort === item.key} label={item.label} onPress={() => { onSort(item.key); onClose(); }} />)}</View></Field> : <>
          <Field label="Sort by"><View style={styles.toggleGrid}>{sorts.map(item => <Toggle key={item.key} active={sort === item.key} label={item.label} onPress={() => onSort(item.key)} />)}</View></Field>
          <Field label="Inventory"><View style={styles.toggleGrid}><Toggle active={filters.status === "sealed"} label="Sealed" onPress={() => onChange({ ...filters, status: filters.status === "sealed" ? "all" : "sealed" })} /><Toggle active={filters.status === "open"} label="Open" onPress={() => onChange({ ...filters, status: filters.status === "open" ? "all" : "open" })} /></View></Field>
          <Field label="Rating"><View style={styles.toggleGrid}>{ratings.map((item) => <Toggle key={item.key} active={(filters.rating || "all") === item.key} label={item.label} onPress={() => onChange({ ...filters, rating: item.key })} />)}</View></Field>
          <View style={styles.toggleGrid}>
            <Toggle active={filters.buyAgainOnly} label="Buy again" onPress={() => onChange({ ...filters, buyAgainOnly: !filters.buyAgainOnly })} />
            <Toggle active={filters.minRating === 90} label="9.0+" onPress={() => onChange({ ...filters, minRating: filters.minRating === 90 ? null : 90 })} />
          </View>
        </>}
      </ScrollView>
    </SafeAreaView>
  </Modal>;
}

function BottleEditor({ bottle, busy, onClose, onDelete, onInventoryAction, onSave }: {
  bottle: MemberCollectionBottle | null;
  busy: boolean;
  onClose: () => void;
  onDelete: () => void;
  onInventoryAction: (action: CollectionInventoryAction) => void;
  onSave: (patch: CollectionBottlePatch) => Promise<boolean>;
}) {
  const [rating, setRating] = useState(0);
  const [ratingDragging, setRatingDragging] = useState(false);
  const [isRated, setIsRated] = useState(false);
  const [notes, setNotes] = useState("");
  const [tags, setTags] = useState<string[]>([]);
  const [wouldBuyAgain, setWouldBuyAgain] = useState<boolean | undefined>();
  const [sealed, setSealed] = useState(0);
  const [opened, setOpened] = useState(0);
  const [finished, setFinished] = useState(0);
  const [pricePaid, setPricePaid] = useState("");
  const [store, setStore] = useState("");
  const [showMoreCues, setShowMoreCues] = useState(false);
  const [showAcquisition, setShowAcquisition] = useState(false);
  const [showBottleDetails, setShowBottleDetails] = useState(false);
  const [saveError, setSaveError] = useState("");

  useEffect(() => {
    if (!bottle) return;
    setRating(bottle.rating);
    setIsRated(bottle.isRated);
    setNotes(bottle.notes || "");
    setTags(bottle.tasteTags || []);
    setWouldBuyAgain(bottle.wouldBuyAgain);
    setPricePaid(bottle.pricePaid == null ? "" : String(bottle.pricePaid));
    setStore(bottle.store || "");
    setShowMoreCues(false);
    setShowAcquisition(false);
    setShowBottleDetails(false);
    setSaveError("");
  }, [bottle?.bottleId]);

  useEffect(() => {
    if (!bottle) return;
    setSealed(bottle.sealedQuantity);
    setOpened(bottle.openedQuantity);
    setFinished(bottle.finishedCount);
  }, [bottle?.bottleId, bottle?.finishedCount, bottle?.openedQuantity, bottle?.sealedQuantity]);

  const dirty = Boolean(bottle) && (
    rating !== bottle!.rating
    || isRated !== bottle!.isRated
    || notes !== (bottle!.notes || "")
    || tags.join("\u0000") !== (bottle!.tasteTags || []).join("\u0000")
    || wouldBuyAgain !== bottle!.wouldBuyAgain
    || sealed !== bottle!.sealedQuantity
    || opened !== bottle!.openedQuantity
    || finished !== bottle!.finishedCount
    || pricePaid !== (bottle!.pricePaid == null ? "" : String(bottle!.pricePaid))
    || store !== (bottle!.store || "")
  );
  const cues = showMoreCues ? TASTE_TAG_OPTIONS : Array.from(new Set([...COMMON_CUES, ...tags]));
  const kind = bottle ? collectionDisplayKind(bottle) : "tasted";
  const inventorySummary = bottle ? `${bottle.sealedQuantity} sealed · ${bottle.openedQuantity} open · ${bottle.finishedCount} finished` : "";
  const acquisitionSummary = bottle ? [bottle.pricePaid == null ? "" : `$${bottle.pricePaid}`, bottle.store || ""].filter(Boolean).join(" · ") || "No acquisition details" : "";

  useEffect(() => { setSaveError(""); }, [finished, isRated, notes, opened, pricePaid, rating, sealed, store, tags, wouldBuyAgain]);

  function requestClose() {
    if (busy) return;
    if (!dirty) { onClose(); return; }
    Alert.alert("Discard changes?", "Your unsaved My Shelf details will be lost. Inventory actions already saved to the server will remain.", [
      { text: "Keep editing", style: "cancel" },
      { text: "Discard", style: "destructive", onPress: onClose },
    ]);
  }

  async function save() {
    if (!bottle || busy || !dirty) return;
    const numericPrice = pricePaid.trim() ? Number(pricePaid) : undefined;
    if (numericPrice !== undefined && (!Number.isFinite(numericPrice) || numericPrice < 0)) {
      setSaveError("Price paid must be a positive amount.");
      return;
    }
    setSaveError("");
    const saved = await onSave({
      rating,
      isRated,
      notes,
      tasteTags: tags,
      wouldBuyAgain,
      sealedQuantity: sealed,
      openedQuantity: opened,
      finishedCount: finished,
      tastedOnly: sealed + opened === 0,
      pricePaid: numericPrice,
      store,
      purchaseDate: bottle.purchaseDate,
      tastingContext: bottle.tastingContext,
    });
    if (!saved) setSaveError("These details were not saved. Review the message and try again.");
  }

  return <Modal allowSwipeDismissal={!dirty && !busy && !ratingDragging} animationType="slide" onRequestClose={requestClose} presentationStyle="pageSheet" visible={Boolean(bottle)}>
    <SafeAreaView edges={["top", "bottom"]} style={styles.modalFrame}>
      <KeyboardAvoidingView behavior={Platform.OS === "ios" ? "padding" : undefined} style={styles.modalFrame}>
        <ScrollView scrollEnabled={!ratingDragging} contentContainerStyle={styles.editor} keyboardDismissMode={Platform.OS === "ios" ? "interactive" : "on-drag"} keyboardShouldPersistTaps="handled">
          <View style={styles.modalHeader}>
            <Pressable accessibilityRole="button" disabled={busy} onPress={requestClose} style={styles.modalTarget}><Text style={styles.modalAction}>Cancel</Text></Pressable>
            <Text accessibilityRole="header" style={styles.modalTitle}>My Shelf details</Text>
            <Pressable accessibilityLabel="Save My Shelf details" accessibilityRole="button" accessibilityState={{ disabled: busy || !dirty }} disabled={busy || !dirty} onPress={() => void save()} style={styles.modalTarget}><Text style={[styles.modalAction, (busy || !dirty) && styles.mutedAction]}>{busy ? "Saving…" : "Save"}</Text></Pressable>
          </View>
          <Text style={styles.editorName}>{bottle?.bottleName}</Text>
          {bottle && kind === "owned" ? <View style={{ alignItems: 'center', marginBottom: 12 }}><CellarBottleArtwork key={shelfBottleKey(bottle)} bottle={bottle} size="detail" /></View> : null}

          <Section title="On my shelf">
            <View style={styles.inventoryStateRow}><Text style={styles.inventoryState}>{kind === "owned" ? "Owned" : "Tasted only"}</Text><Text style={styles.fieldHelp}>{inventorySummary}</Text></View>
            <View style={styles.actionStack}>
              <ActionButton disabled={busy} label="Add bottle" onPress={() => onInventoryAction("add_bottle")} />
              <ActionButton disabled={busy || (bottle?.sealedQuantity || 0) < 1} label="Open one" onPress={() => onInventoryAction("open_bottle")} />
              <ActionButton disabled={busy || (bottle?.openedQuantity || 0) < 1} label="Mark one finished" onPress={() => onInventoryAction("finish_bottle")} />
              <ActionButton disabled={busy || kind === "tasted"} label="Keep as tasted only" onPress={() => onInventoryAction("keep_tasted_only")} />
            </View>
            <Text style={styles.fieldHelp}>Inventory actions save immediately and do not require the header Save.</Text>
          </Section>

          <Section title="My rating">
            <View style={styles.switchRow}><View style={styles.switchCopy}><Text style={styles.fieldLabel}>Add a rating</Text><Text style={styles.fieldHelp}>Turn this on when you want a score saved with this whiskey.</Text></View><Switch accessibilityLabel="Add a rating" onValueChange={setIsRated} thumbColor={colors.text} trackColor={{ false: colors.border, true: colors.accentPressed }} value={isRated} /></View>
            {isRated ? <ScoreSlider onChange={setRating} onDraggingChange={setRatingDragging} value={rating} /> : null}
            <Field label="Quick cues"><View style={styles.toggleGrid}>{cues.map((tag) => <Toggle key={tag} active={tags.includes(tag)} label={tag} onPress={() => setTags((current) => current.includes(tag) ? current.filter((item) => item !== tag) : [...current, tag])} />)}</View></Field>
            {!showMoreCues ? <ActionButton label="More cues" onPress={() => setShowMoreCues(true)} /> : null}
            <Field label="Notes (optional)"><TextInput accessibilityLabel="Tasting notes" multiline onChangeText={setNotes} placeholder="What stood out?" placeholderTextColor={colors.muted} style={[styles.input, styles.notesInput]} value={notes} /></Field>
            <Field label="Would you buy it again?"><View accessibilityLabel="Would you buy it again?" accessibilityRole="radiogroup" style={styles.segmented}>{([
              { label: "Not sure", value: undefined },
              { label: "Yes", value: true },
              { label: "No", value: false },
            ] as const).map((option) => <PreferenceChoice checked={wouldBuyAgain === option.value} key={option.label} label={option.label} onPress={() => setWouldBuyAgain(option.value)} />)}</View></Field>
          </Section>

          <DisclosureRow expanded={showAcquisition} label="Acquisition" onPress={() => setShowAcquisition((current) => !current)} summary={acquisitionSummary} />
          {showAcquisition ? <View style={styles.disclosureBody}><Field label="Price paid"><TextInput accessibilityLabel="Price paid" keyboardType="decimal-pad" onChangeText={setPricePaid} placeholder="Optional" placeholderTextColor={colors.muted} style={styles.input} value={pricePaid} /></Field><Field label="Store"><TextInput accessibilityLabel="Store purchased from" onChangeText={setStore} placeholder="Optional" placeholderTextColor={colors.muted} style={styles.input} value={store} /></Field></View> : null}

          <DisclosureRow expanded={showBottleDetails} label="Bottle details" onPress={() => setShowBottleDetails((current) => !current)} summary={inventorySummary} />
          {showBottleDetails ? <View style={styles.disclosureBody}>
            <Text style={styles.fieldHelp}>Use these steppers only to correct the saved quantities.</Text>
            <Stepper label="Sealed" onChange={setSealed} value={sealed} />
            <Stepper label="Open" onChange={setOpened} value={opened} />
            <Stepper label="Finished" onChange={setFinished} value={finished} />
            <Pressable accessibilityHint="Requires destructive confirmation" accessibilityRole="button" disabled={busy} onPress={onDelete} style={styles.deleteButton}><Text style={styles.deleteText}>Delete My Shelf history</Text></Pressable>
          </View> : null}
          {saveError ? <Text accessibilityRole="alert" style={styles.error}>{saveError}</Text> : null}
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  </Modal>;
}

function Section({ children, title }: { children: React.ReactNode; title: string }) { return <View style={styles.section}><Text style={styles.sectionTitle}>{title}</Text>{children}</View>; }
function Field({ label, children }: { label: string; children: React.ReactNode }) { return <View style={styles.field}><Text style={styles.fieldLabel}>{label}</Text>{children}</View>; }
function Toggle({ active, label, onPress }: { active: boolean; label: string; onPress: () => void }) { return <Pressable accessibilityRole="button" accessibilityState={{ selected: active }} onPress={onPress} style={[styles.toggle, active && styles.toggleActive]}><Text style={[styles.toggleText, active && styles.toggleTextActive]}>{active ? `✓ ${label}` : label}</Text></Pressable>; }
function PreferenceChoice({ checked, label, onPress }: { checked: boolean; label: string; onPress: () => void }) { return <Pressable accessibilityRole="radio" accessibilityState={{ checked }} onPress={onPress} style={[styles.segment, checked && styles.toggleActive]}><Text style={[styles.toggleText, checked && styles.toggleTextActive]}>{checked ? `✓ ${label}` : label}</Text></Pressable>; }
function ActionButton({ disabled = false, label, onPress }: { disabled?: boolean; label: string; onPress: () => void }) { return <Pressable accessibilityRole="button" accessibilityState={{ disabled }} disabled={disabled} onPress={onPress} style={[styles.actionButton, disabled && styles.disabled]}><Text style={styles.actionText}>{label}</Text></Pressable>; }
function DisclosureRow({ expanded, label, onPress, summary }: { expanded: boolean; label: string; onPress: () => void; summary: string }) { return <Pressable accessibilityLabel={`${label}. ${summary}`} accessibilityRole="button" accessibilityState={{ expanded }} onPress={onPress} style={styles.disclosureRow}><View style={styles.disclosureCopy}><Text style={styles.sectionTitle}>{label}</Text><Text numberOfLines={1} style={styles.fieldHelp}>{summary}</Text></View><Text aria-hidden style={styles.disclosureGlyph}>{expanded ? "−" : "+"}</Text></Pressable>; }
function Stepper({ label, onChange, value }: { label: string; onChange: (value: number) => void; value: number }) { return <View style={styles.stepper}><Text style={styles.fieldLabel}>{label}</Text><View style={styles.stepperActions}><Pressable accessibilityLabel={`Remove one ${label}`} accessibilityRole="button" onPress={() => onChange(Math.max(0, value - 1))} style={styles.stepButton}><Text style={styles.stepText}>−</Text></Pressable><Text style={styles.stepValue}>{value}</Text><Pressable accessibilityLabel={`Add one ${label}`} accessibilityRole="button" onPress={() => onChange(Math.min(999, value + 1))} style={styles.stepButton}><Text style={styles.stepText}>+</Text></Pressable></View></View>; }

const styles = StyleSheet.create({
  pageTitle: { color: colors.text, fontSize: typeScale.title, lineHeight: 40, fontFamily: fonts.heading, letterSpacing: -0.5 },
  statistics: { flexDirection: "row", flexWrap: "wrap", alignItems: "center", columnGap: 6 },
  statisticsButton: { minHeight: 56, paddingHorizontal: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, flexDirection: "row", alignItems: "center", gap: 12 },
  statisticsLink: { flex: 1, color: colors.text, fontSize: typeScale.input, fontWeight: "700" },
  collectionTabs: { flex: 1, flexDirection: "row", gap: 2, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: "#302b24" },
  tileArt: { height: 84, width: 80, alignItems: "center", justifyContent: "center", transform: [{ scale: 0.73 }] },
  header: { gap: 6, marginBottom: 2 },
  topRow: { flexDirection: "row", alignItems: "flex-start", justifyContent: "space-between", gap: 14, paddingTop: 0 },
  topCopy: { flex: 1, gap: 0 },
  eyebrow: { color: colors.muted, fontSize: typeScale.caption, fontWeight: "800", letterSpacing: 1.2 },
  summaryLine: { color: colors.text, fontSize: typeScale.subheading, fontWeight: "800" },
  summaryDetail: { color: colors.muted, fontSize: typeScale.small, lineHeight: 17, flexShrink: 1 },
  addButton: { minHeight: 44, minWidth: 78, flexShrink: 0, alignItems: "center", justifyContent: "center", borderRadius: layout.controlRadius, backgroundColor: colors.accent, paddingHorizontal: 18 },
  addButtonPressed: { backgroundColor: colors.accentPressed },
  addButtonDisabled: { backgroundColor: colors.surfaceRaised, borderColor: colors.border, borderWidth: 1 },
  addButtonText: { color: colors.background, fontSize: typeScale.small, fontWeight: "800" },
  addButtonTextDisabled: { color: colors.muted },
  capacityNotice: { gap: 4, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: 12, backgroundColor: colors.surface, padding: 12 },
  capacityTitle: { color: colors.text, fontSize: typeScale.small, fontWeight: "800" },
  capacityDetail: { color: colors.muted, fontSize: typeScale.small, lineHeight: 17 },
  dnaCard: { borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth, overflow: "hidden" },
  dnaHeader: { minHeight: 64, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, padding: 13 },
  dnaCopy: { flex: 1, gap: 3 }, dnaEyebrow: { color: colors.accent, fontSize: typeScale.micro, fontWeight: "900", letterSpacing: 1 }, dnaTitle: { color: colors.text, fontSize: typeScale.subheading, fontWeight: "900" }, dnaSummary: { color: colors.muted, fontSize: typeScale.small }, dnaDetails: { gap: 10, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, padding: 13 },
  dnaConfidence: { gap: 3, borderRadius: 10, backgroundColor: colors.surfaceRaised, padding: 11 },
  dnaConfidenceLabel: { color: colors.text, fontSize: typeScale.small, fontWeight: "800" },
  dnaSectionLabel: { color: colors.accent, fontSize: typeScale.micro, fontWeight: "900", letterSpacing: 0.9 },
  dnaTraitRow: { minHeight: 40, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
  dnaTraitName: { color: colors.text, fontSize: typeScale.body, fontWeight: "800" },
  dnaTraitEvidence: { flexShrink: 1, color: colors.muted, fontSize: typeScale.caption, textAlign: "right" },
  dnaActionBlock: { gap: 5, paddingTop: 3 },
  dnaAction: { minHeight: 44, alignSelf: "flex-start", justifyContent: "center", borderColor: colors.accent, borderWidth: 1, borderRadius: layout.controlRadius, paddingHorizontal: 13 },
  dnaActionText: { color: colors.accent, fontSize: typeScale.small, fontWeight: "900" },
  dnaMethod: { color: colors.muted, fontSize: typeScale.caption, lineHeight: 15, fontStyle: "italic" },
  premiumNote: { color: colors.muted, fontSize: typeScale.caption, lineHeight: 16 },
  footer: { gap: 14, paddingTop: 8 },
  showMoreButton: { minHeight: layout.controlHeight, alignItems: "center", justifyContent: "center", borderColor: colors.accent, borderWidth: 1, borderRadius: layout.controlRadius, backgroundColor: "rgba(196,148,58,0.08)" },
  showMoreText: { color: colors.accent, fontSize: typeScale.small, fontWeight: "900" },
  huntNext: { gap: 8, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 16 }, huntNextHeader: { flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 10 }, huntNextTitle: { color: colors.text, fontSize: 17, fontWeight: "900" }, huntNextCount: { color: colors.muted, fontSize: typeScale.caption, textTransform: "uppercase", letterSpacing: 0.7 }, huntNextRow: { gap: 9, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 10 }, huntNextCopy: { gap: 3 }, huntNextName: { color: colors.text, fontSize: typeScale.small, fontWeight: "800" }, huntNextReason: { color: colors.muted, fontSize: typeScale.caption, lineHeight: 16 }, huntNextButton: { minHeight: 44, alignSelf: "flex-start", justifyContent: "center", borderColor: colors.accent, borderWidth: 1, borderRadius: layout.controlRadius, paddingHorizontal: 12 }, huntNextButtonText: { color: colors.accent, fontSize: typeScale.caption, fontWeight: "900" },
  controlRow: { flexDirection: "row", gap: 8 },
  searchField: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: "row", alignItems: "center", paddingLeft: 10, borderRadius: 10, backgroundColor: "#1a1713" },
  search: { flex: 1, minWidth: 0, minHeight: 44, color: colors.text, paddingHorizontal: 6, fontSize: typeScale.small },
  sortButton: { minHeight: 44, maxWidth: "44%", justifyContent: "center", borderColor: "#594839", borderWidth: 1, borderRadius: layout.controlRadius, backgroundColor: colors.surface, paddingHorizontal: 11 },
  sortText: { color: colors.text, fontSize: typeScale.caption, fontWeight: "800" },
  filterBar: { minHeight: 44, flexDirection: "row", alignItems: "center", gap: 8 },
  quickFilterScroller: { flex: 1 },
  quickFilters: { alignItems: "center", gap: 7, paddingRight: 2 },
  filterChip: { flex: 1, minWidth: 0, minHeight: 44, justifyContent: "center", alignItems: "center", borderBottomWidth: 2, borderBottomColor: "transparent", paddingHorizontal: 2, paddingVertical: 4 },
  filterChipActive: { borderBottomColor: "#b88a51" },
  filterChipInline: { flexDirection: "row", gap: 3 },
  filterChipText: { color: colors.text, fontSize: typeScale.caption, fontWeight: "500", textAlign: "center", flexShrink: 1 },
  tabCount: { color: colors.muted, fontSize: typeScale.caption, textAlign: "center" },
  filterChipTextActive: { color: "#e4b16a", fontWeight: "600" },
  moreFiltersButton: { minWidth: 44, minHeight: 44, flexDirection: "row", alignItems: "center", gap: 4, justifyContent: "center", borderRadius: 7, paddingHorizontal: 4 },
  moreFiltersButtonActive: { backgroundColor: "rgba(214,154,74,0.08)" },
  moreFiltersText: { color: colors.muted, fontSize: typeScale.caption, fontWeight: "500" },
  moreFiltersTextActive: { color: colors.accent },
  browseToolbar: { minHeight: 38, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 12 },
  showing: { color: colors.muted, fontSize: typeScale.caption },
  viewToggle: { flexDirection: "row", gap: 0 },
  viewModeButton: { minWidth: 44, minHeight: 44, alignItems: "center", justifyContent: "center", borderRadius: 6, paddingHorizontal: 2 },
  viewModeButtonActive: { backgroundColor: "rgba(214,154,74,0.07)", borderBottomWidth: 2, borderBottomColor: colors.accent },
  viewModeText: { color: colors.text, fontSize: typeScale.section, fontWeight: "500" },
  viewModeTextActive: { color: colors.accent },
  cellarContent: { paddingHorizontal: 10, paddingTop: 8, paddingBottom: 20 },
  gridContent: { gap: 6 },
  gridRow: { gap: 8 },
  gap: { height: 8 },
  tile: { flexGrow: 0, flexShrink: 0, minWidth: 0, alignItems: "center", gap: 4, paddingHorizontal: 4, paddingTop: 5, paddingBottom: 9, borderRadius: 10, backgroundColor: "#191612" },
  tileTitleZone: { alignSelf: "stretch", minHeight: 28, justifyContent: "center" },
  tileName: { alignSelf: "stretch", color: colors.text, fontSize: typeScale.caption, lineHeight: 14, fontFamily: fonts.bottle, fontWeight: "700", textAlign: "center" },
  tileRating: { color: colors.accent, fontSize: typeScale.small, lineHeight: 16, fontWeight: "600" },
  tileUnrated: { color: colors.muted, fontSize: typeScale.caption, fontWeight: "400" },
  ratingScale: { color: colors.muted, fontSize: typeScale.micro, fontWeight: "400" },
  inventoryBadges: { flexDirection: "row", flexWrap: "wrap", justifyContent: "center", gap: 3 },
  inventoryBadge: { backgroundColor: "#25211b", borderRadius: 4, paddingHorizontal: 5, paddingVertical: 3 },
  openBadge: { backgroundColor: "#30271c" },
  inventory: { textAlign: "center", color: "#bdb09e", fontSize: typeScale.micro, lineHeight: 12 },
  listRow: { minHeight: 92, flexDirection: "row", alignItems: "center", gap: 12, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth, paddingHorizontal: 4, paddingVertical: 10 },
  listCopy: { flex: 1, alignItems: "flex-start", gap: 4 },
  listName: { color: colors.text, ...typography.bottle },
  listRating: { color: colors.muted, fontSize: typeScale.caption, fontWeight: "700" },
  listInventory: { color: colors.text, fontSize: typeScale.caption, lineHeight: 15, fontWeight: "800" },
  pressed: { opacity: 0.72 },
  modalFrame: { flex: 1, backgroundColor: colors.background },
  refineSheet: { flexGrow: 1, padding: 20, paddingBottom: 40, gap: 24 },
  modalHeader: { minHeight: 44, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  modalTarget: { minWidth: 64, minHeight: 44, justifyContent: "center" },
  modalAction: { color: colors.accent, fontWeight: "700" },
  mutedAction: { color: colors.muted },
  modalTitle: { color: colors.text, fontSize: 17, fontWeight: "800", textAlign: "center" },
  editor: { padding: 20, paddingBottom: 44, gap: 22 },
  editorName: { color: colors.text, fontSize: typeScale.title, fontFamily: fonts.heading, fontWeight: "700" },
  section: { gap: 14, paddingTop: 4 },
  sectionTitle: { color: colors.text, fontSize: typeScale.section, fontWeight: "800" },
  field: { gap: 7 },
  fieldLabel: { color: colors.text, fontSize: typeScale.body, fontWeight: "700" },
  fieldHelp: { color: colors.muted, fontSize: typeScale.small, lineHeight: 17 },
  input: { minHeight: layout.controlHeight, borderColor: colors.border, borderWidth: 1, borderRadius: 12, backgroundColor: colors.surface, color: colors.text, paddingHorizontal: 14, paddingVertical: 12, fontSize: typeScale.input },
  notesInput: { minHeight: 100, textAlignVertical: "top" },
  inventoryStateRow: { gap: 4 },
  inventoryState: { color: colors.accent, fontSize: typeScale.input, fontWeight: "800" },
  switchRow: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16 },
  switchCopy: { flex: 1, gap: 3 },
  toggleGrid: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  toggle: { minHeight: 44, justifyContent: "center", borderColor: colors.border, borderWidth: 1, borderRadius: 999, paddingHorizontal: 12 },
  segmented: { flexDirection: "row", borderColor: colors.border, borderWidth: 1, borderRadius: 12, overflow: "hidden" },
  segment: { flex: 1, minHeight: 44, alignItems: "center", justifyContent: "center", paddingHorizontal: 8 },
  toggleActive: { backgroundColor: colors.surfaceRaised, borderColor: colors.accent },
  toggleText: { color: colors.muted, fontSize: typeScale.small, fontWeight: "700" },
  toggleTextActive: { color: colors.accent },
  actionStack: { flexDirection: "row", flexWrap: "wrap", gap: 8 },
  actionButton: { minHeight: 44, alignSelf: "flex-start", justifyContent: "center", borderColor: colors.border, borderWidth: 1, borderRadius: 11, paddingHorizontal: 13 },
  actionText: { color: colors.accent, fontWeight: "800", fontSize: typeScale.small },
  disabled: { opacity: 0.4 },
  disclosureRow: { minHeight: 58, flexDirection: "row", alignItems: "center", justifyContent: "space-between", gap: 16, borderTopColor: colors.border, borderTopWidth: StyleSheet.hairlineWidth, paddingTop: 12 },
  disclosureCopy: { flex: 1, gap: 3 },
  disclosureGlyph: { color: colors.accent, fontSize: typeScale.title, fontFamily: fonts.heading },
  disclosureBody: { gap: 14, paddingBottom: 4 },
  stepper: { minHeight: 52, flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  stepperActions: { flexDirection: "row", alignItems: "center", gap: 10 },
  stepButton: { width: 44, height: 44, alignItems: "center", justifyContent: "center", borderColor: colors.border, borderWidth: 1, borderRadius: 10 },
  stepText: { color: colors.accent, fontSize: 22 },
  stepValue: { minWidth: 28, color: colors.text, fontSize: typeScale.input, fontWeight: "800", textAlign: "center" },
  deleteButton: { minHeight: 48, alignItems: "center", justifyContent: "center", borderRadius: 12, borderColor: colors.danger, borderWidth: 1 },
  deleteText: { color: colors.danger, fontWeight: "800" },
  error: { color: colors.danger, fontSize: typeScale.small },
});
