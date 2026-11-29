import assert from "node:assert/strict";
import test from "node:test";
import { buildEngineRefreshEvidence } from "../src/lib/engine-refresh-evidence.ts";

const asOf = Date.parse("2026-11-29T02:41:00Z");
const health = {
  checkedAt: "2026-11-29T02:40:59Z",
  engine: {
    generatedAt: "2026-11-29T01:58:00Z",
    snapshotId: "immutable-fixture",
    snapshotActivatedAt: "2026-11-29T02:03:40Z",
    dataSource: "remote-snapshot",
  },
};
const run = { id: 1234, event: "schedule", head_branch: "main",
  created_at: "2026-11-29T02:39:00Z", run_started_at: "2026-11-29T02:40:00Z",
  status: "in_progress" };

test("the evidence records independent five-minute buckets and scheduled work by nominal UTC slot", () => {
  const evidence = buildEngineRefreshEvidence(asOf, health, { workflow_runs: [
    run, { ...run, id: 5678, event: "workflow_dispatch" },
    { ...run, id: 1000, created_at: "2026-11-29T02:08:00Z" },
  ] });
  assert.equal(evidence.sampleBucket, "2026-11-29T02:40:00.000Z");
  assert.equal(evidence.nominalRefreshDueAt, "2026-11-29T02:37:00.000Z");
  assert.equal(evidence.collectionAgeMinutes, 43);
  assert.equal(evidence.withinFreshnessSlo, true);
  assert.deepEqual(evidence.scheduledRuns?.map((row) => row.id), [1234]);
});

test("unavailable or implausible public evidence stays unknown", () => {
  const evidence = buildEngineRefreshEvidence(asOf, { ...health, checkedAt: "2026-11-29T02:37:00Z" }, null);
  assert.equal(evidence.snapshotId, null);
  assert.equal(evidence.withinFreshnessSlo, null);
  assert.equal(evidence.scheduledRuns, null);
  const stale = buildEngineRefreshEvidence(asOf, { ...health, engine: { ...health.engine, generatedAt: "2026-11-29T01:54:00Z" } }, { workflow_runs: [] });
  assert.equal(stale.withinFreshnessSlo, false);
  assert.deepEqual(stale.scheduledRuns, []);
});
