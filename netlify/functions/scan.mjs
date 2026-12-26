import { randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { createNetlifyMonitor, env } from './_shared/monitor.mjs';
import { createLiquidationExecutor } from '../../src/aave-executor.js';

export default async () => {
  const store = getStore({ name: 'aave-index', consistency: 'strong' });
  const lockKey = 'scan-lock';
  const token = randomUUID();
  const nextLock = { token, expiresAt: Date.now() + 55_000 };
  const existing = await store.getWithMetadata(lockKey, { type: 'json', consistency: 'strong' });
  let acquired;
  if (!existing) {
    acquired = await store.setJSON(lockKey, nextLock, { onlyIfNew: true });
  } else if (Number(existing.data?.expiresAt) <= Date.now()) {
    acquired = await store.setJSON(lockKey, nextLock, { onlyIfMatch: existing.etag });
  } else {
    return Response.json({ skipped: true, reason: 'scan-already-running' });
  }
  if (!acquired?.modified) return Response.json({ skipped: true, reason: 'scan-lock-busy' });

  try {
    const monitor = createNetlifyMonitor();
    await monitor.tick();
    const batchSize = Math.max(1, Math.min(40, Number(env('AAVE_LOAN_BATCH_SIZE', '4')) || 4));
    const batchLoans = await monitor.getLoans({ maxAccounts: batchSize });
    const checkedAddresses = monitor.getLastBatchAddresses();
    let execution = { mode: 'disabled', submitted: false };
    if (env('EXECUTION_ENABLED', 'false') === 'true') {
      const cooldown = await store.get('execution-cooldown', { type: 'json', consistency: 'strong' });
      if (cooldown && Date.now() - Number(cooldown.createdAt) < 5 * 60_000) {
        execution = { mode: 'cooldown', submitted: false, lastHash: cooldown.hash || null };
      } else {
        try {
          execution = await createLiquidationExecutor({ getEnv: env }).executeBest(batchLoans);
          if (execution.submitted) {
            await store.setJSON('execution-cooldown', {
              createdAt: Date.now(),
              hash: execution.hash,
              borrower: execution.borrower
            });
          }
        } catch (executionError) {
          execution = { mode: 'error', submitted: false, reason: executionError.message || 'execution-preflight-failed' };
          console.error('Liquidation execution preflight failed:', execution.reason);
        }
      }
    }
    const previous = await store.get('loans-snapshot', { type: 'json', consistency: 'strong' });
    const byBorrower = new Map((Array.isArray(previous?.loans) ? previous.loans : []).map(row => [String(row.borrower).toLowerCase(), row]));
    for (const address of checkedAddresses) byBorrower.delete(String(address).toLowerCase());
    for (const row of batchLoans) byBorrower.set(String(row.borrower).toLowerCase(), row);
    const snapshot = {
      updatedAt: Date.now(),
      lastBatchAt: new Date().toISOString(),
      checkedInLastBatch: checkedAddresses.length,
      candidateCount: monitor.getStatus().candidateCount,
      loans: [...byBorrower.values()].sort((a,b) => Number(a.healthFactor) - Number(b.healthFactor))
    };
    await store.setJSON('loans-snapshot', snapshot);
    const status = monitor.getStatus();
    await store.setJSON('scan-status', {
      ...status,
      updatedAt: new Date().toISOString(),
      worker: 'netlify-scheduled-function',
      loanBatchSize: checkedAddresses.length,
      loanSnapshotCount: snapshot.loans.length,
      execution
    });
    if (status.error) {
      console.error('Scheduled Aave scan failed:', status.error);
      return Response.json({ ok: false, status }, { status: 503 });
    }
    return Response.json({ ok: true, status, loanBatchSize: checkedAddresses.length, loanSnapshotCount: snapshot.loans.length, execution });
  } catch (error) {
    console.error('Scheduled Aave scan failed:', error);
    return Response.json({ ok: false, error: error.message || String(error) }, { status: 503 });
  }
};

export const config = {
  schedule: '* * * * *'
};
