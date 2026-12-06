// V3.51 regression checks for the step-one allocation validation flow.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const appSource = fs.readFileSync(path.join(__dirname, '..', 'app.js'), 'utf8');
assert.match(appSource, /historicalPeriod\?\.addEventListener\('change', resetCalibrationState\)/);

function extractFunction(source, name) {
  const declaration = source.indexOf(`function ${name}(`);
  const start = source.slice(declaration - 6, declaration) === 'async ' ? declaration - 6 : declaration;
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

async function runCalibration(portfolios) {
  const alerts = [];
  const context = {
    console,
    alert(message) { alerts.push(message); },
    state: { assetUniverse: [], historicalPrices: {}, historicalCoverage: {}, manualModeActive: false },
    elements: {
      historicalPeriod: { value: '10y' },
      progressBarFill: { style: {} },
      statusDot: { className: '' },
      statusText: { innerText: '' },
      loadingSubtext: { innerText: '' },
      btnCalibrate: { disabled: false },
      btnRunSimulation: { disabled: true }
    },
    getAssetUniverse: () => portfolios[0].assets,
    getCalibrationPortfolio: () => portfolios[0].assets,
    getActivePortfolios: () => portfolios,
    isAllocationTotalValid: total => Number.isFinite(total) && Math.abs(total - 100) < 0.01,
    showLoading() {},
    invalidateSimulationResults() {},
    async fetchTickerHistoricalData(ticker) {
      return {
        ticker,
        shortName: ticker,
        dates: ['2025-01-01', '2025-01-02'],
        prices: [100, 101],
        ohlc: [],
        coverage: {}
      };
    },
    createSyntheticLeveragedResult: () => null,
    alignDatesAndPrices() {},
    calculateStatistics() {},
    renderParametersTable() {},
    renderCorrelationHeatmap() {},
    calibrateModelToHistoricalPeriod() {},
    renderTickers() {},
    updateAllocationPieChart() {},
    toggleManualEditor() {}
  };
  vm.createContext(context);
  vm.runInContext(`${extractFunction(appSource, 'calibrateParameters')}; this.run = calibrateParameters;`, context);
  await context.run();
  return { alerts, elements: context.elements };
}

(async () => {
  const manualAlert = [];
  const manualContext = vm.createContext({
    DEFAULT_PORTFOLIO: [],
    getActivePortfolios: () => [
      { assets: [{ ticker: 'QQQ', allocation: 100 }, { ticker: 'UNKNOWN', allocation: 0 }] },
      { assets: [{ ticker: 'SCHD', allocation: 100 }, { ticker: 'QQQ', allocation: 0 }] }
    ],
    elements: {
      manualInputsContainer: { querySelectorAll(selector) { return [{ value: selector.includes('cagr') ? '-100' : '20' }]; } },
      riskFreeRate: { value: '3' }
    },
    state: { calibratedParams: { QQQ: { cagr: 0.1 } } },
    alert(message) { manualAlert.push(message); }
  });
  vm.runInContext(`${extractFunction(appSource, 'getAssetUniverse')}; ${extractFunction(appSource, 'applyManualParams')};`, manualContext);
  assert.equal(manualContext.getAssetUniverse().map(asset => asset.ticker).join(','), 'QQQ,SCHD');
  manualContext.applyManualParams();
  assert.match(manualAlert[0], /수동 CAGR/);
  assert.equal(manualContext.state.calibratedParams.QQQ.cagr, 0.1);

  const invalid = await runCalibration([
    { id: 'A', assets: [{ ticker: 'QQQ', name: 'QQQ', allocation: 80 }] }
  ]);
  assert.match(invalid.alerts[0], /현재: 80%/, 'invalid allocation alert must show its actual total');
  assert.equal(invalid.elements.btnRunSimulation.disabled, true, 'step two must stay disabled for invalid totals');

  const valid = await runCalibration([
    { id: 'A', assets: [{ ticker: 'QQQ', name: 'QQQ', allocation: 100 }] }
  ]);
  assert.equal(valid.elements.btnRunSimulation.disabled, false, 'step two must be enabled after valid calibration');
  assert.match(valid.elements.statusText.innerText, /2단계/, 'success status must guide the user to step two');

  console.log('app calibration regression checks passed');
})().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
