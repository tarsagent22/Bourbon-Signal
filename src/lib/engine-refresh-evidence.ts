const MINUTE_MS = 60_000;
const SAMPLE_INTERVAL_MS = 5 * MINUTE_MS;
const REFRESH_INTERVAL_MS = 30 * MINUTE_MS;
const REFRESH_OFFSET_MS = 7 * MINUTE_MS;

function timestamp(value: unknown) {
  return typeof value === "string" ? Date.parse(value) : NaN;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value && typeof value === "object" && !Array.isArray(value));
}

export function buildEngineRefreshEvidence(asOf: number, health: unknown, refreshes: unknown) {
  if (!Number.isFinite(asOf)) throw new Error("Engine evidence requires a valid observation clock");
  const sampleBucket = new Date(Math.floor(asOf / SAMPLE_INTERVAL_MS) * SAMPLE_INTERVAL_MS).toISOString();
  const due = Math.floor((asOf - REFRESH_OFFSET_MS) / REFRESH_INTERVAL_MS) * REFRESH_INTERVAL_MS + REFRESH_OFFSET_MS;
  const engine = isRecord(health) && isRecord(health.engine) ? health.engine : null;
  const checkedAt = isRecord(health) ? timestamp(health.checkedAt) : NaN;
  const observedCollection = timestamp(engine?.generatedAt);
  const healthUsable = Number.isFinite(checkedAt) && Math.abs(asOf - checkedAt) <= 2 * MINUTE_MS
    && Number.isFinite(observedCollection) && observedCollection <= asOf
    && typeof engine?.snapshotId === "string" && engine.dataSource === "remote-snapshot";
  const ageMinutes = healthUsable ? Math.round((asOf - observedCollection) / MINUTE_MS * 10) / 10 : null;
  const runs = isRecord(refreshes) && Array.isArray(refreshes.workflow_runs) ? refreshes.workflow_runs : null;
  const scheduledRuns = runs?.filter(isRecord).filter((run) => run.event === "schedule"
    && run.head_branch === "main" && Number.isSafeInteger(run.id)
    && timestamp(run.created_at) >= due && timestamp(run.created_at) <= asOf)
    .map((run) => ({ id: run.id, createdAt: run.created_at,
      startedAt: Number.isFinite(timestamp(run.run_started_at)) ? run.run_started_at : null,
      status: typeof run.status === "string" ? run.status : null,
      conclusion: typeof run.conclusion === "string" ? run.conclusion : null })) ?? null;
  return {
    contractVersion: "bourbon-signal-engine-refresh-evidence-v1",
    observedAt: new Date(asOf).toISOString(),
    sampleBucket,
    snapshotId: healthUsable ? engine.snapshotId : null,
    collectionAt: healthUsable ? new Date(observedCollection).toISOString() : null,
    publicationAt: healthUsable && Number.isFinite(timestamp(engine.snapshotActivatedAt)) ? engine.snapshotActivatedAt : null,
    collectionAgeMinutes: ageMinutes,
    withinFreshnessSlo: ageMinutes === null ? null : asOf - observedCollection <= 45 * MINUTE_MS,
    nominalRefreshDueAt: new Date(due).toISOString(),
    scheduledRuns,
  };
}
