// V3.57 behavior contracts for official USD/KRW response validation and caching.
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

const context = { EXCHANGE_RATE_CACHE_TTL_MS: 24 * 60 * 60 * 1000 };
vm.createContext(context);
vm.runInContext(`
  ${extractFunction('normalizeLatestExchangeRate')}
  ${extractFunction('isFreshExchangeRateCache')}
  this.normalizeLatestExchangeRate = normalizeLatestExchangeRate;
  this.isFreshExchangeRateCache = isFreshExchangeRateCache;
`, context);

assert.deepEqual(
  JSON.parse(JSON.stringify(context.normalizeLatestExchangeRate({
    date: '2026-08-07',
    rates: { KRW: 1415.95 }
  }))),
  { rate: 1416, date: '2026-08-07' }
);

for (const payload of [
  null,
  {},
  { date: '2026-08-07', rates: {} },
  { date: '2026-08-07', rates: { KRW: '1415.95' } },
  { date: '2026-08-07', rates: { KRW: 499 } },
  { date: '2026-08-07', rates: { KRW: 5001 } },
  { date: 'August 7', rates: { KRW: 1415.95 } }
]) {
  assert.throws(() => context.normalizeLatestExchangeRate(payload));
}

const now = Date.parse('2026-08-09T12:00:00Z');
const validCache = { rate: 1416, date: '2026-08-07', fetchedAt: now - 1000 };
assert.equal(context.isFreshExchangeRateCache(validCache, now), true);
assert.equal(context.isFreshExchangeRateCache({ ...validCache, fetchedAt: now - (24 * 60 * 60 * 1000) + 1 }, now), true);
assert.equal(context.isFreshExchangeRateCache({ ...validCache, fetchedAt: now - (24 * 60 * 60 * 1000) }, now), false);
assert.equal(context.isFreshExchangeRateCache({ ...validCache, rate: 5001 }, now), false);
assert.equal(context.isFreshExchangeRateCache({ ...validCache, fetchedAt: now + 1 }, now), false);

const applyContext = {
  state: { usdKrwRateManuallyEdited: true },
  elements: { usdKrwRate: { value: '1500' } },
  invalidations: 0,
  status: null
};
vm.createContext(applyContext);
vm.runInContext(`
  function setExchangeRateStatus(message, status) { this.status = { message, status }; }
  function invalidateSimulationResults() { this.invalidations += 1; }
  ${extractFunction('applyOfficialExchangeRate')}
  this.applyOfficialExchangeRate = applyOfficialExchangeRate;
`, applyContext);

assert.equal(
  applyContext.applyOfficialExchangeRate({ rate: 1416, date: '2026-08-07' }, { requestValue: '1500' }),
  false,
  'automatic refresh must not overwrite a manual value'
);
assert.equal(applyContext.elements.usdKrwRate.value, '1500');
assert.equal(applyContext.invalidations, 0);

assert.equal(
  applyContext.applyOfficialExchangeRate({ rate: 1416, date: '2026-08-07' }, { force: true, requestValue: '1500' }),
  true,
  'explicit refresh must apply the official value'
);
assert.equal(applyContext.elements.usdKrwRate.value, '1416');
assert.equal(applyContext.state.usdKrwRateManuallyEdited, false);
assert.equal(applyContext.invalidations, 1);
assert.match(applyContext.status.message, /2026-08-07.*1,416원/);

console.log('official exchange-rate behavior checks passed');
