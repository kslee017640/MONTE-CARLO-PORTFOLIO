// V3.55 behavior contracts for KRW formatting, portfolio B and A/B comparison data.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');

function extractFunction(name) {
  const start = source.indexOf(`function ${name}(`);
  assert.notEqual(start, -1, `${name} must exist`);
  const openBrace = source.indexOf('{', start);
  let depth = 0;
  for (let index = openBrace; index < source.length; index += 1) {
    if (source[index] === '{') depth += 1;
    if (source[index] === '}') depth -= 1;
    if (depth === 0) return source.slice(start, index + 1);
  }
  throw new Error(`Could not extract ${name}`);
}

function extractArray(name) {
  const marker = `const ${name} = [`;
  const start = source.indexOf(marker);
  assert.notEqual(start, -1, `${name} must exist`);
  const openBracket = source.indexOf('[', start);
  let depth = 0;
  for (let index = openBracket; index < source.length; index += 1) {
    if (source[index] === '[') depth += 1;
    if (source[index] === ']') depth -= 1;
    if (depth === 0) return source.slice(openBracket, index + 1);
  }
  throw new Error(`Could not extract ${name}`);
}

const context = {};
vm.createContext(context);
vm.runInContext(`
  this.DEFAULT_PORTFOLIO = ${extractArray('DEFAULT_PORTFOLIO')};
  this.DEFAULT_PORTFOLIO_B = ${extractArray('DEFAULT_PORTFOLIO_B')};
  ${extractFunction('formatKrwShort')}
  ${extractFunction('getDefaultPortfolio')}
  ${extractFunction('buildAbComparisonModel')}
  this.formatKrwShort = formatKrwShort;
  this.getDefaultPortfolio = getDefaultPortfolio;
  this.buildAbComparisonModel = buildAbComparisonModel;
`, context);

assert.equal(context.formatKrwShort(1234000000), '₩12.3억');
assert.equal(context.formatKrwShort(60000000), '₩0.6억');
assert.equal(context.formatKrwShort(0), '₩0.0억');
assert.equal(context.formatKrwShort(-60000000), '-₩0.6억');
assert.equal(context.formatKrwShort(Number.NaN), '₩0.0억');

const presetB = JSON.parse(JSON.stringify(context.getDefaultPortfolio('B')));
assert.deepEqual(
  presetB.map(({ ticker, allocation, expenseRatio }) => ({ ticker, allocation, expenseRatio })),
  [
    { ticker: 'TQQQ', allocation: 50, expenseRatio: 0.82 },
    { ticker: 'SOXL', allocation: 30, expenseRatio: 0.75 },
    { ticker: 'BTC-USD', allocation: 10, expenseRatio: 0 },
    { ticker: 'SCHD', allocation: 10, expenseRatio: 0.06 }
  ]
);
assert.equal(presetB.reduce((sum, asset) => sum + asset.allocation, 0), 100);
assert.equal(context.getDefaultPortfolio('A').length, context.DEFAULT_PORTFOLIO.length);

const results = {
  portfolios: {
    A: {
      percentileTrajectoriesNominal: { 10: [100, 120], 50: [100, 200], 90: [100, 320] },
      percentileTrajectoriesReal: { 10: [100, 110], 50: [100, 180], 90: [100, 280] },
      summaryPercentiles: { maxDrawdownNominal: { 50: -0.42 } }
    },
    B: {
      percentileTrajectoriesNominal: { 10: [100, 100], 50: [100, 160], 90: [100, 260] },
      percentileTrajectoriesReal: { 10: [100, 90], 50: [100, 150], 90: [100, 230] },
      summaryPercentiles: { maxDrawdownNominal: { 50: -0.55 } }
    }
  }
};

const nominal = context.buildAbComparisonModel(results, false);
assert.deepEqual(JSON.parse(JSON.stringify(nominal.A.median)), [100, 200]);
assert.deepEqual(JSON.parse(JSON.stringify(nominal.B.upper)), [100, 260]);
assert.equal(nominal.summary.finalMedianDelta, 40);
assert.equal(nominal.summary.finalMedianRelativePct, 25);
assert.equal(nominal.summary.finalP10Delta, 20);
assert.equal(nominal.summary.finalP10RelativePct, 20);
assert.ok(Math.abs(nominal.summary.medianMddDeltaPoints - 13) < 1e-10);

const real = context.buildAbComparisonModel(results, true);
assert.deepEqual(JSON.parse(JSON.stringify(real.A.median)), [100, 180]);
assert.equal(real.summary.finalMedianDelta, 30);
assert.equal(real.summary.finalP10Delta, 20);
assert.equal(context.buildAbComparisonModel({ portfolios: { A: results.portfolios.A } }, false), null);

console.log('A/B comparison behavior checks passed');
