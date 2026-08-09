// V3.54 behavior checks for goal-unit conversion and high simulation counts.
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

const context = {};
vm.createContext(context);
vm.runInContext(`
  const KRW_PER_EOK = 100000000;
  ${extractFunction('goalEokToKrw')};
  ${extractFunction('resolveGoalAmountEok')};
  ${extractFunction('shouldShowSimulationCountWarning')};
  this.goalEokToKrw = goalEokToKrw;
  this.resolveGoalAmountEok = resolveGoalAmountEok;
  this.shouldShowSimulationCountWarning = shouldShowSimulationCountWarning;
`, context);

assert.equal(context.goalEokToKrw(10), 1000000000);
assert.equal(context.goalEokToKrw(0.1), 10000000);
assert.equal(context.goalEokToKrw(-3), 0);

assert.equal(context.resolveGoalAmountEok({ goalAmountEok: 12.5, goalAmountKrw: 900000000 }), 12.5);
assert.equal(context.resolveGoalAmountEok({ goalAmountKrw: 900000000 }), 9);
assert.equal(context.resolveGoalAmountEok({ goalAmountKrw: 0 }), 0);

assert.equal(context.shouldShowSimulationCountWarning(10000), false);
assert.equal(context.shouldShowSimulationCountWarning(50000), false);
assert.equal(context.shouldShowSimulationCountWarning(100000), true);

console.log('goal unit and simulation count checks passed');
