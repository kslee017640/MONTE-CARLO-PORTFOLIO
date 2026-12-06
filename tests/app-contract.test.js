// V3.61 static contracts for historical data and release metadata.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const root = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(root, 'index.html'), 'utf8');
const app = fs.readFileSync(path.join(root, 'app.js'), 'utf8');
const css = fs.readFileSync(path.join(root, 'styles.css'), 'utf8');
const worker = fs.readFileSync(path.join(root, 'simulation-worker.js'), 'utf8');
const marketProxy = fs.readFileSync(path.join(root, 'functions', 'api', 'market-data.js'), 'utf8');

function matches(source, pattern, group = 1) {
  return [...source.matchAll(pattern)].map(match => match[group]);
}

function helpText(id) {
  const match = html.match(new RegExp(`id="${id}" class="help-text">([\\s\\S]*?)<\\/div>`));
  assert.ok(match, `missing inline help: ${id}`);
  return match[1].replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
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

assert.match(html, /<span>V3\.61<\/span>\s*· 수정 <time datetime="(\d{4}-\d{2}-\d{2})">\1<\/time>/,
  'the visible version must include its matching modification date');
assert.match(html, /styles\.css\?v=3\.61\.0/, 'stylesheet cache key must be V3.61.0');
assert.match(html, /app\.js\?v=3\.61\.0/, 'app cache key must be V3.61.0');
assert.match(app, /version:\s*'V3\.61'/, 'JSON backup version must be V3.61');
assert.match(app, /new Worker\('simulation-worker\.js\?v=3\.61\.0'\)/, 'the updated calculation worker must bypass stale caches');
assert.match(app, /HISTORICAL_CACHE_PREFIX\s*=\s*'ks-mc-history-v3\.58'/, 'old sparse long-range caches must be invalidated');
assert.doesNotMatch(app, /requestedYears\s*&&\s*requestedYears\s*>\s*10\s*\?\s*'max'/, 'long ranges must not be converted to range=max');
assert.match(app, /buildYahooChartRequest\(apiTicker, period\)/, 'Yahoo request builder must handle long daily ranges');
assert.match(app, /hasDailyHistoricalCadence\(cacheData\.data\.dates\)/, 'cached history cadence must be validated');
assert.match(marketProxy, /searchParams\.get\('period1'\)/, 'market proxy must accept an explicit start date');
assert.match(marketProxy, /searchParams\.get\('period2'\)/, 'market proxy must accept an explicit end date');
assert.match(marketProxy, /period1=\$\{period1\}&period2=\$\{period2\}&interval=1d/, 'market proxy must preserve daily date parameters');
for (const id of ['btnRefreshExchangeRate', 'usdKrwRateStatus']) {
  assert.ok(htmlIds.includes(id), `missing exchange-rate DOM id: ${id}`);
}
assert.match(app, /https:\/\/api\.frankfurter\.dev\/v1\/latest\?base=USD&symbols=KRW/, 'official exchange-rate endpoint required');
assert.match(app, /usdKrwRateManuallyEdited:\s*false/, 'manual exchange-rate protection flag required');
assert.match(app, /state\.usdKrwRateManuallyEdited\s*=\s*true/, 'manual exchange-rate edits must be recorded');
assert.match(app, /Number\.isFinite\(Number\(importedSettings\.usdKrwRate\)\)/, 'JSON exchange rate must be protected before import');
assert.match(html, /id="goalAmountKrw"[^>]*value="10"[^>]*step="0\.1"/, 'goal amount must use 0.1 eok steps');
assert.match(html, /<span class="suffix">억원<\/span>/, 'goal amount suffix must be eok');
assert.match(html, /<option value="10000" selected>10,000회 \(기본\)<\/option>/, '10,000 paths must be default');
assert.match(html, /<option value="100000">100,000회/, '100,000 paths must be available');
assert.doesNotMatch(html, /<option value="(?:250000|500000|1000000)"/, 'path count must not exceed 100,000');
assert.match(html, /id="simulationCountWarning"[^>]*hidden/, 'high path warning must exist and start hidden');
assert.match(html, /id="chkLogScale" checked/, 'log scale must be enabled by default');
assert.match(worker, /numPaths\s*=\s*10000/, 'worker fallback path count must be 10,000');

for (const id of [
  'goalEnabled', 'cashflowSettings', 'goalSettings', 'retirementSettings',
  'taxSettings', 'stressSettings', 'recurringStressOptions'
]) {
  assert.ok(htmlIds.includes(id), `missing progressive setting DOM id: ${id}`);
}
assert.match(html, /class="[^"]*setting-group[^"]*category-cashflow/, 'cashflow category class required');
assert.match(html, /data-setting-status/, 'setting status text required');
assert.match(app, /function setSettingGroupState\(group, enabled, statusText\)/, 'shared setting state helper required');
assert.match(app, /elements\.goalEnabled\?\.value === 'yes'/, 'goal enabled state must be explicit');
assert.match(app, /goalAmountKrw:\s*goalEnabled\s*\?/, 'disabled goal must be excluded from calculations');
for (const selector of [
  '.setting-group.is-disabled', '.category-cashflow', '.category-retirement',
  '.category-tax', '.category-risk'
]) {
  assert.ok(css.includes(selector), `missing progressive setting style: ${selector}`);
}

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
  'goalEnabled', 'goalAmountKrw', 'retirementEnabled', 'retirementStartYear', 'retirementWithdrawalKrw',
  'retirementInflationAdjusted', 'taxEnabled', 'taxRate', 'simulationPeriod', 'rebalanceFreq', 'riskFreeRate',
  'percentileIntervals', 'simRunsCount', 'simulationModel', 'stressMode', 'crashTicker',
  'crashIntervalYears', 'historicalCrisisPreset', 'historicalCrisisStartYear',
  'returnHaircut', 'volatilityMultiplier', 'crashDropPct'
]) {
  assert.ok(mappedHelpControls.includes(id), `missing control help mapping: ${id}`);
}

assert.match(html, /help-content\.js\?v=3\.61\.0/, 'help registry must load before app.js');

const modelHelp = helpText('helpSimulationModel');
const returnHelp = helpText('helpReturnHaircut');
const volatilityHelp = helpText('helpVolatilityMultiplier');
assert.match(modelHelp, /63거래일/, 'Bootstrap inline help needs the block length');
assert.match(modelHelp, /21거래일/, 'Bootstrap inline help needs the monthly step length');
assert.match(returnHelp, /100원.*105\.9원/, 'return haircut inline help needs a money example');
assert.match(returnHelp, /0%.*40%.*70%/, 'return haircut inline help needs level comparisons');
assert.match(volatilityHelp, /100원.*88\.1원/, 'volatility multiplier inline help needs a money example');
assert.match(volatilityHelp, /1\.00배.*1\.20배.*1\.50배/, 'volatility inline help needs level comparisons');
assert.match(`${returnHelp} ${volatilityHelp}`, /60% \/ 1\.50배/, 'inline help needs a strong conservative combination');

for (const className of ['header-actions-primary', 'header-actions-secondary']) {
  assert.match(html, new RegExp(`class="${className}"`), `missing header row: ${className}`);
}
for (const id of [
  'abComparisonSection', 'abComparisonYAxisChart', 'abComparisonLineChart', 'abComparisonSummary'
]) {
  assert.ok(htmlIds.includes(id), `missing A/B comparison DOM id: ${id}`);
}
assert.match(app, /const DEFAULT_PORTFOLIO_B\s*=\s*\[/, 'portfolio B preset must exist');
assert.match(html, /class="ab-comparison-legend"/, 'A/B comparison needs a fixed mobile legend');
assert.match(app, /legend:\s*\{\s*display:\s*false\s*\}/, 'scrolling A/B canvas legend must be disabled');
assert.doesNotMatch(app, /filter:\s*item\s*=>\s*item\.text\.includes\('중앙값'\)/, 'A/B canvas legend must not be centered inside the scroll area');

const metricsMapBlock = app.match(/const metricsMap = \[([\s\S]*?)\n\s*\];/);
assert.ok(metricsMapBlock, 'metricsMap must exist');
const metricDefinitions = matches(metricsMapBlock[1], /\{([^{}]+)\}/g);
assert.ok(metricDefinitions.length >= 15, 'all result metrics must be declared');
for (const definition of metricDefinitions) {
  assert.match(definition, /helpKey\s*:/, `result metric missing helpKey: ${definition.trim()}`);
}

console.log(`app contract checks passed: ${htmlIds.length} unique ids, ${mappedElements.length} element bindings`);
