import type {
  BlastRadiusAssessment,
  RecommendationVerdict,
  Severity,
  WhatIfSimulationResult,
} from '../types/controlTower';
import { formatCompactUsd, formatUsd } from './dashboardModel';

export const HEATMAP_DELAY_HORIZONS = [2, 4, 6, 9, 12, 16] as const;

export interface RoiChartBar {
  readonly id: 'baseline' | 'mitigated' | 'cost' | 'savings';
  readonly label: string;
  readonly amountUsd: number;
  readonly normalizedHeightPct: number;
  readonly accentHex: string;
  readonly isNegative: boolean;
}

export interface RoiChartModel {
  readonly maxMagnitudeUsd: number;
  readonly bars: RoiChartBar[];
  readonly breakEvenLabel: string;
  readonly savingsDeltaLabel: string;
}

export interface HeatmapCell {
  readonly epicKey: string;
  readonly delayDays: number;
  readonly estimatedRevenueAtRiskUsd: number;
  readonly estimatedUnitsAtRisk: number;
  readonly severity: Severity;
  readonly isCurrentDelay: boolean;
}

export interface HeatmapRow {
  readonly epicKey: string;
  readonly blockingParts: string[];
  readonly dailyRevenueRateUsd: number;
  readonly cells: HeatmapCell[];
}

const MAX_DELAY_DAYS = 365;
const MAX_EXPEDITE_COST_USD = 10_000_000;
const MAX_UNIT_PREMIUM_USD = 100_000;

/**
 * Builds 4 pure normalized SVG bar definitions with safe zero-bound handling and
 * negative net-savings indicator.
 */
export function buildRoiChartModel(simulation: WhatIfSimulationResult): RoiChartModel {
  const baseline = Math.max(0, simulation.baselineRevenueAtRiskUsd);
  const mitigated = Math.max(0, simulation.mitigatedRevenueAtRiskUsd);
  const cost = Math.max(0, simulation.totalMitigationCostUsd);
  const savings = simulation.netSavingsUsd;

  const maxMagnitudeUsd = Math.max(baseline, mitigated, cost, Math.abs(savings));

  const scale = (value: number): number => {
    if (maxMagnitudeUsd <= 0 || !Number.isFinite(value)) {
      return 0;
    }
    const pct = Math.round((Math.abs(value) / maxMagnitudeUsd) * 100);
    return Math.max(0, Math.min(100, pct));
  };

  const bars: RoiChartBar[] = [
    {
      id: 'baseline',
      label: 'Baseline Exposure',
      amountUsd: baseline,
      normalizedHeightPct: scale(baseline),
      accentHex: '#FF3B6B',
      isNegative: false,
    },
    {
      id: 'mitigated',
      label: 'Residual Exposure',
      amountUsd: mitigated,
      normalizedHeightPct: scale(mitigated),
      accentHex: '#FFB020',
      isNegative: false,
    },
    {
      id: 'cost',
      label: 'Mitigation Cost',
      amountUsd: cost,
      normalizedHeightPct: scale(cost),
      accentHex: '#A855F7',
      isNegative: false,
    },
    {
      id: 'savings',
      label: 'Net Savings',
      amountUsd: savings,
      normalizedHeightPct: scale(savings),
      accentHex: savings >= 0 ? '#00F5A0' : '#FF3B6B',
      isNegative: savings < 0,
    },
  ];

  const breakEvenLabel =
    simulation.breakEvenDelayDays !== null
      ? `Break-even at ${simulation.breakEvenDelayDays}d delay`
      : 'No break-even within 365d';

  const savingsDeltaLabel =
    savings >= 0
      ? `+${formatUsd(savings)} net (${simulation.roiPercent}% ROI)`
      : `${formatUsd(savings)} net (${simulation.roiPercent}% ROI)`;

  return {
    maxMagnitudeUsd,
    bars,
    breakEvenLabel,
    savingsDeltaLabel,
  };
}

function classifyHeatmapSeverity(revenueAtRiskUsd: number, delayDays: number): Severity {
  if (delayDays <= 0 || revenueAtRiskUsd <= 0) {
    return 'LOW';
  }
  if (revenueAtRiskUsd >= 250_000 || delayDays >= 14) {
    return 'CRITICAL';
  }
  if (revenueAtRiskUsd >= 100_000 || delayDays >= 7) {
    return 'HIGH';
  }
  if (revenueAtRiskUsd >= 25_000 || delayDays >= 3) {
    return 'MEDIUM';
  }
  return 'LOW';
}

/**
 * Projects daily epic revenue/unit exposure across discrete delay horizons and highlights
 * the horizon column nearest `activeDelayDays`.
 */
export function buildSeverityHeatmap(params: {
  readonly baseline: BlastRadiusAssessment;
  readonly activeDelayDays: number;
  readonly horizons?: readonly number[];
}): HeatmapRow[] {
  const horizons =
    params.horizons && params.horizons.length > 0
      ? params.horizons
      : HEATMAP_DELAY_HORIZONS;

  let closestHorizon: number = horizons[0] ?? 2;
  let minDistance = Math.abs(params.activeDelayDays - closestHorizon);
  for (const h of horizons) {
    const dist = Math.abs(params.activeDelayDays - h);
    if (dist < minDistance) {
      minDistance = dist;
      closestHorizon = h;
    }
  }

  return params.baseline.epicImpacts.map((epic) => {
    const denom = Math.max(1, epic.criticalPathDelayDays);
    const dailyRevenueRateUsd =
      params.baseline.effectiveDelayDays > 0 && epic.criticalPathDelayDays > 0
        ? Math.round(epic.revenueAtRiskUsd / denom)
        : 0;
    const dailyUnitRate =
      params.baseline.effectiveDelayDays > 0 && epic.criticalPathDelayDays > 0
        ? Math.round(epic.unitsAtRisk / denom)
        : 0;

    const cells: HeatmapCell[] = horizons.map((delayDays) => {
      const estimatedRevenueAtRiskUsd = Math.max(0, Math.round(dailyRevenueRateUsd * delayDays));
      const estimatedUnitsAtRisk = Math.max(0, Math.round(dailyUnitRate * delayDays));
      return {
        epicKey: epic.epicKey,
        delayDays,
        estimatedRevenueAtRiskUsd,
        estimatedUnitsAtRisk,
        severity: classifyHeatmapSeverity(estimatedRevenueAtRiskUsd, delayDays),
        isCurrentDelay: delayDays === closestHorizon,
      };
    });

    return {
      epicKey: epic.epicKey,
      blockingParts: [...epic.blockingPartNumbers],
      dailyRevenueRateUsd,
      cells,
    };
  });
}

function parseOptionalBoundedInt(
  raw: string | undefined,
  min: number,
  max: number,
  fieldLabel: string,
): { readonly ok: true; readonly value?: number } | { readonly ok: false; readonly error: string } {
  if (raw === undefined) {
    return { ok: true };
  }
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    return { ok: true };
  }
  if (!/^\d+$/.test(trimmed)) {
    return {
      ok: false,
      error: `${fieldLabel} must be a non-negative whole integer.`,
    };
  }
  const parsed = Number(trimmed);
  if (!Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    return {
      ok: false,
      error: `${fieldLabel} must be between ${min} and ${max.toLocaleString('en-US')}.`,
    };
  }
  return { ok: true, value: parsed };
}

/**
 * Validates and clamps delay slider + optional cost overrides against backend Zod bounds.
 */
export function clampSimulatorOverrides(input: {
  readonly delayDays: number;
  readonly customExpediteCostUsd?: string;
  readonly unitPremiumOverrideUsd?: string;
}): {
  readonly valid: boolean;
  readonly delayDays: number;
  readonly customExpediteCostUsd?: number;
  readonly unitPremiumOverrideUsd?: number;
  readonly error?: string;
} {
  if (
    !Number.isFinite(input.delayDays) ||
    !Number.isInteger(input.delayDays) ||
    input.delayDays < 0 ||
    input.delayDays > MAX_DELAY_DAYS
  ) {
    return {
      valid: false,
      delayDays: 0,
      error: `Delay override must be a whole integer between 0 and ${MAX_DELAY_DAYS} days.`,
    };
  }

  const freightRes = parseOptionalBoundedInt(
    input.customExpediteCostUsd,
    0,
    MAX_EXPEDITE_COST_USD,
    'Custom expedite cost',
  );
  if (!freightRes.ok) {
    return {
      valid: false,
      delayDays: input.delayDays,
      error: freightRes.error,
    };
  }

  const premiumRes = parseOptionalBoundedInt(
    input.unitPremiumOverrideUsd,
    0,
    MAX_UNIT_PREMIUM_USD,
    'Unit cost premium',
  );
  if (!premiumRes.ok) {
    return {
      valid: false,
      delayDays: input.delayDays,
      error: premiumRes.error,
    };
  }

  return {
    valid: true,
    delayDays: input.delayDays,
    ...(freightRes.value !== undefined
      ? { customExpediteCostUsd: freightRes.value }
      : {}),
    ...(premiumRes.value !== undefined
      ? { unitPremiumOverrideUsd: premiumRes.value }
      : {}),
  };
}

export function getVerdictMeta(verdict: RecommendationVerdict): {
  readonly label: string;
  readonly tone: 'success' | 'info' | 'warning' | 'danger';
} {
  switch (verdict) {
    case 'STRONGLY_RECOMMENDED':
      return { label: 'Strongly Recommended', tone: 'success' };
    case 'RECOMMENDED':
      return { label: 'Recommended', tone: 'info' };
    case 'MARGINAL':
      return { label: 'Marginal ROI', tone: 'warning' };
    case 'NOT_RECOMMENDED':
      return { label: 'Not Recommended', tone: 'danger' };
  }
}

export function formatHeatmapCompactUsd(amount: number): string {
  return formatCompactUsd(amount);
}
