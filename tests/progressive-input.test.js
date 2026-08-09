// V3.54 behavior checks for progressive setting groups and eok-won goal conversion.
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

function createGroup(controlCount = 2) {
  const classes = new Set();
  const controls = Array.from({ length: controlCount }, () => ({ disabled: false }));
  const regions = [{ attributes: {}, setAttribute(name, value) { this.attributes[name] = value; } }];
  const status = { textContent: '' };
  const attributes = {};
  return {
    controls,
    status,
    attributes,
    classList: {
      toggle(name, enabled) {
        if (enabled) classes.add(name);
        else classes.delete(name);
      },
      contains(name) { return classes.has(name); }
    },
    setAttribute(name, value) { attributes[name] = value; },
    querySelectorAll(selector) {
      if (selector === '[data-dependent-control]') return controls;
      if (selector === '[data-dependent-region]') return regions;
      assert.fail(`Unexpected selector: ${selector}`);
    },
    querySelector(selector) {
      assert.equal(selector, '[data-setting-status]');
      return status;
    }
  };
}

const settingContext = {};
vm.createContext(settingContext);
vm.runInContext(`${extractFunction('setSettingGroupState')}; this.setSettingGroupState = setSettingGroupState;`, settingContext);

const group = createGroup();
settingContext.setSettingGroupState(group, false, '사용 안 함');
assert.ok(group.classList.contains('is-disabled'));
assert.ok(!group.classList.contains('is-active'));
assert.equal(group.attributes['data-setting-enabled'], 'false');
assert.ok(group.controls.every(control => control.disabled));
assert.equal(group.status.textContent, '사용 안 함');

settingContext.setSettingGroupState(group, true, '사용 중');
assert.ok(group.classList.contains('is-active'));
assert.ok(!group.classList.contains('is-disabled'));
assert.equal(group.attributes['data-setting-enabled'], 'true');
assert.ok(group.controls.every(control => !control.disabled));
assert.equal(group.status.textContent, '사용 중');

const advancedContext = {
  elements: {
    cashflowType: { value: 'none' },
    cashflowCurrency: { value: 'KRW' },
    goalEnabled: { value: 'no' },
    goalAmountKrw: { value: '10' },
    retirementEnabled: { value: 'no' },
    retirementStartYear: { value: '10' },
    retirementWithdrawalKrw: { value: '60000000' },
    retirementInflationAdjusted: { value: 'yes' },
    taxEnabled: { value: 'no' },
    taxRate: { value: '22' }
  }
};
vm.createContext(advancedContext);
vm.runInContext(`const KRW_PER_EOK = 100000000; ${extractFunction('goalEokToKrw')}; ${extractFunction('buildAdvancedSettings')}; this.buildAdvancedSettings = buildAdvancedSettings;`, advancedContext);
const disabledSettings = advancedContext.buildAdvancedSettings();
assert.equal(disabledSettings.cashflowCurrency, 'USD', 'disabled cashflow currency must not affect calculations');
assert.equal(disabledSettings.goalAmountKrw, 0, 'disabled goal amount must not affect calculations');
assert.equal(disabledSettings.retirementSettings.enabled, false);
assert.equal(disabledSettings.taxSettings.enabled, false);

advancedContext.elements.cashflowType.value = 'contribute';
advancedContext.elements.goalEnabled.value = 'yes';
const enabledSettings = advancedContext.buildAdvancedSettings();
assert.equal(enabledSettings.cashflowCurrency, 'KRW');
assert.equal(enabledSettings.goalAmountKrw, 1000000000);

console.log('progressive input behavior checks passed');
