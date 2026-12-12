import "server-only";

import { STATE_LIFECYCLE_CONFIG } from "@/config/stateLifecycle";
import mississippiKnownStores from "@/config/mississippi-known-stores.json";
import {
  buildCoverageContract,
  findCoverageStoreTarget,
  searchCoverageTargets,
  type CoverageDropInput,
  type CoverageLocationInput,
  type CoverageNcBoardIntelligenceInput,
  type CoverageStateRowInput,
  type CoverageStoreInput,
} from "@/lib/coverage-model";
import { mergeCoverageStores } from "@/lib/coverage-known-stores";
import { retailerSubmissionToFeedCard } from "@/lib/retailer-signal-feed";
import { readCachedPublicRetailerSubmissions } from "@/lib/retailer-public-submissions";
import { normalizeDropForSite, readSiteExportResults } from "@/lib/site-engine-contract";
import { publicEvidenceStateCode, normalizePublicDropEvidenceInput, isPublicDropFeedEligible, isCurrentInventoryEvidence } from "@/lib/public-drop-evidence";
import { pilotReceiptPayload } from './nationwide-pilot-receipt';
import { prepareRuntimeSourceDropOverlay } from "@/lib/source-lane-runtime";
import dropFeedClassification from "@/data/drop-feed-classification.generated.json";
import { classifyPublicDrop, getDropClassificationIndex, type DropClassificationBottle } from "@/lib/drop-classification";

interface CoverageStatsPayload {
  generatedAt?: string;
  refreshHealth?: { degradedStates?: Array<Record<string, unknown>> };
  stateCoverage?: { states?: CoverageStateRowInput[] };
  ncBoardIntelligence?: CoverageNcBoardIntelligenceInput | null;
}

interface CoverageLocationsPayload {
  locations?: CoverageLocationInput[];
}

interface CoverageStoresPayload {
  stores?: CoverageStoreInput[];
}

interface CoverageDropsPayload {
  drops?: CoverageDropInput[];
}

async function readVerifiedRetailerCoverageDrops(now: Date): Promise<CoverageDropInput[]> {
  if (!(
    process.env.BOURBON_QUEUE_DATABASE_URL
    || process.env.BOURBON_QUEUE_DATABASE_URL_UNPOOLED
    || process.env.DATABASE_URL
  )) return [];

  try {
    const submissions = await readCachedPublicRetailerSubmissions();
    return submissions
      .map((submission) => retailerSubmissionToFeedCard(submission, now))
      .filter((drop): drop is NonNullable<typeof drop> => Boolean(drop)) as CoverageDropInput[];
  } catch (error) {
    console.warn("Coverage could not read verified retailer submissions", error instanceof Error ? error.name : "unknown error");
    return [];
  }
}

export type CoverageTimings = Partial<Record<"exports" | "retailers" | "heads" | "overlay" | "normalize" | "model", number>>;

async function readCoverageInputs(onlyState?: string, timing: CoverageTimings = {}) {
  const measure = async <T>(key: keyof CoverageTimings, work: Promise<T>) => {
    const start = performance.now();
    try { return await work; } finally { timing[key] = performance.now() - start; }
  };
  const [[statsResult, locationsResult, storesResult, dropsResult], retailerDrops, applyOverlay] = await Promise.all([
    measure("exports", readSiteExportResults(["stats", "locations", "stores", "drops"])),
    measure("retailers", readVerifiedRetailerCoverageDrops(new Date())),
    measure("heads", prepareRuntimeSourceDropOverlay()),
  ]);
  const stats = (statsResult.payload || {}) as CoverageStatsPayload;
  const locations = (locationsResult.payload || {}) as CoverageLocationsPayload;
  const stores = (storesResult.payload || {}) as CoverageStoresPayload;
  const drops = (dropsResult.payload || {}) as CoverageDropsPayload;
  const overlay = await measure("overlay", applyOverlay(Array.isArray(drops.drops) ? drops.drops : [], dropsResult.snapshotId));
  const started = performance.now();
  const classificationIndex = getDropClassificationIndex(dropFeedClassification.records as unknown as DropClassificationBottle[]);
  // Apply source ownership globally before pruning. The same state aliases
  // as normalizeDropForSite must survive, including Maryland county keys.
  const rows: Record<string, unknown>[] = [...overlay.drops, ...retailerDrops];
  const scoped = onlyState ? rows.filter(row => {
    const raw = [row.state, row.state_code, row.stateCode].find(value => typeof value === "string" && value.trim());
    return publicEvidenceStateCode(raw) === onlyState;
  }) : rows;
  const inputs = {
    lifecycle: STATE_LIFECYCLE_CONFIG,
    stateRows: Array.isArray(stats.stateCoverage?.states) ? stats.stateCoverage.states : [],
    locations: Array.isArray(locations.locations) ? locations.locations : [],
    stores: mergeCoverageStores(
      mississippiKnownStores.stores as CoverageStoreInput[],
      Array.isArray(stores.stores) ? stores.stores : [],
    ),
    // Coverage must consume the same normalized records as the customer Drop
    // Feed; raw engine aliases cannot create a separate eligibility path.
    drops: scoped.map((drop) => normalizePublicDropEvidenceInput(classifyPublicDrop(normalizeDropForSite(drop as Record<string, unknown>), classificationIndex))),
    degradedStates: Array.isArray(stats.refreshHealth?.degradedStates) ? stats.refreshHealth.degradedStates : [],
    generatedAt: stats.generatedAt,
    asOf: new Date().toISOString(),
    ncBoardIntelligence: stats.ncBoardIntelligence || null,
    healthLimited: [statsResult, locationsResult, storesResult, dropsResult]
      .some((result) => result.source === "cache-fallback" || result.source === "empty-fallback"),
    source: statsResult.source,
    snapshotId: statsResult.snapshotId,
  };
  timing.normalize = performance.now() - started;
  return inputs;
}

export async function readCurrentCoverageContract(timing: CoverageTimings = {}) {
  const inputs = await readCoverageInputs(undefined, timing);
  const start = performance.now();
  const contract = buildCoverageContract(inputs);
  timing.model = performance.now() - start;
  return contract;
}

export async function readCoveragePilotReceipt(sourceId:string) {
  const inputs=await readCoverageInputs();
  const contract=buildCoverageContract(inputs);
  const rows=inputs.drops.filter(drop=>isPublicDropFeedEligible(drop) && isCurrentInventoryEvidence(drop,inputs.asOf)
    && contract.states.some(state=>state.code===drop.state && state.capabilities.currentBottleAvailability));
  return pilotReceiptPayload('coverage',sourceId,rows,inputs.snapshotId || null,Date.parse(inputs.asOf));
}

export async function searchCurrentCoverageTargets(stateCode: string, query: string, timing: CoverageTimings = {}) {
  const inputs = await readCoverageInputs(stateCode, timing);
  const start = performance.now();
  const results = searchCoverageTargets({ ...inputs, stateCode, query });
  timing.model = performance.now() - start;
  return results;
}

export async function readCurrentCoverageRequestContext(stateCode: string, storeId?: string) {
  const inputs = await readCoverageInputs();
  const contract = buildCoverageContract(inputs);
  return {
    state: contract.states.find((entry) => entry.code === stateCode.toUpperCase()) || null,
    matchedStore: storeId ? findCoverageStoreTarget({ ...inputs, stateCode, storeId }) : null,
  };
}
