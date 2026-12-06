// V3.58 behavior contracts for long-range daily data and calendar-year annualization.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist`);
  const bodyMarker = source.indexOf(') {', start);
  assert.notEqual(bodyMarker, -1, `${name} body must exist`);
  const openBrace = bodyMarker + 2;
  let depth = 0;
  for (let index = openBrace; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Could not extract ${name}`);
}

const context = { Date, Math, encodeURIComponent };
vm.createContext(context);
vm.runInContext(`
  ${extractFunction('buildYahooChartRequest')}
  ${extractFunction('getHistoricalCadence')}
  ${extractFunction('hasDailyHistoricalCadence')}
  ${extractFunction('calculateElapsedYears')}
  this.buildYahooChartRequest = buildYahooChartRequest;
  this.getHistoricalCadence = getHistoricalCadence;
  this.hasDailyHistoricalCadence = hasDailyHistoricalCadence;
  this.calculateElapsedYears = calculateElapsedYears;
`, context);

const now = Date.parse('2026-08-09T00:00:00Z');
const tenYear = context.buildYahooChartRequest('QQQ', '10y', now);
assert.match(tenYear.targetUrl, /range=10y&interval=1d/);

for (const period of ['15y', '20y', 'max']) {
  const request = context.buildYahooChartRequest('QQQ', period, now);
  assert.match(request.targetUrl, /period1=\d+&period2=\d+&interval=1d/);
  assert.doesNotMatch(request.targetUrl, /range=max/);
  assert.match(request.proxyUrl, /period1=\d+&period2=\d+/);
}
assert.match(context.buildYahooChartRequest('QQQ', '15y', now).targetUrl, /period1=1312848000/);
assert.match(context.buildYahooChartRequest('QQQ', 'max', now).targetUrl, /period1=0/);

function spacedDates(start, count, stepDays) {
  const startMs = Date.parse(start);
  return Array.from({ length: count }, (_, index) =>
    new Date(startMs + index * stepDays * 86400000).toISOString().slice(0, 10));
}

const monthlyDates = spacedDates('2011-01-01', 180, 30);
const businessDayLikeDates = spacedDates('2011-01-01', 2500, 1.46);
assert.equal(context.hasDailyHistoricalCadence(monthlyDates), false);
assert.equal(context.hasDailyHistoricalCadence(spacedDates('2026-01-01', 5, 30)), false);
assert.equal(context.hasDailyHistoricalCadence(businessDayLikeDates), true);
assert.ok(context.getHistoricalCadence(monthlyDates).rowsPerYear < 20);
assert.ok(context.getHistoricalCadence(businessDayLikeDates).rowsPerYear > 200);

const elapsed = context.calculateElapsedYears('2014-12-01', '2026-06-01', 50);
assert.ok(elapsed > 11.4 && elapsed < 11.6, `calendar span should be about 11.5 years, got ${elapsed}`);
assert.equal(context.calculateElapsedYears(null, null, 252), 1);

async function checkGitHubPagesLookup() {
  const calls = [];
  const chart = {
    timestamp: [Date.parse('2026-12-02') / 1000, Date.parse('2026-12-03') / 1000],
    indicators: { quote: [{ close: [100, 101] }] }
  };
  const browser = vm.createContext({
    window: { addEventListener() {} },
    document: { getElementById: () => null },
    location: { protocol: 'https:', hostname: 'kslee017640.github.io' },
    fetch: async url => {
      calls.push(url);
      if (url.startsWith('https://proxy.cors.dev/')) {
        return { ok: true, json: async () => ({ chart: { result: [chart] } }) };
      }
      return { ok: false, status: url.startsWith('/api/') ? 404 : 403 };
    },
    localStorage: { setItem() {}, getItem: () => null },
    console: { warn() {} },
    AbortController,
    setTimeout,
    clearTimeout
  });
  vm.runInContext(source, browser);
  const clean = browser.buildHistoricalResult('QQQ', [
    { date: '2026-12-04', price: 0 },
    { date: '2026-12-03', price: 99 },
    { date: '2026-12-03', price: 101 },
    { date: '2026-12-02', price: 100 },
    { date: 'invalid', price: 200 }
  ], null, 'QQQ');
  assert.equal(JSON.stringify(clean.prices), '[100,101]');
  let result;
  try {
    result = await browser.fetchTickerHistoricalData('QQQ', '15y');
  } catch (error) {
    assert.fail(`GitHub Pages must reach the working Yahoo route: ${error.message}`);
  }
  assert.equal(calls.length, 1);
  assert.match(calls[0], /^https:\/\/proxy\.cors\.dev\/https:\/\/query1\.finance\.yahoo\.com\/v8\/finance\/chart\/QQQ\?period1=\d+&period2=\d+&interval=1d/);
  assert.equal(result.prices[1], 101);
}

checkGitHubPagesLookup().then(() => {
  console.log('long-range historical data and GitHub Pages lookup checks passed');
}).catch(error => {
  console.error(error);
  process.exitCode = 1;
});
