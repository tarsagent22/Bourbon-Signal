import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rename, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { mergeSourceSloHistories, SOURCE_SLO_HISTORY_CONTRACT_VERSION } from '../engine/src/sources/slo-report.mjs';

const shell = promisify(execFile);
const repository = 'tarsagent22/Bourbon-Signal';
const historyFile = path.resolve('engine/out/optimization/source-run-history.json');

async function gh(args) {
  const { stdout } = await shell('gh', args, { timeout: 12_000, maxBuffer: 512 * 1024, windowsHide: true });
  return stdout;
}

async function readHistory(filename) {
  if ((await stat(filename)).size > 64 * 1024 * 1024) throw new Error('Source history exceeds its read budget');
  const history = JSON.parse(await readFile(filename, 'utf8'));
  if (history?.contractVersion !== SOURCE_SLO_HISTORY_CONTRACT_VERSION || !Array.isArray(history.observations)) {
    throw new Error('Unrecognized source history contract');
  }
  return history;
}

async function main() {
  if (process.env.GITHUB_REPOSITORY !== repository || process.env.GITHUB_REF !== 'refs/heads/main'
    || !/^\d+$/.test(process.env.GITHUB_RUN_ID || '')) throw new Error('Source history restore requires a canonical main refresh');
  const runs = JSON.parse(await gh(['api', '/repos/' + repository
    + '/actions/workflows/refresh-feed.yml/runs?branch=main&status=completed&per_page=8'])).workflow_runs;
  let archived;
  for (const run of runs) {
    if (!Number.isSafeInteger(run.id) || !Number.isSafeInteger(run.run_attempt) || String(run.id) === process.env.GITHUB_RUN_ID
      || run.head_branch !== 'main' || run.head_repository?.full_name !== repository) continue;
    const name = 'inventory-source-slo-' + run.id + '-' + run.run_attempt;
    const result = JSON.parse(await gh(['api', '/repos/' + repository + '/actions/runs/' + run.id + '/artifacts?name=' + name]));
    if (!result.artifacts.some(artifact => artifact.name === name && !artifact.expired)) continue;
    const scratch = await mkdtemp(path.join(tmpdir(), 'bourbon-signal-source-slo-'));
    try {
      await gh(['run', 'download', String(run.id), '--repo', repository, '--name', name, '--dir', scratch]);
      archived = await readHistory(path.join(scratch, 'source-run-history.json'));
    } finally {
      await rm(scratch, { recursive: true, force: true });
    }
    if (archived) break;
  }
  if (!archived) {
    console.log('No prior dedicated source history artifact was found. The collector will use any restored cache.');
    return;
  }
  const local = await readHistory(historyFile).catch(() => null);
  const merged = mergeSourceSloHistories([archived, local]);
  const pendingFile = historyFile + '.pending';
  await mkdir(path.dirname(historyFile), { recursive: true });
  await writeFile(pendingFile, JSON.stringify(merged));
  await rename(pendingFile, historyFile);
  console.log('Restored ' + merged.observations.length + ' unique source attempts.');
}

main().catch(() => {
  console.warn('::warning title=Source history restore::Dedicated source history was unavailable. Collection continues with any local history and reports missing observations.');
});
