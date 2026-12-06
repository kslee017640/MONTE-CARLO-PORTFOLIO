// simulation-worker.js
// V3.50: shared-path A/B simulation with goal, retirement, tax, and crisis scenarios.

// V3.61: correct short Bootstrap blocks, risk ratios and result aggregation.
const CRISIS_PRESETS = Object.freeze({
  dotcom: [-0.05, -0.09, -0.12, 0.04, -0.08, -0.14, 0.07, -0.11, -0.16, 0.08, -0.10, -0.06, 0.05, -0.08, -0.12, 0.06, -0.07, -0.05],
  gfc: [-0.04, -0.09, -0.12, 0.02, -0.08, -0.17, -0.10, 0.01, -0.07, -0.12, 0.08, 0.11, 0.07, 0.05, 0.04, 0.03, 0.06, 0.04],
  covid: [-0.06, -0.17, 0.12, 0.05, 0.04, 0.03]
});

self.onmessage = function(e) {
  const data = e.data || {};
  const {
    model = 'statistical',
    numPaths = 10000,
    years = 15,
    initialAmount = 10000,
    allocations = [],
    means = [],
    volatilities = [],
    choleskyL = [],
    cashflowType = 'none',
    cashflowAmount = 0,
    cashflowFreq = 'monthly',
    cashflowCurrency = 'USD',
    inflationAdjusted = false,
    inflationRate = 0.03,
    rebalanceFreq = 'annually',
    riskFreeRate = 0.03,
    outputPercentiles = [5, 10, 20, 30, 50, 75, 95],
    historicalReturnRows = [],
    probabilityBaseAmount = initialAmount,
    totalInvested = initialAmount,
    crashSettings = { enabled: false },
    stressSettings = { mode: 'none' },
    conservativeAdjustments = { returnHaircut: 0, volatilityMultiplier: 1 },
    retirementSettings = { enabled: false },
    taxSettings = { enabled: false, rate: 0 },
    goalAmountKrw = 0,
    usdKrwRate = 1520,
    seed = 2026,
    assetExpenseRates = [],
    settings = null
  } = data;

  const numAssets = means.length || allocations.length;
  const numMonths = Math.max(1, Math.round(years * 12));
  const safeFx = Math.max(0.000001, Number(usdKrwRate) || 1520);
  const monthlyInflation = Math.pow(1 + Math.max(-0.99, inflationRate), 1 / 12) - 1;
  const rF = Math.expm1(Math.log1p(riskFreeRate) / 12);
  const tradingDaysPerMonth = 21;
  const bootstrapBlockDays = Math.min(63, Math.floor(historicalReturnRows.length / tradingDaysPerMonth) * tradingDaysPerMonth);
  const useBootstrap = model === 'bootstrap' && bootstrapBlockDays >= tradingDaysPerMonth;
  if (model === 'bootstrap' && !useBootstrap) {
    self.postMessage({ type: 'error', message: 'Bootstrap에는 최소 21개의 공통 일간 수익률이 필요합니다.' });
    return;
  }
  const returnHaircut = clamp(conservativeAdjustments.returnHaircut || 0, 0, 0.9);
  const volatilityMultiplier = clamp(conservativeAdjustments.volatilityMultiplier || 1, 0.5, 3);
  const normalizedStress = normalizeStressSettings(stressSettings, crashSettings, years, numAssets);
  const portfolioDefinitions = normalizePortfolioInputs(data, numAssets, allocations, assetExpenseRates);
  const random = createSeededRandom(seed);
  const cashflowAmountUsd = convertCashflowToUsd(cashflowAmount, cashflowCurrency, safeFx);

  const resultStores = {};
  for (const definition of portfolioDefinitions) {
    resultStores[definition.id] = createResultStore(numPaths, years);
  }

  for (let pathIdx = 0; pathIdx < numPaths; pathIdx++) {
    const pathLedgers = {};
    for (const definition of portfolioDefinitions) {
      pathLedgers[definition.id] = createPathLedger(definition, initialAmount, numMonths, goalAmountKrw / safeFx);
    }

    let bootstrapBlockStart = -1;
    let bootstrapBlockOffset = bootstrapBlockDays;
    let monthsSinceCrash = 12;

    for (let month = 1; month <= numMonths; month++) {
      const market = generateMarketFactors({
        useBootstrap,
        historicalReturnRows,
        tradingDaysPerMonth,
        bootstrapBlockDays,
        bootstrapBlockStart,
        bootstrapBlockOffset,
        numAssets,
        means,
        volatilities,
        choleskyL,
        returnHaircut,
        volatilityMultiplier,
        random
      });
      bootstrapBlockStart = market.bootstrapBlockStart;
      bootstrapBlockOffset = market.bootstrapBlockOffset;
      const returnFactors = market.returnFactors;

      if (normalizedStress.mode === 'recurring') {
        if (applyRecurringCrash(returnFactors, normalizedStress, monthsSinceCrash, random)) monthsSinceCrash = 1;
        else monthsSinceCrash++;
      } else if (normalizedStress.mode === 'historical') {
        const crisisReturn = getCrisisBenchmarkReturn(normalizedStress, month);
        if (crisisReturn !== null) applyHistoricalCrisis(returnFactors, crisisReturn, normalizedStress.sensitivities);
      }

      for (const definition of portfolioDefinitions) {
        applyMarketMonth(pathLedgers[definition.id], returnFactors, month, {
          numMonths,
          cashflowType,
          cashflowAmount: cashflowAmountUsd,
          cashflowFreq,
          inflationAdjusted,
          monthlyInflation,
          rebalanceFreq,
          retirementSettings,
          taxSettings,
          usdKrwRate: safeFx
        });
      }
    }

    for (const definition of portfolioDefinitions) {
      savePathResult(
        resultStores[definition.id],
        pathLedgers[definition.id],
        pathIdx,
        { years, numMonths, inflationRate, monthlyInflation, rF, taxSettings }
      );
    }

    if ((pathIdx + 1) % Math.ceil(numPaths / 10) === 0 || pathIdx === numPaths - 1) {
      self.postMessage({ type: 'progress', progress: Math.round(((pathIdx + 1) / numPaths) * 100) });
    }
  }

  const portfolioResults = {};
  for (const definition of portfolioDefinitions) {
    portfolioResults[definition.id] = finalizePortfolioResults(resultStores[definition.id], {
      years,
      numPaths,
      inflationRate,
      outputPercentiles,
      probabilityBaseAmount,
      initialAmount,
      fallbackTotalInvested: totalInvested
    });
  }

  const primary = portfolioResults.A || portfolioResults[portfolioDefinitions[0].id];
  self.postMessage({
    type: 'results',
    results: {
      ...primary,
      portfolios: portfolioResults,
      crashSettings,
      stressSettings: normalizedStress,
      conservativeAdjustments,
      assetExpenseRates,
      retirementSettings,
      taxSettings,
      goalAmountKrw,
      usdKrwRate: safeFx,
      seed,
      settings,
      modelUsed: useBootstrap ? 'bootstrap' : 'statistical'
    }
  });
};

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, Number(value) || 0));
}

function createSeededRandom(initialSeed) {
  let value = initialSeed >>> 0;
  return function seededRandom() {
    value += 0x6D2B79F5;
    let t = value;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function randomNormal(random) {
  let u = 0;
  let v = 0;
  while (u === 0) u = random();
  while (v === 0) v = random();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

function normalizePortfolioInputs(data, numAssets, legacyAllocations, legacyExpenseRates) {
  const source = Array.isArray(data.portfolios) && data.portfolios.length
    ? data.portfolios
    : [{ id: 'A', allocations: legacyAllocations, assetExpenseRates: legacyExpenseRates }];
  const seen = new Set();
  return source.slice(0, 2).map((portfolio, index) => {
    const id = portfolio.id === 'B' && !seen.has('B') ? 'B' : (index === 0 ? 'A' : 'B');
    seen.add(id);
    const normalizedAllocations = Array.from({ length: numAssets }, (_, i) => Math.max(0, Number(portfolio.allocations?.[i]) || 0));
    const sum = normalizedAllocations.reduce((total, value) => total + value, 0) || 1;
    for (let i = 0; i < normalizedAllocations.length; i++) normalizedAllocations[i] /= sum;
    return {
      id,
      allocations: normalizedAllocations,
      monthlyCostFactors: Array.from({ length: numAssets }, (_, i) => {
        const annualRate = clamp(portfolio.assetExpenseRates?.[i] || 0, 0, 0.2);
        return Math.pow(1 - annualRate, 1 / 12);
      })
    };
  });
}

function createResultStore(numPaths, years) {
  const metricNames = [
    'finalBalanceNominal', 'finalBalanceReal', 'finalBalanceAfterTax', 'taxPaid',
    'totalInvested', 'twrrNominal', 'twrrReal', 'annualMeanReturn', 'annualVolatility',
    'sharpe', 'sortino', 'maxDrawdownNominal', 'maxDrawdownExCash', 'swr', 'pwr'
  ];
  const metrics = {};
  for (const name of metricNames) metrics[name] = new Float64Array(numPaths);
  return {
    metrics,
    annualBalances: Array.from({ length: years + 1 }, () => new Float64Array(numPaths)),
    goalTerminalNominal: 0,
    goalEverNominal: 0,
    goalTerminalReal: 0,
    goalEverReal: 0,
    retirementSuccess: 0
  };
}

function createPathLedger(definition, initialAmount, numMonths, goalAmountUsd) {
  const assetValues = new Float64Array(definition.allocations.length);
  for (let i = 0; i < assetValues.length; i++) assetValues[i] = initialAmount * definition.allocations[i];
  return {
    definition,
    initialAmount,
    assetValues,
    portfolioValue: initialAmount,
    costBasis: initialAmount,
    totalInvested: initialAmount,
    taxPaid: 0,
    retirementFailed: false,
    monthlyReturns: new Float64Array(numMonths),
    maxDrawdownNominal: 0,
    peakNominal: initialAmount,
    maxDrawdownExCash: 0,
    peakExCash: 1,
    fValueExCash: 1,
    x_t: 1,
    y_t: 0,
    safeWithdrawalRate: Infinity,
    goalAmountUsd: Math.max(0, goalAmountUsd || 0),
    goalEverNominal: initialAmount >= goalAmountUsd && goalAmountUsd > 0,
    goalEverReal: initialAmount >= goalAmountUsd && goalAmountUsd > 0,
    annualBalances: []
  };
}

function generateMarketFactors(context) {
  const {
    useBootstrap, historicalReturnRows, tradingDaysPerMonth, bootstrapBlockDays,
    numAssets, means, volatilities, choleskyL, returnHaircut, volatilityMultiplier, random
  } = context;
  let { bootstrapBlockStart, bootstrapBlockOffset } = context;
  const returnFactors = new Float64Array(numAssets);

  if (useBootstrap) {
    returnFactors.fill(1);
    if (bootstrapBlockOffset + tradingDaysPerMonth > bootstrapBlockDays) {
      const maxStartIndex = Math.max(0, historicalReturnRows.length - bootstrapBlockDays);
      bootstrapBlockStart = Math.floor(random() * (maxStartIndex + 1));
      bootstrapBlockOffset = 0;
    }
    const start = bootstrapBlockStart + bootstrapBlockOffset;
    bootstrapBlockOffset += tradingDaysPerMonth;
    for (let day = 0; day < tradingDaysPerMonth; day++) {
      const row = historicalReturnRows[start + day];
      for (let i = 0; i < numAssets; i++) returnFactors[i] *= Math.max(0.0001, 1 + (row?.[i] || 0));
    }
    for (let i = 0; i < numAssets; i++) {
      const logReturn = Math.log(Math.max(0.0001, returnFactors[i]));
      returnFactors[i] = Math.exp(logReturn >= 0 ? logReturn * (1 - returnHaircut) : logReturn * volatilityMultiplier);
    }
  } else {
    const normals = new Float64Array(numAssets);
    for (let i = 0; i < numAssets; i++) normals[i] = randomNormal(random);
    for (let i = 0; i < numAssets; i++) {
      let correlated = 0;
      for (let j = 0; j <= i; j++) correlated += (choleskyL[i]?.[j] || (i === j ? 1 : 0)) * normals[j];
      returnFactors[i] = Math.exp((means[i] || 0) + (volatilities[i] || 0) * correlated);
    }
  }
  return { returnFactors, bootstrapBlockStart, bootstrapBlockOffset };
}

function normalizeStressSettings(stressSettings, crashSettings, years, numAssets) {
  const requestedMode = stressSettings?.mode || (crashSettings?.enabled ? 'recurring' : 'none');
  const mode = ['none', 'recurring', 'historical'].includes(requestedMode) ? requestedMode : 'none';
  return {
    mode,
    preset: CRISIS_PRESETS[stressSettings?.preset] ? stressSettings.preset : 'gfc',
    startYear: clamp(stressSettings?.startYear || 1, 1, Math.max(1, years)),
    sensitivities: Array.from({ length: numAssets }, (_, i) => clamp(stressSettings?.sensitivities?.[i] ?? 1, 0, 5)),
    intervalYears: Math.max(1, Number(crashSettings?.intervalYears) || 7),
    dropPct: clamp(crashSettings?.dropPct || 0, 0, 0.95),
    impacts: Array.from({ length: numAssets }, (_, i) => clamp(crashSettings?.impacts?.[i] ?? 0, 0, 1))
  };
}

function applyRecurringCrash(returnFactors, settings, monthsSinceCrash, random) {
  const probability = 1 / (settings.intervalYears * 12 - 11);
  if (settings.dropPct <= 0 || monthsSinceCrash < 12 || random() >= probability) return false;
  for (let i = 0; i < returnFactors.length; i++) {
    returnFactors[i] *= Math.max(0.0001, 1 - settings.dropPct * settings.impacts[i]);
  }
  return true;
}

function getCrisisBenchmarkReturn(settings, monthIndex) {
  const sequence = CRISIS_PRESETS[settings.preset];
  if (!sequence) return null;
  const offset = monthIndex - ((settings.startYear - 1) * 12 + 1);
  return offset >= 0 && offset < sequence.length ? sequence[offset] : null;
}

function applyHistoricalCrisis(returnFactors, benchmarkReturn, sensitivities) {
  for (let i = 0; i < returnFactors.length; i++) {
    const sensitivity = Number.isFinite(sensitivities[i]) ? sensitivities[i] : 1;
    const adjusted = benchmarkReturn < 0
      ? benchmarkReturn * sensitivity
      : benchmarkReturn * Math.min(1.5, Math.max(0.25, sensitivity));
    returnFactors[i] = Math.max(0.05, 1 + adjusted);
  }
}

function convertCashflowToUsd(amount, currency, usdKrwRate) {
  const safeAmount = Math.max(0, Number(amount) || 0);
  return currency === 'KRW' ? safeAmount / Math.max(0.000001, usdKrwRate) : safeAmount;
}

function calculateTaxableWithdrawal(value, costBasis, requestedNet, taxRate) {
  if (value <= 0 || requestedNet <= 0) return { grossSale: 0, netAmount: 0, tax: 0, basisReduction: 0 };
  const gainRatio = Math.max(0, (value - costBasis) / value);
  const effectiveTax = gainRatio * clamp(taxRate, 0, 1);
  const desiredGross = requestedNet / Math.max(0.000001, 1 - effectiveTax);
  const grossSale = Math.min(value, desiredGross);
  const tax = grossSale * effectiveTax;
  return {
    grossSale,
    netAmount: grossSale - tax,
    tax,
    basisReduction: Math.min(costBasis, costBasis * (grossSale / value))
  };
}

function calculateAfterTaxValue(value, costBasis, taxRate) {
  const taxableGain = Math.max(0, value - costBasis);
  const tax = taxableGain * clamp(taxRate, 0, 1);
  return { value: Math.max(0, value - tax), tax };
}

function applyMarketMonth(ledger, grossReturnFactors, month, context) {
  const { definition } = ledger;
  let valueBeforeCashflow = 0;
  for (let i = 0; i < ledger.assetValues.length; i++) {
    ledger.assetValues[i] *= grossReturnFactors[i] * definition.monthlyCostFactors[i];
    valueBeforeCashflow += ledger.assetValues[i];
  }

  const previousValue = ledger.portfolioValue;
  const portfolioReturn = previousValue > 0 ? (valueBeforeCashflow - previousValue) / previousValue : 0;
  ledger.monthlyReturns[month - 1] = portfolioReturn;
  ledger.fValueExCash *= 1 + portfolioReturn;
  ledger.peakExCash = Math.max(ledger.peakExCash, ledger.fValueExCash);
  ledger.maxDrawdownExCash = Math.min(ledger.maxDrawdownExCash, ledger.peakExCash > 0 ? (ledger.fValueExCash - ledger.peakExCash) / ledger.peakExCash : 0);
  ledger.x_t *= 1 + portfolioReturn;
  const swrInflation = context.inflationAdjusted ? Math.pow(1 + context.monthlyInflation, month - 1) : 1;
  ledger.y_t = ledger.y_t * (1 + portfolioReturn) - swrInflation;
  if (ledger.y_t < -1e-8) ledger.safeWithdrawalRate = Math.min(ledger.safeWithdrawalRate, 12 * ledger.x_t / -ledger.y_t);
  ledger.portfolioValue = valueBeforeCashflow;

  const retirementEnabled = Boolean(context.retirementSettings?.enabled);
  const retirementStartMonth = Math.max(0, Math.round(Number(context.retirementSettings?.startYear) || 0) * 12);
  const inRetirement = retirementEnabled && month > retirementStartMonth;
  let flowType = context.cashflowType;
  let flowAmount = context.cashflowAmount;
  let isFlowMonth = context.cashflowFreq === 'monthly' || (context.cashflowFreq === 'annually' && month % 12 === 0);

  if (inRetirement) {
    flowType = 'withdraw';
    isFlowMonth = true;
    const annualKrw = Math.max(0, Number(context.retirementSettings.annualWithdrawalKrw) || 0);
    const retirementMonth = month - retirementStartMonth - 1;
    const inflationFactor = context.retirementSettings.inflationAdjusted
      ? Math.pow(1 + context.monthlyInflation, retirementMonth)
      : 1;
    flowAmount = (annualKrw / context.usdKrwRate / 12) * inflationFactor;
  } else if (context.inflationAdjusted) {
    flowAmount *= Math.pow(1 + context.monthlyInflation, month);
  }

  if (flowType === 'contribute' && isFlowMonth && flowAmount > 0) {
    for (let i = 0; i < ledger.assetValues.length; i++) ledger.assetValues[i] += flowAmount * definition.allocations[i];
    ledger.portfolioValue += flowAmount;
    ledger.costBasis += flowAmount;
    ledger.totalInvested += flowAmount;
  } else if (flowType === 'withdraw' && isFlowMonth && flowAmount > 0) {
    const taxRate = context.taxSettings?.enabled ? context.taxSettings.rate : 0;
    const withdrawal = calculateTaxableWithdrawal(ledger.portfolioValue, ledger.costBasis, flowAmount, taxRate);
    if (inRetirement && (withdrawal.netAmount + 1e-8 < flowAmount ||
        ledger.portfolioValue - withdrawal.grossSale <= 1e-8)) ledger.retirementFailed = true;
    if (ledger.portfolioValue > 0 && withdrawal.grossSale > 0) {
      const factor = Math.max(0, 1 - withdrawal.grossSale / ledger.portfolioValue);
      for (let i = 0; i < ledger.assetValues.length; i++) ledger.assetValues[i] *= factor;
      ledger.portfolioValue -= withdrawal.grossSale;
      ledger.costBasis = Math.max(0, ledger.costBasis - withdrawal.basisReduction);
      ledger.taxPaid += withdrawal.tax;
    }
  }

  const isRebalanceMonth = context.rebalanceFreq === 'monthly' ||
    (context.rebalanceFreq === 'quarterly' && month % 3 === 0) ||
    (context.rebalanceFreq === 'annually' && month % 12 === 0);
  if (isRebalanceMonth && ledger.portfolioValue > 0) {
    for (let i = 0; i < ledger.assetValues.length; i++) ledger.assetValues[i] = ledger.portfolioValue * definition.allocations[i];
  }

  ledger.peakNominal = Math.max(ledger.peakNominal, ledger.portfolioValue);
  ledger.maxDrawdownNominal = Math.min(ledger.maxDrawdownNominal, ledger.peakNominal > 0 ? (ledger.portfolioValue - ledger.peakNominal) / ledger.peakNominal : 0);
  if (ledger.goalAmountUsd > 0) {
    ledger.goalEverNominal ||= ledger.portfolioValue >= ledger.goalAmountUsd;
    const realValue = ledger.portfolioValue / Math.pow(1 + context.monthlyInflation, month);
    ledger.goalEverReal ||= realValue >= ledger.goalAmountUsd;
  }
  if (month % 12 === 0) ledger.annualBalances[month / 12] = ledger.portfolioValue;
}

function savePathResult(store, ledger, pathIndex, context) {
  const { metrics } = store;
  const finalBalanceNominal = ledger.portfolioValue;
  const finalBalanceReal = finalBalanceNominal / Math.pow(1 + context.inflationRate, context.years);
  const applicableTaxRate = context.taxSettings?.enabled ? context.taxSettings.rate : 0;
  const liquidation = calculateAfterTaxValue(finalBalanceNominal, ledger.costBasis, applicableTaxRate);
  const totalTax = ledger.taxPaid + liquidation.tax;

  let product = 1;
  let sum = 0;
  for (const monthlyReturn of ledger.monthlyReturns) {
    product *= 1 + monthlyReturn;
    sum += monthlyReturn;
  }
  const twrrNominal = Math.pow(Math.max(0, product), 12 / context.numMonths) - 1;
  const twrrReal = (1 + twrrNominal) / (1 + context.inflationRate) - 1;
  const meanMonthlyReturn = sum / context.numMonths;
  let sumSq = 0;
  let downsideSq = 0;
  for (const monthlyReturn of ledger.monthlyReturns) {
    sumSq += Math.pow(monthlyReturn - meanMonthlyReturn, 2);
    const downside = monthlyReturn - context.rF;
    if (downside < 0) downsideSq += downside * downside;
  }
  const annualVolatility = context.numMonths > 1 ? Math.sqrt(sumSq / (context.numMonths - 1)) * Math.sqrt(12) : 0;
  const annualDownside = Math.sqrt(downsideSq / context.numMonths) * Math.sqrt(12);
  const safeWithdrawalRate = Number.isFinite(ledger.safeWithdrawalRate) ? Math.max(0, ledger.safeWithdrawalRate) : 0;
  const endRealTarget = Math.pow(1 + context.monthlyInflation, context.numMonths);
  const perpetualWithdrawalRate = ledger.y_t < -1e-8 ? Math.max(0, 12 * ((ledger.x_t - endRealTarget) / -ledger.y_t)) : 0;

  metrics.finalBalanceNominal[pathIndex] = finalBalanceNominal;
  metrics.finalBalanceReal[pathIndex] = finalBalanceReal;
  metrics.finalBalanceAfterTax[pathIndex] = liquidation.value;
  metrics.taxPaid[pathIndex] = totalTax;
  metrics.totalInvested[pathIndex] = ledger.totalInvested;
  metrics.twrrNominal[pathIndex] = twrrNominal;
  metrics.twrrReal[pathIndex] = twrrReal;
  metrics.annualMeanReturn[pathIndex] = meanMonthlyReturn * 12;
  metrics.annualVolatility[pathIndex] = annualVolatility;
  const annualExcess = (meanMonthlyReturn - context.rF) * 12;
  metrics.sharpe[pathIndex] = annualVolatility > 0 ? annualExcess / annualVolatility : 0;
  metrics.sortino[pathIndex] = annualDownside > 0 ? annualExcess / annualDownside : 0;
  metrics.maxDrawdownNominal[pathIndex] = ledger.maxDrawdownNominal;
  metrics.maxDrawdownExCash[pathIndex] = ledger.maxDrawdownExCash;
  metrics.swr[pathIndex] = safeWithdrawalRate;
  metrics.pwr[pathIndex] = perpetualWithdrawalRate;

  store.annualBalances[0][pathIndex] = ledger.initialAmount;
  for (let year = 1; year <= context.years; year++) store.annualBalances[year][pathIndex] = ledger.annualBalances[year] ?? finalBalanceNominal;
  if (ledger.goalAmountUsd > 0) {
    if (finalBalanceNominal >= ledger.goalAmountUsd) store.goalTerminalNominal++;
    if (ledger.goalEverNominal) store.goalEverNominal++;
    if (finalBalanceReal >= ledger.goalAmountUsd) store.goalTerminalReal++;
    if (ledger.goalEverReal) store.goalEverReal++;
  }
  if (!ledger.retirementFailed) store.retirementSuccess++;
}

function getPercentile(sorted, percentile) {
  const index = (sorted.length - 1) * (percentile / 100);
  const lower = Math.floor(index);
  const upper = Math.ceil(index);
  const weight = index - lower;
  return sorted[lower] * (1 - weight) + sorted[upper] * weight;
}

function finalizePortfolioResults(store, context) {
  const percentilesToTrack = [...new Set([...context.outputPercentiles, 5, 10, 25, 50, 75, 90, 95])]
    .filter(value => Number.isFinite(value) && value >= 0 && value <= 100)
    .sort((a, b) => a - b);
  const percentileTrajectoriesNominal = {};
  const percentileTrajectoriesReal = {};
  for (const percentile of percentilesToTrack) {
    percentileTrajectoriesNominal[percentile] = [];
    percentileTrajectoriesReal[percentile] = [];
  }
  for (let year = 0; year <= context.years; year++) {
    const sorted = store.annualBalances[year].slice().sort();
    const inflationFactor = Math.pow(1 + context.inflationRate, year);
    for (const percentile of percentilesToTrack) {
      const nominal = getPercentile(sorted, percentile);
      percentileTrajectoriesNominal[percentile].push(nominal);
      percentileTrajectoriesReal[percentile].push(nominal / inflationFactor);
    }
  }

  const summaryPercentiles = {};
  const summaryLevels = [...new Set([...context.outputPercentiles, 50])];
  for (const [metric, values] of Object.entries(store.metrics)) {
    summaryPercentiles[metric] = {};
    const sorted = values.slice().sort();
    for (const percentile of summaryLevels) summaryPercentiles[metric][percentile] = getPercentile(sorted, percentile);
  }

  function probabilityAtOrAbove(target) {
    let count = 0;
    for (const value of store.metrics.finalBalanceNominal) if (value >= target) count++;
    return (count / context.numPaths) * 100;
  }
  const base = Math.max(1, context.probabilityBaseAmount || context.initialAmount);
  const probabilities = [1, 2, 5, 10, 100].map(multiplier => ({
    label: `총투자금의 ${multiplier}배 이상 (${multiplier}x)`,
    probability: probabilityAtOrAbove(base * multiplier)
  }));

  return {
    percentileTrajectoriesNominal,
    percentileTrajectoriesReal,
    summaryPercentiles,
    probabilities,
    totalInvested: summaryPercentiles.totalInvested?.[50] ?? context.fallbackTotalInvested,
    retirementSuccessRate: (store.retirementSuccess / context.numPaths) * 100,
    goalProbabilities: {
      terminalNominal: (store.goalTerminalNominal / context.numPaths) * 100,
      everNominal: (store.goalEverNominal / context.numPaths) * 100,
      terminalReal: (store.goalTerminalReal / context.numPaths) * 100,
      everReal: (store.goalEverReal / context.numPaths) * 100
    }
  };
}
