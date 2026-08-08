// V3.52 static contracts for browser DOM bindings and deployment metadata.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');

function matches(source, pattern, group = 1) {
  return [...source.matchAll(pattern)].map(match => match[group]);
}

const htmlIds = matches(html, /\sid=["']([^"']+)["']/g);
const duplicateIds = [...new Set(htmlIds.filter((id, index) => htmlIds.indexOf(id) !== index))];
assert.deepEqual(duplicateIds, [], `duplicate HTML ids: ${duplicateIds.join(', ')}`);
assert.equal((css.match(/\{/g) || []).length, (css.match(/\}/g) || []).length, 'CSS braces must be balanced');

const domReferences = matches(app, /document\.getElementById\('([^']+)'\)/g);
const missingDomIds = [...new Set(domReferences.filter(id => !htmlIds.includes(id)))];
assert.deepEqual(missingDomIds, [], `missing DOM ids: ${missingDomIds.join(', ')}`);

const elementsBlock = app.match(/const elements = \{([\s\S]*?)\n\};/);
assert.ok(elementsBlock, 'elements mapping must exist');
const mappedElements = matches(elementsBlock[1], /^\s*([A-Za-z_$][\w$]*)\s*:/gm);
const usedElements = [...new Set(matches(app, /elements\.([A-Za-z_$][\w$]*)/g))];
const missingMappings = usedElements.filter(name => !mappedElements.includes(name));
assert.deepEqual(missingMappings, [], `elements usages without mappings: ${missingMappings.join(', ')}`);

const legacyHelpTargets = matches(html, /data-help-target=["']([^"']+)["']/g);
const missingHelpTargets = legacyHelpTargets.filter(id => !htmlIds.includes(id));
assert.deepEqual(missingHelpTargets, [], `missing legacy help targets: ${missingHelpTargets.join(', ')}`);

assert.match(html, /<span>V3\.52<\/span>/, 'visible version must be V3.52');
assert.match(html, /styles\.css\?v=3\.52\.2/, 'stylesheet cache key must be V3.52.2');
assert.match(html, /app\.js\?v=3\.52\.4/, 'app cache key must be V3.52.4');
assert.match(app, /version:\s*'V3\.52'/, 'JSON backup version must be V3.52');

for (const id of [
  'btnOpenGlossary', 'helpGlossaryModal', 'btnCloseGlossary', 'helpGlossarySearch',
  'helpGlossaryCategories', 'helpGlossaryList'
]) {
  assert.ok(htmlIds.includes(id), `missing glossary DOM id: ${id}`);
}

const helpMapBlock = app.match(/const CONTROL_HELP_KEYS = Object\.freeze\(\{([\s\S]*?)\}\);/);
assert.ok(helpMapBlock, 'CONTROL_HELP_KEYS mapping must exist');
const mappedHelpControls = matches(helpMapBlock[1], /^\s*([A-Za-z_$][\w$]*)\s*:/gm);
for (const id of [
  'historicalPeriod', 'initialAmount', 'usdKrwRate', 'simulationSeed', 'cashflowType',
  'cashflowAmount', 'cashflowFreq', 'cashflowCurrency', 'inflationAdjusted', 'inflationRate',
  'goalAmountKrw', 'retirementEnabled', 'retirementStartYear', 'retirementWithdrawalKrw',
  'retirementInflationAdjusted', 'taxEnabled', 'taxRate', 'simulationPeriod', 'rebalanceFreq', 'riskFreeRate',
  'percentileIntervals', 'simRunsCount', 'simulationModel', 'stressMode', 'crashTicker',
  'crashIntervalYears', 'historicalCrisisPreset', 'historicalCrisisStartYear',
  'returnHaircut', 'volatilityMultiplier', 'crashDropPct'
]) {
  assert.ok(mappedHelpControls.includes(id), `missing control help mapping: ${id}`);
}

assert.match(html, /help-content\.js\?v=3\.52\.1/, 'help registry must load before app.js');

const metricsMapBlock = app.match(/const metricsMap = \[([\s\S]*?)\n\s*\];/);
assert.ok(metricsMapBlock, 'metricsMap must exist');
const metricDefinitions = matches(metricsMapBlock[1], /\{([^{}]+)\}/g);
assert.ok(metricDefinitions.length >= 15, 'all result metrics must be declared');
for (const definition of metricDefinitions) {
  assert.match(definition, /helpKey\s*:/, `result metric missing helpKey: ${definition.trim()}`);
}

console.log(`app contract checks passed: ${htmlIds.length} unique ids, ${mappedElements.length} element bindings`);
