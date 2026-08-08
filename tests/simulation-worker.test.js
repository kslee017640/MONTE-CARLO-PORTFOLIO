// V3.50 regression checks for deterministic paths and advanced portfolio scenarios.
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
assert.equal(
  JSON.stringify(first.summaryPercentiles),
  JSON.stringify(second.summaryPercentiles),
  'same seed must reproduce results'
);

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

const identicalComparison = runSimulation({
  portfolios: [
    { id: 'A', allocations: [1], assetExpenseRates: [0] },
    { id: 'B', allocations: [1], assetExpenseRates: [0] }
  ]
});
assert.ok(identicalComparison.portfolios, 'A/B results must be returned');
assert.equal(
  JSON.stringify(identicalComparison.portfolios.A.summaryPercentiles),
  JSON.stringify(identicalComparison.portfolios.B.summaryPercentiles),
  'identical A/B portfolios must match on shared paths'
);
assert.equal(
  JSON.stringify(identicalComparison.portfolios.A.percentileTrajectoriesNominal),
  JSON.stringify(identicalComparison.portfolios.B.percentileTrajectoriesNominal),
  'identical A/B trajectories must match on shared paths'
);

const feeComparison = runSimulation({
  portfolios: [
    { id: 'A', allocations: [1], assetExpenseRates: [0] },
    { id: 'B', allocations: [1], assetExpenseRates: [0.02] }
  ]
});
assert.ok(
  feeComparison.portfolios.B.summaryPercentiles.finalBalanceNominal[50] <
    feeComparison.portfolios.A.summaryPercentiles.finalBalanceNominal[50],
  'higher B expenses must reduce B on the same market paths'
);

const noGainTax = runSimulation({
  years: 1,
  means: [0],
  volatilities: [0],
  inflationRate: 0,
  taxSettings: { enabled: true, rate: 0.22 }
});
assert.equal(noGainTax.summaryPercentiles.taxPaid[50], 0, 'principal must not be taxed');
assert.equal(
  noGainTax.summaryPercentiles.finalBalanceAfterTax[50],
  noGainTax.summaryPercentiles.finalBalanceNominal[50],
  'no-gain balance must be unchanged after tax'
);

const lossTax = runSimulation({
  years: 1,
  means: [Math.log(0.8) / 12],
  volatilities: [0],
  inflationRate: 0,
  taxSettings: { enabled: true, rate: 0.22 }
});
assert.equal(lossTax.summaryPercentiles.taxPaid[50], 0, 'loss paths must not be taxed');

const gainTax = runSimulation({
  years: 1,
  means: [Math.log(1.2) / 12],
  volatilities: [0],
  inflationRate: 0,
  taxSettings: { enabled: true, rate: 0.22 }
});
assert.ok(gainTax.summaryPercentiles.taxPaid[50] > 0, 'positive gains must produce tax');
assert.ok(
  gainTax.summaryPercentiles.finalBalanceAfterTax[50] < gainTax.summaryPercentiles.finalBalanceNominal[50],
  'after-tax final value must be lower when gains exist'
);

const krwContribution = runSimulation({
  years: 1,
  means: [0],
  volatilities: [0],
  inflationRate: 0,
  cashflowType: 'contribute',
  cashflowAmount: 1000000,
  cashflowCurrency: 'KRW',
  cashflowFreq: 'annually',
  usdKrwRate: 1000
});
assert.equal(krwContribution.summaryPercentiles.totalInvested[50], 11000, 'KRW contribution must use fixed FX');
assert.equal(krwContribution.percentileTrajectoriesNominal[50][0], 10000, 'year zero must remain initial capital');

const retirementSuccess = runSimulation({
  years: 1,
  means: [0],
  volatilities: [0],
  inflationRate: 0,
  usdKrwRate: 1000,
  retirementSettings: { enabled: true, startYear: 0, annualWithdrawalKrw: 6000000, inflationAdjusted: false }
});
assert.equal(retirementSuccess.retirementSuccessRate, 100, 'funded retirement paths must succeed');

const retirementFailure = runSimulation({
  years: 1,
  means: [0],
  volatilities: [0],
  inflationRate: 0,
  usdKrwRate: 1000,
  retirementSettings: { enabled: true, startYear: 0, annualWithdrawalKrw: 24000000, inflationAdjusted: false }
});
assert.equal(retirementFailure.retirementSuccessRate, 0, 'depleted retirement paths must fail');

const goalReached = runSimulation({
  years: 1,
  means: [Math.log(1.2) / 12],
  volatilities: [0],
  inflationRate: 0,
  usdKrwRate: 1000,
  goalAmountKrw: 11000000
});
assert.equal(goalReached.goalProbabilities.terminalNominal, 100, 'terminal nominal goal must be counted');
assert.equal(goalReached.goalProbabilities.everReal, 100, 'ever-hit real goal must be counted');

const calmMarket = runSimulation({
  years: 3,
  means: [0],
  volatilities: [0],
  inflationRate: 0,
  stressSettings: { mode: 'none' }
});
for (const preset of ['dotcom', 'gfc', 'covid']) {
  const stressed = runSimulation({
    years: 3,
    means: [0],
    volatilities: [0],
    inflationRate: 0,
    stressSettings: { mode: 'historical', preset, startYear: 1, sensitivities: [1] },
    crashSettings: { enabled: true, intervalYears: 1, dropPct: 0.9, impacts: [1] }
  });
  assert.equal(stressed.stressSettings.mode, 'historical', 'historical mode must take precedence over recurring crash');
  assert.ok(
    stressed.summaryPercentiles.finalBalanceNominal[50] < calmMarket.summaryPercentiles.finalBalanceNominal[50],
    `${preset} stress must reduce a flat-path final balance`
  );
  const repeated = runSimulation({
    years: 3,
    means: [0],
    volatilities: [0],
    inflationRate: 0,
    stressSettings: { mode: 'historical', preset, startYear: 1, sensitivities: [1] }
  });
  assert.equal(
    JSON.stringify(stressed.portfolios.A.summaryPercentiles),
    JSON.stringify(repeated.portfolios.A.summaryPercentiles),
    `${preset} stress must be deterministic`
  );
}

console.log('simulation-worker regression checks passed');
