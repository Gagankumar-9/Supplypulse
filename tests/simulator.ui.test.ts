import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  BlastRadiusAssessment,
  WhatIfSimulationResult,
} from '../static/control-tower/src/types/controlTower';
import {
  HEATMAP_DELAY_HORIZONS,
  buildRoiChartModel,
  buildSeverityHeatmap,
  clampSimulatorOverrides,
  getVerdictMeta,
} from '../static/control-tower/src/utils/simulatorModel';

function makeSimulation(overrides?: Partial<WhatIfSimulationResult>): WhatIfSimulationResult {
  return {
    incidentKey: 'SUP-101',
    targetPartNumber: 'BOM-BAT-72V',
    selectedVendor: null,
    useExpeditedFreight: true,
    baselineDelayDays: 11,
    mitigatedDelayDays: 3,
    daysSaved: 8,
    capacityCoveragePercent: 100,
    baselineUnitsAtRisk: 2035,
    mitigatedUnitsAtRisk: 555,
    unitsSaved: 1480,
    baselineRevenueAtRiskUsd: 415_800,
    mitigatedRevenueAtRiskUsd: 113_400,
    avoidedDowntimeUsd: 302_400,
    expediteFreightCostUsd: 9_500,
    unitPremiumCostUsd: 20_720,
    totalMitigationCostUsd: 30_220,
    netSavingsUsd: 272_180,
    roiPercent: 901,
    breakEvenDelayDays: 4,
    baselineSeverity: 'CRITICAL',
    mitigatedSeverity: 'HIGH',
    verdict: 'STRONGLY_RECOMMENDED',
    rationale: 'Positive net ROI mitigation.',
    computedAt: '2026-12-17T10:00:00.000Z',
    ...overrides,
  };
}

describe('Prompt 16 — What-If Delay Simulator, Pure SVG ROI Chart & Severity Heatmap', () => {
  it('computes bounded SVG ROI bars for positive, negative, and all-zero scenarios cleanly', () => {
    const posModel = buildRoiChartModel(makeSimulation());
    expect(posModel.maxMagnitudeUsd).toBe(415_800);
    expect(posModel.bars).toHaveLength(4);
    expect(posModel.bars.map((b) => b.id)).toEqual(['baseline', 'mitigated', 'cost', 'savings']);
    for (const bar of posModel.bars) {
      expect(Number.isFinite(bar.normalizedHeightPct)).toBe(true);
      expect(bar.normalizedHeightPct).toBeGreaterThanOrEqual(0);
      expect(bar.normalizedHeightPct).toBeLessThanOrEqual(100);
      expect(bar.isNegative).toBe(false);
    }
    expect(posModel.bars[3]?.accentHex).toBe('#00F5A0');
    expect(posModel.breakEvenLabel).toBe('Break-even at 4d delay');

    const negModel = buildRoiChartModel(
      makeSimulation({
        baselineRevenueAtRiskUsd: 15_000,
        mitigatedRevenueAtRiskUsd: 5_000,
        avoidedDowntimeUsd: 10_000,
        totalMitigationCostUsd: 22_000,
        netSavingsUsd: -12_000,
        roiPercent: -55,
        breakEvenDelayDays: null,
      }),
    );
    const savingsBar = negModel.bars[3];
    expect(savingsBar?.isNegative).toBe(true);
    expect(savingsBar?.accentHex).toBe('#FF3B6B');
    expect(savingsBar?.normalizedHeightPct).toBe(Math.round((12_000 / 22_000) * 100));
    expect(negModel.breakEvenLabel).toBe('No break-even within 365d');

    const zeroModel = buildRoiChartModel(
      makeSimulation({
        baselineRevenueAtRiskUsd: 0,
        mitigatedRevenueAtRiskUsd: 0,
        avoidedDowntimeUsd: 0,
        totalMitigationCostUsd: 0,
        netSavingsUsd: 0,
        roiPercent: 0,
      }),
    );
    expect(zeroModel.maxMagnitudeUsd).toBe(0);
    for (const bar of zeroModel.bars) {
      expect(bar.normalizedHeightPct).toBe(0);
      expect(Number.isNaN(bar.normalizedHeightPct)).toBe(false);
    }
  });

  it('projects epic severity heatmaps across all 6 delay horizons and highlights closest horizon', () => {
    const baseline: BlastRadiusAssessment = {
      incidentKey: 'SUP-101',
      incidentSummary: 'Cell pack delay',
      incidentStatus: 'In Progress',
      baseDelayDays: 10,
      effectiveDelayDays: 10,
      totalImpactedParts: 1,
      totalImpactedEpics: 2,
      totalUnitsAtRisk: 1850,
      totalRevenueAtRiskUsd: 378_000,
      overallSeverity: 'CRITICAL',
      overallRiskScore: {
        financialScore: 100,
        delayScore: 71,
        fanOutScore: 40,
        leadTimeRiskScore: 60,
        compositeScore: 80,
      },
      partImpacts: [],
      epicImpacts: [
        {
          epicKey: 'SUP-401',
          blockingPartNumbers: ['BOM-BAT-72V'],
          criticalPathDelayDays: 10,
          unitsAtRisk: 1200,
          revenueAtRiskUsd: 222_000, // 22,200/day
          severity: 'HIGH',
        },
        {
          epicKey: 'SUP-402',
          blockingPartNumbers: ['BOM-BAT-72V'],
          criticalPathDelayDays: 10,
          unitsAtRisk: 650,
          revenueAtRiskUsd: 60_000, // 6,000/day
          severity: 'HIGH',
        },
      ],
      snapshots: [],
      dataSource: 'TEAMWORK_GRAPH',
      computedAt: '2026-12-17T10:00:00.000Z',
    };

    const rows = buildSeverityHeatmap({
      baseline,
      activeDelayDays: 6,
    });

    expect(rows).toHaveLength(2);
    expect(rows[0]?.dailyRevenueRateUsd).toBe(22_200);
    expect(rows[0]?.cells).toHaveLength(HEATMAP_DELAY_HORIZONS.length);

    // At 6d horizon, SUP-401 revenue = 133,200 -> HIGH; at 12d -> 266,400 -> CRITICAL
    const cell6d = rows[0]?.cells.find((c) => c.delayDays === 6);
    const cell12d = rows[0]?.cells.find((c) => c.delayDays === 12);
    expect(cell6d?.isCurrentDelay).toBe(true);
    expect(cell6d?.severity).toBe('HIGH');
    expect(cell12d?.severity).toBe('CRITICAL');
    expect(cell12d?.isCurrentDelay).toBe(false);

    // SUP-402 at 2d = 12,000 -> LOW; at 4d = 24,000 + >=3d -> MEDIUM
    const lineB2d = rows[1]?.cells.find((c) => c.delayDays === 2);
    const lineB4d = rows[1]?.cells.find((c) => c.delayDays === 4);
    expect(lineB2d?.severity).toBe('LOW');
    expect(lineB4d?.severity).toBe('MEDIUM');
  });

  it('validates and clamps delay slider and optional override bounds cleanly', () => {
    expect(
      clampSimulatorOverrides({
        delayDays: 11,
        customExpediteCostUsd: '8500',
        unitPremiumOverrideUsd: '14',
      }),
    ).toEqual({
      valid: true,
      delayDays: 11,
      customExpediteCostUsd: 8500,
      unitPremiumOverrideUsd: 14,
    });

    expect(
      clampSimulatorOverrides({ delayDays: 0, customExpediteCostUsd: '', unitPremiumOverrideUsd: '' }),
    ).toEqual({
      valid: true,
      delayDays: 0,
    });

    expect(clampSimulatorOverrides({ delayDays: -1 }).valid).toBe(false);
    expect(clampSimulatorOverrides({ delayDays: 366 }).valid).toBe(false);
    expect(clampSimulatorOverrides({ delayDays: 4.5 }).valid).toBe(false);
    expect(
      clampSimulatorOverrides({ delayDays: 5, customExpediteCostUsd: '10000001' }).valid,
    ).toBe(false);
    expect(
      clampSimulatorOverrides({ delayDays: 5, customExpediteCostUsd: '12.50' }).valid,
    ).toBe(false);
    expect(
      clampSimulatorOverrides({ delayDays: 5, unitPremiumOverrideUsd: '100001' }).valid,
    ).toBe(false);

    expect(getVerdictMeta('STRONGLY_RECOMMENDED').tone).toBe('success');
    expect(getVerdictMeta('NOT_RECOMMENDED').tone).toBe('danger');
  });

  it('enforces zero external charting deps, Forge CSP compliance, and zero stubs', () => {
    const targets = [
      path.resolve(process.cwd(), 'static/control-tower/src/utils/simulatorModel.ts'),
      path.resolve(process.cwd(), 'static/control-tower/src/components/WhatIfSimulator.tsx'),
    ];

    for (const filePath of targets) {
      const content = fs.readFileSync(filePath, 'utf8');
      expect(content).not.toMatch(/from ['"](recharts|chart\.js|d3|echarts|victory)['"]/i);
      expect(content).not.toMatch(/https?:\/\//i);
      expect(content).not.toMatch(/\beval\s*\(|dangerouslySetInnerHTML/);
      expect(content).not.toMatch(/TODO|FIXME/);
    }
  });
});
