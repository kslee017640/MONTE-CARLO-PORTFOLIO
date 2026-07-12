// V3.40 regression checks for deterministic paths, per-asset costs, and withdrawal metrics.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const workerSource = fs.readFileSync(path.join(__dirname, '..', 'simulation-worker.js'), 'utf8');

function runSimulation(overrides = {}) {
  let result;
  const context = {
    console,
    Float64Array,
    Math,
    self: {
      postMessage(message) {
        if (message.type === 'results') result = message.results;
      }
    }
  };
  vm.createContext(context);
  vm.runInContext(workerSource, context);
  context.self.onmessage({
    data: {
      model: 'statistical',
      numPaths: 200,
      years: 3,
      initialAmount: 10000,
      allocations: [1],
      means: [Math.log(1.08) / 12],
      volatilities: [0.18 / Math.sqrt(12)],
      choleskyL: [Float64Array.from([1])],
      cashflowType: 'none',
      cashflowAmount: 0,
      cashflowFreq: 'monthly',
      inflationAdjusted: false,
      inflationRate: 0.03,
      rebalanceFreq: 'annually',
      riskFreeRate: 0.03,
      outputPercentiles: [5, 50, 95],
      historicalReturnRows: [],
      probabilityBaseAmount: 10000,
      totalInvested: 10000,
      crashSettings: { enabled: false },
      conservativeAdjustments: { returnHaircut: 0, volatilityMultiplier: 1 },
      seed: 12345,
      assetExpenseRates: [0],
      ...overrides
    }
  });
  return result;
}

const first = runSimulation();
const second = runSimulation();
assert.deepEqual(first.summaryPercentiles, second.summaryPercentiles, 'same seed must reproduce results');

const withCosts = runSimulation({ assetExpenseRates: [0.02] });
assert.ok(
  withCosts.summaryPercentiles.finalBalanceNominal[50] < first.summaryPercentiles.finalBalanceNominal[50],
  'annual costs must reduce the median final balance'
);

const flatPath = runSimulation({
  years: 1,
  means: [0],
  volatilities: [0],
  inflationRate: 0,
  riskFreeRate: 0
});
assert.ok(Math.abs(flatPath.summaryPercentiles.swr[50] - 1) < 1e-10, 'flat one-year path SWR must be 100%');
assert.ok(Math.abs(flatPath.summaryPercentiles.pwr[50]) < 1e-10, 'flat path PWR must be 0%');

console.log('simulation-worker regression checks passed');
