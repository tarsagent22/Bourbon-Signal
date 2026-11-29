import assert from 'node:assert/strict';
import test from 'node:test';

import {
  DEFAULT_SOURCE_SLO_TARGET,
  SEVEN_DAY_WINDOW_MS,
  appendSourceSloObservations,
  buildSevenDaySourceSloReport,
  mergeSourceSloHistories,
} from '../src/sources/slo-report.mjs';

const NOW = '2026-07-15T12:00:00.000Z';

test('seven-day SLO target is strictly greater than 98 percent', () => {
  assert.equal(DEFAULT_SOURCE_SLO_TARGET, 0.98);
  const start = Date.parse(NOW) - SEVEN_DAY_WINDOW_MS;
  const observations = Array.from({ length: 100 }, (_, index) => ({
    id: `run-${index}`,
    sourceId: 'fixture-source',
    observedAt: new Date(start + index * (SEVEN_DAY_WINDOW_MS / 100)).toISOString(),
    outcome: index < 99 ? 'success' : 'transient_error',
  }));
  const report = buildSevenDaySourceSloReport({
    firstObservedAt: new Date(start).toISOString(),
    observations,
  }, { now: NOW });

  assert.equal(report.target.operator, '>');
  assert.equal(report.availabilityRatio, 0.99);
  assert.equal(report.coveredDayCount, 7);
  assert.equal(report.status, 'met');
  assert.equal(report.metTarget, true);
});

test('partial history is reported as insufficient instead of fabricating seven days', () => {
  const history = appendSourceSloObservations(null, [{
    sourceId: 'new-source',
    status: 'success',
    attemptCount: 1,
    startedAt: '2026-07-15T11:59:00.000Z',
    finishedAt: NOW,
  }], { now: NOW });
  const report = buildSevenDaySourceSloReport(history, { now: NOW });

  assert.equal(report.observedSampleCount, 1);
  assert.equal(report.historyComplete, false);
  assert.equal(report.status, 'insufficient_history');
  assert.equal(report.metTarget, null);
  assert.ok(report.observedHistoryMs < SEVEN_DAY_WINDOW_MS);
});

test('not-due and quarantined diagnostics do not count as fabricated success', () => {
  const history = appendSourceSloObservations(null, [
    { sourceId: 'scheduled', status: 'not_due', attemptCount: 0, finishedAt: NOW },
    { sourceId: 'quarantined', status: 'quarantined', attemptCount: 1, finishedAt: NOW },
    { sourceId: 'failed', status: 'timeout', attemptCount: 2, finishedAt: NOW },
  ], { now: NOW });
  const report = buildSevenDaySourceSloReport(history, { now: NOW });

  assert.equal(report.observedSampleCount, 1);
  assert.equal(report.successfulSampleCount, 0);
  assert.equal(report.availabilityRatio, 0);
  assert.equal(report.excludedSampleCount, 2);
});

test('Ohio precision stale fallback remains an eligible SLO failure', () => {
  const history = appendSourceSloObservations(null, [{
    sourceId: 'precision:oh',
    sourceMetadata: { stateId: 'OH' },
    status: 'stale_fallback',
    stale: true,
    alertable: false,
    attemptCount: 1,
    startedAt: '2026-07-15T11:59:00.000Z',
    finishedAt: NOW,
  }], { now: NOW });
  const report = buildSevenDaySourceSloReport(history, { now: NOW });

  assert.equal(report.observedSampleCount, 1);
  assert.equal(report.successfulSampleCount, 0);
  assert.equal(report.availabilityRatio, 0);
  assert.equal(report.excludedSampleCount, 0);
  assert.deepEqual(report.sources.find((source) => source.sourceId === 'precision:oh'), {
    sourceId: 'precision:oh',
    observedSampleCount: 1,
    successfulSampleCount: 0,
    availabilityRatio: 0,
    stateId: 'OH',
  });
});

test('failed quarantined probes stay outside the SLO denominator', () => {
  const history = appendSourceSloObservations(null, [
    {
      sourceId: 'quarantined-timeout',
      status: 'quarantined',
      quarantined: true,
      ok: false,
      error: { kind: 'timeout' },
      attemptCount: 2,
      finishedAt: NOW,
    },
    { sourceId: 'healthy', status: 'success', attemptCount: 1, finishedAt: NOW },
  ], { now: NOW });
  const report = buildSevenDaySourceSloReport(history, { now: NOW });

  assert.equal(report.observedSampleCount, 1);
  assert.equal(report.successfulSampleCount, 1);
  assert.equal(report.availabilityRatio, 1);
  assert.equal(report.excludedSampleCount, 1);
  assert.deepEqual(report.sources.find((source) => source.sourceId === 'quarantined-timeout'), {
    sourceId: 'quarantined-timeout',
    observedSampleCount: 0,
    successfulSampleCount: 0,
    availabilityRatio: null,
  });
});

test('persistent SLO history records each real retry attempt and exposes state evidence', () => {
  const history = appendSourceSloObservations(null, [{
    sourceId: 'zz:configured:fixture',
    sourceMetadata: { stateId: 'ZZ' },
    status: 'success',
    attemptCount: 2,
    startedAt: '2026-07-15T11:59:00.000Z',
    finishedAt: NOW,
    attempts: [
      {
        attempt: 1,
        startedAt: '2026-07-15T11:59:00.000Z',
        finishedAt: '2026-07-15T11:59:30.000Z',
        outcome: 'timeout',
        error: { kind: 'timeout' },
      },
      {
        attempt: 2,
        startedAt: '2026-07-15T11:59:30.000Z',
        finishedAt: NOW,
        outcome: 'success',
        error: null,
      },
    ],
  }], { now: NOW });
  const report = buildSevenDaySourceSloReport(history, { now: NOW });

  assert.equal(history.observations.length, 2);
  assert.deepEqual(history.observations.map((observation) => observation.outcome), ['timeout', 'success']);
  assert.deepEqual(history.observations.map((observation) => observation.runtimeMs), [30_000, 30_000]);
  assert.equal(history.observations[0].errorKind, 'timeout');
  assert.equal('errorKind' in history.observations[1], false);
  assert.equal(report.observedSampleCount, 2);
  assert.equal(report.successfulSampleCount, 1);
  assert.deepEqual(report.states, [{
    stateId: 'ZZ',
    observedSampleCount: 2,
    successfulSampleCount: 1,
    availabilityRatio: 0.5,
  }]);
});

test('dedicated artifacts restore failed-run attempts without duplicates or new source clocks', () => {
  const failedAt = '2026-07-14T12:00:00.000Z';
  const archived = appendSourceSloObservations(null, [
    { sourceId: 'first', status: 'failed', attemptCount: 1, finishedAt: failedAt },
  ], { now: failedAt });
  const local = appendSourceSloObservations(archived, [
    { sourceId: 'second', status: 'success', attemptCount: 1, finishedAt: NOW },
  ], { now: NOW });
  const merged = mergeSourceSloHistories([archived, local, archived], { now: NOW });
  assert.equal(merged.firstObservedAt, failedAt);
  assert.deepEqual(merged.observations, local.observations);
  const report = buildSevenDaySourceSloReport(merged, { now: NOW });
  assert.equal(report.observedSampleCount, 2);
  assert.equal(report.successfulSampleCount, 1);
  assert.equal(report.status, 'insufficient_history');
});
