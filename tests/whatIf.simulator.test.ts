import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const entities = new Map<string, Map<string, unknown>>();
  const kvStore = new Map<string, unknown>();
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
    kvStore,
    getStore,
    requestJiraUserMock,
    requestConfluenceUserMock,
    requestGraphUserMock,
    reset(): void {
      entities.clear();
      kvStore.clear();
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
    get: async <T>(key: string): Promise<T | undefined> =>
      mockState.kvStore.get(key) as T | undefined,
    set: async <T>(key: string, value: T): Promise<void> => {
      mockState.kvStore.set(key, value);
    },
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

import { calculateBlastRadius } from '../src/engine/blastRadiusCalculator';
import {
  parseConfluenceAvlVendors,
  resolveAlternateVendorsForPart,
} from '../src/engine/vendorCatalog';
import {
  compareVendorScenarios,
  simulateWhatIfScenario,
} from '../src/engine/whatIfSimulator';
import { runWhatIfSimulation } from '../src/engine/whatIfService';
import type { AlternateVendorOption } from '../src/engine/whatIfTypes';
import { resetGraphEngineState } from '../src/graph/graphService';
import type { DependencyGraphResult } from '../src/graph/types';
import {
  listAlternateVendorsHandler,
  simulateWhatIfHandler,
} from '../src/resolvers/controlTower';
import { resetTelemetry } from '../src/resolvers/telemetry';
import { PermissionDeniedError } from '../src/security/errors';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
} from '../src/storage/repositories';

function makeGraphFixture(): DependencyGraphResult {
  return {
    incidentKey: 'SUP-101',
    incidentSummary: 'Foundry delay on BOM-MCU-7740',
    incidentStatus: 'In Progress',
    delayDays: 10,
    nodes: [],
    edges: [],
    bomDependencies: [
      {
        partNumber: 'BOM-MCU-7740',
        supplierKey: 'SUP-PRIMARY',
        confluencePageId: '998877',
        epicKey: 'ENG-42',
        dailyUnitRate: 200,
        unitMarginUsd: 100,
        leadTimeDays: 14,
      },
    ],
    dataSource: 'REST_FALLBACK',
    cached: false,
    fetchedAt: '2026-12-16T06:30:00.000Z',
    latencyMs: 5,
  };
}

function makeVendor(overrides?: Partial<AlternateVendorOption>): AlternateVendorOption {
  return {
    vendorKey: 'SUP-ALT-1',
    vendorName: 'Nordic Silicon Backup',
    partNumber: 'BOM-MCU-7740',
    leadTimeDays: 6,
    expeditedLeadTimeDays: 3,
    unitCostPremiumUsd: 5,
    expediteFreightFlatUsd: 8_000,
    capacityUnitsPerDay: 200,
    qualificationStatus: 'APPROVED',
    region: 'EU-NORTH',
    source: 'CONFLUENCE_AVL',
    confluencePageId: '998877',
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

describe('SupplyPulse What-If Simulator & Alternate Vendor ROI Engine', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    resetTelemetry();
  });

  it('computes positive expedite ROI, break-even days, severity drop, and STRONGLY_RECOMMENDED verdict', () => {
    const graph = makeGraphFixture();
    const baseline = calculateBlastRadius({
      graph,
      computedAt: '2026-12-16T06:30:00.000Z',
    });
    const vendor = makeVendor();

    const sim = simulateWhatIfScenario({
      graph,
      baseline,
      scenario: { useExpeditedFreight: true },
      vendor,
      computedAt: '2026-12-16T06:30:00.000Z',
    });

    expect(sim.baselineDelayDays).toBe(10);
    expect(sim.mitigatedDelayDays).toBe(3);
    expect(sim.daysSaved).toBe(7);
    expect(sim.capacityCoveragePercent).toBe(100);
    expect(sim.unitsSaved).toBe(1_400);
    expect(sim.mitigatedUnitsAtRisk).toBe(600);
    expect(sim.avoidedDowntimeUsd).toBe(140_000);
    expect(sim.expediteFreightCostUsd).toBe(8_000);
    expect(sim.unitPremiumCostUsd).toBe(7_000);
    expect(sim.totalMitigationCostUsd).toBe(15_000);
    expect(sim.netSavingsUsd).toBe(125_000);
    expect(sim.roiPercent).toBe(833);
    expect(sim.breakEvenDelayDays).toBe(4);
    expect(sim.baselineSeverity).toBe('HIGH');
    expect(sim.mitigatedSeverity).toBe('MEDIUM');
    expect(sim.verdict).toBe('STRONGLY_RECOMMENDED');
  });

  it('flags negative ROI scenarios as NOT_RECOMMENDED when expedite exceeds avoided downtime', () => {
    const graph = makeGraphFixture();
    const baseline = calculateBlastRadius({
      graph,
      computedAt: '2026-12-16T06:30:00.000Z',
    });
    const vendor = makeVendor({
      expeditedLeadTimeDays: 3,
      unitCostPremiumUsd: 20,
    });

    const sim = simulateWhatIfScenario({
      graph,
      baseline,
      scenario: {
        delayDaysOverride: 5,
        useExpeditedFreight: true,
        customExpediteCostUsd: 50_000,
      },
      vendor,
      computedAt: '2026-12-16T06:30:00.000Z',
    });

    // 2 days saved * $20k/day = $40k avoided vs $50k freight + $8k premium = $58k cost -> -$18k net
    expect(sim.daysSaved).toBe(2);
    expect(sim.avoidedDowntimeUsd).toBe(40_000);
    expect(sim.totalMitigationCostUsd).toBe(58_000);
    expect(sim.netSavingsUsd).toBe(-18_000);
    expect(sim.verdict).toBe('NOT_RECOMMENDED');
  });

  it('models partial vendor capacity accurately and preserves residual units and revenue at risk', () => {
    const graph = makeGraphFixture();
    const baseline = calculateBlastRadius({
      graph,
      computedAt: '2026-12-16T06:30:00.000Z',
    });
    // 100/day is 50% of required 200/day
    const halfCapVendor = makeVendor({ capacityUnitsPerDay: 100 });

    const sim = simulateWhatIfScenario({
      graph,
      baseline,
      scenario: { useExpeditedFreight: true },
      vendor: halfCapVendor,
      computedAt: '2026-12-16T06:30:00.000Z',
    });

    expect(sim.capacityCoveragePercent).toBe(50);
    expect(sim.unitsSaved).toBe(700);
    expect(sim.mitigatedUnitsAtRisk).toBe(1_300);
    expect(sim.avoidedDowntimeUsd).toBe(70_000);
    expect(sim.mitigatedRevenueAtRiskUsd).toBe(130_000);
    expect(sim.mitigatedRevenueAtRiskUsd).toBeGreaterThan(0);
  });

  it('parses Confluence AVL tables/markers safely, filters RESTRICTED/leadTime, and ranks by netSavingsUsd', async () => {
    const storageHtml = `
      <table>
        <tr><td>VendorKey</td><td>Name</td><td>Part</td><td>Lead</td><td>Exp</td><td>Prem</td><td>Flat</td><td>Cap</td><td>Status</td><td>Region</td></tr>
        <tr><td>SUP-FAST</td><td>Apex Foundry</td><td>BOM-MCU-7740</td><td>5</td><td>2</td><td>4</td><td>6000</td><td>200</td><td>APPROVED</td><td>US-WEST</td></tr>
        <tr><td>SUP-BAD</td><td>Broken Row</td><td>BOM-MCU-7740</td><td>not-a-number</td><td>2</td><td>4</td><td>6000</td><td>200</td><td>APPROVED</td><td>US-WEST</td></tr>
        <tr><td>SUP-BANNED</td><td>Sanctioned Co</td><td>BOM-MCU-7740</td><td>4</td><td>1</td><td>1</td><td>1000</td><td>200</td><td>RESTRICTED</td><td>RESTRICTED</td></tr>
      </table>
      <p>AVL_VENDOR | SUP-SLOW | Euro Fab | BOM-MCU-7740 | 9 | 7 | 2 | 3000 | 200 | CONDITIONAL | EU-CENTRAL</p>
    `;

    const parsed = parseConfluenceAvlVendors(storageHtml, 'BOM-MCU-7740', '998877');
    expect(parsed).toHaveLength(3);
    expect(parsed.map((v) => v.vendorKey)).toEqual(
      expect.arrayContaining(['SUP-FAST', 'SUP-BANNED', 'SUP-SLOW']),
    );

    mockState.requestConfluenceUserMock.mockResolvedValue(
      makeJsonResponse(200, {
        id: '998877',
        body: { storage: { value: storageHtml } },
      }),
    );

    await bomDependencyRepo.upsert({
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUP-PRIMARY',
      confluencePageId: '998877',
      epicKey: 'ENG-42',
      dailyUnitRate: 200,
      unitMarginUsd: 100,
      leadTimeDays: 14,
    });

    const qualified = await resolveAlternateVendorsForPart({
      partNumber: 'BOM-MCU-7740',
      maxLeadTimeDays: 5,
    });
    expect(qualified.map((v) => v.vendorKey)).toEqual(['SUP-FAST']);

    const graph = makeGraphFixture();
    const baseline = calculateBlastRadius({ graph });
    const allAllowed = await resolveAlternateVendorsForPart({
      partNumber: 'BOM-MCU-7740',
    });
    const ranked = compareVendorScenarios({
      graph,
      baseline,
      vendors: allAllowed,
      scenario: { useExpeditedFreight: true },
    });
    expect(ranked[0]?.selectedVendor?.vendorKey).toBe('SUP-FAST');
    expect(ranked[0]!.netSavingsUsd).toBeGreaterThanOrEqual(ranked[1]!.netSavingsUsd);
  });

  it('runWhatIfSimulation has zero KVS snapshot side effects, fails closed on 403, and wires Control Tower endpoints', async () => {
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUP-PRIMARY',
      confluencePageId: '998877',
      epicKey: 'ENG-42',
      dailyUnitRate: 200,
      unitMarginUsd: 100,
      leadTimeDays: 14,
    });

    mockState.requestGraphUserMock.mockResolvedValue(
      makeJsonResponse(200, {
        data: {
          teamworkGraph: {
            customQuery: {
              incident: { key: 'SUP-101', summary: 'Foundry delay', status: 'Open', delayDays: 10 },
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
    mockState.requestConfluenceUserMock.mockResolvedValue(
      makeJsonResponse(200, {
        id: '998877',
        body: {
          storage: {
            value:
              'AVL_VENDOR | SUP-FAST | Apex Foundry | BOM-MCU-7740 | 5 | 2 | 4 | 6000 | 200 | APPROVED | US-WEST',
          },
        },
      }),
    );

    const upsertSpy = vi.spyOn(blastRadiusSnapshotRepo, 'upsert');

    const report = await runWhatIfSimulation({
      incidentKey: 'SUP-101',
      cloudId: 'cloud-1',
      actorAccountId: 'user-1',
      scenario: { targetVendorKey: 'SUP-FAST', useExpeditedFreight: true },
      correlationId: 'corr-whatif',
    });

    expect(upsertSpy).not.toHaveBeenCalled();
    expect(report.activeSimulation.selectedVendor?.vendorKey).toBe('SUP-FAST');
    expect(report.activeSimulation.netSavingsUsd).toBeGreaterThan(0);

    // Control Tower handlers (listAlternateVendors + simulateWhatIf)
    mockState.requestJiraUserMock.mockResolvedValue(
      makeJsonResponse(200, {
        permissions: { BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: true } },
      }),
    );

    const vendorsRes = await listAlternateVendorsHandler({
      payload: { partNumber: 'BOM-MCU-7740', maxLeadTimeDays: 5 },
      context: { accountId: 'user-1', cloudId: 'cloud-1' },
    });
    expect(vendorsRes.ok).toBe(true);
    if (vendorsRes.ok) {
      expect(vendorsRes.data.map((v) => v.vendorKey)).toContain('SUP-FAST');
    }

    const simRes = await simulateWhatIfHandler({
      payload: {
        incidentKey: 'SUP-101',
        targetVendorKey: 'SUP-FAST',
        useExpeditedFreight: true,
      },
      context: { accountId: 'user-1', cloudId: 'cloud-1' },
    });
    expect(simRes.ok).toBe(true);
    expect(upsertSpy).not.toHaveBeenCalled();

    // Fail-closed on 403 from Teamwork Graph -> rejects without touching Confluence or KVS
    resetGraphEngineState();
    mockState.requestConfluenceUserMock.mockClear();
    mockState.requestGraphUserMock.mockResolvedValueOnce(
      makeJsonResponse(403, { message: 'Forbidden' }),
    );

    await expect(
      runWhatIfSimulation({
        incidentKey: 'SUP-403',
        cloudId: 'cloud-1',
        actorAccountId: 'user-denied',
        scenario: {},
        correlationId: 'corr-403',
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(mockState.requestConfluenceUserMock).not.toHaveBeenCalled();
    expect(upsertSpy).not.toHaveBeenCalled();
  });
});
