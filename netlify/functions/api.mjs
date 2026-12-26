import { getStore } from '@netlify/blobs';
import { createNetlifyMonitor, env } from './_shared/monitor.mjs';
import { createGeminiAnalyzer } from '../../src/gemini-advisor.js';

const json = (data, status = 200) => Response.json(data, {
  status,
  headers: { 'cache-control': 'no-store' }
});

async function getLoanSnapshot(monitor) {
  const store = getStore({ name: 'aave-index', consistency: 'strong' });
  const cached = await store.get('loans-snapshot', { type: 'json', consistency: 'strong' });
  if (cached && Date.now() - Number(cached.updatedAt) < 55_000 && Array.isArray(cached.loans)) {
    return { loans: cached.loans, cached: true };
  }
  const loans = await monitor.getLoans();
  await store.setJSON('loans-snapshot', {
    updatedAt: Date.now(),
    loans
  });
  return { loans, cached: false };
}

export default async (request) => {
  const url = new URL(request.url);
  const path = url.pathname;
  try {
    if (path === '/api/gemini/status') {
      const gemini = createGeminiAnalyzer({
        apiKey: env('GEMINI_API_KEY'),
        model: env('GEMINI_MODEL', 'gemini-3.8-flash')
      });
      return json(gemini.getStatus());
    }

    const monitor = createNetlifyMonitor();
    await monitor.initialize();

    if (path === '/api/status' && request.method === 'GET') {
      return json(monitor.getStatus());
    }

    if (path === '/api/loans' && request.method === 'GET') {
      const snapshot = await getLoanSnapshot(monitor);
      return json({ loans: snapshot.loans, cached: snapshot.cached, status: monitor.getStatus() });
    }

    if (path === '/api/gemini/analyze' && request.method === 'POST') {
      const gemini = createGeminiAnalyzer({
        apiKey: env('GEMINI_API_KEY'),
        model: env('GEMINI_MODEL', 'gemini-3.8-flash')
      });
      if (!gemini.getStatus().configured) {
        return json({ error: 'Gemini API key is not configured on the server.', code: 'GEMINI_NOT_CONFIGURED' }, 503);
      }
      const snapshot = await getLoanSnapshot(monitor);
      const result = await gemini.analyzeLoans(snapshot.loans);
      return json(result);
    }

    return json({ error: 'Not found' }, 404);
  } catch (error) {
    const code = error.code || 'API_ERROR';
    const status = code === 'GEMINI_RATE_LIMITED' ? 429 : code === 'NO_CANDIDATES' ? 404 : 502;
    return json({ error: error.message || 'Request failed', code }, status);
  }
};

export const config = {
  path: ['/api/status', '/api/loans', '/api/gemini/status', '/api/gemini/analyze'],
  method: ['GET', 'POST']
};
