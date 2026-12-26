import { randomUUID } from 'node:crypto';
import { getStore } from '@netlify/blobs';
import { createNetlifyMonitor } from './_shared/monitor.mjs';

export default async () => {
  const store = getStore({ name: 'aave-index', consistency: 'strong' });
  const lockKey = 'scan-lock';
  const token = randomUUID();
  const lock = await store.setJSON(lockKey, {
    token,
    expiresAt: Date.now() + 55_000
  }, { onlyIfNew: true });

  if (!lock.modified) {
    const current = await store.get(lockKey, { type: 'json', consistency: 'strong' });
    if (current && Number(current.expiresAt) > Date.now()) {
      return Response.json({ skipped: true, reason: 'scan-already-running' });
    }
    await store.delete(lockKey);
    const retry = await store.setJSON(lockKey, {
      token,
      expiresAt: Date.now() + 55_000
    }, { onlyIfNew: true });
    if (!retry.modified) return Response.json({ skipped: true, reason: 'scan-lock-busy' });
  }

  try {
    const monitor = createNetlifyMonitor();
    await monitor.tick();
    const status = monitor.getStatus();
    await store.setJSON('scan-status', {
      ...status,
      updatedAt: new Date().toISOString(),
      worker: 'netlify-scheduled-function'
    });
    if (status.error) {
      console.error('Scheduled Aave scan failed:', status.error);
      return Response.json({ ok: false, status }, { status: 503 });
    }
    return Response.json({ ok: true, status });
  } finally {
    const current = await store.get(lockKey, { type: 'json', consistency: 'strong' });
    if (current?.token === token) await store.delete(lockKey);
  }
};

export const config = {
  schedule: '* * * * *'
};
