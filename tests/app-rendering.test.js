// V3.52 regression checks for defensive result rendering.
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

let removedPanels = 0;
const context = {
  document: {
    querySelectorAll(selector) {
      assert.equal(selector, 'body > .context-help-panel[id^="metricHelp-summary-"]');
      return [{ remove() { removedPanels += 1; } }, { remove() { removedPanels += 1; } }];
    }
  }
};
vm.createContext(context);
vm.runInContext(`${extractFunction('formatFinite')}; ${extractFunction('validateSimulationResults')}; ${extractFunction('removeDetachedMetricHelpPanels')}; this.formatFinite = formatFinite; this.validateSimulationResults = validateSimulationResults; this.removeDetachedMetricHelpPanels = removeDetachedMetricHelpPanels;`, context);

const formatter = value => `value:${value}`;
assert.equal(context.formatFinite(12.5, formatter), 'value:12.5');
assert.equal(context.formatFinite(NaN, formatter), '-');
assert.equal(context.formatFinite(Infinity, formatter), '-');
assert.equal(context.formatFinite(undefined, formatter), '-');

assert.doesNotThrow(() => context.validateSimulationResults({
  summaryPercentiles: { finalBalanceNominal: { 50: 100 } },
  percentileTrajectoriesNominal: { 50: [100] },
  percentileTrajectoriesReal: { 50: [100] }
}));
assert.throws(() => context.validateSimulationResults({}), /결과 데이터/);
context.removeDetachedMetricHelpPanels('metricHelp-summary-');
assert.equal(removedPanels, 2, 'detached metric help panels must be removed before rerendering');

console.log('app defensive rendering checks passed');
