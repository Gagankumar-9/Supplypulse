import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const entities = new Map<string, Map<string, unknown>>();
  const requestJiraUserMock = vi.fn();
  const requestConfluenceUserMock = vi.fn();
  const requestGraphUserMock = vi.fn();

  const getStore = (entityName: string): Map<string, unknown> => {
    let store = entities.get(entityName);
    if (!store) {
      store = new Map<string, unknown>();
      entities.set(entityName, store);
    }
    return store;
  };

  return {
    entities,
    getStore,
    requestJiraUserMock,
    requestConfluenceUserMock,
    requestGraphUserMock,
    reset(): void {
      entities.clear();
      requestJiraUserMock.mockReset();
      requestConfluenceUserMock.mockReset();
      requestGraphUserMock.mockReset();
    },
  };
});

vi.mock('@forge/kvs', () => {
  const Sort = { ASC: 'ASC', DESC: 'DESC' } as const;
  const WhereConditions = {
    equalTo: (value: string | number | boolean) => ({ condition: 'EQUAL_TO' as const, values: [value] }),
    beginsWith: (value: string | number) => ({ condition: 'BEGINS_WITH' as const, values: [value] }),
  };

  const indexFieldMap: Record<string, Record<string, string>> = {
    'bom-dependencies': {
      'by-part': 'partNumber',
      'by-supplier': 'supplierKey',
      'by-epic': 'epicKey',
    },
    'blast-radius-snapshots': {
      'by-incident': 'incidentKey',
      'by-severity': 'severity',
    },
    'mitigation-audit-log': {
      'by-target': 'targetAri',
      'by-source': 'source',
    },
    'dlq-jobs': {
      'by-incident': 'incidentKey',
      'by-error': 'errorCode',
    },
  };

  const kvs = {
    entity: <T>(entityName: string) => ({
      get: async (key: string): Promise<T | undefined> =>
        mockState.getStore(entityName).get(key) as T | undefined,
      set: async (key: string, value: T): Promise<void> => {
        mockState.getStore(entityName).set(key, value);
      },
      delete: async (key: string): Promise<void> => {
        mockState.getStore(entityName).delete(key);
      },
      query: () => ({
        index: (indexName: string) => {
          let whereValue: unknown;
          let limitCount = 50;

          const builder = {
            where: (clause: { values: unknown[] }) => {
              whereValue = clause.values[0];
              return builder;
            },
            sort: (_dir: 'ASC' | 'DESC') => builder,
            cursor: (_cursor: string) => builder,
            limit: (limit: number) => {
              limitCount = limit;
              return builder;
            },
            getOne: async () => {
              const res = await builder.limit(1).getMany();
              return res.results[0];
            },
            getMany: async () => {
              const store = mockState.getStore(entityName);
              const field = indexFieldMap[entityName]?.[indexName];
              let results = [...store.entries()].map(([key, value]) => ({
                key,
                value: value as T,
              }));

              if (whereValue !== undefined && field !== undefined) {
                results = results.filter((entry) => {
                  const rec = entry.value as Record<string, unknown>;
                  return rec[field] === whereValue;
                });
              }

              return {
                results: results.slice(0, limitCount),
              };
            },
          };

          return builder;
        },
      }),
    }),
  };

  return { kvs, Sort, WhereConditions, default: kvs };
});

vi.mock('@forge/api', () => {
  const route = (
    template: TemplateStringsArray,
    ...params: Array<string | number | URLSearchParams | { readonly value: string }>
  ) => {
    let out = '';
    for (let i = 0; i < template.length; i += 1) {
      out += template[i] ?? '';
      if (i < params.length) {
        const param = params[i];
        if (param instanceof URLSearchParams) {
          out += param.toString();
        } else if (typeof param === 'object' && param !== null && 'value' in param) {
          out += param.value;
        } else {
          out += String(param);
        }
      }
    }
    return { value: out };
  };

  const api = {
    asUser: () => ({
      requestJira: mockState.requestJiraUserMock,
      requestConfluence: mockState.requestConfluenceUserMock,
      requestGraph: mockState.requestGraphUserMock,
    }),
    asApp: () => ({
      requestJira: vi.fn(),
    }),
  };

  return { default: api, route };
});

import {
  calculateBlastRadius,
  classifySeverity,
  computeRiskScore,
  safeIntMultiply,
} from '../src/engine/blastRadiusCalculator';
import { assessAndPersistBlastRadius } from '../src/engine/blastRadiusService';
import { resetGraphEngineState } from '../src/graph/graphService';
import type { DependencyGraphResult } from '../src/graph/types';
import { computeBlastRadiusHandler } from '../src/resolvers/controlTower';
import { resetTelemetry } from '../src/resolvers/telemetry';
import { PermissionDeniedError, ValidationError } from '../src/security/errors';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  mitigationAuditLogRepo,
} from '../src/storage/repositories';

function makeGraphFixture(overrides?: Partial<DependencyGraphResult>): DependencyGraphResult {
  return {
    incidentKey: 'SUP-101',
    incidentSummary: 'Wafer shortage',
    incidentStatus: 'Open',
    delayDays: 10,
    nodes: [],
    edges: [],
    bomDependencies: [],
    dataSource: 'REST_FALLBACK',
    cached: false,
    fetchedAt: '2026-12-16T06:00:00.000Z',
    latencyMs: 5,
    ...overrides,
  };
}

function makeJsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'ERROR',
    headers: new Headers(),
    text: async () => JSON.stringify(body),
  };
}

describe('SupplyPulse Blast-Radius Calculation Engine', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    resetTelemetry();
  });

  it('handles empty bomDependencies, delayDaysOverride=0, and invalid delayDaysOverride', () => {
    const emptyAssessment = calculateBlastRadius({
      graph: makeGraphFixture({ delayDays: 10, bomDependencies: [] }),
      computedAt: '2026-12-16T06:00:00.000Z',
    });

    expect(emptyAssessment.totalImpactedParts).toBe(0);
    expect(emptyAssessment.totalImpactedEpics).toBe(0);
    expect(emptyAssessment.totalUnitsAtRisk).toBe(0);
    expect(emptyAssessment.totalRevenueAtRiskUsd).toBe(0);
    expect(emptyAssessment.overallSeverity).toBe('LOW');
    expect(emptyAssessment.snapshots).toEqual([]);

    const zeroOverrideAssessment = calculateBlastRadius({
      graph: makeGraphFixture({
        delayDays: 12,
        bomDependencies: [
          {
            partNumber: 'BOM-MCU-1',
            supplierKey: 'SUP-A',
            confluencePageId: '101',
            epicKey: 'EPIC-100',
            dailyUnitRate: 100,
            unitMarginUsd: 50,
            leadTimeDays: 10,
          },
        ],
      }),
      delayDaysOverride: 0,
      computedAt: '2026-12-16T06:00:00.000Z',
    });

    expect(zeroOverrideAssessment.baseDelayDays).toBe(12);
    expect(zeroOverrideAssessment.effectiveDelayDays).toBe(0);
    expect(zeroOverrideAssessment.totalUnitsAtRisk).toBe(0);
    expect(zeroOverrideAssessment.totalRevenueAtRiskUsd).toBe(0);
    expect(zeroOverrideAssessment.overallSeverity).toBe('LOW');

    expect(() =>
      calculateBlastRadius({
        graph: makeGraphFixture(),
        delayDaysOverride: -1,
      }),
    ).toThrow(ValidationError);

    expect(() =>
      calculateBlastRadius({
        graph: makeGraphFixture(),
        delayDaysOverride: 400,
      }),
    ).toThrow(ValidationError);
  });

  it('deduplicates multi-part stalls on the same epic via critical-path rules', () => {
    const graph = makeGraphFixture({
      delayDays: 10,
      bomDependencies: [
        {
          partNumber: 'BOM-MCU-1',
          supplierKey: 'SUP-ALPHA',
          confluencePageId: '111',
          epicKey: 'EPIC-100',
          dailyUnitRate: 100,
          unitMarginUsd: 50,
          leadTimeDays: 12,
        },
        {
          partNumber: 'BOM-BAT-2',
          supplierKey: 'SUP-BETA',
          confluencePageId: '222',
          epicKey: 'EPIC-100',
          dailyUnitRate: 80,
          unitMarginUsd: 30,
          leadTimeDays: 8,
        },
        {
          partNumber: 'BOM-MCU-1',
          supplierKey: 'SUP-ALPHA',
          confluencePageId: '111',
          epicKey: 'EPIC-200',
          dailyUnitRate: 40,
          unitMarginUsd: 50,
          leadTimeDays: 12,
        },
      ],
    });

    const assessment = calculateBlastRadius({
      graph,
      computedAt: '2026-12-16T06:00:00.000Z',
    });

    const mcuPart = assessment.partImpacts.find((p) => p.partNumber === 'BOM-MCU-1');
    const batPart = assessment.partImpacts.find((p) => p.partNumber === 'BOM-BAT-2');
    expect(mcuPart?.impactedEpicKeys).toEqual(['EPIC-100', 'EPIC-200']);
    expect(mcuPart?.unitsAtRisk).toBe(1_400);
    expect(mcuPart?.revenueAtRiskUsd).toBe(70_000);

    expect(batPart?.impactedEpicKeys).toEqual(['EPIC-100']);
    expect(batPart?.unitsAtRisk).toBe(800);
    expect(batPart?.revenueAtRiskUsd).toBe(24_000);

    const epic100 = assessment.epicImpacts.find((e) => e.epicKey === 'EPIC-100');
    const epic200 = assessment.epicImpacts.find((e) => e.epicKey === 'EPIC-200');
    expect(epic100?.blockingPartNumbers).toEqual(['BOM-BAT-2', 'BOM-MCU-1']);
    expect(epic100?.criticalPathDelayDays).toBe(10);
    // Uses max(100, 80) * 10 = 1000 units and max(5000, 2400) * 10 = $50,000 (never $74,000)
    expect(epic100?.unitsAtRisk).toBe(1_000);
    expect(epic100?.revenueAtRiskUsd).toBe(50_000);

    expect(epic200?.unitsAtRisk).toBe(400);
    expect(epic200?.revenueAtRiskUsd).toBe(20_000);

    // Total across EPIC-100 + EPIC-200 is $70,000 rather than naive $94,000
    expect(assessment.totalUnitsAtRisk).toBe(1_400);
    expect(assessment.totalRevenueAtRiskUsd).toBe(70_000);
  });

  it('computes bounded composite scores and classifies LOW/MEDIUM/HIGH/CRITICAL accurately', () => {
    const lowScore = computeRiskScore({
      revenueAtRiskUsd: 5_000,
      delayDays: 1,
      impactedEpicCount: 1,
      maxLeadTimeDays: 3,
    });
    expect(lowScore.compositeScore).toBeGreaterThanOrEqual(0);
    expect(lowScore.compositeScore).toBeLessThan(25);
    expect(
      classifySeverity({
        revenueAtRiskUsd: 5_000,
        delayDays: 1,
        compositeScore: lowScore.compositeScore,
      }),
    ).toBe('LOW');

    expect(
      classifySeverity({ revenueAtRiskUsd: 25_000, delayDays: 2, compositeScore: 10 }),
    ).toBe('MEDIUM');
    expect(
      classifySeverity({ revenueAtRiskUsd: 100_000, delayDays: 2, compositeScore: 30 }),
    ).toBe('HIGH');
    expect(
      classifySeverity({ revenueAtRiskUsd: 250_000, delayDays: 2, compositeScore: 40 }),
    ).toBe('CRITICAL');
    expect(
      classifySeverity({ revenueAtRiskUsd: 0, delayDays: 14, compositeScore: 0 }),
    ).toBe('LOW');
    expect(
      classifySeverity({ revenueAtRiskUsd: 100_000, delayDays: 0, compositeScore: 50 }),
    ).toBe('LOW');
    expect(
      classifySeverity({ revenueAtRiskUsd: 0, delayDays: 14, compositeScore: 20 }),
    ).toBe('CRITICAL');

    const cappedScore = computeRiskScore({
      revenueAtRiskUsd: 900_000,
      delayDays: 40,
      impactedEpicCount: 12,
      maxLeadTimeDays: 90,
    });
    expect(cappedScore).toEqual({
      financialScore: 100,
      delayScore: 100,
      fanOutScore: 100,
      leadTimeRiskScore: 100,
      compositeScore: 100,
    });
  });

  it('guards against integer multiplication overflow beyond Number.MAX_SAFE_INTEGER', () => {
    expect(() => safeIntMultiply(Number.MAX_SAFE_INTEGER, 2)).toThrow(ValidationError);
    expect(() => safeIntMultiply(1_000_000_000, 10_000_000)).toThrow(ValidationError);
    expect(() => safeIntMultiply(-5, 10)).toThrow(ValidationError);
    expect(safeIntMultiply(500, 200)).toBe(100_000);
  });

  it('persists snapshots only when no simulation override is present and fails closed on 403', async () => {
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUP-ALPHA',
      confluencePageId: '554433',
      epicKey: 'ENG-42',
      dailyUnitRate: 150,
      unitMarginUsd: 60,
      leadTimeDays: 12,
    });

    mockState.requestGraphUserMock.mockResolvedValue(
      makeJsonResponse(200, {
        data: {
          teamworkGraph: {
            customQuery: {
              incident: {
                key: 'SUP-101',
                summary: 'Foundry stall',
                status: 'Open',
                delayDays: 10,
              },
              nodes: [
                {
                  id: 'incident:SUP-101',
                  ari: 'ari:cloud:jira:cloud-1:issue/SUP-101',
                  type: 'INCIDENT',
                  key: 'SUP-101',
                  label: 'Foundry stall',
                },
                {
                  id: 'part:BOM-MCU-7740',
                  ari: 'ari:cloud:supplypulse:cloud-1:part/BOM-MCU-7740',
                  type: 'PART',
                  key: 'BOM-MCU-7740',
                  label: 'BOM-MCU-7740',
                },
              ],
              edges: [],
            },
          },
        },
      }),
    );

    const upsertSpy = vi.spyOn(blastRadiusSnapshotRepo, 'upsert');

    // 1. Live assessment -> persists snapshot & appends audit log
    const liveResult = await assessAndPersistBlastRadius({
      incidentKey: 'SUP-101',
      cloudId: 'cloud-1',
      actorAccountId: 'user-1',
      source: 'CONTROL_TOWER',
      correlationId: 'corr-live',
    });

    expect(liveResult.persistedCount).toBe(1);
    expect(upsertSpy).toHaveBeenCalledTimes(1);
    const liveSnapshots = await blastRadiusSnapshotRepo.findByIncident('SUP-101');
    expect(liveSnapshots.items).toHaveLength(1);
    expect(liveSnapshots.items[0]?.value.delayDays).toBe(10);

    const audits = await mitigationAuditLogRepo.findByTarget('jira:issue:SUP-101');
    expect(audits.items.some((a) => a.value.actionName === 'COMPUTE_BLAST_RADIUS')).toBe(true);

    // 2. Simulation override -> MUST NOT overwrite live KVS snapshots
    upsertSpy.mockClear();
    const simResult = await assessAndPersistBlastRadius({
      incidentKey: 'SUP-101',
      cloudId: 'cloud-1',
      actorAccountId: 'user-1',
      delayDaysOverride: 20,
      source: 'CONTROL_TOWER',
      correlationId: 'corr-sim',
    });

    expect(simResult.persistedCount).toBe(0);
    expect(simResult.assessment.effectiveDelayDays).toBe(20);
    expect(upsertSpy).not.toHaveBeenCalled();

    const storedAfterSim = await blastRadiusSnapshotRepo.findByIncident('SUP-101');
    expect(storedAfterSim.items[0]?.value.delayDays).toBe(10);

    // 3. PermissionDeniedError -> fail closed without writing to KVS
    resetGraphEngineState();
    mockState.requestGraphUserMock.mockResolvedValueOnce(
      makeJsonResponse(403, { message: 'Forbidden' }),
    );
    await expect(
      assessAndPersistBlastRadius({
        incidentKey: 'SUP-999',
        cloudId: 'cloud-1',
        actorAccountId: 'user-denied',
        source: 'CONTROL_TOWER',
        correlationId: 'corr-403',
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(upsertSpy).not.toHaveBeenCalled();

    // 4. Control Tower resolver computeBlastRadius integration
    mockState.requestGraphUserMock.mockResolvedValueOnce(
      makeJsonResponse(200, {
        data: {
          teamworkGraph: {
            customQuery: {
              incident: { key: 'SUP-101', summary: 'Foundry stall', status: 'Open', delayDays: 10 },
              nodes: [
                {
                  id: 'part:BOM-MCU-7740',
                  ari: 'ari:cloud:supplypulse:cloud-1:part/BOM-MCU-7740',
                  type: 'PART',
                  key: 'BOM-MCU-7740',
                  label: 'BOM-MCU-7740',
                },
              ],
              edges: [],
            },
          },
        },
      }),
    );
    mockState.requestJiraUserMock.mockResolvedValue(
      makeJsonResponse(200, {
        permissions: { BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: true } },
      }),
    );

    const resolverRes = await computeBlastRadiusHandler({
      payload: { incidentKey: 'SUP-101', delayDaysOverride: 15 },
      context: { accountId: 'user-1', cloudId: 'cloud-1' },
    });
    expect(resolverRes.ok).toBe(true);
    if (resolverRes.ok) {
      expect(resolverRes.data.persistedCount).toBe(0);
      expect(resolverRes.data.assessment.effectiveDelayDays).toBe(15);
    }
  });
});
