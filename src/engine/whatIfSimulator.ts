import type { DependencyGraphResult } from '../graph/types';
import { IsoTimestampSchema, type BomDependency, type JiraKey, type Severity } from '../schemas/domain';
import { ValidationError } from '../security/errors';
import {
  calculateBlastRadius,
  classifySeverity,
  computeRiskScore,
  safeIntAdd,
  safeIntMultiply,
} from './blastRadiusCalculator';
import type { BlastRadiusAssessment } from './types';
import type {
  AlternateVendorOption,
  RecommendationVerdict,
  WhatIfScenarioInput,
  WhatIfSimulationResult,
} from './whatIfTypes';

const MAX_DELAY_OVERRIDE_DAYS = 365;
const MAX_CUSTOM_EXPEDITE_COST_USD = 10_000_000;
const MAX_UNIT_PREMIUM_OVERRIDE_USD = 100_000;

function validateBoundedInt(
  value: number | undefined,
  min: number,
  max: number,
  fieldName: string,
): number | undefined {
  if (value === undefined) {
    return undefined;
  }
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < min || value > max) {
    throw new ValidationError(
      `${fieldName} must be an integer between ${String(min)} and ${String(max)}.`,
    );
  }
  return value;
}

function deduplicatePartEpicRates(
  bomDependencies: ReadonlyArray<BomDependency>,
  targetPartNumber: string,
): { readonly requiredDailyUnits: number; readonly dailyPartMarginUsd: number } {
  const normalizedPart = targetPartNumber.trim().toUpperCase();
  const byEpic = new Map<JiraKey, { dailyUnitRate: number; unitMarginUsd: number }>();

  for (const dep of bomDependencies) {
    if (dep.partNumber.trim().toUpperCase() !== normalizedPart) {
      continue;
    }
    const existing = byEpic.get(dep.epicKey);
    if (!existing) {
      byEpic.set(dep.epicKey, {
        dailyUnitRate: dep.dailyUnitRate,
        unitMarginUsd: dep.unitMarginUsd,
      });
    } else {
      existing.dailyUnitRate = Math.max(existing.dailyUnitRate, dep.dailyUnitRate);
      existing.unitMarginUsd = Math.max(existing.unitMarginUsd, dep.unitMarginUsd);
    }
  }

  let requiredDailyUnits = 0;
  let dailyPartMarginUsd = 0;

  for (const row of byEpic.values()) {
    requiredDailyUnits = safeIntAdd(requiredDailyUnits, row.dailyUnitRate);
    dailyPartMarginUsd = safeIntAdd(
      dailyPartMarginUsd,
      safeIntMultiply(row.dailyUnitRate, row.unitMarginUsd),
    );
  }

  return { requiredDailyUnits, dailyPartMarginUsd };
}

function computeBreakEvenDelayDays(params: {
  readonly vendorLeadTime: number;
  readonly coveredDailyUnits: number;
  readonly coveredDailyMarginUsd: number;
  readonly expediteFreightCostUsd: number;
  readonly effectiveUnitPremiumUsd: number;
}): number | null {
  if (params.coveredDailyUnits <= 0 || params.coveredDailyMarginUsd <= 0) {
    return null;
  }

  for (let d = 1; d <= MAX_DELAY_OVERRIDE_DAYS; d += 1) {
    if (d <= params.vendorLeadTime) {
      continue;
    }
    const daysSaved = d - params.vendorLeadTime;
    const unitsSaved = safeIntMultiply(params.coveredDailyUnits, daysSaved);
    const avoidedUsd = safeIntMultiply(params.coveredDailyMarginUsd, daysSaved);
    const unitCost = safeIntMultiply(unitsSaved, params.effectiveUnitPremiumUsd);
    const totalCost = safeIntAdd(params.expediteFreightCostUsd, unitCost);
    if (avoidedUsd - totalCost > 0) {
      return d;
    }
  }

  return null;
}

function classifyMitigatedSeverity(params: {
  readonly mitigatedRevenueAtRiskUsd: number;
  readonly mitigatedDelayDays: number;
  readonly impactedEpicCount: number;
  readonly vendorLeadTime: number;
}): Severity {
  if (params.mitigatedDelayDays === 0 || params.mitigatedRevenueAtRiskUsd === 0) {
    return 'LOW';
  }
  const score = computeRiskScore({
    revenueAtRiskUsd: params.mitigatedRevenueAtRiskUsd,
    delayDays: params.mitigatedDelayDays,
    impactedEpicCount: params.impactedEpicCount,
    maxLeadTimeDays: params.vendorLeadTime,
  });
  return classifySeverity({
    revenueAtRiskUsd: params.mitigatedRevenueAtRiskUsd,
    delayDays: params.mitigatedDelayDays,
    compositeScore: score.compositeScore,
  });
}

function determineVerdict(params: {
  readonly netSavingsUsd: number;
  readonly roiPercent: number;
  readonly daysSaved: number;
}): RecommendationVerdict {
  if (params.netSavingsUsd > 0 && params.roiPercent >= 150 && params.daysSaved >= 2) {
    return 'STRONGLY_RECOMMENDED';
  }
  if (params.netSavingsUsd > 0 && params.daysSaved >= 1) {
    return 'RECOMMENDED';
  }
  if (params.netSavingsUsd >= -5_000 && params.daysSaved >= 1) {
    return 'MARGINAL';
  }
  return 'NOT_RECOMMENDED';
}

export function simulateWhatIfScenario(params: {
  readonly graph: DependencyGraphResult;
  readonly baseline: BlastRadiusAssessment;
  readonly scenario: WhatIfScenarioInput;
  readonly vendor?: AlternateVendorOption | null;
  readonly computedAt?: string;
}): WhatIfSimulationResult {
  const delayDaysOverride = validateBoundedInt(
    params.scenario.delayDaysOverride,
    0,
    MAX_DELAY_OVERRIDE_DAYS,
    'delayDaysOverride',
  );
  const customExpediteCostUsd = validateBoundedInt(
    params.scenario.customExpediteCostUsd,
    0,
    MAX_CUSTOM_EXPEDITE_COST_USD,
    'customExpediteCostUsd',
  );
  const unitPremiumOverrideUsd = validateBoundedInt(
    params.scenario.unitPremiumOverrideUsd,
    0,
    MAX_UNIT_PREMIUM_OVERRIDE_USD,
    'unitPremiumOverrideUsd',
  );

  const computedAt = params.computedAt ?? new Date().toISOString();
  const parsedTimestamp = IsoTimestampSchema.safeParse(computedAt);
  if (!parsedTimestamp.success) {
    throw new ValidationError('computedAt must be a valid ISO-8601 timestamp.', {
      cause: parsedTimestamp.error,
    });
  }

  const effectiveBaseline =
    delayDaysOverride !== undefined
      ? calculateBlastRadius({
          graph: params.graph,
          delayDaysOverride,
          computedAt: parsedTimestamp.data,
        })
      : params.baseline;

  const vendor = params.vendor ?? null;
  const targetPartNumber =
    params.scenario.partNumber?.trim().toUpperCase() ??
    vendor?.partNumber ??
    effectiveBaseline.partImpacts[0]?.partNumber ??
    null;

  const useExpeditedFreight = params.scenario.useExpeditedFreight ?? true;

  if (!vendor) {
    const baselineDelayDays = params.baseline.effectiveDelayDays;
    const mitigatedDelayDays = effectiveBaseline.effectiveDelayDays;
    const daysSaved = Math.max(0, baselineDelayDays - mitigatedDelayDays);
    const verdict: RecommendationVerdict =
      mitigatedDelayDays > baselineDelayDays ? 'NOT_RECOMMENDED' : 'MARGINAL';

    return {
      incidentKey: params.graph.incidentKey,
      targetPartNumber,
      selectedVendor: null,
      useExpeditedFreight,
      baselineDelayDays: effectiveBaseline.effectiveDelayDays,
      mitigatedDelayDays,
      daysSaved,
      capacityCoveragePercent: 100,
      baselineUnitsAtRisk: effectiveBaseline.totalUnitsAtRisk,
      mitigatedUnitsAtRisk: effectiveBaseline.totalUnitsAtRisk,
      unitsSaved: 0,
      baselineRevenueAtRiskUsd: effectiveBaseline.totalRevenueAtRiskUsd,
      mitigatedRevenueAtRiskUsd: effectiveBaseline.totalRevenueAtRiskUsd,
      avoidedDowntimeUsd: 0,
      expediteFreightCostUsd: 0,
      unitPremiumCostUsd: 0,
      totalMitigationCostUsd: 0,
      netSavingsUsd: 0,
      roiPercent: 0,
      breakEvenDelayDays: null,
      baselineSeverity: params.baseline.overallSeverity,
      mitigatedSeverity: effectiveBaseline.overallSeverity,
      verdict,
      rationale:
        `Delay slider evaluated at ${String(mitigatedDelayDays)}d ` +
        `(${String(effectiveBaseline.totalUnitsAtRisk)} units / ` +
        `$${effectiveBaseline.totalRevenueAtRiskUsd.toLocaleString('en-US')} exposure) with no alternate vendor selected.`,
      computedAt: parsedTimestamp.data,
    };
  }

  const baselineDelayDays = effectiveBaseline.effectiveDelayDays;
  const vendorLeadTime = useExpeditedFreight
    ? vendor.expeditedLeadTimeDays
    : vendor.leadTimeDays;
  const mitigatedDelayDays = Math.min(baselineDelayDays, vendorLeadTime);
  const daysSaved = Math.max(0, baselineDelayDays - mitigatedDelayDays);

  const effectivePart = targetPartNumber ?? vendor.partNumber;
  const { requiredDailyUnits, dailyPartMarginUsd } = deduplicatePartEpicRates(
    params.graph.bomDependencies,
    effectivePart,
  );

  const capacityCoveragePercent =
    requiredDailyUnits === 0
      ? 100
      : Math.min(100, Math.round((vendor.capacityUnitsPerDay / requiredDailyUnits) * 100));

  const coveredDailyUnits = Math.min(requiredDailyUnits, vendor.capacityUnitsPerDay);
  const coveredDailyMarginUsd =
    requiredDailyUnits === 0
      ? 0
      : Math.round((dailyPartMarginUsd * coveredDailyUnits) / requiredDailyUnits);

  const unitsSaved = Math.min(
    effectiveBaseline.totalUnitsAtRisk,
    safeIntMultiply(coveredDailyUnits, daysSaved),
  );
  const mitigatedUnitsAtRisk = Math.max(0, effectiveBaseline.totalUnitsAtRisk - unitsSaved);

  const avoidedDowntimeUsd = Math.min(
    effectiveBaseline.totalRevenueAtRiskUsd,
    safeIntMultiply(coveredDailyMarginUsd, daysSaved),
  );
  const mitigatedRevenueAtRiskUsd = Math.max(
    0,
    effectiveBaseline.totalRevenueAtRiskUsd - avoidedDowntimeUsd,
  );

  const expediteFreightCostUsd = useExpeditedFreight
    ? (customExpediteCostUsd ?? vendor.expediteFreightFlatUsd)
    : 0;
  const effectiveUnitPremiumUsd = unitPremiumOverrideUsd ?? vendor.unitCostPremiumUsd;
  const unitPremiumCostUsd = safeIntMultiply(unitsSaved, effectiveUnitPremiumUsd);
  const totalMitigationCostUsd = safeIntAdd(expediteFreightCostUsd, unitPremiumCostUsd);

  const netSavingsUsd = avoidedDowntimeUsd - totalMitigationCostUsd;
  const roiPercent =
    totalMitigationCostUsd === 0
      ? avoidedDowntimeUsd > 0
        ? 1000
        : 0
      : Math.max(
          -100,
          Math.min(10_000, Math.round((netSavingsUsd / totalMitigationCostUsd) * 100)),
        );

  const breakEvenDelayDays = computeBreakEvenDelayDays({
    vendorLeadTime,
    coveredDailyUnits,
    coveredDailyMarginUsd,
    expediteFreightCostUsd,
    effectiveUnitPremiumUsd,
  });

  const mitigatedSeverity = classifyMitigatedSeverity({
    mitigatedRevenueAtRiskUsd,
    mitigatedDelayDays,
    impactedEpicCount: effectiveBaseline.totalImpactedEpics,
    vendorLeadTime,
  });

  const verdict = determineVerdict({ netSavingsUsd, roiPercent, daysSaved });

  const rationale =
    `${vendor.vendorName} (${vendor.vendorKey}) cuts delay from ${String(baselineDelayDays)}d to ` +
    `${String(mitigatedDelayDays)}d at ${String(capacityCoveragePercent)}% daily capacity, saving ` +
    `${String(unitsSaved)} units and avoiding $${avoidedDowntimeUsd.toLocaleString('en-US')} downtime ` +
    `for $${totalMitigationCostUsd.toLocaleString('en-US')} cost (net $${netSavingsUsd.toLocaleString('en-US')}, ROI ${String(roiPercent)}%).`;

  return {
    incidentKey: params.graph.incidentKey,
    targetPartNumber: effectivePart,
    selectedVendor: vendor,
    useExpeditedFreight,
    baselineDelayDays,
    mitigatedDelayDays,
    daysSaved,
    capacityCoveragePercent,
    baselineUnitsAtRisk: effectiveBaseline.totalUnitsAtRisk,
    mitigatedUnitsAtRisk,
    unitsSaved,
    baselineRevenueAtRiskUsd: effectiveBaseline.totalRevenueAtRiskUsd,
    mitigatedRevenueAtRiskUsd,
    avoidedDowntimeUsd,
    expediteFreightCostUsd,
    unitPremiumCostUsd,
    totalMitigationCostUsd,
    netSavingsUsd,
    roiPercent,
    breakEvenDelayDays,
    baselineSeverity: effectiveBaseline.overallSeverity,
    mitigatedSeverity,
    verdict,
    rationale,
    computedAt: parsedTimestamp.data,
  };
}

export function compareVendorScenarios(params: {
  readonly graph: DependencyGraphResult;
  readonly baseline: BlastRadiusAssessment;
  readonly vendors: ReadonlyArray<AlternateVendorOption>;
  readonly scenario?: Omit<WhatIfScenarioInput, 'targetVendorKey'>;
  readonly computedAt?: string;
}): WhatIfSimulationResult[] {
  const results = params.vendors.map((vendor) =>
    simulateWhatIfScenario({
      graph: params.graph,
      baseline: params.baseline,
      scenario: {
        ...params.scenario,
        partNumber: params.scenario?.partNumber ?? vendor.partNumber,
      },
      vendor,
      ...(params.computedAt !== undefined ? { computedAt: params.computedAt } : {}),
    }),
  );

  results.sort((a, b) => {
    if (b.netSavingsUsd !== a.netSavingsUsd) {
      return b.netSavingsUsd - a.netSavingsUsd;
    }
    if (a.mitigatedDelayDays !== b.mitigatedDelayDays) {
      return a.mitigatedDelayDays - b.mitigatedDelayDays;
    }
    const keyA = a.selectedVendor?.vendorKey ?? '';
    const keyB = b.selectedVendor?.vendorKey ?? '';
    return keyA.localeCompare(keyB);
  });

  return results;
}
