// app.js
// V3.61: validate calibration inputs and keep historical and simulated results consistent.
// V3.60: show the last-modified date in the app header.
// V3.59: restore historical data lookup on GitHub Pages.

// Default portfolio assets & weights requested by the user
const DEFAULT_PORTFOLIO = [
  { ticker: 'QQQ', name: 'Invesco QQQ Trust', allocation: 5, expenseRatio: 0.18 },
  { ticker: 'QLD', name: 'ProShares Ultra QQQ (2x)', allocation: 5, expenseRatio: 0.95 },
  { ticker: 'TQQQ', name: 'ProShares UltraPro QQQ (3x)', allocation: 35, expenseRatio: 0.82 },
  { ticker: 'SOXX', name: 'iShares Semiconductor ETF', allocation: 3, expenseRatio: 0.34 },
  { ticker: 'USD', name: 'ProShares Ultra Semiconductors (2x)', allocation: 2, expenseRatio: 0.95 },
  { ticker: 'SOXL', name: 'Direxion Daily Semiconductor Bull 3x', allocation: 10, expenseRatio: 0.75 },
  { ticker: 'BTC-USD', name: 'Bitcoin USD', allocation: 15, expenseRatio: 0 },
  { ticker: 'AAPL', name: 'Apple Inc.', allocation: 5, expenseRatio: 0 },
  { ticker: 'TSLA', name: 'Tesla Inc.', allocation: 5, expenseRatio: 0 },
  { ticker: 'SCHD', name: 'Schwab US Dividend Equity ETF', allocation: 15, expenseRatio: 0.06 }
];

const DEFAULT_PORTFOLIO_B = [
  { ticker: 'TQQQ', name: 'ProShares UltraPro QQQ (3x)', allocation: 50, expenseRatio: 0.82 },
  { ticker: 'SOXL', name: 'Direxion Daily Semiconductor Bull 3x', allocation: 30, expenseRatio: 0.75 },
  { ticker: 'BTC-USD', name: 'Bitcoin USD', allocation: 10, expenseRatio: 0 },
  { ticker: 'SCHD', name: 'Schwab US Dividend Equity ETF', allocation: 10, expenseRatio: 0.06 }
];

function getDefaultPortfolio(portfolioId) {
  const preset = portfolioId === 'B' ? DEFAULT_PORTFOLIO_B : DEFAULT_PORTFOLIO;
  return preset.map(asset => ({ ...asset }));
}

const DEFAULT_USD_KRW_RATE = 1520;
const KRW_PER_EOK = 100000000;
const HISTORICAL_CACHE_PREFIX = 'ks-mc-history-v3.58';
const HISTORICAL_CACHE_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const OFFICIAL_EXCHANGE_RATE_URL = 'https://api.frankfurter.dev/v1/latest?base=USD&symbols=KRW';
const EXCHANGE_RATE_CACHE_KEY = 'ks-mc-usd-krw-rate';
const EXCHANGE_RATE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const HELP_ENTRIES = Array.isArray(window.HELP_CONTENT) ? window.HELP_CONTENT : [];
const CONTROL_HELP_KEYS = Object.freeze({
  historicalPeriod: 'historicalPeriod',
  initialAmount: 'initialAmount',
  usdKrwRate: 'usdKrwRate',
  simulationSeed: 'simulationSeed',
  cashflowType: 'cashflowType',
  cashflowAmount: 'cashflowAmount',
  cashflowFreq: 'cashflowFreq',
  cashflowCurrency: 'cashflowCurrency',
  inflationAdjusted: 'inflationAdjusted',
  inflationRate: 'inflationRate',
  goalEnabled: 'goalAmountKrw',
  goalAmountKrw: 'goalAmountKrw',
  retirementEnabled: 'retirementEnabled',
  retirementStartYear: 'retirementStartYear',
  retirementWithdrawalKrw: 'retirementWithdrawalKrw',
  retirementInflationAdjusted: 'retirementInflationAdjusted',
  taxEnabled: 'taxRate',
  taxRate: 'taxRate',
  simulationPeriod: 'simulationPeriod',
  rebalanceFreq: 'rebalanceFreq',
  riskFreeRate: 'riskFreeRate',
  percentileIntervals: 'percentileIntervals',
  simRunsCount: 'simRunsCount',
  simulationModel: 'simulationModel',
  stressMode: 'stressMode',
  crashTicker: 'crashTicker',
  crashIntervalYears: 'crashIntervalYears',
  historicalCrisisPreset: 'historicalCrisisPreset',
  historicalCrisisStartYear: 'historicalCrisisStartYear',
  returnHaircut: 'returnHaircut',
  volatilityMultiplier: 'volatilityMultiplier',
  crashDropPct: 'crashDropPct'
});
const LEGACY_HELP_KEYS = Object.freeze({
  helpMetricUsage: 'cagr',
  helpBacktestCalibration: 'calibration',
  helpRiskRatios: 'sharpe'
});

// App State
let state = {
  portfolios: {
    A: getDefaultPortfolio('A'),
    B: getDefaultPortfolio('B')
  },
  portfolio: null,
  activePortfolioId: 'A',
  resultPortfolioId: 'A',
  portfolioBEnabled: false,
  assetUniverse: [],
  historicalPrices: {}, // ticker -> { dates: [], prices: [] }
  historicalCoverage: {}, // ticker -> { availableYears, requestedYears, insufficient }
  calibratedParams: {}, // ticker -> { cagr: num, vol: num, sharpe: num, startDate: str, endDate: str }
  correlationMatrix: [], // 2D array of correlation coefficients
  alignedDates: [],
  alignedPrices: {},
  historicalReturnRows: [], // daily simple returns aligned by date, preserving cross-asset movement for bootstrap
  historicalGrossReturnRows: [], // fee-restored returns; per-ticker fees are deducted once inside simulations
  simulationResults: null,
  manualModeActive: false,
  usdKrwRateManuallyEdited: false,
  worker: null
};
state.portfolio = state.portfolios.A;

// Chart.js Instances
let allocationPieChart = null;
let projectionLineChart = null;
let projectionYAxisChart = null;
let abComparisonLineChart = null;
let abComparisonYAxisChart = null;

// DOM Elements
const elements = {
  portfolioType: document.getElementById('portfolioType'),
  initialAmount: document.getElementById('initialAmount'),
  cashflowType: document.getElementById('cashflowType'),
  cashflowAmount: document.getElementById('cashflowAmount'),
  cashflowFreq: document.getElementById('cashflowFreq'),
  cashflowCurrency: document.getElementById('cashflowCurrency'),
  cashflowAmountLabel: document.getElementById('cashflowAmountLabel'),
  inflationAdjusted: document.getElementById('inflationAdjusted'),
  inflationRate: document.getElementById('inflationRate'),
  simulationPeriod: document.getElementById('simulationPeriod'),
  rebalanceFreq: document.getElementById('rebalanceFreq'),
  historicalPeriod: document.getElementById('historicalPeriod'),
  riskFreeRate: document.getElementById('riskFreeRate'),
  percentileIntervals: document.getElementById('percentileIntervals'),
  simRunsCount: document.getElementById('simRunsCount'),
  simulationCountWarning: document.getElementById('simulationCountWarning'),
  simulationModel: document.getElementById('simulationModel'),
  simulationSeed: document.getElementById('simulationSeed'),
  usdKrwRate: document.getElementById('usdKrwRate'),
  btnRefreshExchangeRate: document.getElementById('btnRefreshExchangeRate'),
  usdKrwRateStatus: document.getElementById('usdKrwRateStatus'),
  cashflowSettings: document.getElementById('cashflowSettings'),
  stressMode: document.getElementById('stressMode'),
  stressSettings: document.getElementById('stressSettings'),
  recurringStressOptions: document.getElementById('recurringStressOptions'),
  crashTicker: document.getElementById('crashTicker'),
  crashIntervalYears: document.getElementById('crashIntervalYears'),
  crashDropPct: document.getElementById('crashDropPct'),
  returnHaircut: document.getElementById('returnHaircut'),
  volatilityMultiplier: document.getElementById('volatilityMultiplier'),
  goalEnabled: document.getElementById('goalEnabled'),
  goalSettings: document.getElementById('goalSettings'),
  goalAmountKrw: document.getElementById('goalAmountKrw'),
  retirementEnabled: document.getElementById('retirementEnabled'),
  retirementSettings: document.getElementById('retirementSettings'),
  retirementOptions: document.getElementById('retirementOptions'),
  retirementStartYear: document.getElementById('retirementStartYear'),
  retirementWithdrawalKrw: document.getElementById('retirementWithdrawalKrw'),
  retirementInflationAdjusted: document.getElementById('retirementInflationAdjusted'),
  taxEnabled: document.getElementById('taxEnabled'),
  taxSettings: document.getElementById('taxSettings'),
  taxOptions: document.getElementById('taxOptions'),
  taxRate: document.getElementById('taxRate'),
  historicalStressOptions: document.getElementById('historicalStressOptions'),
  historicalCrisisPreset: document.getElementById('historicalCrisisPreset'),
  historicalCrisisStartYear: document.getElementById('historicalCrisisStartYear'),
  modelCalibrationPanel: document.getElementById('modelCalibrationPanel'),
  modelCalibrationSummary: document.getElementById('modelCalibrationSummary'),
  modelCalibrationStats: document.getElementById('modelCalibrationStats'),
  btnRecalibrateModel: document.getElementById('btnRecalibrateModel'),
  
  tickerListContainer: document.getElementById('tickerListContainer'),
  newTickerInput: document.getElementById('newTickerInput'),
  btnAddTicker: document.getElementById('btnAddTicker'),
  allocationTotalVal: document.getElementById('allocationTotalVal'),
  allocationProgressFill: document.getElementById('allocationProgressFill'),
  allocationTotalBar: document.getElementById('allocationTotalBar'),
  btnPortfolioA: document.getElementById('btnPortfolioA'),
  btnPortfolioB: document.getElementById('btnPortfolioB'),
  enablePortfolioB: document.getElementById('enablePortfolioB'),
  
  btnReset: document.getElementById('btnReset'),
  btnLoadDefaults: document.getElementById('btnLoadDefaults'),
  btnThemeToggle: document.getElementById('btnThemeToggle'),
  themeToggleIcon: document.getElementById('themeToggleIcon'),
  themeToggleText: document.getElementById('themeToggleText'),
  themeColorMeta: document.getElementById('themeColorMeta'),
  btnCalibrate: document.getElementById('btnCalibrate'),
  btnRunSimulation: document.getElementById('btnRunSimulation'),
  btnOpenGlossary: document.getElementById('btnOpenGlossary'),
  helpGlossaryModal: document.getElementById('helpGlossaryModal'),
  btnCloseGlossary: document.getElementById('btnCloseGlossary'),
  helpGlossarySearch: document.getElementById('helpGlossarySearch'),
  helpGlossaryCategories: document.getElementById('helpGlossaryCategories'),
  helpGlossaryList: document.getElementById('helpGlossaryList'),
  
  statusDot: document.getElementById('statusDot'),
  statusText: document.getElementById('statusText'),
  calibrationPeriodInfo: document.getElementById('calibrationPeriodInfo'),
  parametersTableBody: document.getElementById('parametersTableBody'),
  
  sectionCalibration: document.getElementById('sectionCalibration'),
  sectionResults: document.getElementById('sectionResults'),
  probabilitiesContainer: document.getElementById('probabilitiesContainer'),
  summaryTableHeaderRow: document.getElementById('summaryTableHeaderRow'),
  summaryTableBody: document.getElementById('summaryTableBody'),
  resultsDescriptionText: document.getElementById('resultsDescriptionText'),
  comparisonSummary: document.getElementById('comparisonSummary'),
  portfolioResultTabs: document.getElementById('portfolioResultTabs'),
  abComparisonSection: document.getElementById('abComparisonSection'),
  abComparisonYAxisChart: document.getElementById('abComparisonYAxisChart'),
  abComparisonLineChart: document.getElementById('abComparisonLineChart'),
  abComparisonSummary: document.getElementById('abComparisonSummary'),
  
  chkLogScale: document.getElementById('chkLogScale'),
  chkInflationAdjusted: document.getElementById('chkInflationAdjusted'),
  btnDownloadCSV: document.getElementById('btnDownloadCSV'),
  btnDownloadJSON: document.getElementById('btnDownloadJSON'),
  btnImportJSON: document.getElementById('btnImportJSON'),
  inputImportJSON: document.getElementById('inputImportJSON'),
  
  loadingOverlay: document.getElementById('loadingOverlay'),
  loadingText: document.getElementById('loadingText'),
  loadingSubtext: document.getElementById('loadingSubtext'),
  progressBarContainer: document.getElementById('progressBarContainer'),
  progressBarFill: document.getElementById('progressBarFill'),
  
  manualDataEditor: document.getElementById('manualDataEditor'),
  manualInputsContainer: document.getElementById('manualInputsContainer'),
  btnToggleManual: document.getElementById('btnToggleManual'),
  btnApplyManual: document.getElementById('btnApplyManual'),
  btnCancelManual: document.getElementById('btnCancelManual'),
  calibrationResultSlot: document.getElementById('calibrationResultSlot'),
  
  heatmapGrid: document.getElementById('heatmapGrid'),
  heatmapLabels: document.getElementById('heatmapLabels'),

  // Modal elements for Candlestick Charts
  chartModal: document.getElementById('chartModal'),
  modalChartTitle: document.getElementById('modalChartTitle'),
  modalChartContainer: document.getElementById('modalChartContainer'),
  btnCloseModal: document.getElementById('btnCloseModal'),
  btnZoomOutModal: document.getElementById('btnZoomOutModal')
};

// Initialize App
window.addEventListener('DOMContentLoaded', () => {
  moveCalibrationSectionIntoStepOne();
  renderTickers();
  updateCrashTickerOptions();
  updateAllocationTotal();
  
  // Wire events
  elements.btnAddTicker.addEventListener('click', addTicker);
  elements.newTickerInput.addEventListener('keypress', (e) => {
    if (e.key === 'Enter') addTicker();
  });
  elements.btnLoadDefaults.addEventListener('click', loadDefaults);
  elements.btnReset.addEventListener('click', resetPortfolio);
  elements.btnPortfolioA?.addEventListener('click', () => switchPortfolioEditor('A'));
  elements.btnPortfolioB?.addEventListener('click', () => switchPortfolioEditor('B'));
  elements.enablePortfolioB?.addEventListener('change', handlePortfolioBToggle);
  elements.btnThemeToggle?.addEventListener('click', toggleTheme);
  elements.btnCalibrate.addEventListener('click', calibrateParameters);
  elements.historicalPeriod?.addEventListener('change', resetCalibrationState);
  elements.riskFreeRate?.addEventListener('change', renderParametersTable);
  elements.btnRunSimulation.addEventListener('click', runMonteCarlo);
  
  elements.cashflowType.addEventListener('change', handleCashflowTypeChange);
  elements.simRunsCount?.addEventListener('change', updateSimulationCountWarning);
  elements.stressMode?.addEventListener('change', updateAdvancedOptionState);
  elements.goalEnabled?.addEventListener('change', updateAdvancedOptionState);
  elements.retirementEnabled?.addEventListener('change', updateAdvancedOptionState);
  elements.taxEnabled?.addEventListener('change', updateAdvancedOptionState);
  elements.simulationModel?.addEventListener('change', () => {
    if (state.historicalReturnRows.length > 0) calibrateModelToHistoricalPeriod();
    invalidateSimulationResults();
  });
  elements.rebalanceFreq?.addEventListener('change', () => {
    if (state.historicalReturnRows.length > 0) calibrateModelToHistoricalPeriod();
    invalidateSimulationResults();
  });
  elements.simulationSeed?.addEventListener('change', () => {
    if (state.historicalReturnRows.length > 0) calibrateModelToHistoricalPeriod();
    invalidateSimulationResults();
  });
  elements.btnRecalibrateModel?.addEventListener('click', calibrateModelToHistoricalPeriod);
  elements.btnToggleManual.addEventListener('click', toggleManualEditor);
  elements.btnCancelManual.addEventListener('click', toggleManualEditor);
  elements.btnApplyManual.addEventListener('click', applyManualParams);
  
  elements.chkLogScale.addEventListener('change', updateResultCharts);
  elements.chkInflationAdjusted.addEventListener('change', updateResultCharts);
  elements.portfolioResultTabs?.addEventListener('click', handleResultPortfolioTab);
  
  elements.btnDownloadCSV.addEventListener('click', downloadCSV);
  elements.btnDownloadJSON.addEventListener('click', downloadJSONState);
  elements.btnImportJSON?.addEventListener('click', () => elements.inputImportJSON?.click());
  elements.inputImportJSON?.addEventListener('change', importJSONState);
  elements.usdKrwRate?.addEventListener('input', () => {
    state.usdKrwRateManuallyEdited = true;
    setExchangeRateStatus('직접 입력한 환율을 사용합니다.', 'manual');
  });
  elements.btnRefreshExchangeRate?.addEventListener('click', () => refreshOfficialExchangeRate({ force: true }));
  [elements.initialAmount, elements.cashflowType, elements.cashflowAmount, elements.cashflowFreq,
    elements.inflationAdjusted, elements.inflationRate, elements.simulationPeriod,
    elements.riskFreeRate, elements.percentileIntervals, elements.simRunsCount,
    elements.stressMode, elements.crashTicker, elements.crashIntervalYears,
    elements.crashDropPct, elements.returnHaircut, elements.volatilityMultiplier,
    elements.usdKrwRate, elements.cashflowCurrency, elements.goalEnabled, elements.goalAmountKrw,
    elements.retirementEnabled, elements.retirementStartYear, elements.retirementWithdrawalKrw,
    elements.retirementInflationAdjusted, elements.taxEnabled, elements.taxRate,
    elements.historicalCrisisPreset, elements.historicalCrisisStartYear]
    .forEach(control => control?.addEventListener('change', invalidateSimulationResults));
  
  // Modal handlers
  elements.btnCloseModal.addEventListener('click', closeModal);
  elements.chartModal.addEventListener('click', (e) => {
    if (e.target === elements.chartModal) closeModal();
  });
  elements.btnZoomOutModal.addEventListener('click', () => {
    if (modalLightweightChartInstance) {
      modalLightweightChartInstance.timeScale().fitContent();
    }
  });
  setupHelpToggles();

  handleCashflowTypeChange();
  updateAdvancedOptionState();
  updateSimulationCountWarning();
  applyTheme(getSavedTheme());
  initAllocationPieChart();
  initializeOfficialExchangeRate();

  if (location.protocol === 'file:') {
    elements.statusDot.className = 'status-dot error';
    elements.statusText.innerText = '파일 직접 실행(file://) 상태입니다. 데이터 수집은 GitHub Pages 같은 https 주소에서 가장 안정적으로 동작합니다.';
  }
});

function getSavedTheme() {
  try {
    const saved = localStorage.getItem('ks-mc-theme');
    return saved === 'light' ? 'light' : 'dark';
  } catch (error) {
    return 'dark';
  }
}

function applyTheme(theme) {
  const normalized = theme === 'light' ? 'light' : 'dark';
  document.documentElement.setAttribute('data-theme', normalized);
  try {
    localStorage.setItem('ks-mc-theme', normalized);
  } catch (error) {
    console.warn(`Theme preference could not be saved: ${error.message}`);
  }
  if (elements.themeToggleIcon) {
    elements.themeToggleIcon.textContent = normalized === 'light' ? '☼' : '☾';
  }
  if (elements.themeToggleText) {
    elements.themeToggleText.textContent = normalized === 'light' ? 'Light' : 'Dark';
  }
  if (elements.themeColorMeta) {
    elements.themeColorMeta.setAttribute('content', normalized === 'light' ? '#f8fbff' : '#070913');
  }
  if (allocationPieChart) allocationPieChart.update();
  if (state.simulationResults) updateResultCharts();
}

function toggleTheme() {
  const current = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  applyTheme(current === 'light' ? 'dark' : 'light');
}

function getCssVar(name, fallback) {
  return getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback;
}

function moveCalibrationSectionIntoStepOne() {
  if (elements.calibrationResultSlot && elements.sectionCalibration) {
    elements.calibrationResultSlot.appendChild(elements.sectionCalibration);
  }
}

let activeGlossaryCategory = '전체';
let glossaryReturnFocus = null;

function getHelpEntry(id) {
  return HELP_ENTRIES.find(entry => entry.id === id) || null;
}

function renderHelpPanel(entry) {
  if (!entry) return '<p>등록된 설명이 없습니다.</p>';
  return `
    <strong class="help-panel-title">${entry.title}</strong>
    <span>${entry.summary}</span>
    <span><b>계산 방식</b>${entry.formula}</span>
    <span><b>해석</b>${entry.interpretation}</span>
    <span class="help-caution"><b>주의</b>${entry.caution}</span>
  `;
}

function closeContextHelp(exceptPanel = null) {
  document.querySelectorAll('.context-help-panel.active').forEach(panel => {
    if (panel !== exceptPanel) panel.classList.remove('active');
  });
  document.querySelectorAll('.help-btn[aria-expanded="true"]').forEach(button => {
    if (!exceptPanel || button.getAttribute('aria-controls') !== exceptPanel.id) {
      button.setAttribute('aria-expanded', 'false');
    }
  });
}

function positionContextHelp(button, panel) {
  const rect = button.getBoundingClientRect();
  const width = Math.min(360, window.innerWidth - 32);
  const anchorTop = Math.max(16, Math.min(window.innerHeight - 16, rect.top));
  const anchorBottom = Math.max(16, Math.min(window.innerHeight - 16, rect.bottom));
  panel.style.width = `${width}px`;
  panel.style.left = `${Math.max(16, Math.min(window.innerWidth - width - 16, rect.right - width))}px`;
  const panelHeight = Math.min(panel.scrollHeight, window.innerHeight - 32);
  const below = anchorBottom + 8;
  const top = below + panelHeight <= window.innerHeight - 16
    ? below
    : Math.max(16, anchorTop - panelHeight - 8);
  panel.style.top = `${top}px`;
}

function configureHelpButton(button, key, panel) {
  const entry = getHelpEntry(key);
  if (!entry || !panel) {
    console.warn(`도움말 연결을 찾을 수 없습니다: ${key}`);
    button.disabled = true;
    return;
  }
  button.dataset.helpKey = key;
  button.removeAttribute('data-help-target');
  button.setAttribute('aria-label', `${entry.title} 설명`);
  button.setAttribute('aria-controls', panel.id);
  button.setAttribute('aria-expanded', 'false');
  panel.classList.add('context-help-panel');
  panel.innerHTML = renderHelpPanel(entry);
  document.body.appendChild(panel);
}

function attachHelpToControl(controlId, key) {
  const label = document.querySelector(`label[for="${controlId}"]`);
  if (!label) return;
  let wrapper = label.closest('.label-with-help');
  if (!wrapper) {
    wrapper = document.createElement('div');
    wrapper.className = 'label-with-help';
    label.parentNode.insertBefore(wrapper, label);
    wrapper.appendChild(label);
  }
  let button = wrapper.querySelector('.help-btn');
  if (!button) {
    button = document.createElement('button');
    button.type = 'button';
    button.className = 'help-btn';
    button.textContent = '?';
    wrapper.appendChild(button);
  }
  let panel = button.dataset.helpTarget ? document.getElementById(button.dataset.helpTarget) : null;
  if (!panel) {
    panel = document.createElement('div');
    panel.id = `contextHelp-${controlId}`;
    panel.className = 'help-popover';
    wrapper.parentNode.insertBefore(panel, wrapper.nextSibling);
  }
  configureHelpButton(button, key, panel);
}

function hydrateStandaloneHelpButtons() {
  document.querySelectorAll('.help-btn[data-help-target]').forEach(button => {
    const panel = document.getElementById(button.dataset.helpTarget);
    const key = LEGACY_HELP_KEYS[button.dataset.helpTarget];
    if (key) configureHelpButton(button, key, panel);
  });
  document.querySelectorAll('.help-btn[data-help-key]').forEach((button, index) => {
    if (button.getAttribute('aria-controls')) return;
    const key = button.dataset.helpKey;
    const panel = document.createElement('div');
    panel.id = `standaloneHelp-${key}-${index}`;
    panel.className = 'help-popover context-help-panel';
    const anchor = button.closest('.section-title-with-help, .expense-ratio-note, .panel-title-row') || button.parentElement;
    anchor.parentNode.insertBefore(panel, anchor.nextSibling);
    configureHelpButton(button, key, panel);
  });
}

function renderGlossary(query = '', category = activeGlossaryCategory) {
  if (!elements.helpGlossaryList) return;
  const normalizedQuery = query.trim().toLocaleLowerCase('ko-KR');
  const filtered = HELP_ENTRIES.filter(entry => {
    const categoryMatches = category === '전체' || entry.category === category;
    const searchable = [entry.title, entry.summary, entry.formula, ...entry.keywords].join(' ').toLocaleLowerCase('ko-KR');
    return categoryMatches && (!normalizedQuery || searchable.includes(normalizedQuery));
  });
  elements.helpGlossaryList.innerHTML = filtered.length
    ? filtered.map(entry => `
      <article class="glossary-entry" data-help-entry="${entry.id}">
        <div class="glossary-entry-heading"><span>${entry.category}</span><h3>${entry.title}</h3></div>
        <p>${entry.summary}</p>
        <dl>
          <div><dt>계산 방식</dt><dd>${entry.formula}</dd></div>
          <div><dt>해석</dt><dd>${entry.interpretation}</dd></div>
          <div class="glossary-caution"><dt>주의</dt><dd>${entry.caution}</dd></div>
        </dl>
      </article>`).join('')
    : '<div class="glossary-empty">검색 조건에 맞는 용어가 없습니다.</div>';
}

function selectGlossaryCategory(category) {
  activeGlossaryCategory = category;
  elements.helpGlossaryCategories?.querySelectorAll('button').forEach(button => {
    const selected = button.dataset.category === category;
    button.classList.toggle('active', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  renderGlossary(elements.helpGlossarySearch?.value || '', category);
}

function openGlossary() {
  if (!elements.helpGlossaryModal) return;
  glossaryReturnFocus = document.activeElement;
  closeContextHelp();
  elements.helpGlossaryModal.classList.add('active');
  elements.helpGlossaryModal.setAttribute('aria-hidden', 'false');
  renderGlossary(elements.helpGlossarySearch?.value || '');
  requestAnimationFrame(() => elements.helpGlossarySearch?.focus());
}

function closeGlossary() {
  if (!elements.helpGlossaryModal) return;
  elements.helpGlossaryModal.classList.remove('active');
  elements.helpGlossaryModal.setAttribute('aria-hidden', 'true');
  if (glossaryReturnFocus?.focus) glossaryReturnFocus.focus();
}

function setupHelpToggles() {
  Object.entries(CONTROL_HELP_KEYS).forEach(([controlId, key]) => attachHelpToControl(controlId, key));
  hydrateStandaloneHelpButtons();

  const categories = ['전체', ...new Set(HELP_ENTRIES.map(entry => entry.category))];
  if (elements.helpGlossaryCategories) {
    elements.helpGlossaryCategories.innerHTML = categories.map(category =>
      `<button type="button" data-category="${category}" aria-pressed="${category === '전체'}">${category}</button>`
    ).join('');
  }
  selectGlossaryCategory('전체');

  document.addEventListener('click', event => {
    const button = event.target.closest('.help-btn[data-help-key]');
    if (button) {
      const panel = document.getElementById(button.getAttribute('aria-controls'));
      if (!panel) return;
      if (panel.parentElement !== document.body) document.body.appendChild(panel);
      const willOpen = !panel.classList.contains('active');
      closeContextHelp(panel);
      panel.classList.toggle('active', willOpen);
      button.setAttribute('aria-expanded', String(willOpen));
      if (willOpen) positionContextHelp(button, panel);
      return;
    }
    if (!event.target.closest('.context-help-panel')) closeContextHelp();
  });
  elements.btnOpenGlossary?.addEventListener('click', openGlossary);
  elements.btnCloseGlossary?.addEventListener('click', closeGlossary);
  elements.helpGlossaryModal?.addEventListener('click', event => {
    if (event.target === elements.helpGlossaryModal) closeGlossary();
  });
  elements.helpGlossarySearch?.addEventListener('input', event => renderGlossary(event.target.value));
  elements.helpGlossaryCategories?.addEventListener('click', event => {
    const categoryButton = event.target.closest('button[data-category]');
    if (categoryButton) selectGlossaryCategory(categoryButton.dataset.category);
  });
  document.addEventListener('keydown', event => {
    if (event.key !== 'Escape') return;
    if (elements.helpGlossaryModal?.classList.contains('active')) closeGlossary();
    else closeContextHelp();
  });
  window.addEventListener('resize', () => closeContextHelp());
  window.addEventListener('scroll', () => closeContextHelp(), true);
}

// Reset Portfolio
function resetPortfolio() {
  state.portfolios[state.activePortfolioId] = [];
  state.portfolio = state.portfolios[state.activePortfolioId];
  renderTickers();
  updateCrashTickerOptions();
  updateAllocationTotal();
  updateAllocationPieChart();
  resetCalibrationState();
}

// Load default portfolio
function loadDefaults() {
  state.portfolios[state.activePortfolioId] = getDefaultPortfolio(state.activePortfolioId);
  state.portfolio = state.portfolios[state.activePortfolioId];
  renderTickers();
  updateCrashTickerOptions();
  updateAllocationTotal();
  updateAllocationPieChart();
  resetCalibrationState();
}

// Reset calibration and simulation state
function resetCalibrationState() {
  state.historicalPrices = {};
  state.historicalCoverage = {};
  state.calibratedParams = {};
  state.correlationMatrix = [];
  state.alignedDates = [];
  state.alignedPrices = {};
  state.historicalReturnRows = [];
  state.historicalGrossReturnRows = [];
  state.assetUniverse = [];
  state.simulationResults = null;
  state.manualModeActive = false;
  elements.manualDataEditor.classList.remove('active');
  
  elements.statusDot.className = 'status-dot';
  elements.statusText.innerText = '설정 대기 중. 종목 비중을 입력하고 [1단계]를 실행해주세요.';
  elements.calibrationPeriodInfo.innerText = '차트 기준 기간: -';
  
  elements.parametersTableBody.innerHTML = `
    <tr>
      <td colspan="6" style="text-align: center; color: var(--color-text-muted); padding: 2rem;">
        [1단계: 과거 상수값 추출] 버튼을 눌러 실제 과거 데이터를 로드해주세요.
      </td>
    </tr>
  `;
  
  elements.heatmapGrid.innerHTML = '';
  elements.heatmapGrid.style.gridTemplateColumns = 'none';
  elements.heatmapLabels.innerHTML = '';
  if (elements.modelCalibrationSummary) {
    elements.modelCalibrationSummary.innerText = '1단계 실행 후 과거 실제 결과와 시뮬레이션 결과를 비교해 보수 보정값을 자동 계산합니다.';
  }
  if (elements.modelCalibrationStats) {
    elements.modelCalibrationStats.innerHTML = '';
  }
  
  elements.btnRunSimulation.disabled = true;
  elements.sectionResults.style.opacity = '0.5';
  elements.sectionResults.style.pointerEvents = 'none';
  
  if (projectionLineChart) {
    projectionLineChart.destroy();
    projectionLineChart = null;
  }
  if (projectionYAxisChart) {
    projectionYAxisChart.destroy();
    projectionYAxisChart = null;
  }
  destroyAbComparisonCharts();
  if (elements.abComparisonSection) elements.abComparisonSection.hidden = true;
}

function invalidateSimulationResults() {
  if (!state.simulationResults) return;
  state.simulationResults = null;
  destroyAbComparisonCharts();
  if (elements.abComparisonSection) elements.abComparisonSection.hidden = true;
  elements.sectionResults.style.opacity = '0.5';
  elements.sectionResults.style.pointerEvents = 'none';
  elements.statusText.innerText = '2단계 입력값이 변경되었습니다. 시뮬레이션을 다시 실행해주세요.';
}

function getActivePortfolios() {
  const items = [{ id: 'A', assets: state.portfolios.A }];
  if (state.portfolioBEnabled) items.push({ id: 'B', assets: state.portfolios.B });
  return items;
}

function getAssetUniverse() {
  const byTicker = new Map();
  getActivePortfolios().forEach(portfolio => {
    portfolio.assets.forEach(asset => {
      if (asset.allocation > 0 && !byTicker.has(asset.ticker)) {
        const known = DEFAULT_PORTFOLIO.find(item => item.ticker === asset.ticker);
        byTicker.set(asset.ticker, { ...asset, allocation: 0, expenseRatio: known?.expenseRatio ?? asset.expenseRatio ?? 0 });
      }
    });
  });
  return Array.from(byTicker.values());
}

function getCalibrationPortfolio() {
  return state.assetUniverse.length ? state.assetUniverse : getAssetUniverse();
}

function mapPortfolioToUniverse(assets, universe = getCalibrationPortfolio()) {
  const byTicker = new Map(assets.map(asset => [asset.ticker, asset]));
  return universe.map(asset => (byTicker.get(asset.ticker)?.allocation || 0) / 100);
}

function switchPortfolioEditor(portfolioId) {
  if (portfolioId === 'B' && !state.portfolioBEnabled) return;
  state.activePortfolioId = portfolioId;
  state.portfolio = state.portfolios[portfolioId];
  elements.btnPortfolioA?.classList.toggle('active', portfolioId === 'A');
  elements.btnPortfolioB?.classList.toggle('active', portfolioId === 'B');
  renderTickers();
  updateAllocationTotal();
  updateAllocationPieChart();
}

function handlePortfolioBToggle() {
  state.portfolioBEnabled = Boolean(elements.enablePortfolioB?.checked);
  if (elements.btnPortfolioB) elements.btnPortfolioB.disabled = !state.portfolioBEnabled;
  if (!state.portfolioBEnabled && state.activePortfolioId === 'B') switchPortfolioEditor('A');
  updateCrashTickerOptions();
  resetCalibrationState();
}

function setSettingGroupState(group, enabled, statusText) {
  if (!group) return;
  group.classList.toggle('is-active', enabled);
  group.classList.toggle('is-disabled', !enabled);
  group.setAttribute('data-setting-enabled', String(enabled));
  if (group.classList.contains('setting-subgroup')) {
    group.setAttribute('aria-disabled', String(!enabled));
  }
  group.querySelectorAll('[data-dependent-region]').forEach(region => {
    region.setAttribute('aria-disabled', String(!enabled));
  });
  group.querySelectorAll('[data-dependent-control]').forEach(control => {
    control.disabled = !enabled;
  });
  const status = group.querySelector('[data-setting-status]');
  if (status) status.textContent = statusText;
}

function updateProgressiveInputState() {
  const cashflowType = elements.cashflowType?.value || 'none';
  const cashflowEnabled = cashflowType !== 'none';
  const goalEnabled = elements.goalEnabled?.value === 'yes';
  const retirementEnabled = elements.retirementEnabled?.value === 'yes';
  const taxEnabled = elements.taxEnabled?.value === 'yes';
  const stressMode = elements.stressMode?.value || 'none';

  setSettingGroupState(elements.cashflowSettings, cashflowEnabled, cashflowEnabled ? '사용 중' : '사용 안 함');
  setSettingGroupState(elements.goalSettings, goalEnabled, goalEnabled ? '사용 중' : '사용 안 함');
  setSettingGroupState(elements.retirementSettings, retirementEnabled, retirementEnabled ? '사용 중' : '사용 안 함');
  setSettingGroupState(elements.taxSettings, taxEnabled, taxEnabled ? '사용 중' : '사용 안 함');
  setSettingGroupState(elements.stressSettings, stressMode !== 'none',
    stressMode === 'recurring' ? '주기적 폭락' : stressMode === 'historical' ? '역사적 위기' : '사용 안 함');
  setSettingGroupState(elements.recurringStressOptions, stressMode === 'recurring',
    stressMode === 'recurring' ? '사용 중' : '사용 안 함');
  setSettingGroupState(elements.historicalStressOptions, stressMode === 'historical',
    stressMode === 'historical' ? '사용 중' : '사용 안 함');

  if (elements.cashflowAmountLabel && cashflowEnabled) {
    elements.cashflowAmountLabel.innerText = cashflowType === 'contribute' ? '추가 납입액' : '정기 인출액';
  }
}

function handleCashflowTypeChange() {
  updateProgressiveInputState();
}

function updateAdvancedOptionState() {
  updateProgressiveInputState();
}

function goalEokToKrw(value) {
  return Math.max(0, Number(value) || 0) * KRW_PER_EOK;
}

function resolveGoalAmountEok(settings) {
  const eokValue = Number(settings?.goalAmountEok);
  if (settings?.goalAmountEok !== undefined && settings?.goalAmountEok !== null && Number.isFinite(eokValue)) {
    return Math.max(0, eokValue);
  }
  return Math.max(0, Number(settings?.goalAmountKrw) || 0) / KRW_PER_EOK;
}

function shouldShowSimulationCountWarning(value) {
  return Number(value) >= 100000;
}

function updateSimulationCountWarning() {
  if (!elements.simulationCountWarning) return;
  elements.simulationCountWarning.hidden = !shouldShowSimulationCountWarning(elements.simRunsCount?.value);
}

// Render inputs list for tickers
function renderTickers() {
  elements.tickerListContainer.innerHTML = '';
  state.portfolio.forEach((asset, index) => {
    const item = document.createElement('div');
    item.className = 'ticker-item';
    
    // Display standard Ticker (stripping -USD for display clarity)
    const coverage = state.historicalCoverage[asset.ticker];
    const displaySymbolBase = asset.ticker.endsWith('-USD') ? asset.ticker.replace('-USD', '') : asset.ticker;
    const displaySymbol = displaySymbolBase + (coverage?.insufficient ? '*' : '');
    const coverageTitle = coverage?.synthetic
      ? ` / 실제 데이터 실패로 ${coverage.sourceTicker} ${coverage.leverage}x 합성 데이터 사용`
      : (coverage?.autoMaxApplied ? ` / 요청 기간보다 짧아 자동 Max 적용: 최대 ${coverage.availableYears.toFixed(1)}년 데이터` : '');
    
    item.innerHTML = `
      <div style="display:flex; flex-direction:column; min-width:0;">
        <span class="ticker-symbol">${displaySymbol}</span>
        <span style="font-size:0.75rem; color:var(--color-text-secondary); overflow:hidden; line-height:1.35;" title="${asset.name}${coverageTitle}">${asset.name}${coverage?.synthetic ? `<span class="coverage-note">${coverage.sourceTicker} ${coverage.leverage}x 합성 데이터</span>` : ''}${coverage?.autoMaxApplied ? `<span class="coverage-note">자동 Max 적용: 최대 ${coverage.availableYears.toFixed(1)}년</span>` : ''}</span>
      </div>
      <div class="ticker-number-field">
        <span>비중</span>
        <div class="input-container input-with-suffix">
          <input type="number" class="ticker-weight-input" data-index="${index}" value="${asset.allocation}" min="0" max="100" step="1">
          <span class="suffix">%</span>
        </div>
      </div>
      <div class="ticker-number-field">
        <span>보수</span>
        <div class="input-container input-with-suffix">
          <input type="number" class="ticker-expense-input" data-index="${index}" value="${Number(asset.expenseRatio || 0).toFixed(2)}" min="0" max="20" step="0.01">
          <span class="suffix">%</span>
        </div>
      </div>
      <button type="button" class="remove-ticker-btn" data-index="${index}">✕</button>
    `;
    
    // Weight change event
    item.querySelector('.ticker-weight-input').addEventListener('input', (e) => {
      let val = parseFloat(e.target.value) || 0;
      if (val < 0) val = 0;
      if (val > 100) val = 100;
      state.portfolio[index].allocation = val;
      updateAllocationTotal();
      updateAllocationPieChart();
      updateCrashTickerOptions();
      resetCalibrationState();
    });

    item.querySelector('.ticker-expense-input').addEventListener('change', (e) => {
      state.portfolio[index].expenseRatio = Math.max(0, Math.min(20, parseFloat(e.target.value) || 0));
      e.target.value = state.portfolio[index].expenseRatio.toFixed(2);
      resetCalibrationState();
    });
    
    // Remove ticker event
    item.querySelector('.remove-ticker-btn').addEventListener('click', () => {
      state.portfolio.splice(index, 1);
      renderTickers();
      updateAllocationTotal();
      updateAllocationPieChart();
      resetCalibrationState();
    });
    
    elements.tickerListContainer.appendChild(item);
  });
  updateCrashTickerOptions();
}

function updateCrashTickerOptions() {
  if (!elements.crashTicker) return;
  const previous = elements.crashTicker.value || 'QQQ';
  elements.crashTicker.innerHTML = '';
  getAssetUniverse().forEach(asset => {
    const option = document.createElement('option');
    option.value = asset.ticker;
    option.textContent = asset.ticker.replace('-USD', '');
    elements.crashTicker.appendChild(option);
  });
  const universe = getAssetUniverse();
  if (universe.some(asset => asset.ticker === previous)) {
    elements.crashTicker.value = previous;
  } else if (universe.some(asset => asset.ticker === 'QQQ')) {
    elements.crashTicker.value = 'QQQ';
  }
}

// Add ticker to list
function addTicker() {
  let ticker = elements.newTickerInput.value.trim().toUpperCase();
  if (!ticker) return;
  
  // Format crypto tickers
  let apiTicker = ticker;
  let tickerName = ticker + " Stock";
  if (ticker === 'BTC' || ticker === 'ETH' || ticker === 'SOL') {
    apiTicker = ticker + '-USD';
    tickerName = ticker + " Cryptocurrency";
  } else if (ticker === 'USD') {
    tickerName = "ProShares Ultra Semiconductors (2x)";
  }
  
  // Check duplicates
  if (state.portfolio.some(asset => asset.ticker === apiTicker)) {
    alert("이미 추가된 티커입니다.");
    return;
  }
  
  state.portfolio.push({
    ticker: apiTicker,
    name: tickerName,
    allocation: 0,
    expenseRatio: DEFAULT_PORTFOLIO.find(asset => asset.ticker === apiTicker)?.expenseRatio || 0
  });
  
  elements.newTickerInput.value = '';
  renderTickers();
  updateAllocationTotal();
  updateAllocationPieChart();
  resetCalibrationState();
}

// Update allocation total sum
function updateAllocationTotal() {
  const total = state.portfolio.reduce((sum, asset) => sum + asset.allocation, 0);
  elements.allocationTotalVal.innerText = `${total}%`;
  elements.allocationProgressFill.style.width = `${Math.min(total, 100)}%`;
  
  if (isAllocationTotalValid(total)) {
    elements.allocationTotalBar.className = 'allocation-total-bar valid';
    elements.allocationProgressFill.className = 'allocation-progress-fill valid';
    elements.btnCalibrate.disabled = false;
  } else {
    elements.allocationTotalBar.className = 'allocation-total-bar invalid';
    elements.allocationProgressFill.className = 'allocation-progress-fill invalid';
    elements.btnCalibrate.disabled = false; // still allow calibration, but will restrict simulation run
  }
}

// Initialize Allocation Chart (Pie)
function initAllocationPieChart() {
  if (typeof Chart === 'undefined') {
    console.warn('Chart.js가 로드되지 않아 비중 차트는 건너뜁니다. 1단계 데이터 추출은 계속 사용할 수 있습니다.');
    return;
  }
  const chartBorderColor = document.documentElement.getAttribute('data-theme') === 'light' ? '#ffffff' : '#1e293b';
  const ctx = document.getElementById('allocationPieChart').getContext('2d');
  allocationPieChart = new Chart(ctx, {
    type: 'doughnut',
    data: {
      labels: [],
      datasets: [{
        data: [],
        backgroundColor: [
          '#6366f1', '#06b6d4', '#10b981', '#a855f7', '#f43f5e',
          '#f59e0b', '#3b82f6', '#ec4899', '#14b8a6', '#8b5cf6', '#f97316'
        ],
        borderWidth: 1,
        borderColor: chartBorderColor
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      plugins: {
        legend: {
          display: false // We show details in tables
        },
        tooltip: {
          callbacks: {
            label: function(context) {
              return ` ${context.label}: ${context.raw}%`;
            }
          }
        }
      },
      cutout: '65%'
    }
  });
}

// Update Allocation Pie Chart
function updateAllocationPieChart() {
  if (!allocationPieChart) return;
  
  const labels = state.portfolio.map(a => a.ticker.replace('-USD', ''));
  const data = state.portfolio.map(a => a.allocation);
  const chartBorderColor = document.documentElement.getAttribute('data-theme') === 'light' ? '#ffffff' : '#1e293b';
  
  allocationPieChart.data.labels = labels;
  allocationPieChart.data.datasets[0].data = data;
  allocationPieChart.data.datasets[0].borderColor = chartBorderColor;
  allocationPieChart.update();
}

// Show/Hide Loading Overlay
function showLoading(show, title = '', subtitle = '', isProgress = false) {
  if (show) {
    elements.loadingOverlay.classList.add('active');
    elements.loadingText.innerText = title;
    elements.loadingSubtext.innerText = subtitle;
    if (isProgress) {
      elements.progressBarContainer.style.display = 'block';
      elements.progressBarFill.style.width = '0%';
    } else {
      elements.progressBarContainer.style.display = 'none';
    }
  } else {
    elements.loadingOverlay.classList.remove('active');
  }
}

function fetchWithTimeout(url, timeoutMs = 12000) {
  const controller = new AbortController();
  const timeoutId = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { signal: controller.signal })
    .finally(() => clearTimeout(timeoutId));
}

function normalizeLatestExchangeRate(payload) {
  const rawRate = payload?.rates?.KRW;
  const date = payload?.date;
  if (!Number.isFinite(rawRate) || rawRate < 500 || rawRate > 5000 ||
      !/^\d{4}-\d{2}-\d{2}$/.test(date || '')) {
    throw new Error('공식 환율 응답 형식이 올바르지 않습니다.');
  }
  return { rate: Math.round(rawRate), date };
}

function isFreshExchangeRateCache(cache, nowMs = Date.now()) {
  return Boolean(cache &&
    Number.isFinite(cache.rate) && cache.rate >= 500 && cache.rate <= 5000 &&
    /^\d{4}-\d{2}-\d{2}$/.test(cache.date || '') &&
    Number.isFinite(cache.fetchedAt) && nowMs >= cache.fetchedAt &&
    nowMs - cache.fetchedAt < EXCHANGE_RATE_CACHE_TTL_MS);
}

function readExchangeRateCache() {
  try {
    return JSON.parse(localStorage.getItem(EXCHANGE_RATE_CACHE_KEY) || 'null');
  } catch (error) {
    return null;
  }
}

function saveExchangeRateCache(data) {
  try {
    localStorage.setItem(EXCHANGE_RATE_CACHE_KEY, JSON.stringify({ ...data, fetchedAt: Date.now() }));
  } catch (error) {
    console.warn(`Exchange-rate cache could not be saved: ${error.message}`);
  }
}

function setExchangeRateStatus(message, status = '') {
  if (!elements.usdKrwRateStatus) return;
  elements.usdKrwRateStatus.textContent = message;
  elements.usdKrwRateStatus.dataset.state = status;
}

function applyOfficialExchangeRate(data, { force = false, requestValue, source = 'network' } = {}) {
  if (!elements.usdKrwRate) return false;
  const currentValue = elements.usdKrwRate.value;
  if (!force && (state.usdKrwRateManuallyEdited ||
      (requestValue !== undefined && currentValue !== requestValue))) return false;

  const previousRate = Number(currentValue);
  elements.usdKrwRate.value = String(data.rate);
  state.usdKrwRateManuallyEdited = false;
  const formattedRate = data.rate.toLocaleString('ko-KR');
  setExchangeRateStatus(
    source === 'cache'
      ? `${data.date} 기준 · 저장된 공식 기준환율 · 1 USD = ${formattedRate}원`
      : `${data.date} 기준 · 공식 기준환율 · 1 USD = ${formattedRate}원`,
    source === 'cache' ? 'cache' : 'success'
  );
  if (previousRate !== data.rate) invalidateSimulationResults();
  return true;
}

async function refreshOfficialExchangeRate({ force = false } = {}) {
  if (!elements.usdKrwRate) return;
  const requestValue = elements.usdKrwRate.value;
  if (elements.btnRefreshExchangeRate) {
    elements.btnRefreshExchangeRate.disabled = true;
    elements.btnRefreshExchangeRate.setAttribute('aria-busy', 'true');
  }
  if (force || !state.usdKrwRateManuallyEdited) {
    setExchangeRateStatus('최신 공식 기준환율 확인 중...', 'loading');
  }

  try {
    const response = await fetchWithTimeout(OFFICIAL_EXCHANGE_RATE_URL, 8000);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const data = normalizeLatestExchangeRate(await response.json());
    saveExchangeRateCache(data);
    applyOfficialExchangeRate(data, { force, requestValue, source: 'network' });
  } catch (error) {
    if (force || (!state.usdKrwRateManuallyEdited && elements.usdKrwRate.value === requestValue)) {
      const cache = readExchangeRateCache();
      if (isFreshExchangeRateCache(cache)) {
        setExchangeRateStatus(`${cache.date} 기준 · 저장된 공식 기준환율 · 최신 확인 실패`, 'cache');
      } else {
        setExchangeRateStatus('자동 조회 실패 · 현재 입력값을 유지합니다.', 'error');
      }
    }
    console.warn(`Official exchange rate could not be loaded: ${error.message}`);
  } finally {
    if (elements.btnRefreshExchangeRate) {
      elements.btnRefreshExchangeRate.disabled = false;
      elements.btnRefreshExchangeRate.removeAttribute('aria-busy');
    }
  }
}

function initializeOfficialExchangeRate() {
  const cache = readExchangeRateCache();
  if (isFreshExchangeRateCache(cache)) {
    applyOfficialExchangeRate(cache, { requestValue: elements.usdKrwRate?.value, source: 'cache' });
  }
  refreshOfficialExchangeRate();
}

function getHistoricalCacheKey(ticker, period) {
  return `${HISTORICAL_CACHE_PREFIX}:${ticker}:${period}`;
}

function saveHistoricalCache(ticker, period, data) {
  try {
    const cacheData = {
      savedAt: Date.now(),
      data: {
        ...data,
        ohlc: [] // Keep cache compact; historical prices are enough for calibration.
      }
    };
    localStorage.setItem(getHistoricalCacheKey(ticker, period), JSON.stringify(cacheData));
  } catch (error) {
    console.warn(`Cache save skipped for ${ticker}: ${error.message}`);
  }
}

function loadHistoricalCache(ticker, period) {
  try {
    const raw = localStorage.getItem(getHistoricalCacheKey(ticker, period));
    if (!raw) return null;
    const cacheData = JSON.parse(raw);
    if (!cacheData?.data || Date.now() - cacheData.savedAt > HISTORICAL_CACHE_MAX_AGE_MS) return null;
    if (!hasDailyHistoricalCadence(cacheData.data.dates) ||
        new Set(cacheData.data.dates).size !== cacheData.data.dates.length ||
        cacheData.data.prices?.length !== cacheData.data.dates.length ||
        !cacheData.data.prices.every(price => Number.isFinite(price) && price > 0)) {
      localStorage.removeItem(getHistoricalCacheKey(ticker, period));
      console.warn(`Sparse historical cache discarded for ${ticker}.`);
      return null;
    }
    return {
      ...cacheData.data,
      shortName: `${cacheData.data.shortName || ticker} (캐시)`
    };
  } catch (error) {
    console.warn(`Cache load skipped for ${ticker}: ${error.message}`);
    return null;
  }
}

function getHistoricalCadence(dates) {
  const timestamps = (Array.isArray(dates) ? dates : [])
    .map(date => Date.parse(date))
    .filter(Number.isFinite)
    .sort((a, b) => a - b);
  if (timestamps.length < 2) return { spanYears: 0, rowsPerYear: 0 };
  const spanYears = (timestamps[timestamps.length - 1] - timestamps[0]) / (86400000 * 365.25);
  return {
    spanYears,
    rowsPerYear: spanYears > 0 ? (timestamps.length - 1) / spanYears : 0
  };
}

function hasDailyHistoricalCadence(dates) {
  const cadence = getHistoricalCadence(dates);
  return cadence.rowsPerYear >= 100;
}

function buildHistoricalResult(ticker, rawRows, requestedYears, shortName) {
  rawRows = [...new Map(rawRows
    .filter(row => Number.isFinite(Date.parse(row.date)) && Number.isFinite(row.price) && row.price > 0)
    .map(row => [row.date, row])).values()];
  if (rawRows.length < 2) throw new Error(`${ticker}: 유효한 종가가 2개 미만입니다.`);

  rawRows.sort((a, b) => a.date.localeCompare(b.date));
  const rawDates = rawRows.map(row => row.date);
  if (!hasDailyHistoricalCadence(rawDates)) {
    const cadence = getHistoricalCadence(rawDates);
    throw new Error(`일봉 대신 성긴 데이터가 반환되었습니다. (${cadence.rowsPerYear.toFixed(1)}개/년)`);
  }
  const firstDate = rawRows[0].date;
  const lastDate = rawRows[rawRows.length - 1].date;
  const availableYears = Math.max(0, (new Date(lastDate) - new Date(firstDate)) / (1000 * 60 * 60 * 24 * 365.25));
  const insufficient = requestedYears !== null && availableYears + 0.05 < requestedYears;
  const cutoffDate = requestedYears && !insufficient
    ? new Date(new Date(lastDate).setFullYear(new Date(lastDate).getFullYear() - requestedYears)).toISOString().split('T')[0]
    : null;
  const filteredRows = cutoffDate ? rawRows.filter(row => row.date >= cutoffDate) : rawRows;

  return {
    ticker,
    dates: filteredRows.map(row => row.date),
    prices: filteredRows.map(row => row.price),
    ohlc: filteredRows.filter(row => row.ohlc).map(row => row.ohlc),
    shortName,
    coverage: {
      availableYears,
      requestedYears,
      insufficient,
      autoMaxApplied: insufficient,
      firstDate,
      lastDate
    }
  };
}

function buildYahooChartRequest(apiTicker, period, nowMs = Date.now()) {
  const normalizedPeriod = String(period || '10y');
  const requestedYears = normalizedPeriod.endsWith('y') ? parseInt(normalizedPeriod, 10) : null;
  const useExplicitDates = normalizedPeriod === 'max' || (requestedYears !== null && requestedYears > 10);
  let query;

  if (useExplicitDates) {
    const period2 = Math.floor(nowMs / 1000) + 86400;
    let period1 = 0;
    if (requestedYears !== null) {
      const startDate = new Date(nowMs);
      startDate.setUTCFullYear(startDate.getUTCFullYear() - requestedYears);
      period1 = Math.floor(startDate.getTime() / 1000);
    }
    query = `period1=${period1}&period2=${period2}&interval=1d&events=history&includeAdjustedClose=true`;
  } else {
    query = `range=${encodeURIComponent(normalizedPeriod)}&interval=1d&events=history&includeAdjustedClose=true`;
  }

  const encodedTicker = encodeURIComponent(apiTicker);
  return {
    requestedYears,
    targetUrl: `https://query1.finance.yahoo.com/v8/finance/chart/${encodedTicker}?${query}`,
    proxyUrl: `/api/market-data?provider=yahoo&ticker=${encodedTicker}&${query}`
  };
}

function getStooqSymbol(ticker) {
  const symbol = ticker.trim().toUpperCase();
  if (symbol === 'BTC' || symbol === 'BTC-USD') return 'btcusd';
  if (symbol.endsWith('-USD')) return symbol.replace('-USD', '').toLowerCase();
  return `${symbol.toLowerCase().replace('.', '-')}.us`;
}

function parseStooqCsv(csvText) {
  const lines = csvText.trim().split(/\r?\n/);
  if (lines.length < 2 || /no data/i.test(csvText)) {
    throw new Error('No Stooq data');
  }

  const rawRows = [];
  for (let i = 1; i < lines.length; i++) {
    const [date, open, high, low, close] = lines[i].split(',');
    const closeValue = parseFloat(close);
    if (!date || !Number.isFinite(closeValue)) continue;

    const o = parseFloat(open);
    const h = parseFloat(high);
    const l = parseFloat(low);
    rawRows.push({
      date,
      price: closeValue,
      ohlc: Number.isFinite(o) && Number.isFinite(h) && Number.isFinite(l)
        ? { time: date, open: o, high: h, low: l, close: closeValue }
        : null
    });
  }
  return rawRows;
}

function canUseMarketDataFunction() {
  return ['http:', 'https:'].includes(location.protocol) && !location.hostname.endsWith('.github.io');
}

async function fetchTickerHistoricalDataFromStooq(ticker, period, requestedYears) {
  const stooqSymbol = getStooqSymbol(ticker);
  const targetUrl = `https://stooq.com/q/d/l/?s=${encodeURIComponent(stooqSymbol)}&i=d`;
  const loaders = [
    ...(canUseMarketDataFunction() ? [() => `/api/market-data?provider=stooq&ticker=${encodeURIComponent(ticker)}`] : []),
    url => url,
    url => `https://corsproxy.io/?${encodeURIComponent(url)}`,
    url => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`
  ];

  let lastError = null;
  for (let i = 0; i < loaders.length; i++) {
    try {
      const response = await fetchWithTimeout(loaders[i](targetUrl));
      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      const rawRows = parseStooqCsv(await response.text());
      return buildHistoricalResult(ticker, rawRows, requestedYears, `${ticker.replace('-USD', '')} (Stooq)`);
    } catch (e) {
      lastError = e;
      const message = e.name === 'AbortError' ? '요청 시간 초과' : e.message;
      console.warn(`Stooq loader ${i + 1} failed for ${ticker}: ${message}`);
    }
  }

  const finalMessage = lastError?.name === 'AbortError' ? '요청 시간 초과' : (lastError?.message || 'Unknown Stooq error');
  throw new Error(finalMessage);
}

function createSyntheticLeveragedResult(ticker, fetchedResults) {
  const map = {
    QLD: { base: 'QQQ', multiplier: 2 },
    TQQQ: { base: 'QQQ', multiplier: 3 },
    USD: { base: 'SOXX', multiplier: 2 },
    SOXL: { base: 'SOXX', multiplier: 3 }
  };
  const config = map[ticker.toUpperCase()];
  if (!config) return null;

  const baseResult = fetchedResults.find(result => result.ticker === config.base);
  if (!baseResult || baseResult.prices.length < 2) return null;

  const syntheticPrices = [100];
  const expenseRate = Math.max(0, Math.min(0.2,
    (getCalibrationPortfolio().find(asset => asset.ticker === ticker)?.expenseRatio || 0) / 100));
  const dailyFeeFactor = Math.pow(1 - expenseRate, 1 / 252);
  for (let i = 1; i < baseResult.prices.length; i++) {
    const dailyReturn = (baseResult.prices[i] / baseResult.prices[i - 1]) - 1;
    const leveragedReturn = Math.max(-0.95, dailyReturn * config.multiplier);
    syntheticPrices.push(syntheticPrices[syntheticPrices.length - 1] * (1 + leveragedReturn) * dailyFeeFactor);
  }

  return {
    ticker,
    dates: [...baseResult.dates],
    prices: syntheticPrices,
    ohlc: [],
    shortName: `${ticker} 합성 데이터 (${config.base} ${config.multiplier}x)`,
    coverage: {
      ...baseResult.coverage,
      synthetic: true,
      sourceTicker: config.base,
      leverage: config.multiplier
    }
  };
}

// Fetch historical data for a ticker using CORS proxy (includes OHLC for candlestick charts)
async function fetchTickerHistoricalData(ticker, period) {
  // Translate ticker names
  let apiTicker = ticker.trim().toUpperCase();
  if (apiTicker === 'BTC' || apiTicker === '^BTC') {
    apiTicker = 'BTC-USD';
  }
  
  const yahooRequest = buildYahooChartRequest(apiTicker, period);
  const proxies = [
    ...(canUseMarketDataFunction() ? [() => yahooRequest.proxyUrl] : []),
    url => `https://proxy.cors.dev/${url}`,
    url => `https://corsproxy.io/?${encodeURIComponent(url)}`,
    url => `https://api.allorigins.win/raw?url=${encodeURIComponent(url)}`
  ];
  
  const requestedYears = yahooRequest.requestedYears;
  const targetUrl = yahooRequest.targetUrl;
  
  let lastError = null;
  for (let i = 0; i < proxies.length; i++) {
    try {
      const proxiedUrl = proxies[i](targetUrl);
      const response = await fetchWithTimeout(proxiedUrl);
      if (!response.ok) throw new Error(`HTTP error ${response.status}`);
      const data = await response.json();
      
      const chart = data.chart?.result?.[0];
      if (!chart) throw new Error("No chart data in Yahoo response");
      
      const timestamps = chart.timestamp || [];
      const quotes = chart.indicators?.quote?.[0] || {};
      const adjClose = chart.indicators?.adjclose?.[0]?.adjclose || quotes.close || [];
      const opens = quotes.open || [];
      const highs = quotes.high || [];
      const lows = quotes.low || [];
      const closes = quotes.close || [];
      
      const rawRows = [];
      
      for (let j = 0; j < timestamps.length; j++) {
        if (adjClose[j] !== null && adjClose[j] !== undefined && !isNaN(adjClose[j])) {
          const dateStr = new Date(timestamps[j] * 1000).toISOString().split('T')[0];
          const row = { date: dateStr, price: adjClose[j], ohlc: null };
          
          // Verify and save OHLC for candlestick chart
          if (opens[j] !== null && highs[j] !== null && lows[j] !== null && closes[j] !== null &&
              opens[j] !== undefined && highs[j] !== undefined && lows[j] !== undefined && closes[j] !== undefined) {
            row.ohlc = {
              time: dateStr,
              open: opens[j],
              high: highs[j],
              low: lows[j],
              close: closes[j]
            };
          }
          rawRows.push(row);
        }
      }
      
      // Get shortName from metadata
      const shortName = chart.meta?.shortName || ticker;
      const result = buildHistoricalResult(ticker, rawRows, requestedYears, shortName);
      saveHistoricalCache(ticker, period, result);
      return result;
    } catch (e) {
      const message = e.name === 'AbortError' ? '요청 시간 초과' : e.message;
      console.warn(`Proxy ${i + 1} failed for ${ticker}: ${message}`);
      lastError = e;
    }
  }

  try {
    console.warn(`Yahoo fetch failed for ${ticker}. Trying Stooq fallback...`);
    const fallbackData = await fetchTickerHistoricalDataFromStooq(ticker, period, requestedYears);
    saveHistoricalCache(ticker, period, fallbackData);
    return fallbackData;
  } catch (fallbackError) {
    const cachedData = loadHistoricalCache(ticker, period);
    if (cachedData) {
      console.warn(`Using cached historical data for ${ticker}.`);
      return cachedData;
    }
    const yahooMessage = lastError?.name === 'AbortError' ? '요청 시간 초과' : (lastError?.message || 'Unknown network error');
    const fallbackMessage = fallbackError?.name === 'AbortError' ? '요청 시간 초과' : (fallbackError?.message || 'Unknown fallback error');
    throw new Error(`${ticker} · Yahoo 실패: ${yahooMessage} / Stooq 실패: ${fallbackMessage} / 캐시 없음`);
  }
}

// Step 1: Calibrate Parameters from Historical Data
async function calibrateParameters() {
  state.assetUniverse = getAssetUniverse();
  const calibrationPortfolio = getCalibrationPortfolio();
  if (calibrationPortfolio.length === 0) {
    alert("포트폴리오에 자산이 없습니다.");
    return;
  }
  
  const portfolioTotals = getActivePortfolios().map(portfolio => ({
    portfolio,
    total: portfolio.assets.reduce((sum, asset) => sum + asset.allocation, 0)
  }));
  const invalidPortfolio = portfolioTotals.find(item => !isAllocationTotalValid(item.total));
  const allocationsValid = !invalidPortfolio;
  if (invalidPortfolio) {
    alert(`포트폴리오 ${invalidPortfolio.portfolio.id} 비중 합계가 100%이어야 시뮬레이션을 실행할 수 있습니다. (현재: ${invalidPortfolio.total}%)`);
    // but we can still fetch parameters
  }
  
  const period = elements.historicalPeriod.value;
  invalidateSimulationResults();
  showLoading(true, "차트 데이터 수집 중...", "각 자산별 실제 과거 종가를 다운로드 중입니다...", true);
  
  elements.statusDot.className = 'status-dot loading';
  elements.statusText.innerText = '야후 파이낸스 데이터 로딩 중...';
  elements.btnCalibrate.disabled = true;
  elements.btnRunSimulation.disabled = true;
  let phase = '데이터 수집';

  try {
    const fetchedResults = [];
    for (let i = 0; i < calibrationPortfolio.length; i++) {
      const asset = calibrationPortfolio[i];
      const progress = Math.round((i / calibrationPortfolio.length) * 100);
      elements.progressBarFill.style.width = `${progress}%`;
      elements.statusText.innerText = `${asset.ticker} 다운로드 중...`;
      elements.loadingSubtext.innerText = `${i + 1}/${calibrationPortfolio.length}: ${asset.ticker} 과거 차트 데이터 요청 중입니다. Yahoo가 실패하면 Stooq로 자동 우회합니다.`;
      let data;
      try {
        data = await fetchTickerHistoricalData(asset.ticker, period);
      } catch (fetchError) {
        data = createSyntheticLeveragedResult(asset.ticker, fetchedResults);
        if (!data) throw fetchError;
        console.warn(`${asset.ticker} data fetch failed. Using synthetic leveraged data instead.`);
        elements.loadingSubtext.innerText = `${asset.ticker} 실제 데이터 수집 실패. 기초자산 기반 합성 데이터로 대체했습니다.`;
      }
      fetchedResults.push(data);
      // update company name if generic
      if (asset.name.includes("Stock") || asset.name.includes("Cryptocurrency")) {
        asset.name = data.shortName;
      }
    }
    elements.progressBarFill.style.width = '100%';
    
    // Store in state
    state.historicalPrices = {};
    state.historicalCoverage = {};
    fetchedResults.forEach(res => {
      state.historicalPrices[res.ticker] = {
        dates: res.dates,
        prices: res.prices,
        ohlc: res.ohlc
      };
      state.historicalCoverage[res.ticker] = res.coverage;
    });
    
    phase = '상수값 계산 및 보정';
    // Align price dates across all assets (Common Period)
    alignDatesAndPrices();
    
    // Calculate statistical returns, volatilities, and correlations
    calculateStatistics();
    
    // Populate GUI Table
    renderParametersTable();
    
    // Draw Correlation Heatmap
    renderCorrelationHeatmap();
    calibrateModelToHistoricalPeriod();
    
    elements.statusDot.className = 'status-dot active';
    elements.statusText.innerText = '상수값 추출 완료. 모수가 정상적으로 세팅되었습니다.';
    
    // Enable simulation button if total weight is 100
    if (allocationsValid) {
      elements.btnRunSimulation.disabled = false;
      elements.statusText.innerText += ' [2단계: 가격 예측 실행] 버튼을 눌러 시뮬레이션을 실행하세요.';
    } else {
      elements.btnRunSimulation.disabled = true;
      elements.statusText.innerText += ' (시뮬레이션을 하려면 포트폴리오 비중 합계를 100%로 맞춰주세요.)';
    }
    
    renderTickers(); // update names in ticker list
    updateAllocationPieChart();
    
  } catch (error) {
    console.error(error);
    elements.btnRunSimulation.disabled = true;
    elements.statusDot.className = 'status-dot error';
    elements.statusText.innerText = `${phase} 실패: ${error.message}. 다시 시도하거나 '값 직접 수정 (수동)'으로 입력해 주세요.`;
    
    // Automatically toggle manual mode on fail
    state.manualModeActive = false;
    toggleManualEditor();
  } finally {
    showLoading(false);
    elements.btnCalibrate.disabled = false;
  }
}

// Align dates of historical datasets using intersection
function alignDatesAndPrices() {
  const tickers = Object.keys(state.historicalPrices);
  if (tickers.length === 0) return;
  
  // Find intersection of all date arrays
  let commonDates = [...state.historicalPrices[tickers[0]].dates];
  
  for (let i = 1; i < tickers.length; i++) {
    const tickerDates = new Set(state.historicalPrices[tickers[i]].dates);
    commonDates = commonDates.filter(d => tickerDates.has(d));
  }
  
  if (commonDates.length < 30) {
    throw new Error('종목 간 공통 거래일이 30일 미만입니다. 분석기간이나 티커 구성을 조정해주세요.');
  }
  if (!hasDailyHistoricalCadence(commonDates)) {
    throw new Error('종목 간 공통 일봉이 너무 성깁니다. 거래일이 비슷한 티커로 다시 추출해주세요.');
  }
  
  state.alignedDates = commonDates;
  
  // Create aligned price arrays
  state.alignedPrices = {};
  tickers.forEach(ticker => {
    const origDates = state.historicalPrices[ticker].dates;
    const origPrices = state.historicalPrices[ticker].prices;
    
    // Date to Price map
    const dateMap = {};
    for (let i = 0; i < origDates.length; i++) {
      dateMap[origDates[i]] = origPrices[i];
    }
    
    const alignedPricesArr = new Float64Array(commonDates.length);
    for (let i = 0; i < commonDates.length; i++) {
      const d = commonDates[i];
      alignedPricesArr[i] = dateMap[d];
    }
    
    state.alignedPrices[ticker] = alignedPricesArr;
  });
  
  const startD = commonDates[0];
  const endD = commonDates[commonDates.length - 1];
  elements.calibrationPeriodInfo.innerText = `차트 기준 기간: ${startD} ~ ${endD} (${tickers.length}개 종목 정렬됨)`;
}

// Calculate parameters (Returns, Volatilities, Correlation matrix)
function calculateStatistics() {
  const tickers = getCalibrationPortfolio().map(a => a.ticker);
  const N = state.alignedDates.length;
  if (N <= 1) return;
  
  const returns = {};
  const grossReturns = {};
  const means = {};
  const stdDevs = {};
  const cagrVals = {};
  const grossCagrVals = {};
  
  // 1. Calculate Daily Log Returns
  tickers.forEach(ticker => {
    const prices = state.alignedPrices[ticker];
    const logRets = new Float64Array(N - 1);
    const grossLogRets = new Float64Array(N - 1);
    const expenseRate = Math.max(0, Math.min(0.2,
      (getCalibrationPortfolio().find(asset => asset.ticker === ticker)?.expenseRatio || 0) / 100));
    const dailyFeeLog = Math.log(1 - expenseRate) / 252;
    let sum = 0;
    
    for (let t = 1; t < N; t++) {
      logRets[t - 1] = Math.log(prices[t] / prices[t - 1]);
      grossLogRets[t - 1] = logRets[t - 1] - dailyFeeLog;
      sum += logRets[t - 1];
    }
    
    returns[ticker] = logRets;
    grossReturns[ticker] = grossLogRets;
    const mean = sum / (N - 1);
    means[ticker] = mean;
    
    let sqSum = 0;
    for (let t = 0; t < N - 1; t++) {
      const diff = logRets[t] - mean;
      sqSum += diff * diff;
    }
    const variance = sqSum / (N - 2);
    stdDevs[ticker] = Math.sqrt(variance);
    
    // CAGR calculation from start to end price
    const startPrice = prices[0];
    const endPrice = prices[N - 1];
    const startDateObj = new Date(state.alignedDates[0]);
    const endDateObj = new Date(state.alignedDates[N - 1]);
    const diffYears = (endDateObj - startDateObj) / (1000 * 60 * 60 * 24 * 365.25);
    
    cagrVals[ticker] = diffYears > 0.05 ? Math.pow(endPrice / startPrice, 1 / diffYears) - 1 : mean * 252;
    grossCagrVals[ticker] = (1 + cagrVals[ticker]) / Math.max(0.0001, 1 - expenseRate) - 1;
  });
  
  // 2. Correlation Matrix
  const M = tickers.length;
  const corrMatrix = Array.from({ length: M }, () => new Float64Array(M));
  
  for (let i = 0; i < M; i++) {
    for (let j = 0; j < M; j++) {
      if (i === j) {
        corrMatrix[i][j] = 1.0;
        continue;
      }
      
      const t1 = tickers[i];
      const t2 = tickers[j];
      const ret1 = returns[t1];
      const ret2 = returns[t2];
      const mean1 = means[t1];
      const mean2 = means[t2];
      
      let covSum = 0;
      let varSum1 = 0;
      let varSum2 = 0;
      
      for (let t = 0; t < N - 1; t++) {
        const d1 = ret1[t] - mean1;
        const d2 = ret2[t] - mean2;
        covSum += d1 * d2;
        varSum1 += d1 * d1;
        varSum2 += d2 * d2;
      }
      
      corrMatrix[i][j] = varSum1 > 0 && varSum2 > 0 ? covSum / Math.sqrt(varSum1 * varSum2) : 0;
    }
  }
  
  state.correlationMatrix = corrMatrix;
  state.historicalReturnRows = [];
  state.historicalGrossReturnRows = [];
  for (let t = 0; t < N - 1; t++) {
    state.historicalReturnRows.push(tickers.map(ticker => Math.exp(returns[ticker][t]) - 1));
    state.historicalGrossReturnRows.push(tickers.map(ticker => Math.exp(grossReturns[ticker][t]) - 1));
  }
  
  // 3. Store calibrated parameters
  getCalibrationPortfolio().forEach((asset, index) => {
    const t = asset.ticker;
    const annualVol = stdDevs[t] * Math.sqrt(252);
    const netCagr = cagrVals[t];
    const grossCagr = grossCagrVals[t];
    const dailyReturns = state.historicalReturnRows.map(row => row[index]);
    const dailyMean = dailyReturns.reduce((sum, value) => sum + value, 0) / dailyReturns.length;
    const dailyVariance = dailyReturns.reduce((sum, value) => sum + (value - dailyMean) ** 2, 0) / (dailyReturns.length - 1);
    
    state.calibratedParams[t] = {
      cagr: grossCagr,
      netCagr,
      expenseRatio: asset.expenseRatio || 0,
      volatility: annualVol,
      dailyMean,
      dailyVolatility: Math.sqrt(dailyVariance),
      startDate: state.alignedDates[0],
      endDate: state.alignedDates[N - 1]
    };
  });
}

function hashSeed(value) {
  let hash = 2166136261;
  const text = String(value || 'KS2026');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

function createSeededRandom(seed) {
  let value = seed >>> 0;
  return function seededRandom() {
    value += 0x6D2B79F5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomNormal(random = Math.random) {
  let u = 0;
  let v = 0;
  while (u === 0) u = random();
  while (v === 0) v = random();
  return Math.sqrt(-2.0 * Math.log(u)) * Math.cos(2.0 * Math.PI * v);
}

function calculatePathMetrics(values, years, periodsPerYear) {
  if (!values || values.length < 2 || years <= 0) return { cagr: 0, volatility: 0, maxDrawdown: 0 };

  const returns = [];
  let peak = values[0];
  let maxDrawdown = 0;

  for (let i = 1; i < values.length; i++) {
    const prev = values[i - 1];
    const current = values[i];
    if (prev > 0) returns.push((current / prev) - 1);
    if (current > peak) peak = current;
    const drawdown = peak > 0 ? (current - peak) / peak : 0;
    if (drawdown < maxDrawdown) maxDrawdown = drawdown;
  }

  const cagr = values[0] > 0 && values[values.length - 1] > 0
    ? Math.pow(values[values.length - 1] / values[0], 1 / years) - 1
    : -1;
  const mean = returns.reduce((sum, value) => sum + value, 0) / Math.max(1, returns.length);
  const variance = returns.length > 1
    ? returns.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / (returns.length - 1)
    : 0;

  return { cagr, volatility: Math.sqrt(variance) * Math.sqrt(periodsPerYear), maxDrawdown };
}

function calculateElapsedYears(startDate, endDate, fallbackPeriods = 0) {
  const startMs = Date.parse(startDate);
  const endMs = Date.parse(endDate);
  const calendarYears = Number.isFinite(startMs) && Number.isFinite(endMs) && endMs > startMs
    ? (endMs - startMs) / (86400000 * 365.25)
    : 0;
  return calendarYears > 0 ? calendarYears : Math.max(0, fallbackPeriods) / 252;
}

function shouldRebalance(periodIndex, frequency, periodsPerYear) {
  if (frequency === 'none') return false;
  const interval = frequency === 'monthly'
    ? Math.max(1, Math.round(periodsPerYear / 12))
    : frequency === 'quarterly'
      ? Math.max(1, Math.round(periodsPerYear / 4))
      : periodsPerYear;
  return periodIndex % interval === 0;
}

function getHistoricalPortfolioMetrics(returnRows = state.historicalReturnRows, startDate = null, endDate = null) {
  if (returnRows.length < 30) return null;

  const allocations = mapPortfolioToUniverse(state.portfolios.A);
  const assetValues = Float64Array.from(allocations);
  const values = [1];
  const rebalanceFrequency = elements.rebalanceFreq.value;

  returnRows.forEach((row, rowIndex) => {
    let value = 0;
    for (let i = 0; i < assetValues.length; i++) {
      assetValues[i] *= Math.max(0.0001, 1 + (row[i] || 0));
      value += assetValues[i];
    }
    if (shouldRebalance(rowIndex + 1, rebalanceFrequency, 252) && value > 0) {
      for (let i = 0; i < assetValues.length; i++) assetValues[i] = value * allocations[i];
    }
    values.push(value);
  });

  const years = calculateElapsedYears(startDate, endDate, returnRows.length);
  return { ...calculatePathMetrics(values, years, 252), years };
}

function buildCalibrationInputs(returnRows) {
  const numAssets = getCalibrationPortfolio().length;
  const means = new Float64Array(numAssets);
  const volatilities = new Float64Array(numAssets);
  const logRows = returnRows.map(row => row.map(value => Math.log(Math.max(0.0001, 1 + (value || 0)))));

  for (let i = 0; i < numAssets; i++) {
    const series = logRows.map(row => row[i]);
    const mean = series.reduce((sum, value) => sum + value, 0) / Math.max(1, series.length);
    const variance = series.length > 1
      ? series.reduce((sum, value) => sum + Math.pow(value - mean, 2), 0) / (series.length - 1)
      : 0;
    means[i] = mean * 21;
    volatilities[i] = Math.sqrt(variance) * Math.sqrt(21);
  }

  const correlation = Array.from({ length: numAssets }, () => new Float64Array(numAssets));
  for (let i = 0; i < numAssets; i++) {
    for (let j = 0; j < numAssets; j++) {
      if (i === j) {
        correlation[i][j] = 1;
        continue;
      }
      let covariance = 0;
      let varianceI = 0;
      let varianceJ = 0;
      const meanI = means[i] / 21;
      const meanJ = means[j] / 21;
      for (const row of logRows) {
        const diffI = row[i] - meanI;
        const diffJ = row[j] - meanJ;
        covariance += diffI * diffJ;
        varianceI += diffI * diffI;
        varianceJ += diffJ * diffJ;
      }
      correlation[i][j] = varianceI > 0 && varianceJ > 0
        ? covariance / Math.sqrt(varianceI * varianceJ)
        : 0;
    }
  }
  return { means, volatilities, correlation };
}

function getPercentileFromArray(values, percentile) {
  if (!values.length) return 0;
  const sorted = [...values].sort((a, b) => a - b);
  const index = (sorted.length - 1) * (percentile / 100);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function simulateHistoricalCalibrationPaths(model, years, numPaths = 500, sourceRows = state.historicalReturnRows, calibrationInputs = null) {
  const allocations = mapPortfolioToUniverse(state.portfolios.A);
  const numAssets = allocations.length;
  const numMonths = Math.max(1, Math.round(years * 12));
  const tradingDaysPerMonth = 21;
  const bootstrapBlockDays = Math.min(63, Math.floor(sourceRows.length / tradingDaysPerMonth) * tradingDaysPerMonth);
  const random = createSeededRandom(hashSeed(`${elements.simulationSeed?.value || 'KS2026'}:calibration:${model}`));
  const monthlyFeeFactors = getCalibrationPortfolio().map(asset => {
    const rate = Math.max(0, Math.min(0.2, (asset.expenseRatio || 0) / 100));
    return Math.pow(1 - rate, 1 / 12);
  });
  const useBootstrap = model === 'bootstrap' && sourceRows.length >= tradingDaysPerMonth;
  const means = calibrationInputs ? Array.from(calibrationInputs.means) : [];
  const volatilities = calibrationInputs ? Array.from(calibrationInputs.volatilities) : [];

  if (!calibrationInputs) {
    getCalibrationPortfolio().forEach(asset => {
      const params = state.calibratedParams[asset.ticker];
      const safeCagr = Math.max(-0.95, params?.cagr || 0);
      means.push(Math.log(1 + safeCagr) / 12);
      volatilities.push((params?.volatility || 0) / Math.sqrt(12));
    });
  }

  const stableCorrelation = getStableCholeskyFactor(calibrationInputs?.correlation || state.correlationMatrix);
  const L = stableCorrelation.factor;

  const cagrValues = [];
  const volatilityValues = [];
  const drawdownValues = [];

  for (let path = 0; path < numPaths; path++) {
    const values = [1];
    const assetValues = Float64Array.from(allocations);
    let bootstrapBlockStart = -1;
    let bootstrapBlockOffset = bootstrapBlockDays;

    for (let m = 0; m < numMonths; m++) {
      const returnFactors = new Float64Array(numAssets);
      if (useBootstrap) {
        if (bootstrapBlockOffset + tradingDaysPerMonth > bootstrapBlockDays) {
          const maxStart = Math.max(0, sourceRows.length - bootstrapBlockDays);
          bootstrapBlockStart = Math.floor(random() * (maxStart + 1));
          bootstrapBlockOffset = 0;
        }
        const start = bootstrapBlockStart + bootstrapBlockOffset;
        bootstrapBlockOffset += tradingDaysPerMonth;
        for (let i = 0; i < numAssets; i++) returnFactors[i] = 1;
        for (let d = 0; d < tradingDaysPerMonth; d++) {
          const row = sourceRows[start + d];
          for (let i = 0; i < numAssets; i++) {
            returnFactors[i] *= Math.max(0.0001, 1 + (row[i] || 0));
          }
        }
      } else {
        const randNormalVec = new Float64Array(numAssets);
        for (let i = 0; i < numAssets; i++) randNormalVec[i] = randomNormal(random);
        for (let i = 0; i < numAssets; i++) {
          let z = 0;
          for (let j = 0; j <= i; j++) z += L[i][j] * randNormalVec[j];
          returnFactors[i] = Math.exp(means[i] + volatilities[i] * z);
        }
      }

      for (let i = 0; i < numAssets; i++) returnFactors[i] *= monthlyFeeFactors[i];

      let value = 0;
      for (let i = 0; i < numAssets; i++) {
        assetValues[i] *= Math.max(0.0001, returnFactors[i]);
        value += assetValues[i];
      }
      if (shouldRebalance(m + 1, elements.rebalanceFreq.value, 12) && value > 0) {
        for (let i = 0; i < numAssets; i++) assetValues[i] = value * allocations[i];
      }
      values.push(value);
    }

    const metrics = calculatePathMetrics(values, numMonths / 12, 12);
    cagrValues.push(metrics.cagr);
    volatilityValues.push(metrics.volatility);
    drawdownValues.push(metrics.maxDrawdown);
  }

  return {
    cagr: getPercentileFromArray(cagrValues, 50),
    volatility: getPercentileFromArray(volatilityValues, 50),
    maxDrawdown: getPercentileFromArray(drawdownValues, 50)
  };
}

function recommendConservativeAdjustments(actual, simulated) {
  let returnHaircut = 0;
  if (simulated.cagr > 0) {
    returnHaircut = actual.cagr > 0 ? 1 - (actual.cagr / simulated.cagr) : 0.65;
  }
  const highReturnFloor = actual.cagr > 0.15 ? 0.35 : actual.cagr > 0.08 ? 0.2 : 0;
  returnHaircut = Math.max(returnHaircut, highReturnFloor);
  returnHaircut = Math.max(0, Math.min(0.85, returnHaircut));

  const volRatio = simulated.volatility > 0 ? actual.volatility / simulated.volatility : 1;
  const mddRatio = Math.abs(simulated.maxDrawdown) > 0.001
    ? Math.abs(actual.maxDrawdown) / Math.abs(simulated.maxDrawdown)
    : 1;
  const volatilityMultiplier = Math.max(1, Math.min(2.5, Math.max(volRatio, mddRatio) * 1.05));

  return { returnHaircut, volatilityMultiplier };
}

function calibrateModelToHistoricalPeriod() {
  if (!elements.modelCalibrationPanel || state.historicalReturnRows.length < 30) return;

  const canHoldOut = state.historicalReturnRows.length >= 252;
  const splitIndex = canHoldOut ? Math.floor(state.historicalReturnRows.length * 0.7) : state.historicalReturnRows.length;
  const trainingRows = state.historicalReturnRows.slice(0, splitIndex);
  const trainingGrossRows = state.historicalGrossReturnRows.slice(0, splitIndex);
  const validationRows = canHoldOut ? state.historicalReturnRows.slice(splitIndex) : state.historicalReturnRows;
  const validationStartDate = canHoldOut ? state.alignedDates[splitIndex] : state.alignedDates[0];
  const validationEndDate = state.alignedDates[state.alignedDates.length - 1];
  const actual = getHistoricalPortfolioMetrics(validationRows, validationStartDate, validationEndDate);
  if (!actual) return;

  const model = elements.simulationModel.value;
  if (model === 'bootstrap' && trainingGrossRows.length < 21) return;
  const calibrationInputs = buildCalibrationInputs(trainingGrossRows);
  const simulated = simulateHistoricalCalibrationPaths(model, actual.years, 500, trainingGrossRows, calibrationInputs);
  const recommended = recommendConservativeAdjustments(actual, simulated);

  elements.returnHaircut.value = Math.round(recommended.returnHaircut * 100 / 5) * 5;
  elements.volatilityMultiplier.value = recommended.volatilityMultiplier.toFixed(2);

  const modelName = model === 'bootstrap' ? '역사적 복원 추출' : '통계 기반 GBM';
  elements.modelCalibrationSummary.innerHTML = `
    <strong>${modelName}</strong>을 과거 자료의 앞 ${canHoldOut ? '70%' : '전체'}로 구성하고,
    ${canHoldOut ? `뒤 30%(${actual.years.toFixed(1)}년)` : `${actual.years.toFixed(1)}년 전체 구간`}의 실제 포트폴리오와 비교해 보수 보정값을 적용했습니다.
  `;

  const statItems = [
    { label: '실제 과거 CAGR', value: fmtPct(actual.cagr) },
    { label: '시뮬 중앙 CAGR', value: fmtPct(simulated.cagr) },
    { label: '실제 변동성', value: fmtPct(actual.volatility) },
    { label: '시뮬 변동성', value: fmtPct(simulated.volatility) },
    { label: '실제 최대낙폭', value: fmtPct(actual.maxDrawdown) },
    { label: '시뮬 최대낙폭', value: fmtPct(simulated.maxDrawdown) },
    { label: '적용 수익 할인', value: `${elements.returnHaircut.value}%` },
    { label: '적용 변동성 배율', value: `${elements.volatilityMultiplier.value}x` }
  ];

  elements.modelCalibrationStats.innerHTML = statItems.map(item => `
    <div class="calibration-stat-card">
      <span>${item.label}</span>
      <strong>${item.value}</strong>
    </div>
  `).join('');
  invalidateSimulationResults();
}

// Render Parameters summary table
function renderParametersTable() {
  if (Object.keys(state.calibratedParams).length === 0) return;
  elements.parametersTableBody.innerHTML = '';
  const riskFree = parseFloat(elements.riskFreeRate.value) / 100;
  const dailyBenchmark = Math.expm1(Math.log1p(riskFree) / 252);
  
  getCalibrationPortfolio().forEach(asset => {
    const params = state.calibratedParams[asset.ticker];
    if (!params) return;
    
    const row = document.createElement('tr');
    
    const coverage = state.historicalCoverage[asset.ticker];
    const coverageNote = coverage?.synthetic
      ? ` * ${coverage.sourceTicker} ${coverage.leverage}x 합성 데이터`
      : (coverage?.autoMaxApplied ? ` * 자동 Max 적용: 최대 ${coverage.availableYears.toFixed(1)}년 데이터` : '');
    const displaySymbol = asset.ticker.replace('-USD', '') + (coverage?.insufficient ? '*' : '');
    const cagrFormatted = ((params.netCagr ?? params.cagr) * 100).toFixed(2) + '%';
    const volFormatted = (params.volatility * 100).toFixed(2) + '%';
    let sharpe = params.sharpe;
    if (Number.isFinite(params.dailyMean)) {
      sharpe = params.dailyVolatility > 0 ? (params.dailyMean - dailyBenchmark) * Math.sqrt(252) / params.dailyVolatility : 0;
    } else if (params.startDate === '수동입력') {
      sharpe = params.volatility > 0 ? ((params.netCagr ?? params.cagr) - riskFree) / params.volatility : 0;
    }
    const sharpeFormatted = formatFinite(sharpe, fmtNum);
    const allocationA = state.portfolios.A.find(item => item.ticker === asset.ticker)?.allocation || 0;
    const allocationB = state.portfolioBEnabled
      ? (state.portfolios.B.find(item => item.ticker === asset.ticker)?.allocation || 0)
      : null;
    const allocationText = allocationB === null ? `${allocationA}%` : `A ${allocationA}% / B ${allocationB}%`;
    
    row.innerHTML = `
      <td class="ticker-symbol" style="color:var(--accent-cyan); cursor:pointer; text-decoration:underline;" title="클릭하여 실제 캔들 차트 조회">${displaySymbol}</td>
      <td style="font-size:0.8rem; color:var(--color-text-secondary); max-width:220px; overflow:hidden; line-height:1.35;" title="${asset.name}${coverageNote}">${asset.name}${coverageNote ? `<span class="coverage-note">${coverageNote.trim()}</span>` : ''}</td>
      <td style="text-align: right; font-weight:600; color:var(--accent-emerald);">${cagrFormatted}</td>
      <td style="text-align: right; color:var(--color-text-secondary);">${volFormatted}</td>
      <td style="text-align: right; font-weight:500;">${sharpeFormatted}</td>
      <td style="text-align: right; font-weight:600; color:var(--accent-indigo);">${allocationText}</td>
    `;
    
    // Add click handler to ticker cell for Candlestick Modal
    row.querySelector('.ticker-symbol').addEventListener('click', () => {
      showCandlestickChart(asset.ticker);
    });
    
    elements.parametersTableBody.appendChild(row);
  });
}

// Render Correlation Heatmap Grid
function renderCorrelationHeatmap() {
  const M = getCalibrationPortfolio().length;
  elements.heatmapGrid.innerHTML = '';
  elements.heatmapLabels.innerHTML = '';
  
  if (M === 0) return;

  const calibrationPortfolio = getCalibrationPortfolio();
  const visiblePortfolio = calibrationPortfolio.filter(asset => state.calibratedParams[asset.ticker]);
  const labels = visiblePortfolio.map(asset => asset.ticker.replace('-USD', ''));
  const matrix = visiblePortfolio.map(asset => {
    const sourceIndex = calibrationPortfolio.findIndex(item => item.ticker === asset.ticker);
    return visiblePortfolio.map(other => {
      const targetIndex = calibrationPortfolio.findIndex(item => item.ticker === other.ticker);
      return state.correlationMatrix[sourceIndex]?.[targetIndex] ?? 0;
    });
  });
  const N = labels.length;
  if (N === 0) return;
  
  // Setup grid columns
  elements.heatmapGrid.style.gridTemplateColumns = `minmax(56px, 0.8fr) repeat(${N}, minmax(46px, 1fr))`;
  elements.heatmapGrid.classList.add('with-axis-labels');

  const corner = document.createElement('div');
  corner.className = 'heatmap-axis-corner';
  elements.heatmapGrid.appendChild(corner);

  labels.forEach(ticker => {
    const label = document.createElement('div');
    label.className = 'heatmap-axis-label heatmap-axis-top';
    label.innerText = ticker;
    label.title = ticker;
    elements.heatmapGrid.appendChild(label);
  });
  
  for (let i = 0; i < N; i++) {
    const rowLabel = document.createElement('div');
    rowLabel.className = 'heatmap-axis-label heatmap-axis-left';
    rowLabel.innerText = labels[i];
    rowLabel.title = labels[i];
    elements.heatmapGrid.appendChild(rowLabel);

    for (let j = 0; j < N; j++) {
      const coef = matrix[i][j];
      const cell = document.createElement('div');
      cell.className = 'heatmap-cell';
      cell.innerText = coef.toFixed(2);
      
      // Compute color
      // positive -> Cyan/Blue, negative -> Rose, neutral -> transparent
      let bgColor = 'rgba(30, 41, 59, 0.45)';
      if (coef > 0) {
        // interpolate cyan
        bgColor = `rgba(6, 182, 212, ${coef.toFixed(2) * 0.85})`;
      } else if (coef < 0) {
        // interpolate rose
        bgColor = `rgba(244, 63, 94, ${Math.abs(coef).toFixed(2) * 0.85})`;
      }
      
      cell.style.background = bgColor;
      
      const t1 = labels[i];
      const t2 = labels[j];
      cell.title = `${t1} & ${t2}: ${coef.toFixed(4)}`;
      
      elements.heatmapGrid.appendChild(cell);
    }
  }
  
  elements.heatmapLabels.innerHTML = '<span>가로/세로 축은 티커이며, 각 칸은 두 자산의 과거 수익률 상관계수입니다.</span>';
}

// Toggle Manual Parameter Override Panel
function toggleManualEditor() {
  state.manualModeActive = !state.manualModeActive;
  
  if (state.manualModeActive) {
    elements.manualDataEditor.classList.add('active');
    elements.btnToggleManual.innerText = '수동 끄기';
    
    // Populate manual inputs
    elements.manualInputsContainer.innerHTML = '';
    getCalibrationPortfolio().forEach((asset, index) => {
      const p = state.calibratedParams[asset.ticker] || { cagr: 0.1, netCagr: 0.1, volatility: 0.2 };
      const row = document.createElement('div');
      row.style.display = 'grid';
      row.style.gridTemplateColumns = '1.2fr 1fr 1fr';
      row.style.gap = '0.75rem';
      row.style.alignItems = 'center';
      row.style.background = 'rgba(255,255,255,0.02)';
      row.style.padding = '0.5rem';
      row.style.borderRadius = '6px';
      
      row.innerHTML = `
        <div style="font-weight:700; color:var(--accent-cyan);">${asset.ticker.replace('-USD', '')}</div>
        <div class="input-container input-with-suffix">
          <input type="number" class="manual-cagr-input" data-ticker="${asset.ticker}" value="${((p.netCagr ?? p.cagr) * 100).toFixed(2)}" step="0.1">
          <span class="suffix">%</span>
        </div>
        <div class="input-container input-with-suffix">
          <input type="number" class="manual-vol-input" data-ticker="${asset.ticker}" value="${(p.volatility * 100).toFixed(2)}" step="0.1">
          <span class="suffix">%</span>
        </div>
      `;
      elements.manualInputsContainer.appendChild(row);
    });
  } else {
    elements.manualDataEditor.classList.remove('active');
    elements.btnToggleManual.innerText = '값 직접 수정 (수동)';
  }
}

// Apply Manual Overrides
function applyManualParams() {
  const cagrInputs = elements.manualInputsContainer.querySelectorAll('.manual-cagr-input');
  const volInputs = elements.manualInputsContainer.querySelectorAll('.manual-vol-input');
  const riskFreeRateVal = parseFloat(elements.riskFreeRate.value) / 100;

  const hasInvalidInput = Array.from(cagrInputs).some((input, index) => {
    const cagr = parseFloat(input.value);
    const volatility = parseFloat(volInputs[index]?.value);
    return !Number.isFinite(cagr) || cagr <= -100 || !Number.isFinite(volatility) || volatility < 0;
  });
  if (!cagrInputs.length || hasInvalidInput || !Number.isFinite(riskFreeRateVal) || riskFreeRateVal <= -1) {
    alert('수동 CAGR은 -100%보다 커야 하며, 변동성은 0% 이상이어야 합니다. 빈칸과 무위험 이자율도 확인해주세요.');
    return;
  }
  
  cagrInputs.forEach((input, index) => {
    const ticker = input.getAttribute('data-ticker');
    const customCAGR = parseFloat(input.value) / 100;
    const customVol = parseFloat(volInputs[index].value) / 100;
    
    state.calibratedParams[ticker] = { startDate: '수동입력', endDate: '수동입력' };
    
    const asset = getCalibrationPortfolio().find(item => item.ticker === ticker);
    const expenseRate = Math.max(0, Math.min(0.2, (asset?.expenseRatio || 0) / 100));
    state.calibratedParams[ticker].netCagr = customCAGR;
    state.calibratedParams[ticker].cagr = (1 + customCAGR) / Math.max(0.0001, 1 - expenseRate) - 1;
    state.calibratedParams[ticker].expenseRatio = asset?.expenseRatio || 0;
    state.calibratedParams[ticker].volatility = customVol;
    state.calibratedParams[ticker].sharpe = customVol > 0 ? (customCAGR - riskFreeRateVal) / customVol : 0;
  });
  
  // Set correlation matrix to diagonal identity if not populated
  if (state.correlationMatrix.length === 0) {
    const M = getCalibrationPortfolio().length;
    state.correlationMatrix = Array.from({ length: M }, () => new Float64Array(M));
    for (let i = 0; i < M; i++) {
      for (let j = 0; j < M; j++) {
        state.correlationMatrix[i][j] = i === j ? 1.0 : 0.0;
      }
    }
  }
  
  elements.simulationModel.value = 'statistical';
  invalidateSimulationResults();
  // Re-render parameters UI
  renderParametersTable();
  renderCorrelationHeatmap();
  
  elements.statusDot.className = 'status-dot active';
  elements.statusText.innerText = '수동 설정 모수가 반영되었습니다. 통계 기반 모델(GBM)로 실행할 수 있습니다.';
  elements.btnRunSimulation.disabled = false;
  
  toggleManualEditor();
}

// Cholesky factor matrix generation (Safe, checks positive-definiteness)
function getCholeskyFactor(matrix) {
  const n = matrix.length;
  const L = Array.from({ length: n }, () => new Float64Array(n));
  
  // Add a tiny regularization to diagonal for numerical stability
  const regMatrix = Array.from({ length: n }, (_, i) => {
    const row = new Float64Array(n);
    for (let j = 0; j < n; j++) {
      row[j] = matrix[i][j];
    }
    row[i] += 1e-5; // add diagonal load
    return row;
  });
  
  for (let i = 0; i < n; i++) {
    for (let j = 0; j <= i; j++) {
      let sum = 0;
      for (let k = 0; k < j; k++) {
        sum += L[i][k] * L[j][k];
      }
      
      if (i === j) {
        const val = regMatrix[i][i] - sum;
        if (val <= 0) {
          return null;
        }
        L[i][j] = Math.sqrt(val);
      } else {
        L[i][j] = (regMatrix[i][j] - sum) / L[j][j];
      }
    }
  }
  return L;
}

function getStableCholeskyFactor(matrix) {
  const n = matrix.length;
  for (let attempt = 0; attempt <= 20; attempt++) {
    const shrinkage = attempt / 20;
    const candidate = Array.from({ length: n }, (_, i) => {
      const row = new Float64Array(n);
      for (let j = 0; j < n; j++) {
        const source = Number.isFinite(matrix[i]?.[j]) ? matrix[i][j] : 0;
        row[j] = i === j ? 1 : source * (1 - shrinkage);
      }
      return row;
    });
    const factor = getCholeskyFactor(candidate);
    if (factor) return { factor, shrinkage };
  }
  throw new Error('상관행렬을 안정화할 수 없습니다. 1단계 데이터를 다시 추출해주세요.');
}

function calculateTotalInvested() {
  const years = parseInt(elements.simulationPeriod.value, 10) || 0;
  const initialAmountVal = parseFloat(elements.initialAmount.value) || 0;
  const cashflowTypeVal = elements.cashflowType.value;
  const usdKrwRate = Math.max(1, parseFloat(elements.usdKrwRate?.value) || DEFAULT_USD_KRW_RATE);
  const rawCashflowAmount = parseFloat(elements.cashflowAmount.value) || 0;
  const cashflowAmountVal = elements.cashflowCurrency?.value === 'KRW' ? rawCashflowAmount / usdKrwRate : rawCashflowAmount;
  const cashflowFreqVal = elements.cashflowFreq.value;
  const inflationAdjustedVal = elements.inflationAdjusted.value === 'yes';
  const inflationRateVal = (parseFloat(elements.inflationRate.value) || 0) / 100;
  const monthlyInflation = Math.pow(1 + inflationRateVal, 1 / 12) - 1;
  const numMonths = years * 12;

  let totalInvested = initialAmountVal;
  if (cashflowTypeVal !== 'contribute' || cashflowAmountVal <= 0) {
    return totalInvested;
  }

  const retirementStartMonth = elements.retirementEnabled?.value === 'yes'
    ? Math.max(0, (parseInt(elements.retirementStartYear?.value, 10) || 0) * 12)
    : numMonths;
  for (let m = 1; m <= Math.min(numMonths, retirementStartMonth); m++) {
    const isCashflowMonth = cashflowFreqVal === 'monthly' || (cashflowFreqVal === 'annually' && m % 12 === 0);
    if (!isCashflowMonth) continue;
    const inflationMultiplier = inflationAdjustedVal ? Math.pow(1 + monthlyInflation, m) : 1.0;
    totalInvested += cashflowAmountVal * inflationMultiplier;
  }

  return totalInvested;
}

function buildCrashSettings() {
  const enabled = elements.stressMode?.value === 'recurring';
  const ticker = elements.crashTicker?.value || 'QQQ';
  const tickerIndex = getCalibrationPortfolio().findIndex(asset => asset.ticker === ticker);
  const intervalYears = Math.max(1, parseFloat(elements.crashIntervalYears?.value) || 7);
  const dropPct = Math.max(0, Math.min(0.95, (parseFloat(elements.crashDropPct?.value) || 0) / 100));
  const impacts = state.correlationMatrix.map(row => {
    const corr = tickerIndex >= 0 ? row[tickerIndex] : 0;
    return Math.max(0, Math.min(1, Number.isFinite(corr) ? corr : 0));
  });
  if (tickerIndex >= 0) impacts[tickerIndex] = 1;

  return { enabled, ticker, tickerIndex, intervalYears, dropPct, impacts };
}

function buildStressSettings(crashSettings) {
  const mode = elements.stressMode?.value || 'none';
  const universe = getCalibrationPortfolio();
  const benchmarkIndex = Math.max(0, universe.findIndex(asset => asset.ticker === 'QQQ'));
  const benchmarkVol = Math.max(0.0001, state.calibratedParams[universe[benchmarkIndex]?.ticker]?.volatility || 0.2);
  const sensitivities = universe.map((asset, index) => {
    const volatility = state.calibratedParams[asset.ticker]?.volatility || benchmarkVol;
    const correlation = index === benchmarkIndex ? 1 : Math.max(0.25, state.correlationMatrix[index]?.[benchmarkIndex] || 0.25);
    return Math.max(0.1, Math.min(5, (volatility / benchmarkVol) * correlation));
  });
  return {
    mode,
    preset: elements.historicalCrisisPreset?.value || 'gfc',
    startYear: parseInt(elements.historicalCrisisStartYear?.value, 10) || 1,
    sensitivities,
    recurring: crashSettings
  };
}

function buildAdvancedSettings() {
  const goalEnabled = elements.goalEnabled?.value === 'yes';
  return {
    cashflowCurrency: elements.cashflowType?.value === 'none' ? 'USD' : (elements.cashflowCurrency?.value || 'USD'),
    goalAmountKrw: goalEnabled ? goalEokToKrw(elements.goalAmountKrw?.value) : 0,
    retirementSettings: {
      enabled: elements.retirementEnabled?.value === 'yes',
      startYear: Math.max(0, parseInt(elements.retirementStartYear?.value, 10) || 0),
      annualWithdrawalKrw: Math.max(0, parseFloat(elements.retirementWithdrawalKrw?.value) || 0),
      inflationAdjusted: elements.retirementInflationAdjusted?.value !== 'no'
    },
    taxSettings: {
      enabled: elements.taxEnabled?.value === 'yes',
      rate: Math.max(0, Math.min(0.6, (parseFloat(elements.taxRate?.value) || 0) / 100))
    }
  };
}

function getConservativeAdjustments() {
  const returnHaircut = Math.max(0, Math.min(0.9, (parseFloat(elements.returnHaircut?.value) || 0) / 100));
  const volatilityMultiplier = Math.max(0.5, Math.min(3, parseFloat(elements.volatilityMultiplier?.value) || 1));
  return { returnHaircut, volatilityMultiplier };
}

function isAllocationTotalValid(total) {
  return Number.isFinite(total) && Math.abs(total - 100) < 0.01;
}

function validateSimulationResults(results) {
  const primary = results?.portfolios?.A || results;
  if (!primary?.summaryPercentiles?.finalBalanceNominal ||
      !primary?.percentileTrajectoriesNominal || !primary?.percentileTrajectoriesReal) {
    throw new Error('결과 데이터 구조가 올바르지 않습니다. 시뮬레이션을 다시 실행해주세요.');
  }
  return true;
}

function buildSimulationSettings() {
  const advanced = buildAdvancedSettings();
  return {
    years: parseInt(elements.simulationPeriod.value, 10),
    historicalPeriod: elements.historicalPeriod?.value,
    numPaths: parseInt(elements.simRunsCount.value, 10),
    initialAmount: parseFloat(elements.initialAmount.value),
    cashflowType: elements.cashflowType.value,
    cashflowAmount: parseFloat(elements.cashflowAmount.value) || 0,
    cashflowFreq: elements.cashflowFreq.value,
    cashflowCurrency: advanced.cashflowCurrency,
    inflationAdjusted: elements.inflationAdjusted.value === 'yes',
    inflationRate: parseFloat(elements.inflationRate.value) / 100,
    rebalanceFreq: elements.rebalanceFreq.value,
    riskFreeRate: parseFloat(elements.riskFreeRate.value) / 100,
    model: elements.simulationModel.value,
    outputPercentiles: parseOutputPercentiles(),
    seedText: elements.simulationSeed?.value || 'KS2026',
    usdKrwRate: Math.max(1, parseFloat(elements.usdKrwRate?.value) || DEFAULT_USD_KRW_RATE),
    stressMode: elements.stressMode?.value || 'none',
    historicalCrisisPreset: elements.historicalCrisisPreset?.value || 'gfc',
    historicalCrisisStartYear: parseInt(elements.historicalCrisisStartYear?.value, 10) || 1,
    crashTicker: elements.crashTicker?.value || 'QQQ',
    crashIntervalYears: parseFloat(elements.crashIntervalYears?.value) || 7,
    crashDropPct: parseFloat(elements.crashDropPct?.value) || 0,
    returnHaircut: parseFloat(elements.returnHaircut?.value) || 0,
    volatilityMultiplier: parseFloat(elements.volatilityMultiplier?.value) || 1,
    goalAmountKrw: advanced.goalAmountKrw,
    retirementSettings: advanced.retirementSettings,
    taxSettings: advanced.taxSettings,
    portfolioBEnabled: state.portfolioBEnabled,
    portfolios: Object.fromEntries(getActivePortfolios().map(item => [item.id, item.assets.map(asset => ({ ...asset }))])),
    portfolio: state.portfolios.A.map(asset => ({ ...asset }))
  };
}

// Step 2: Dispatch and Run Monte Carlo Simulation
function runMonteCarlo() {
  const invalidPortfolio = getActivePortfolios().find(item =>
    !isAllocationTotalValid(item.assets.reduce((sum, asset) => sum + asset.allocation, 0)));
  if (invalidPortfolio) {
    const total = invalidPortfolio.assets.reduce((sum, asset) => sum + asset.allocation, 0);
    alert(`포트폴리오 ${invalidPortfolio.id} 비중 합계가 100%이어야 합니다. (현재: ${total}%)`);
    return;
  }
  
  const settings = buildSimulationSettings();
  const { years, numPaths, initialAmount: initialAmountVal, cashflowType: cashflowTypeVal,
    cashflowAmount: cashflowAmountVal, cashflowFreq: cashflowFreqVal,
    inflationAdjusted: inflationAdjustedVal, inflationRate: inflationRateVal,
    rebalanceFreq: rebalanceFreqVal, riskFreeRate: riskFreeRateVal,
    model: simulationModelVal, outputPercentiles } = settings;
  if (!Number.isFinite(years) || years <= 0 || !Number.isFinite(numPaths) || numPaths <= 0 ||
      !Number.isFinite(initialAmountVal) || initialAmountVal <= 0 ||
      !Number.isFinite(inflationRateVal) || inflationRateVal < 0 ||
      !Number.isFinite(riskFreeRateVal) || riskFreeRateVal <= -1) {
    alert('초기자산, 기간, 횟수, 물가상승률, 무위험 이자율 입력값을 확인해주세요.');
    return;
  }
  if (settings.retirementSettings.enabled &&
      (settings.retirementSettings.startYear >= years || settings.retirementSettings.annualWithdrawalKrw <= 0)) {
    alert('은퇴 시작 연도는 시뮬레이션 기간보다 짧고, 연간 은퇴 인출액은 0원보다 커야 합니다.');
    return;
  }
  if (settings.stressMode === 'historical' && (parseInt(elements.historicalCrisisStartYear?.value, 10) || 1) > years) {
    alert('역사적 위기 시작 연도는 시뮬레이션 기간 안이어야 합니다.');
    return;
  }
  if (settings.stressMode === 'historical') {
    const crisisMonths = { dotcom: 18, gfc: 18, covid: 6 }[settings.historicalCrisisPreset] || 18;
    const crisisStartMonth = (settings.historicalCrisisStartYear - 1) * 12;
    if (crisisStartMonth + crisisMonths > years * 12) {
      alert('선택한 역사적 위기 전체 기간이 시뮬레이션 안에 들어오도록 시작 연도를 앞당겨주세요.');
      return;
    }
  }
  const universe = getCalibrationPortfolio();
  if (universe.some(asset => !state.calibratedParams[asset.ticker])) {
    alert('포트폴리오가 변경되었습니다. 1단계를 다시 실행해주세요.');
    return;
  }
  if (simulationModelVal === 'bootstrap' && state.historicalGrossReturnRows.length < 21) {
    alert('Bootstrap에는 최소 21개의 공통 일간 수익률이 필요합니다. 1단계를 다시 실행하거나 GBM을 선택해주세요.');
    return;
  }
  const totalInvestedVal = calculateTotalInvested();
  const crashSettings = buildCrashSettings();
  const stressSettings = buildStressSettings(crashSettings);
  const advancedSettings = buildAdvancedSettings();
  const conservativeAdjustments = getConservativeAdjustments();
  
  showLoading(true, "예측 시뮬레이션 수행 중...", `몬테카를로 모델을 바탕으로 ${numPaths.toLocaleString()}회 시나리오를 예측 중입니다.`, true);
  
  const modelName = simulationModelVal === 'bootstrap' ? 'Bootstrap' : 'GBM';
  showLoading(true, "시뮬레이션 실행 중...", `${modelName} 모델로 ${numPaths.toLocaleString()}개 시나리오를 계산 중입니다.`, true);
  
  // Prepare parameters for Web Worker
  const allocations = mapPortfolioToUniverse(state.portfolios.A, universe);
  const assetExpenseRates = universe.map(asset => Math.max(0, Math.min(0.2, (asset.expenseRatio || 0) / 100)));
  const portfolios = getActivePortfolios().map(item => ({
    id: item.id,
    allocations: mapPortfolioToUniverse(item.assets, universe),
    assetExpenseRates: universe.map(asset => {
      const configured = item.assets.find(candidate => candidate.ticker === asset.ticker);
      return Math.max(0, Math.min(0.2, (configured?.expenseRatio || 0) / 100));
    })
  }));
  
  // Scale annual returns and volatility to monthly returns (Log drift scale)
  const means = [];
  const volatilities = [];
  
  universe.forEach(asset => {
    const params = state.calibratedParams[asset.ticker];
    
    // Scale returns: annual CAGR → annual log return → monthly log drift
    // Math.log(1 + cagr) converts simple return to log return
    const safeCagr = Math.max(-1 + Number.EPSILON, params.cagr);
    const annualLogReturn = Math.log(1 + safeCagr);
    const adjustedAnnualLogReturn = annualLogReturn >= 0
      ? annualLogReturn * (1 - conservativeAdjustments.returnHaircut)
      : annualLogReturn * conservativeAdjustments.volatilityMultiplier;
    means.push(adjustedAnnualLogReturn / 12);
    
    // Scale volatility: annual vol / sqrt(12)
    volatilities.push((params.volatility * conservativeAdjustments.volatilityMultiplier) / Math.sqrt(12));
  });
  
  // Calculate Cholesky Decomposition Matrix L
  let stableCorrelation;
  try {
    stableCorrelation = getStableCholeskyFactor(state.correlationMatrix);
  } catch (error) {
    showLoading(false);
    elements.statusDot.className = 'status-dot error';
    elements.statusText.innerText = error.message;
    return;
  }
  const L = stableCorrelation.factor;
  if (stableCorrelation.shrinkage > 0) {
    elements.statusText.innerText = `상관행렬을 ${(stableCorrelation.shrinkage * 100).toFixed(0)}% 안정화해 시뮬레이션합니다.`;
  }
  
  // Terminate active worker if exists
  if (state.worker) {
    state.worker.terminate();
  }
  
  // Spawn Web Worker
  state.worker = new Worker('simulation-worker.js?v=3.61.0');
  
  // Send data to worker
  state.worker.postMessage({
    model: simulationModelVal,
    numPaths,
    years,
    initialAmount: initialAmountVal,
    allocations,
    means,
    volatilities,
    choleskyL: L,
    cashflowType: cashflowTypeVal,
    cashflowAmount: cashflowAmountVal,
    cashflowFreq: cashflowFreqVal,
    cashflowCurrency: advancedSettings.cashflowCurrency,
    inflationAdjusted: inflationAdjustedVal,
    inflationRate: inflationRateVal,
    rebalanceFreq: rebalanceFreqVal,
    riskFreeRate: riskFreeRateVal,
    outputPercentiles,
    historicalReturnRows: state.historicalGrossReturnRows,
    probabilityBaseAmount: totalInvestedVal,
    totalInvested: totalInvestedVal,
    crashSettings,
    stressSettings,
    conservativeAdjustments,
    seed: hashSeed(settings.seedText),
    assetExpenseRates,
    portfolios,
    usdKrwRate: settings.usdKrwRate,
    goalAmountKrw: advancedSettings.goalAmountKrw,
    retirementSettings: advancedSettings.retirementSettings,
    taxSettings: advancedSettings.taxSettings,
    settings
  });
  
  // Handle worker messages
  state.worker.onmessage = function(e) {
    const msg = e.data;
    if (msg.type === 'progress') {
      elements.progressBarFill.style.width = `${msg.progress}%`;
    } else if (msg.type === 'error') {
      showLoading(false);
      elements.statusDot.className = 'status-dot error';
      elements.statusText.innerText = msg.message;
    } else if (msg.type === 'results') {
      try {
        validateSimulationResults(msg.results);
      } catch (error) {
        showLoading(false);
        elements.statusDot.className = 'status-dot error';
        elements.statusText.innerText = error.message;
        return;
      }
      state.simulationResults = msg.results;
      state.resultPortfolioId = 'A';
      
      // Update UI panels
      displaySimulationResults();
      showLoading(false);
      
      // Scroll to results
      elements.sectionResults.style.opacity = '1';
      elements.sectionResults.style.pointerEvents = 'all';
      elements.sectionResults.scrollIntoView({ behavior: 'smooth' });
    }
  };

  state.worker.onerror = function(error) {
    showLoading(false);
    elements.statusDot.className = 'status-dot error';
    elements.statusText.innerText = `시뮬레이션 실패: ${error.message || '알 수 없는 워커 오류'}`;
  };
}

// Display simulation outputs
function displaySimulationResults() {
  const rootResults = state.simulationResults;
  if (!rootResults) return;
  if (!rootResults.portfolios?.[state.resultPortfolioId]) state.resultPortfolioId = 'A';
  const results = getSelectedPortfolioResults();
  const settings = rootResults.settings || buildSimulationSettings();
  const numPaths = settings.numPaths;
  const years = settings.years;
  const initialVal = settings.initialAmount;
  const cashflowTypeVal = settings.cashflowType;
  const cashflowAmt = settings.cashflowAmount;
  const cashflowFreqText = settings.cashflowFreq === 'annually' ? '매년' : '매월';
  const totalInvested = results.totalInvested || calculateTotalInvested();
  const crashSettings = rootResults.crashSettings || buildCrashSettings();
  const conservativeAdjustments = rootResults.conservativeAdjustments || getConservativeAdjustments();
  const resultPortfolio = settings.portfolios?.[state.resultPortfolioId] || settings.portfolio || state.portfolios.A;
  const weightedExpenseRatio = resultPortfolio.reduce((sum, asset) =>
    sum + (asset.allocation / 100) * (asset.expenseRatio || 0), 0);
  const usdKrwRate = settings.usdKrwRate || DEFAULT_USD_KRW_RATE;
  
  // Update description text
  let cashflowText = "현금 흐름 없음";
  if (cashflowTypeVal === 'contribute') {
    cashflowText = `${cashflowFreqText} ${cashflowAmt.toLocaleString()}$ 추가 납입`;
  } else if (cashflowTypeVal === 'withdraw') {
    cashflowText = `${cashflowFreqText} ${cashflowAmt.toLocaleString()}$ 자금 분할 인출`;
  }

  const stressSettings = rootResults.stressSettings || { mode: 'none' };
  const crisisNames = { dotcom: '닷컴 버블', gfc: '글로벌 금융위기', covid: '코로나 급락' };
  const crashText = stressSettings.mode === 'historical'
    ? `${crisisNames[stressSettings.preset] || stressSettings.preset} / ${stressSettings.startYear}년차 1회`
    : crashSettings.enabled
      ? `${crashSettings.ticker.replace('-USD', '')} ${Math.round(crashSettings.dropPct * 100)}% 폭락 / 평균 ${crashSettings.intervalYears}년마다`
      : '반영 안 함';
  
  elements.resultsDescriptionText.innerHTML = `
    수행기간: <strong>${years}년</strong> | 초기자본: <strong>${initialVal.toLocaleString()}$</strong> | 
    총투자금: <strong>${fmtCurrWithKrw(totalInvested)}</strong> |
    현금흐름: <strong>${cashflowText}</strong> | 
    폭락장: <strong>${crashText}</strong> |
    가중 운용보수: <strong>${weightedExpenseRatio.toFixed(3)}%</strong> |
    적용환율: <strong>1 USD = ${usdKrwRate.toLocaleString('ko-KR')}원</strong> |
    보수보정: <strong>수익 ${Math.round(conservativeAdjustments.returnHaircut * 100)}% 할인 / 변동성 ${conservativeAdjustments.volatilityMultiplier.toFixed(2)}x</strong> |
    예측 시나리오: <strong>${numPaths.toLocaleString()}개 조합</strong>
  `;
  renderComparisonSummary(rootResults);
  const hasB = Boolean(rootResults.portfolios?.B);
  if (elements.portfolioResultTabs) {
    elements.portfolioResultTabs.hidden = !hasB;
    elements.portfolioResultTabs.querySelectorAll('[data-result-portfolio]').forEach(button => {
      button.classList.toggle('active', button.dataset.resultPortfolio === state.resultPortfolioId);
    });
  }
  
  // Render Summary Percentiles Table
  renderSummaryTable();
  
  // Update Projection chart
  updateResultCharts();
  
  // Update final asset probability milestones
  renderProbabilities();
}

function getSelectedPortfolioResults() {
  const root = state.simulationResults;
  return root?.portfolios?.[state.resultPortfolioId] || root;
}

function handleResultPortfolioTab(event) {
  const button = event.target.closest('[data-result-portfolio]');
  if (!button || !state.simulationResults?.portfolios?.[button.dataset.resultPortfolio]) return;
  state.resultPortfolioId = button.dataset.resultPortfolio;
  displaySimulationResults();
}

function renderComparisonSummary(rootResults) {
  if (!elements.comparisonSummary) return;
  removeDetachedMetricHelpPanels('metricHelp-comparison-');
  const a = rootResults.portfolios?.A || rootResults;
  const b = rootResults.portfolios?.B;
  const median = result => result?.summaryPercentiles?.finalBalanceNominal?.[50] ?? 0;
  const rows = [
    ['총투자금', result => result.totalInvested || result.summaryPercentiles?.totalInvested?.[50] || 0, fmtCurrWithKrw, 'totalInvested'],
    ['최종 명목 자산', result => median(result), fmtCurrWithKrw, 'finalBalanceNominal'],
    ['최종 실질 자산', result => result.summaryPercentiles?.finalBalanceReal?.[50] || 0, fmtCurrWithKrw, 'finalBalanceReal'],
    ['최종 세후 자산', result => result.summaryPercentiles?.finalBalanceAfterTax?.[50] ?? median(result), fmtCurrWithKrw, 'finalBalanceAfterTax'],
    ['은퇴 성공률', result => result.retirementSuccessRate || 0, value => `${value.toFixed(1)}%`, 'retirementSuccess'],
    ['종료 시점 명목 목표', result => result.goalProbabilities?.terminalNominal || 0, value => `${value.toFixed(1)}%`, 'goalProbability'],
    ['기간 중 명목 목표', result => result.goalProbabilities?.everNominal || 0, value => `${value.toFixed(1)}%`, 'goalProbability'],
    ['종료 시점 실질 목표', result => result.goalProbabilities?.terminalReal || 0, value => `${value.toFixed(1)}%`, 'goalProbability'],
    ['기간 중 실질 목표', result => result.goalProbabilities?.everReal || 0, value => `${value.toFixed(1)}%`, 'goalProbability']
  ];
  const settings = rootResults.settings || {};
  const visibleRows = rows.filter((row, index) => {
    if (index === 4 && !settings.retirementSettings?.enabled) return false;
    if (index >= 5 && !(settings.goalAmountKrw > 0)) return false;
    return true;
  });
  elements.comparisonSummary.hidden = false;
  elements.comparisonSummary.innerHTML = `
    <div class="comparison-heading">핵심 결과 비교</div>
    <div class="comparison-table-wrap">
      <table class="comparison-table">
        <thead><tr><th>항목</th><th>A</th>${b ? '<th>B</th><th>B - A</th>' : ''}</tr></thead>
        <tbody>${visibleRows.map(([label, getter, formatter, helpKey], rowIndex) => {
          const aValue = getter(a);
          const bValue = b ? getter(b) : 0;
          return `<tr><td>${renderMetricLabel(label, helpKey, `comparison-${rowIndex}`)}</td><td>${formatFinite(aValue, formatter)}</td>${b ? `<td>${formatFinite(bValue, formatter)}</td><td>${formatFinite(bValue - aValue, formatter)}</td>` : ''}</tr>`;
        }).join('')}</tbody>
      </table>
    </div>
  `;
}

// Helper to format table cells
function formatFinite(value, formatter, fallback = '-') {
  const numeric = Number(value);
  return Number.isFinite(numeric) ? formatter(numeric) : fallback;
}

function renderMetricLabel(label, helpKey, instanceId) {
  const entry = getHelpEntry(helpKey);
  if (!entry) return label;
  const panelId = `metricHelp-${instanceId}-${helpKey}`;
  return `<span class="metric-label-with-help"><span>${label}</span><button type="button" class="help-btn" data-help-key="${helpKey}" aria-label="${entry.title} 설명" aria-controls="${panelId}" aria-expanded="false">?</button><span id="${panelId}" class="context-help-panel">${renderHelpPanel(entry)}</span></span>`;
}

function removeDetachedMetricHelpPanels(idPrefix) {
  document.querySelectorAll(`body > .context-help-panel[id^="${idPrefix}"]`).forEach(panel => panel.remove());
}

function fmtPct(val) {
  return (val * 100).toFixed(2) + '%';
}
function fmtCurr(val) {
  return '$' + Math.round(val).toLocaleString();
}
function getUsdKrwRate(results = state.simulationResults) {
  return state.simulationResults?.settings?.usdKrwRate || results?.settings?.usdKrwRate || Math.max(1, parseFloat(elements.usdKrwRate?.value) || DEFAULT_USD_KRW_RATE);
}
function fmtCurrWithKrw(val) {
  const usd = fmtCurr(val);
  const krw = formatKrwShort(val * getUsdKrwRate());
  return `${usd} (${krw})`;
}
function fmtAxisCompact(val) {
  if (!Number.isFinite(val) || val === 0) return '$0';
  const sign = val < 0 ? '-' : '';
  const absVal = Math.abs(val);
  const units = [
    { value: 1e12, suffix: 'T' },
    { value: 1e9, suffix: 'B' },
    { value: 1e6, suffix: 'M' },
    { value: 1e3, suffix: 'K' }
  ];

  const unit = units.find(item => absVal >= item.value);
  if (!unit) return `${sign}$${Math.round(absVal)}`;

  const scaled = absVal / unit.value;
  const digits = scaled >= 100 ? 0 : scaled >= 10 ? 1 : 2;
  return `${sign}$${scaled.toFixed(digits).replace(/\.0+$/, '').replace(/(\.\d)0$/, '$1')}${unit.suffix}`;
}
function formatKrwShort(krwValue) {
  const value = Number.isFinite(krwValue) ? krwValue : 0;
  const sign = value < 0 ? '-' : '';
  return `${sign}₩${(Math.abs(value) / 100000000).toFixed(1)}억`;
}
function fmtNum(val) {
  return val.toFixed(2);
}

function parseOutputPercentiles() {
  const values = elements.percentileIntervals.value
    .split(',')
    .map(v => Math.round(parseFloat(v.trim())))
    .filter(v => Number.isFinite(v) && v >= 0 && v <= 100);
  const unique = [...new Set(values)].sort((a, b) => a - b);
  return unique.length > 0 ? unique : [5, 10, 25, 50, 75, 90, 95];
}

function getResultPercentiles(results) {
  const requested = state.simulationResults?.settings?.outputPercentiles || results.settings?.outputPercentiles || parseOutputPercentiles();
  return requested.filter(p => results.summaryPercentiles?.finalBalanceNominal?.[p] !== undefined);
}

function getPlotPercentiles(results) {
  const available = Object.keys(results.percentileTrajectoriesNominal || {}).map(Number);
  const requested = state.simulationResults?.settings?.outputPercentiles || results.settings?.outputPercentiles || parseOutputPercentiles();
  const plotList = requested.filter(p => available.includes(p));
  return plotList.length > 0 ? plotList : available.sort((a, b) => a - b).slice(0, 7);
}

function getProjectionYBounds(trajectoryData, percentilesToPlot, logScale) {
  const values = [];
  percentilesToPlot.forEach(p => {
    (trajectoryData[p] || []).forEach(val => {
      if (Number.isFinite(val)) values.push(logScale && val <= 10 ? 10 : val);
    });
  });
  if (values.length === 0) return {};
  const min = Math.min(...values);
  const max = Math.max(...values);
  return logScale ? { min: Math.max(10, min), max } : { min: Math.min(0, min), max };
}

// Render performance summary table (percentiles)
function renderSummaryTable() {
  removeDetachedMetricHelpPanels('metricHelp-summary-');
  const results = getSelectedPortfolioResults();
  const pList = getResultPercentiles(results);
  
  // Setup header
  elements.summaryTableHeaderRow.innerHTML = `<th>성과 통계지표 (Metrics)</th>`;
  pList.forEach(p => {
    const th = document.createElement('th');
    th.style.textAlign = 'right';
    th.innerText = `${p}th Percentile`;
    elements.summaryTableHeaderRow.appendChild(th);
  });
  
  const metricsMap = [
    { label: "총투자금 (Total Invested)", key: "totalInvested", helpKey: "totalInvested", fmt: fmtCurrWithKrw, value: results.totalInvested || calculateTotalInvested() },
    { label: "연평균 수익률 (TWRR nominal)", key: "twrrNominal", helpKey: "twrrNominal", fmt: fmtPct },
    { label: "연평균 실질수익률 (TWRR real)", key: "twrrReal", helpKey: "twrrReal", fmt: fmtPct },
    { label: "최종 명목 자산액 (Portfolio End nominal)", key: "finalBalanceNominal", helpKey: "finalBalanceNominal", fmt: fmtCurrWithKrw },
    { label: "최종 실질 자산액 (Portfolio End real)", key: "finalBalanceReal", helpKey: "finalBalanceReal", fmt: fmtCurrWithKrw },
    { label: "최종 세후 자산액 (After tax)", key: "finalBalanceAfterTax", helpKey: "finalBalanceAfterTax", fmt: fmtCurrWithKrw },
    { label: "예상 세금 (Estimated tax)", key: "taxPaid", helpKey: "taxPaid", fmt: fmtCurrWithKrw },
    { label: "연평균 단리수익률 (Nominal Mean)", key: "annualMeanReturn", helpKey: "annualMeanReturn", fmt: fmtPct },
    { label: "연평균 변동성 (Annualized Volatility)", key: "annualVolatility", helpKey: "annualVolatility", fmt: fmtPct },
    { label: "포트폴리오 샤프지수 (Sharpe Ratio)", key: "sharpe", helpKey: "sharpe", fmt: fmtNum },
    { label: "포트폴리오 소르티노지수 (Sortino Ratio)", key: "sortino", helpKey: "sortino", fmt: fmtNum },
    { label: "최대 낙폭 (Maximum Drawdown nominal)", key: "maxDrawdownNominal", helpKey: "maxDrawdownNominal", fmt: fmtPct },
    { label: "최대 낙폭 (MDD excluding Cashflows)", key: "maxDrawdownExCash", helpKey: "maxDrawdownExCash", fmt: fmtPct },
    { label: "안전 은퇴인출률 (Safe Withdrawal Rate SWR)", key: "swr", helpKey: "swr", fmt: fmtPct },
    { label: "원금 보존 인출률 (PWR)", key: "pwr", helpKey: "pwr", fmt: fmtPct }
  ];
  
  elements.summaryTableBody.innerHTML = '';
  
  metricsMap.forEach(m => {
    const row = document.createElement('tr');
    
    // Highlight specific key rows
    if (m.key.includes("finalBalance") || m.key.includes("twrr")) {
      row.style.fontWeight = '700';
    }
    
    row.innerHTML = `<td>${renderMetricLabel(m.label, m.helpKey, `summary-${m.key}`)}</td>`;
    
    pList.forEach(p => {
      const val = m.value !== undefined ? m.value : results.summaryPercentiles?.[m.key]?.[p];
      let tdClass = '';
      if (m.key.includes("twrr") || m.key === "finalBalanceNominal" || m.key === "finalBalanceReal") {
        tdClass = val > 0 ? 'text-accent-green' : 'text-accent-rose';
      }
      
      const valFormatted = formatFinite(val, m.fmt);
      row.innerHTML += `<td style="text-align: right;" class="${tdClass}">${valFormatted}</td>`;
    });
    
    elements.summaryTableBody.appendChild(row);
  });
}

// Accurate probability rendering from worker-calculated final balances.
function renderProbabilities() {
  const results = getSelectedPortfolioResults();
  elements.probabilitiesContainer.innerHTML = '';

  (results.probabilities || []).forEach(m => {
    const prob = Math.max(0, Math.min(100, m.probability));
    const bar = document.createElement('div');
    bar.className = 'probability-row';
    bar.innerHTML = `
      <div class="probability-row-head">
        <span>${m.label}</span>
        <strong>${prob.toFixed(1)}%</strong>
      </div>
      <div class="allocation-progress-wrapper probability-track">
        <div class="allocation-progress-fill" style="width:${prob}%; background: var(--accent-cyan);"></div>
      </div>
    `;
    elements.probabilitiesContainer.appendChild(bar);
  });
  if (state.simulationResults?.settings?.goalAmountKrw > 0) {
    const goalLabels = [
      ['종료 시점 명목 목표', results.goalProbabilities?.terminalNominal],
      ['기간 중 명목 목표', results.goalProbabilities?.everNominal],
      ['종료 시점 실질 목표', results.goalProbabilities?.terminalReal],
      ['기간 중 실질 목표', results.goalProbabilities?.everReal]
    ];
    goalLabels.forEach(([label, value]) => {
      const probability = Math.max(0, Math.min(100, value || 0));
      const row = document.createElement('div');
      row.className = 'probability-row goal-probability-row';
      row.innerHTML = `<div class="probability-row-head"><span>${label}</span><strong>${probability.toFixed(1)}%</strong></div><div class="allocation-progress-wrapper probability-track"><div class="allocation-progress-fill" style="width:${probability}%;"></div></div>`;
      elements.probabilitiesContainer.appendChild(row);
    });
  }
}

function buildAbComparisonModel(rootResults, inflationAdjusted) {
  const a = rootResults?.portfolios?.A;
  const b = rootResults?.portfolios?.B;
  if (!a || !b) return null;

  const trajectoryKey = inflationAdjusted
    ? 'percentileTrajectoriesReal'
    : 'percentileTrajectoriesNominal';
  const aTrajectories = a[trajectoryKey];
  const bTrajectories = b[trajectoryKey];
  if (![aTrajectories, bTrajectories].every(item =>
    item && [10, 50, 90].every(percentile => Array.isArray(item[percentile])))) {
    return null;
  }

  const finalValue = values => values.length > 0 ? values[values.length - 1] : 0;
  const relativeToB = (delta, bValue) => bValue === 0 ? null : (delta / Math.abs(bValue)) * 100;
  const finalMedianA = finalValue(aTrajectories[50]);
  const finalMedianB = finalValue(bTrajectories[50]);
  const finalP10A = finalValue(aTrajectories[10]);
  const finalP10B = finalValue(bTrajectories[10]);
  const finalMedianDelta = finalMedianA - finalMedianB;
  const finalP10Delta = finalP10A - finalP10B;
  const medianMddA = a.summaryPercentiles?.maxDrawdownNominal?.[50] || 0;
  const medianMddB = b.summaryPercentiles?.maxDrawdownNominal?.[50] || 0;

  return {
    A: { lower: aTrajectories[10], median: aTrajectories[50], upper: aTrajectories[90] },
    B: { lower: bTrajectories[10], median: bTrajectories[50], upper: bTrajectories[90] },
    summary: {
      finalMedianDelta,
      finalMedianRelativePct: relativeToB(finalMedianDelta, finalMedianB),
      finalP10Delta,
      finalP10RelativePct: relativeToB(finalP10Delta, finalP10B),
      medianMddDeltaPoints: (medianMddA - medianMddB) * 100
    }
  };
}

function destroyAbComparisonCharts() {
  if (abComparisonLineChart) {
    abComparisonLineChart.destroy();
    abComparisonLineChart = null;
  }
  if (abComparisonYAxisChart) {
    abComparisonYAxisChart.destroy();
    abComparisonYAxisChart = null;
  }
}

function updateResultCharts() {
  updateProjectionChart();
  updateAbComparisonChart();
}

function renderAbComparisonSummary(summary) {
  if (!elements.abComparisonSummary) return;
  const formatDeltaAmount = value => `${value >= 0 ? '+' : '-'}${fmtCurrWithKrw(Math.abs(value))}`;
  const formatDeltaPercent = value => Number.isFinite(value)
    ? `${value >= 0 ? '+' : ''}${value.toFixed(1)}%`
    : '기준값 없음';
  const formatPoints = value => `${value >= 0 ? '+' : ''}${value.toFixed(1)}%p`;
  const amountLead = value => value >= 0 ? 'A 우위' : 'B 우위';
  const mddLead = summary.medianMddDeltaPoints >= 0 ? 'A의 낙폭이 작음' : 'B의 낙폭이 작음';

  elements.abComparisonSummary.innerHTML = `
    <div class="ab-comparison-metric">
      <span>최종 중앙값 A-B</span>
      <strong>${formatDeltaAmount(summary.finalMedianDelta)}</strong>
      <small>${amountLead(summary.finalMedianDelta)} · B 대비 ${formatDeltaPercent(summary.finalMedianRelativePct)}</small>
    </div>
    <div class="ab-comparison-metric">
      <span>최종 10백분위 A-B</span>
      <strong>${formatDeltaAmount(summary.finalP10Delta)}</strong>
      <small>${amountLead(summary.finalP10Delta)} · B 대비 ${formatDeltaPercent(summary.finalP10RelativePct)}</small>
    </div>
    <div class="ab-comparison-metric">
      <span>중앙 최대낙폭 A-B</span>
      <strong>${formatPoints(summary.medianMddDeltaPoints)}</strong>
      <small>${mddLead}</small>
    </div>
  `;
}

function updateAbComparisonChart() {
  const model = buildAbComparisonModel(
    state.simulationResults,
    Boolean(elements.chkInflationAdjusted?.checked)
  );
  destroyAbComparisonCharts();
  if (!elements.abComparisonSection) return;
  elements.abComparisonSection.hidden = !model;
  if (!model || typeof Chart === 'undefined') return;

  const logScale = Boolean(elements.chkLogScale?.checked);
  const inflationAdjusted = Boolean(elements.chkInflationAdjusted?.checked);
  const clip = values => values.map(value => logScale && value <= 10 ? 10 : value);
  const labels = model.A.median.map((_, year) => `Year ${year}`);
  const combined = {
    10: [...model.A.lower, ...model.B.lower],
    50: [...model.A.median, ...model.B.median],
    90: [...model.A.upper, ...model.B.upper]
  };
  const yBounds = getProjectionYBounds(combined, [10, 50, 90], logScale);
  const chartTextColor = getCssVar('--color-text-secondary', '#94a3b8');
  const chartGridColor = document.documentElement.getAttribute('data-theme') === 'light'
    ? 'rgba(88, 110, 120, 0.14)'
    : 'rgba(255, 255, 255, 0.06)';
  const aColor = '#16876d';
  const bColor = '#9f3448';
  const datasets = [
    { label: 'A 10%', data: clip(model.A.lower), borderColor: 'transparent', backgroundColor: 'transparent', borderWidth: 0, pointRadius: 0, tension: 0.1, fill: false },
    { label: 'A 90%', data: clip(model.A.upper), borderColor: 'transparent', backgroundColor: 'rgba(22, 135, 109, 0.16)', borderWidth: 0, pointRadius: 0, tension: 0.1, fill: '-1' },
    { label: 'A 중앙값', data: clip(model.A.median), borderColor: aColor, backgroundColor: aColor, borderWidth: 3, pointRadius: 0, tension: 0.1, fill: false },
    { label: 'B 10%', data: clip(model.B.lower), borderColor: 'transparent', backgroundColor: 'transparent', borderWidth: 0, pointRadius: 0, tension: 0.1, fill: false },
    { label: 'B 90%', data: clip(model.B.upper), borderColor: 'transparent', backgroundColor: 'rgba(159, 52, 72, 0.14)', borderWidth: 0, pointRadius: 0, tension: 0.1, fill: '-1' },
    { label: 'B 중앙값', data: clip(model.B.median), borderColor: bColor, backgroundColor: bColor, borderWidth: 3, pointRadius: 0, tension: 0.1, fill: false }
  ];

  abComparisonLineChart = new Chart(elements.abComparisonLineChart.getContext('2d'), {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          type: logScale ? 'logarithmic' : 'linear',
          min: yBounds.min,
          max: yBounds.max,
          grid: { color: chartGridColor },
          ticks: { display: false }
        },
        x: {
          title: { display: true, text: '경과 년수 (Years)', color: chartTextColor },
          grid: { display: false },
          ticks: { color: chartTextColor }
        }
      },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: context => ` ${context.dataset.label}: $${Math.round(context.raw).toLocaleString()}`
          }
        }
      }
    }
  });

  abComparisonYAxisChart = new Chart(elements.abComparisonYAxisChart.getContext('2d'), {
    type: 'line',
    data: {
      labels,
      datasets: [{ data: clip(model.A.lower), borderColor: 'transparent', pointRadius: 0 }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      events: [],
      plugins: { legend: { display: false }, tooltip: { enabled: false } },
      scales: {
        y: {
          type: logScale ? 'logarithmic' : 'linear',
          min: yBounds.min,
          max: yBounds.max,
          grid: { color: chartGridColor },
          ticks: { color: chartTextColor, callback: value => fmtAxisCompact(value) }
        },
        x: { display: false, grid: { display: false } }
      }
    }
  });

  renderAbComparisonSummary(model.summary);
}

// Update Results Line Chart
function updateProjectionChart() {
  const results = getSelectedPortfolioResults();
  if (!results) return;
  if (typeof Chart === 'undefined') {
    elements.statusText.innerText = 'Chart.js가 로드되지 않아 결과 그래프를 표시할 수 없습니다. 인터넷 연결 또는 CDN 차단 여부를 확인해주세요.';
    return;
  }
  
  const logScale = elements.chkLogScale.checked;
  const inflationAdjusted = elements.chkInflationAdjusted.checked;
  const years = state.simulationResults?.settings?.years || results.settings?.years || parseInt(elements.simulationPeriod.value, 10);
  const chartTextColor = getCssVar('--color-text-secondary', '#94a3b8');
  const chartLegendColor = getCssVar('--color-text-primary', '#f8fafc');
  const chartGridColor = document.documentElement.getAttribute('data-theme') === 'light'
    ? 'rgba(88, 110, 150, 0.12)'
    : 'rgba(255, 255, 255, 0.05)';
  
  // Pick dataset based on toggle
  const trajectoryData = inflationAdjusted ? results.percentileTrajectoriesReal : results.percentileTrajectoriesNominal;
  
  const labels = Array.from({ length: years + 1 }, (_, y) => `Year ${y}`);
  
  const percentilesToPlot = getPlotPercentiles(results);
  const yBounds = getProjectionYBounds(trajectoryData, percentilesToPlot, logScale);
  const colors = {
    5: 'rgba(244, 63, 94, 0.85)',   // Rose
    10: 'rgba(245, 158, 11, 0.85)',  // Amber
    25: 'rgba(99, 102, 241, 0.85)',  // Indigo
    50: 'rgba(6, 182, 212, 0.95)',   // Cyan (50th - median)
    75: 'rgba(16, 185, 129, 0.85)',  // Emerald
    90: 'rgba(168, 85, 247, 0.85)',  // Purple
    95: 'rgba(236, 72, 153, 0.85)'   // Pink
  };
  
  const datasets = percentilesToPlot.map(p => {
    // For Log scale, values <= 0 must be clipped (e.g. at 10$) to prevent chart crashes
    const pathValues = trajectoryData[p].map(val => logScale && val <= 10 ? 10 : val);
    
    return {
      label: `${p}th Percentile`,
      data: pathValues,
      borderColor: colors[p] || 'rgba(148, 163, 184, 0.85)',
      backgroundColor: 'transparent',
      borderWidth: p === 50 ? 3 : 1.5,
      pointRadius: 3,
      tension: 0.1
    };
  });
  
  if (projectionLineChart) {
    projectionLineChart.destroy();
  }
  if (projectionYAxisChart) {
    projectionYAxisChart.destroy();
  }
  
  const ctx = document.getElementById('projectionLineChart').getContext('2d');
  projectionLineChart = new Chart(ctx, {
    type: 'line',
    data: { labels, datasets },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      scales: {
        y: {
          type: logScale ? 'logarithmic' : 'linear',
          min: yBounds.min,
          max: yBounds.max,
          title: {
            display: true,
            text: inflationAdjusted ? '실질 자산 가치 (Inflation Adjusted, $)' : '명목 자산 가치 (Nominal Portfolio Value, $)',
            color: chartTextColor
          },
          grid: { color: chartGridColor },
          ticks: {
            display: false,
            callback: function(value) {
              return fmtAxisCompact(value);
            }
          }
        },
        x: {
          title: {
            display: true,
            text: '경과 년수 (Years)',
            color: chartTextColor
          },
          grid: { display: false },
          ticks: { color: chartTextColor }
        }
      },
      plugins: {
        legend: {
          position: 'top',
          labels: { color: chartLegendColor, font: { family: 'Plus Jakarta Sans' } }
        },
        tooltip: {
          callbacks: {
            label: function(context) {
              return ` ${context.dataset.label}: $${Math.round(context.raw).toLocaleString()}`;
            }
          }
        }
      }
    }
  });

  const yAxisCanvas = document.getElementById('projectionYAxisChart');
  if (!yAxisCanvas) return;
  projectionYAxisChart = new Chart(yAxisCanvas.getContext('2d'), {
    type: 'line',
    data: {
      labels,
      datasets: [{
        data: trajectoryData[percentilesToPlot[0]] || [],
        borderColor: 'transparent',
        pointRadius: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      animation: false,
      events: [],
      plugins: {
        legend: { display: false },
        tooltip: { enabled: false }
      },
      scales: {
        y: {
          type: logScale ? 'logarithmic' : 'linear',
          min: yBounds.min,
          max: yBounds.max,
          title: {
            display: false,
            text: '',
            color: chartTextColor
          },
          grid: { color: chartGridColor },
          ticks: {
            color: chartTextColor,
            callback: value => fmtAxisCompact(value)
          }
        },
        x: {
          display: false,
          grid: { display: false }
        }
      }
    }
  });
}

// Generate Excel-compatible CSV string and initiate browser download
function downloadCSV() {
  const results = state.simulationResults;
  if (!results) return;
  const settings = results.settings || buildSimulationSettings();
  const portfolioResults = results.portfolios || { A: results };
  
  let csv = '\uFEFF'; // Excel UTF-8 BOM
  csv += 'Monte Carlo Simulation Results Summary\n';
  csv += `Created: ${new Date().toLocaleString()}\n`;
  csv += `Initial Amount: $${settings.initialAmount}\n`;
  csv += `Simulation Period: ${settings.years} years\n`;
  csv += `Simulation Paths: ${settings.numPaths}\n`;
  csv += `Model: ${settings.model}\n`;
  csv += `Seed: ${settings.seedText}\n`;
  csv += `USD/KRW Rate: ${settings.usdKrwRate}\n`;
  csv += `Cashflow Currency: ${settings.cashflowCurrency || 'USD'}\n`;
  csv += `Goal Amount KRW: ${settings.goalAmountKrw || 0}\n`;
  csv += `Stress Mode: ${settings.stressMode || 'none'}\n`;
  csv += `Tax Rate: ${(settings.taxSettings?.rate || 0) * 100}%\n`;
  csv += `Retirement Enabled: ${settings.retirementSettings?.enabled ? 'yes' : 'no'}\n\n`;
  
  const metrics = [
    { label: "Nominal TWRR", key: "twrrNominal" },
    { label: "Real TWRR", key: "twrrReal" },
    { label: "Nominal Portfolio End Value", key: "finalBalanceNominal" },
    { label: "Real Portfolio End Value", key: "finalBalanceReal" },
    { label: "After-tax Portfolio End Value", key: "finalBalanceAfterTax" },
    { label: "Estimated Tax", key: "taxPaid" },
    { label: "Total Invested", key: "totalInvested" },
    { label: "Annualized Mean Return", key: "annualMeanReturn" },
    { label: "Annualized Volatility", key: "annualVolatility" },
    { label: "Sharpe Ratio", key: "sharpe" },
    { label: "Sortino Ratio", key: "sortino" },
    { label: "Maximum Drawdown nominal", key: "maxDrawdownNominal" },
    { label: "MDD excluding Cashflows", key: "maxDrawdownExCash" },
    { label: "Safe Withdrawal Rate (SWR)", key: "swr" },
    { label: "Perpetual Withdrawal Rate (PWR)", key: "pwr" }
  ];
  
  Object.entries(portfolioResults).forEach(([portfolioId, portfolioResult]) => {
    const pList = getResultPercentiles(portfolioResult);
    const configured = settings.portfolios?.[portfolioId] || settings.portfolio || [];
    csv += `Portfolio ${portfolioId}\n`;
    csv += 'Ticker Expense Ratios: ' + configured.map(asset => `${asset.ticker} ${asset.expenseRatio || 0}%`).join(' / ') + '\n';
    if (settings.retirementSettings?.enabled) csv += `Retirement Success: ${portfolioResult.retirementSuccessRate ?? 0}%\n`;
    csv += `Goal Probabilities: ${JSON.stringify(portfolioResult.goalProbabilities || {})}\n`;
    csv += 'Metric,' + pList.map(p => `${p}th Percentile`).join(',') + '\n';
    metrics.forEach(metric => {
      csv += `"${metric.label}",` + pList.map(p => portfolioResult.summaryPercentiles[metric.key]?.[p] ?? '').join(',') + '\n';
    });
    csv += '\nPercentile Growth Trajectories (Nominal)\n';
    csv += 'Year,' + pList.map(p => `${p}th Percentile`).join(',') + '\n';
    for (let year = 0; year <= settings.years; year++) {
      csv += `Year ${year},` + pList.map(p => portfolioResult.percentileTrajectoriesNominal[p][year]).join(',') + '\n';
    }
    csv += '\n';
  });
  
  // Download trigger
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `monte_carlo_results_${new Date().toISOString().split('T')[0]}.csv`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

// Download JSON State Backup for offline imports
function downloadJSONState() {
  if (!state.simulationResults) return;
  
  const backup = {
    version: 'V3.61',
    schemaVersion: 3.7,
    portfolio: state.portfolios.A,
    portfolios: state.portfolios,
    portfolioBEnabled: state.portfolioBEnabled,
    assetUniverse: getCalibrationPortfolio(),
    calibratedParams: state.calibratedParams,
    correlationMatrix: Array.from(state.correlationMatrix).map(row => Array.from(row)),
    historicalReturnRows: state.historicalReturnRows,
    historicalGrossReturnRows: state.historicalGrossReturnRows,
    alignedDates: state.alignedDates,
    historicalCoverage: state.historicalCoverage,
    uiSettings: {
      goalEnabled: elements.goalEnabled?.value || 'yes',
      goalAmountEok: Math.max(0, parseFloat(elements.goalAmountKrw?.value) || 0)
    },
    results: state.simulationResults,
    timestamp: new Date().toISOString()
  };
  
  const str = JSON.stringify(backup, null, 2);
  const blob = new Blob([str], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.setAttribute('href', url);
  link.setAttribute('download', `portfolio_simulation_backup_${new Date().toISOString().split('T')[0]}.json`);
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  URL.revokeObjectURL(url);
}

function applyImportedSettings(settings) {
  if (!settings) return;
  const values = [
    [elements.initialAmount, settings.initialAmount],
    [elements.historicalPeriod, settings.historicalPeriod],
    [elements.cashflowType, settings.cashflowType],
    [elements.cashflowAmount, settings.cashflowAmount],
    [elements.cashflowFreq, settings.cashflowFreq],
    [elements.cashflowCurrency, settings.cashflowCurrency || 'USD'],
    [elements.inflationAdjusted, settings.inflationAdjusted ? 'yes' : 'no'],
    [elements.inflationRate, Number.isFinite(settings.inflationRate) ? settings.inflationRate * 100 : null],
    [elements.simulationPeriod, settings.years],
    [elements.rebalanceFreq, settings.rebalanceFreq],
    [elements.riskFreeRate, Number.isFinite(settings.riskFreeRate) ? settings.riskFreeRate * 100 : null],
    [elements.percentileIntervals, settings.outputPercentiles?.join(',')],
    [elements.simRunsCount, settings.numPaths],
    [elements.simulationModel, settings.model],
    [elements.simulationSeed, settings.seedText],
    [elements.usdKrwRate, settings.usdKrwRate],
    [elements.stressMode, settings.stressMode || (settings.crashEnabled === 'yes' ? 'recurring' : 'none')],
    [elements.crashTicker, settings.crashTicker],
    [elements.crashIntervalYears, settings.crashIntervalYears],
    [elements.crashDropPct, settings.crashDropPct],
    [elements.returnHaircut, settings.returnHaircut],
    [elements.volatilityMultiplier, settings.volatilityMultiplier],
    [elements.goalEnabled, settings.goalEnabled || (settings.goalAmountKrw > 0 ? 'yes' : 'no')],
    [elements.goalAmountKrw, resolveGoalAmountEok(settings)],
    [elements.retirementEnabled, settings.retirementSettings?.enabled ? 'yes' : 'no'],
    [elements.retirementStartYear, settings.retirementSettings?.startYear],
    [elements.retirementWithdrawalKrw, settings.retirementSettings?.annualWithdrawalKrw],
    [elements.retirementInflationAdjusted, settings.retirementSettings?.inflationAdjusted === false ? 'no' : 'yes'],
    [elements.taxEnabled, settings.taxSettings?.enabled ? 'yes' : 'no'],
    [elements.taxRate, Number.isFinite(settings.taxSettings?.rate) ? settings.taxSettings.rate * 100 : 0],
    [elements.historicalCrisisPreset, settings.historicalCrisisPreset || 'gfc'],
    [elements.historicalCrisisStartYear, settings.historicalCrisisStartYear || 3]
  ];
  values.forEach(([control, value]) => {
    if (control && value !== undefined && value !== null) control.value = value;
  });
  handleCashflowTypeChange();
  updateAdvancedOptionState();
  updateSimulationCountWarning();
}

function normalizeImportedPortfolio(portfolio) {
  return portfolio.map(asset => ({
    ticker: String(asset.ticker || '').toUpperCase(),
    name: String(asset.name || asset.ticker || ''),
    allocation: Number(asset.allocation) || 0,
    expenseRatio: Math.max(0, Math.min(20,
      Number.isFinite(Number(asset.expenseRatio))
        ? Number(asset.expenseRatio)
        : (DEFAULT_PORTFOLIO.find(item => item.ticker === String(asset.ticker || '').toUpperCase())?.expenseRatio || 0)))
  }));
}

async function importJSONState(event) {
  const file = event.target.files?.[0];
  if (!file) return;
  try {
    const backup = JSON.parse(await file.text());
    const importedA = backup.portfolios?.A || backup.portfolio;
    const importedB = backup.portfolios?.B;
    if (!Array.isArray(importedA) || !backup.calibratedParams ||
        !Array.isArray(backup.correlationMatrix) || !backup.results?.summaryPercentiles) {
      throw new Error('지원되지 않는 백업 파일 형식입니다.');
    }
    const importedUniverse = Array.isArray(backup.assetUniverse)
      ? backup.assetUniverse
      : Array.from(new Map([...(importedA || []), ...(importedB || [])].map(asset => [asset.ticker, asset])).values());
    const assetCount = importedUniverse.length;
    if (assetCount === 0 || backup.correlationMatrix.length !== assetCount ||
        backup.correlationMatrix.some(row => !Array.isArray(row) || row.length !== assetCount)) {
      throw new Error('백업 파일의 포트폴리오와 상관행렬 크기가 일치하지 않습니다.');
    }

    state.portfolios.A = normalizeImportedPortfolio(importedA);
    state.portfolios.B = Array.isArray(importedB)
      ? normalizeImportedPortfolio(importedB)
      : getDefaultPortfolio('B');
    state.portfolioBEnabled = Boolean(backup.portfolioBEnabled && importedB);
    state.activePortfolioId = 'A';
    state.resultPortfolioId = 'A';
    state.portfolio = state.portfolios.A;
    state.assetUniverse = normalizeImportedPortfolio(importedUniverse);
    if (elements.enablePortfolioB) elements.enablePortfolioB.checked = state.portfolioBEnabled;
    if (elements.btnPortfolioB) elements.btnPortfolioB.disabled = !state.portfolioBEnabled;
    state.calibratedParams = backup.calibratedParams;
    state.correlationMatrix = backup.correlationMatrix.map(row => Float64Array.from(row));
    state.historicalReturnRows = Array.isArray(backup.historicalReturnRows) ? backup.historicalReturnRows : [];
    state.historicalGrossReturnRows = Array.isArray(backup.historicalGrossReturnRows)
      ? backup.historicalGrossReturnRows
      : state.historicalReturnRows;
    state.alignedDates = Array.isArray(backup.alignedDates) ? backup.alignedDates : [];
    state.historicalCoverage = backup.historicalCoverage || {};
    state.simulationResults = backup.results;

    renderTickers();
    const importedSettings = { ...backup.results.settings, ...backup.uiSettings };
    if (Number.isFinite(Number(importedSettings.usdKrwRate))) {
      state.usdKrwRateManuallyEdited = true;
    }
    applyImportedSettings(importedSettings);
    if (state.usdKrwRateManuallyEdited) {
      setExchangeRateStatus('JSON 백업에 저장된 환율을 사용합니다.', 'manual');
    }
    updateAllocationTotal();
    updateAllocationPieChart();
    renderParametersTable();
    renderCorrelationHeatmap();
    displaySimulationResults();
    elements.btnRunSimulation.disabled = !state.assetUniverse.every(asset => state.calibratedParams[asset.ticker]);
    elements.sectionResults.style.opacity = '1';
    elements.sectionResults.style.pointerEvents = 'all';
    elements.statusDot.className = 'status-dot active';
    elements.statusText.innerText = `${file.name} 백업을 불러왔습니다.`;
  } catch (error) {
    elements.statusDot.className = 'status-dot error';
    elements.statusText.innerText = `백업 불러오기 실패: ${error.message}`;
  } finally {
    event.target.value = '';
  }
}


// Modal Candlestick Chart Variables
let modalLightweightChartInstance = null;
let modalCandleSeriesInstance = null;

// Display Interactive TradingView Candlestick Chart Popup
function showCandlestickChart(ticker) {
  if (typeof LightweightCharts === 'undefined') {
    alert('캔들 차트 라이브러리가 로드되지 않았습니다. 인터넷 연결 또는 CDN 차단 여부를 확인해주세요.');
    return;
  }
  const data = state.historicalPrices[ticker];
  if (!data || !data.ohlc || data.ohlc.length === 0) {
    alert(`[${ticker.replace('-USD', '')}] 해당 분석 기간의 실제 캔들 데이터가 존재하지 않거나 수동 입력 모드입니다.`);
    return;
  }
  
  const asset = getCalibrationPortfolio().find(a => a.ticker === ticker);
  const displayName = asset ? asset.name : ticker;
  elements.modalChartTitle.innerText = `${ticker.replace('-USD', '')} 과거 캔들 차트 (${displayName})`;
  
  // Clear previous contents
  elements.modalChartContainer.innerHTML = '';
  
  // Display Modal
  elements.chartModal.style.display = 'flex';
  
  // Wait for the modal display to apply in browser layout so clientWidth is non-zero
  setTimeout(() => {
    elements.chartModal.classList.add('active');
    
    const container = elements.modalChartContainer;
    
    // Create chart canvas inside container (autoSize handles responsive width)
    modalLightweightChartInstance = LightweightCharts.createChart(container, {
      autoSize: true,
      height: 400,
      layout: {
        background: { type: 'solid', color: '#0f172a' },
        textColor: '#cbd5e1',
        fontSize: 12,
        fontFamily: 'Plus Jakarta Sans, sans-serif'
      },
      grid: {
        vertLines: { color: 'rgba(255, 255, 255, 0.05)' },
        horzLines: { color: 'rgba(255, 255, 255, 0.05)' }
      },
      crosshair: {
        mode: LightweightCharts.CrosshairMode.Normal,
      },
      rightPriceScale: {
        borderColor: 'rgba(255, 255, 255, 0.12)',
        textColor: '#cbd5e1',
      },
      timeScale: {
        borderColor: 'rgba(255, 255, 255, 0.12)',
        textColor: '#cbd5e1',
        timeVisible: true,
        secondsVisible: false
      }
    });
    
    // Add candle series
    modalCandleSeriesInstance = modalLightweightChartInstance.addCandlestickSeries({
      upColor: '#10b981',     // Green
      downColor: '#f43f5e',   // Red
      borderDownColor: '#f43f5e',
      borderUpColor: '#10b981',
      wickDownColor: '#f43f5e',
      wickUpColor: '#10b981'
    });
    
    // Safe-guard data sorting and deduplication (critical for Lightweight Charts)
    const seenDates = new Set();
    const uniqueOhlc = [];
    data.ohlc.forEach(item => {
      if (!seenDates.has(item.time)) {
        seenDates.add(item.time);
        uniqueOhlc.push(item);
      }
    });
    uniqueOhlc.sort((a, b) => a.time.localeCompare(b.time));
    
    modalCandleSeriesInstance.setData(uniqueOhlc);
    
    // Automatically fit content
    modalLightweightChartInstance.timeScale().fitContent();
    
    // autoSize:true already handles resize — no manual ResizeObserver needed
  }, 100);
}

// Close and Clean Up Modal
function closeModal() {
  elements.chartModal.classList.remove('active');
  setTimeout(() => {
    elements.chartModal.style.display = 'none';
    
    // Clean up ResizeObserver
    if (elements.modalChartContainer.resizeObserver) {
      elements.modalChartContainer.resizeObserver.disconnect();
      elements.modalChartContainer.resizeObserver = null;
    }
    
    // Properly destroy chart instance to prevent memory leak
    if (modalLightweightChartInstance) {
      modalLightweightChartInstance.remove();  // ← 메모리 해제
      modalLightweightChartInstance = null;
      modalCandleSeriesInstance = null;
    }
    elements.modalChartContainer.innerHTML = '';
  }, 300);
}
