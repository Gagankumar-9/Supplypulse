import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import type {
  BlastRadiusSnapshot,
  BomDependency,
  SystemHealthReport,
} from '../static/control-tower/src/types/controlTower';
import {
  aggregateSnapshotsToIncidents,
  buildCommandPaletteItems,
  computeExecutiveKpis,
  filterCommandItems,
  filterIncidents,
  formatCompactUsd,
  formatUnits,
  formatUsd,
} from '../static/control-tower/src/utils/dashboardModel';

function walkDir(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const fullPath = path.join(dir, entry.name);
    return entry.isDirectory() ? walkDir(fullPath) : [fullPath];
  });
}

describe('Prompt 13 — SupplyPulse Control Tower UI Model & CSP Audit', () => {
  const sampleBoms: BomDependency[] = [
    {
      partNumber: 'BOM-BAT-72V',
      supplierKey: 'SUPPLIER-CATL-01',
      confluencePageId: 'p1',
      epicKey: 'SUP-401',
      dailyUnitRate: 120,
      unitMarginUsd: 185,
      leadTimeDays: 18,
    },
    {
      partNumber: 'BOM-BAT-72V',
      supplierKey: 'SUPPLIER-CATL-01',
      confluencePageId: 'p1',
      epicKey: 'SUP-402',
      dailyUnitRate: 65,
      unitMarginUsd: 240,
      leadTimeDays: 18,
    },
    {
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUPPLIER-STM-02',
      confluencePageId: 'p2',
      epicKey: 'SUP-401',
      dailyUnitRate: 120,
      unitMarginUsd: 185,
      leadTimeDays: 14,
    },
    {
      partNumber: 'BOM-CHS-6061',
      supplierKey: 'SUPPLIER-ALCOA-03',
      confluencePageId: 'p3',
      epicKey: 'SUP-402',
      dailyUnitRate: 65,
      unitMarginUsd: 240,
      leadTimeDays: 9,
    },
  ];

  const sampleSnapshots: BlastRadiusSnapshot[] = [
    {
      incidentKey: 'SUP-103',
      partNumber: 'BOM-CHS-6061',
      severity: 'MEDIUM',
      delayDays: 4,
      unitsAtRisk: 260,
      revenueAtRiskUsd: 62_400,
      computedAt: '2026-12-16T10:00:00.000Z',
    },
    {
      incidentKey: 'SUP-101',
      partNumber: 'BOM-BAT-72V',
      severity: 'CRITICAL',
      delayDays: 11,
      unitsAtRisk: 2035,
      revenueAtRiskUsd: 415_800,
      computedAt: '2026-12-16T10:05:00.000Z',
    },
    {
      incidentKey: 'SUP-101',
      partNumber: 'BOM-MCU-7740',
      severity: 'HIGH',
      delayDays: 6,
      unitsAtRisk: 720,
      revenueAtRiskUsd: 133_200,
      computedAt: '2026-12-16T10:06:00.000Z',
    },
    {
      incidentKey: 'SUP-102',
      partNumber: 'BOM-MCU-7740',
      severity: 'HIGH',
      delayDays: 6,
      unitsAtRisk: 1260,
      revenueAtRiskUsd: 203_400,
      computedAt: '2026-12-16T10:02:00.000Z',
    },
  ];

  it('aggregates multi-part incidents accurately and computes deterministic executive KPIs', () => {
    const incidents = aggregateSnapshotsToIncidents(sampleSnapshots, sampleBoms);

    expect(incidents.map((i) => i.incidentKey)).toEqual(['SUP-101', 'SUP-102', 'SUP-103']);

    const sup101 = incidents[0];
    expect(sup101?.highestSeverity).toBe('CRITICAL');
    expect(sup101?.maxDelayDays).toBe(11);
    expect(sup101?.totalUnitsAtRisk).toBe(2755);
    expect(sup101?.totalRevenueAtRiskUsd).toBe(549_000);
    expect(sup101?.partNumbers).toEqual(['BOM-BAT-72V', 'BOM-MCU-7740']);
    expect(sup101?.epicKeys).toEqual(['SUP-401', 'SUP-402']);

    const mockHealth: SystemHealthReport = {
      overallStatus: 'DEGRADED',
      healthReasons: ['DLQ contains 1 pending dead-letter job(s).'],
      telemetry: {
        totalCalls: 25,
        successCount: 25,
        errorCount: 0,
        avgDurationMs: 44,
        p95DurationMs: 112,
        lastErrorCode: null,
        startedAt: '2026-12-16T09:00:00.000Z',
      },
      graphEngine: {
        circuitBreaker: {
          name: 'teamwork-graph',
          state: 'CLOSED',
          consecutiveFailures: 0,
          totalTrips: 0,
        },
        cache: {
          size: 4,
          maxEntries: 200,
          hits: 18,
          misses: 2,
          hitRate: 0.9,
        },
      },
      pipelineMetrics: {
        triggersReceived: 5,
        triggersEnqueued: 3,
        jobsProcessed: 3,
        jobsDeadLettered: 1,
        dlqManualRetries: 0,
        dlqDismissals: 0,
      },
      dlqSummary: {
        totalDeadLettered: 1,
        affectedIncidentCount: 1,
        byErrorCode: { UPSTREAM_UNAVAILABLE: 1 },
        oldestFailedAt: '2026-12-16T10:00:00.000Z',
        newestFailedAt: '2026-12-16T10:00:00.000Z',
      },
      storageCounts: {
        bomDependencies: 4,
        snapshots: 4,
        auditLogs: 3,
        dlqJobs: 1,
      },
      securityPosture: {
        zeroExternalEgress: true,
        authMode: 'asUser',
        rbacEnforced: true,
        auditLogImmutable: true,
      },
    };

    const kpis = computeExecutiveKpis(incidents, mockHealth);
    expect(kpis.activeIncidentCount).toBe(3);
    expect(kpis.totalRevenueAtRiskUsd).toBe(814_800);
    expect(kpis.totalUnitsAtRisk).toBe(4275);
    expect(kpis.maxDelayDays).toBe(11);
    expect(kpis.uniquePartCount).toBe(3);
    expect(kpis.severityCounts).toEqual({ CRITICAL: 1, HIGH: 1, MEDIUM: 1, LOW: 0 });
    expect(kpis.dlqDepth).toBe(1);
    expect(kpis.circuitBreakerState).toBe('CLOSED');
    expect(kpis.p95LatencyMs).toBe(112);
    expect(kpis.cacheHitRatePercent).toBe(90);
    expect(kpis.overallStatus).toBe('DEGRADED');
  });

  it('filters incidents by severity and search substring and ranks command palette items', () => {
    const incidents = aggregateSnapshotsToIncidents(sampleSnapshots, sampleBoms);

    expect(
      filterIncidents(incidents, { severity: 'HIGH', query: '' }).map((i) => i.incidentKey),
    ).toEqual(['SUP-102']);
    expect(
      filterIncidents(incidents, { severity: 'ALL', query: 'BOM-BAT-72V' }).map(
        (i) => i.incidentKey,
      ),
    ).toEqual(['SUP-101']);
    expect(
      filterIncidents(incidents, { severity: 'ALL', query: 'SUP-402' }).map(
        (i) => i.incidentKey,
      ),
    ).toEqual(['SUP-101', 'SUP-103']);

    const seededItems = buildCommandPaletteItems(incidents, 'overview', true);
    expect(seededItems.some((item) => item.id === 'action:reset-demo')).toBe(true);

    const emptyItems = buildCommandPaletteItems([], 'overview', false);
    expect(emptyItems.some((item) => item.id === 'action:seed-demo')).toBe(true);

    const partMatches = filterCommandItems(seededItems, 'BOM-BAT-72V');
    expect(partMatches.length).toBeGreaterThanOrEqual(2);
    expect(partMatches.some((item) => item.id === 'part:BOM-BAT-72V')).toBe(true);
  });

  it('formats USD currencies, compact values, and unit counts deterministically', () => {
    expect(formatUsd(0)).toBe('$0');
    expect(formatUsd(416_520)).toBe('$416,520');
    expect(formatUsd(-1250)).toBe('-$1,250');

    expect(formatCompactUsd(950)).toBe('$950');
    expect(formatCompactUsd(416_520)).toBe('$416.5K');
    expect(formatCompactUsd(1_250_000)).toBe('$1.3M');

    expect(formatUnits(2035)).toBe('2,035');
  });

  it('enforces Forge CSP compliance, base: ./, and zero external URLs or eval across static/control-tower', () => {
    const ctRoot = path.resolve(process.cwd(), 'static/control-tower');
    const viteConfig = fs.readFileSync(path.join(ctRoot, 'vite.config.ts'), 'utf8');
    expect(viteConfig).toMatch(/base:\s*['"]\.\/['"]/);
    expect(viteConfig).toMatch(/outDir:\s*['"]dist['"]/);

    const indexHtml = fs.readFileSync(path.join(ctRoot, 'index.html'), 'utf8');
    const sourceFiles = walkDir(path.join(ctRoot, 'src'));
    const auditTargets = [indexHtml, ...sourceFiles.map((f) => fs.readFileSync(f, 'utf8'))];

    for (const content of auditTargets) {
      expect(content).not.toMatch(/https?:\/\//i);
      expect(content).not.toMatch(/fonts\.googleapis\.com|cdn\.jsdelivr\.net|unpkg\.com/i);
      expect(content).not.toMatch(/\beval\s*\(|dangerouslySetInnerHTML/);
      expect(content).not.toMatch(/TODO|FIXME/);
    }
  });
});
