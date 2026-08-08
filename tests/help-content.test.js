// V3.52 contracts for contextual help and the searchable glossary.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '..', 'help-content.js'), 'utf8');
const context = { window: {} };
vm.createContext(context);
vm.runInContext(source, context);

const entries = Array.from(context.window.HELP_CONTENT || []);
assert.ok(entries.length >= 40, 'help registry must cover at least 40 inputs, models, and results');

const ids = entries.map(entry => entry.id);
assert.equal(new Set(ids).size, ids.length, 'help ids must be unique');

const requiredFields = ['id', 'category', 'title', 'summary', 'formula', 'interpretation', 'caution', 'keywords'];
for (const entry of entries) {
  for (const field of requiredFields) assert.ok(field in entry, `${entry.id || 'unknown'} missing ${field}`);
  assert.ok(Array.isArray(entry.keywords), `${entry.id} keywords must be an array`);
}

const categories = new Set(entries.map(entry => entry.category));
for (const category of ['입력', '모델', '위험', '성과', '은퇴·목표', '세금·비용']) {
  assert.ok(categories.has(category), `missing help category: ${category}`);
}

const requiredResultIds = [
  'totalInvested', 'twrrNominal', 'twrrReal', 'finalBalanceNominal', 'finalBalanceReal',
  'finalBalanceAfterTax', 'taxPaid', 'annualMeanReturn', 'annualVolatility', 'sharpe',
  'sortino', 'maxDrawdownNominal', 'maxDrawdownExCash', 'swr', 'pwr'
];
for (const id of requiredResultIds) assert.ok(ids.includes(id), `missing result help: ${id}`);

const formulaText = entries.map(entry => entry.formula).join('\n');
for (const token of ['CAGR', 'sqrt', '실질자산', 'TWRR', 'Sharpe', 'Sortino', 'MDD', '상관계수']) {
  assert.ok(formulaText.includes(token), `formula registry must include ${token}`);
}

console.log(`help content checks passed: ${entries.length} entries across ${categories.size} categories`);
