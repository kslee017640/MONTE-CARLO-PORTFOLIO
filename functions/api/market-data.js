// V3.58 Cloudflare Pages Function: allowlisted market-data proxy with explicit daily date ranges.
const RESPONSE_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Cache-Control': 'public, max-age=900',
  'X-Content-Type-Options': 'nosniff'
};

export async function onRequestGet(context) {
  const requestUrl = new URL(context.request.url);
  const provider = requestUrl.searchParams.get('provider');
  const ticker = (requestUrl.searchParams.get('ticker') || '').trim().toUpperCase();
  const range = requestUrl.searchParams.get('range') || '10y';
  const period1 = requestUrl.searchParams.get('period1');
  const period2 = requestUrl.searchParams.get('period2');

  if (!/^[A-Z0-9.^=-]{1,20}$/.test(ticker)) {
    return new Response('Invalid ticker', { status: 400, headers: RESPONSE_HEADERS });
  }
  const hasExplicitDates = period1 !== null || period2 !== null;
  const validExplicitDates = /^\d{1,12}$/.test(period1 || '') && /^\d{1,12}$/.test(period2 || '') && Number(period2) > Number(period1);
  if (hasExplicitDates && !validExplicitDates) {
    return new Response('Invalid date range', { status: 400, headers: RESPONSE_HEADERS });
  }
  if (!hasExplicitDates && !['1y', '3y', '5y', '10y', '15y', '20y', 'max'].includes(range)) {
    return new Response('Invalid range', { status: 400, headers: RESPONSE_HEADERS });
  }

  let upstreamUrl;
  if (provider === 'yahoo') {
    const query = hasExplicitDates
      ? `period1=${period1}&period2=${period2}&interval=1d&events=history&includeAdjustedClose=true`
      : `range=${range}&interval=1d&events=history&includeAdjustedClose=true`;
    upstreamUrl = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ticker)}?${query}`;
  } else if (provider === 'stooq') {
    const symbol = ticker === 'BTC' || ticker === 'BTC-USD'
      ? 'btcusd'
      : `${ticker.toLowerCase().replace('.', '-')}.us`;
    upstreamUrl = `https://stooq.com/q/d/l/?s=${encodeURIComponent(symbol)}&i=d`;
  } else {
    return new Response('Invalid provider', { status: 400, headers: RESPONSE_HEADERS });
  }

  try {
    const upstream = await fetch(upstreamUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 KS-Monte-Carlo/3.58' }
    });
    if (!upstream.ok) {
      return new Response(`Upstream error ${upstream.status}`, { status: 502, headers: RESPONSE_HEADERS });
    }
    const headers = {
      ...RESPONSE_HEADERS,
      'Content-Type': upstream.headers.get('Content-Type') || 'application/octet-stream'
    };
    return new Response(upstream.body, { status: 200, headers });
  } catch (error) {
    return new Response(`Proxy error: ${error.message}`, { status: 502, headers: RESPONSE_HEADERS });
  }
}
