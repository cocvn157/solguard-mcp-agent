import type { IncomingMessage, ServerResponse } from 'node:http';

const ALLOWED_GT_PREFIX = 'https://api.geckoterminal.com/api/v2/';
const ALLOWED_CG_PREFIX = 'https://api.coingecko.com/api/v3/';

/**
 * Optional Vercel serverless proxy for CoinGecko / GeckoTerminal requests.
 * Reads COINGECKO_API_KEY from process.env on the server side when configured.
 */
export default async function handler(
  req: IncomingMessage & { query?: Record<string, string | string[] | undefined> },
  res: ServerResponse,
): Promise<void> {
  const urlObj = new URL(req.url || '/', 'http://localhost');
  const rawTarget = urlObj.searchParams.get('target') ?? '';

  if (!rawTarget.startsWith(ALLOWED_GT_PREFIX) && !rawTarget.startsWith(ALLOWED_CG_PREFIX)) {
    res.statusCode = 400;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: 'Invalid target URL prefix' }));
    return;
  }

  const headers: Record<string, string> = {
    Accept: 'application/json',
  };

  const apiKey = process.env.COINGECKO_API_KEY?.trim();
  if (apiKey && rawTarget.startsWith(ALLOWED_CG_PREFIX)) {
    headers['x-cg-demo-api-key'] = apiKey;
  }

  try {
    const upstream = await fetch(rawTarget, { headers });
    const body = await upstream.text();
    res.statusCode = upstream.status;
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=120');
    res.end(body);
  } catch (err) {
    res.statusCode = 502;
    res.setHeader('Content-Type', 'application/json');
    res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Upstream fetch failed' }));
  }
}
