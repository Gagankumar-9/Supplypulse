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

import { ScopedTtlCache, buildScopedCacheKey } from '../src/graph/cache';
import { CircuitBreaker } from '../src/graph/circuitBreaker';
import {
  getGraphEngineHealth,
  resetGraphEngineState,
  resolveIncidentGraph,
} from '../src/graph/graphService';
import { getHealthTelemetryHandler, getIncidentGraphHandler } from '../src/resolvers/controlTower';
import { resetTelemetry } from '../src/resolvers/telemetry';
import { PermissionDeniedError, UpstreamDependencyError } from '../src/security/errors';
import { bomDependencyRepo } from '../src/storage/repositories';

function makeJsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'ERROR',
    headers: new Headers(),
    text: async () => JSON.stringify(body),
  };
}

describe('SupplyPulse Resilient Graph Engine', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    resetTelemetry();
  });

  it('enforces tenant + actor cache isolation, TTL expiration, and max-entry eviction', () => {
    let fakeNow = 1_000;
    const cache = new ScopedTtlCache<string>({
      maxEntries: 2,
      defaultTtlMs: 5_000,
      nowFn: () => fakeNow,
    });

    const cloud1UserA = buildScopedCacheKey(
      { cloudId: 'cloud-1', actorAccountId: 'user-A', authMode: 'asUser' },
      'SUP-101',
    );
    const cloud1UserB = buildScopedCacheKey(
      { cloudId: 'cloud-1', actorAccountId: 'user-B', authMode: 'asUser' },
      'SUP-101',
    );
    const cloud2UserA = buildScopedCacheKey(
      { cloudId: 'cloud-2', actorAccountId: 'user-A', authMode: 'asUser' },
      'SUP-101',
    );

    cache.set(cloud1UserA, 'graph-secret-1A');

    expect(cache.get(cloud1UserA)).toBe('graph-secret-1A');
    expect(cache.get(cloud1UserB)).toBeUndefined();
    expect(cache.get(cloud2UserA)).toBeUndefined();

    // Advance past TTL -> expires
    fakeNow += 5_001;
    expect(cache.get(cloud1UserA)).toBeUndefined();

    // Test maxEntries = 2 LRU eviction
    const k1 = buildScopedCacheKey({ cloudId: 'c', actorAccountId: 'u', authMode: 'asUser' }, 'SUP-1');
    const k2 = buildScopedCacheKey({ cloudId: 'c', actorAccountId: 'u', authMode: 'asUser' }, 'SUP-2');
    const k3 = buildScopedCacheKey({ cloudId: 'c', actorAccountId: 'u', authMode: 'asUser' }, 'SUP-3');

    cache.set(k1, 'v1');
    cache.set(k2, 'v2');
    cache.set(k3, 'v3');

    expect(cache.get(k1)).toBeUndefined();
    expect(cache.get(k2)).toBe('v2');
    expect(cache.get(k3)).toBe('v3');
    expect(cache.getStats().evictions).toBeGreaterThanOrEqual(1);
  });

  it('transitions CircuitBreaker CLOSED -> OPEN -> HALF_OPEN -> CLOSED and ignores PermissionDeniedError', async () => {
    let fakeNow = 10_000;
    const breaker = new CircuitBreaker({
      name: 'twg-test',
      failureThreshold: 3,
      cooldownMs: 30_000,
      nowFn: () => fakeNow,
    });

    // PermissionDeniedError must never increment failure count or trip
    await expect(
      breaker.execute(async () => {
        throw new PermissionDeniedError('Forbidden');
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(breaker.getSnapshot().consecutiveFailures).toBe(0);
    expect(breaker.getSnapshot().state).toBe('CLOSED');

    // 3 consecutive UpstreamDependencyErrors trip CLOSED -> OPEN
    for (let i = 0; i < 3; i += 1) {
      await expect(
        breaker.execute(async () => {
          throw new UpstreamDependencyError('TWG unavailable');
        }),
      ).rejects.toBeInstanceOf(UpstreamDependencyError);
    }
    expect(breaker.getSnapshot().state).toBe('OPEN');
    expect(breaker.getSnapshot().totalTrips).toBe(1);

    // Calls during cooldown fail fast without invoking operation
    const probeSpy = vi.fn(async () => 'should-not-run');
    await expect(breaker.execute(probeSpy)).rejects.toBeInstanceOf(UpstreamDependencyError);
    expect(probeSpy).not.toHaveBeenCalled();

    // Advance past cooldown -> HALF_OPEN trial succeeds -> CLOSED
    fakeNow += 30_001;
    const recovered = await breaker.execute(async () => 'recovered');
    expect(recovered).toBe('recovered');
    expect(breaker.getSnapshot().state).toBe('CLOSED');
    expect(breaker.getSnapshot().consecutiveFailures).toBe(0);
  });

  it('resolveIncidentGraph handles TWG happy path with cache, REST fallback degradation, and fail-closed 403', async () => {
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUP-ALPHA',
      confluencePageId: '554433',
      epicKey: 'ENG-42',
      dailyUnitRate: 150,
      unitMarginUsd: 60,
      leadTimeDays: 12,
    });

    // 1. Happy path via Teamwork Graph + cache hit on 2nd call
    mockState.requestGraphUserMock.mockResolvedValueOnce(
      makeJsonResponse(200, {
        data: {
          teamworkGraph: {
            customQuery: {
              incident: {
                key: 'SUP-101',
                summary: 'Foundry delay on BOM-MCU-7740',
                status: 'In Progress',
                delayDays: 9,
              },
              nodes: [
                {
                  id: 'incident:SUP-101',
                  ari: 'ari:cloud:jira:cloud-1:issue/SUP-101',
                  type: 'INCIDENT',
                  key: 'SUP-101',
                  label: 'Foundry delay on BOM-MCU-7740',
                  metadata: { delayDays: 9 },
                },
                {
                  id: 'part:BOM-MCU-7740',
                  ari: 'ari:cloud:supplypulse:cloud-1:part/BOM-MCU-7740',
                  type: 'PART',
                  key: 'BOM-MCU-7740',
                  label: 'BOM-MCU-7740',
                },
              ],
              edges: [
                {
                  id: 'edge:incident:SUP-101:IMPACTS_PART:part:BOM-MCU-7740',
                  fromId: 'incident:SUP-101',
                  toId: 'part:BOM-MCU-7740',
                  relation: 'IMPACTS_PART',
                },
              ],
            },
          },
        },
      }),
    );

    const first = await resolveIncidentGraph({
      incidentKey: 'SUP-101',
      cloudId: 'cloud-1',
      actorAccountId: 'user-1',
      correlationId: 'corr-happy',
    });

    expect(first.dataSource).toBe('TEAMWORK_GRAPH');
    expect(first.cached).toBe(false);
    expect(first.delayDays).toBe(9);
    expect(first.bomDependencies).toHaveLength(1);
    expect(first.nodes.some((n) => n.type === 'SUPPLIER' && n.key === 'SUP-ALPHA')).toBe(true);
    expect(first.nodes.some((n) => n.type === 'EPIC' && n.key === 'ENG-42')).toBe(true);

    const second = await resolveIncidentGraph({
      incidentKey: 'SUP-101',
      cloudId: 'cloud-1',
      actorAccountId: 'user-1',
      correlationId: 'corr-cache',
    });
    expect(second.cached).toBe(true);
    expect(mockState.requestGraphUserMock).toHaveBeenCalledTimes(1);

    // 2. Graceful degradation when TWG returns 0 nodes -> REST + KVS fallback
    mockState.requestGraphUserMock.mockResolvedValueOnce(
      makeJsonResponse(200, {
        data: {
          teamworkGraph: {
            customQuery: {
              nodes: [],
              edges: [],
            },
          },
        },
      }),
    );
    mockState.requestJiraUserMock.mockImplementation(async (routeObj: { value: string }) => {
      if (routeObj.value.includes('/remotelink')) {
        return makeJsonResponse(200, []);
      }
      return makeJsonResponse(200, {
        key: 'SUP-202',
        fields: {
          summary: 'Wafer shortage impacting BOM-MCU-7740',
          status: { name: 'Open' },
          labels: ['delay-days:6', 'part:BOM-MCU-7740'],
          issuelinks: [],
          assignee: null,
          description: null,
        },
      });
    });
    mockState.requestConfluenceUserMock.mockResolvedValueOnce(
      makeJsonResponse(200, {
        id: '554433',
        title: 'BOM-MCU-7740 Controller Spec',
        spaceId: '1001',
      }),
    );

    const degraded = await resolveIncidentGraph({
      incidentKey: 'SUP-202',
      cloudId: 'cloud-1',
      actorAccountId: 'user-1',
      correlationId: 'corr-fallback',
    });

    expect(degraded.dataSource).toBe('REST_FALLBACK');
    expect(degraded.degradedReason).toBe('TWG_UNINDEXED');
    expect(degraded.delayDays).toBe(6);
    expect(degraded.nodes.map((n) => n.type)).toEqual(
      expect.arrayContaining(['INCIDENT', 'PART', 'BOM_DOC', 'EPIC']),
    );
    expect(degraded.edges.map((e) => e.relation)).toEqual(
      expect.arrayContaining(['IMPACTS_PART', 'DOCUMENTED_IN', 'BLOCKS_EPIC']),
    );

    // 3. Fail-closed 403 from TWG MUST reject with PermissionDeniedError and NEVER invoke REST fallback
    mockState.requestJiraUserMock.mockClear();
    mockState.requestGraphUserMock.mockResolvedValueOnce(
      makeJsonResponse(403, { message: 'Forbidden' }),
    );

    await expect(
      resolveIncidentGraph({
        incidentKey: 'SUP-303',
        cloudId: 'cloud-1',
        actorAccountId: 'user-restricted',
        correlationId: 'corr-403',
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);
    expect(mockState.requestJiraUserMock).not.toHaveBeenCalled();

    // 4. UpstreamDependencyError from TWG + Confluence 403 page omission -> REST_FALLBACK without leaking page
    mockState.requestGraphUserMock.mockResolvedValue(
      makeJsonResponse(503, { message: 'Service Unavailable' }),
    );
    mockState.requestJiraUserMock.mockImplementation(async (routeObj: { value: string }) => {
      if (routeObj.value.includes('/remotelink')) {
        return makeJsonResponse(200, []);
      }
      return makeJsonResponse(200, {
        key: 'SUP-404',
        fields: {
          summary: 'Disruption on BOM-MCU-7740',
          status: { name: 'Open' },
          labels: ['delay-days:4'],
          issuelinks: [],
          assignee: null,
          description: null,
        },
      });
    });
    mockState.requestConfluenceUserMock.mockResolvedValueOnce(
      makeJsonResponse(403, { message: 'Restricted page' }),
    );

    const upstreamFallback = await resolveIncidentGraph({
      incidentKey: 'SUP-404',
      cloudId: 'cloud-1',
      actorAccountId: 'user-1',
      correlationId: 'corr-503',
    });
    expect(upstreamFallback.dataSource).toBe('REST_FALLBACK');
    expect(upstreamFallback.degradedReason).toBe('TWG_UNAVAILABLE');
    expect(upstreamFallback.nodes.some((n) => n.type === 'BOM_DOC')).toBe(false);

    // 5. Control Tower resolver wiring check (getIncidentGraph + getHealthTelemetry)
    mockState.requestJiraUserMock.mockImplementation(async (routeObj: { value: string }) => {
      if (routeObj.value.includes('/mypermissions')) {
        return makeJsonResponse(200, {
          permissions: {
            BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: true },
          },
        });
      }
      return makeJsonResponse(200, {});
    });

    const graphRes = await getIncidentGraphHandler({
      payload: { incidentKey: 'SUP-101' },
      context: { accountId: 'user-1', cloudId: 'cloud-1' },
    });
    expect(graphRes.ok).toBe(true);
    if (graphRes.ok) {
      expect(graphRes.data.cached).toBe(true);
      expect(graphRes.data.incidentKey).toBe('SUP-101');
    }

    const healthRes = await getHealthTelemetryHandler({
      payload: {},
      context: { accountId: 'user-1', cloudId: 'cloud-1' },
    });
    expect(healthRes.ok).toBe(true);
    if (healthRes.ok) {
      expect(healthRes.data.graphEngine).toEqual(getGraphEngineHealth());
    }
  });
});
