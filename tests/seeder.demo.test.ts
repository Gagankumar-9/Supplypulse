import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const entities = new Map<string, Map<string, unknown>>();
  const flatKv = new Map<string, unknown>();
  const requestJiraUserMock = vi.fn();
  const requestConfluenceUserMock = vi.fn();
  const requestGraphUserMock = vi.fn();
  const requestJiraAppMock = vi.fn();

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
    flatKv,
    getStore,
    requestJiraUserMock,
    requestConfluenceUserMock,
    requestGraphUserMock,
    requestJiraAppMock,
    reset(): void {
      entities.clear();
      flatKv.clear();
      requestJiraUserMock.mockReset();
      requestConfluenceUserMock.mockReset();
      requestGraphUserMock.mockReset();
      requestJiraAppMock.mockReset();
    },
  };
});

vi.mock('@forge/kvs', () => {
  const Sort = { ASC: 'ASC', DESC: 'DESC' } as const;
  const WhereConditions = {
    equalTo: (value: string | number | boolean) => ({
      condition: 'EQUAL_TO' as const,
      values: [value],
    }),
    beginsWith: (value: string | number) => ({
      condition: 'BEGINS_WITH' as const,
      values: [value],
    }),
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
      mockState.flatKv.get(key) as T | undefined,
    set: async <T>(key: string, value: T): Promise<void> => {
      mockState.flatKv.set(key, value);
    },
    delete: async (key: string): Promise<void> => {
      mockState.flatKv.delete(key);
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
              const field = indexFieldMap[entityName]?.[indexName];
              const entries = Array.from(mockState.getStore(entityName).entries());
              const filtered =
                whereValue !== undefined && field !== undefined
                  ? entries.filter(
                      ([, val]) => (val as Record<string, unknown>)[field] === whereValue,
                    )
                  : entries;

              return {
                results: filtered
                  .slice(0, limitCount)
                  .map(([key, value]) => ({ key, value: value as T })),
                nextCursor: undefined,
              };
            },
          };

          return builder;
        },
      }),
    }),
  };

  return { kvs, Sort, WhereConditions };
});

vi.mock('@forge/api', () => {
  const route = (strings: TemplateStringsArray, ...values: unknown[]) => {
    let result = '';
    for (let i = 0; i < strings.length; i += 1) {
      result += strings[i] ?? '';
      if (i < values.length) {
        result += String(values[i] ?? '');
      }
    }
    return { value: result, toString: () => result };
  };

  const api = {
    asUser: () => ({
      requestJira: mockState.requestJiraUserMock,
      requestConfluence: mockState.requestConfluenceUserMock,
      requestGraph: mockState.requestGraphUserMock,
    }),
    asApp: () => ({
      requestJira: mockState.requestJiraAppMock,
      requestConfluence: mockState.requestConfluenceUserMock,
      requestGraph: mockState.requestGraphUserMock,
    }),
  };

  return { default: api, route };
});

import { ASYNC_PIPELINE_DEFAULTS } from '../src/config/constants';
import { calculateBlastRadius } from '../src/engine/blastRadiusCalculator';
import {
  parseConfluenceAvlVendors,
  resolveAlternateVendorsForPart,
} from '../src/engine/vendorCatalog';
import { resetGraphEngineState } from '../src/graph/graphService';
import * as rootIndex from '../src/index';
import {
  getDemoSeedStatusHandler,
  resetDemoScenarioHandler,
  seedDemoScenarioHandler,
} from '../src/resolvers/controlTower';
import { resetTelemetry } from '../src/resolvers/telemetry';
import {
  DEMO_SCENARIO_ID,
  buildDemoScenarioBlueprint,
} from '../src/seeder/demoDataset';
import {
  getDemoSeedStatus,
  resetDemoScenario,
  seedDemoScenario,
} from '../src/seeder/demoSeeder';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  dlqJobRepo,
  mitigationAuditLogRepo,
} from '../src/storage/repositories';

function makeApiResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => body,
  };
}

function setupAtlassianMocks(options?: {
  readonly denyCreateIssues?: boolean;
  readonly denyConfluenceSpace?: boolean;
}) {
  const createdPages: Array<{ id: string; body: Record<string, unknown> }> = [];
  const createdIssues: Array<{ key: string; body: Record<string, unknown> }> = [];
  const createdIssueLinks: Array<Record<string, unknown>> = [];
  const createdRemoteLinks: Array<Record<string, unknown>> = [];

  let nextIssueNum = 700;
  let nextPageNum = 90001;

  mockState.requestJiraUserMock.mockImplementation(async (routeObj, init) => {
    const reqPath = String(routeObj);
    const method = init?.method ?? 'GET';

    if (reqPath.startsWith('/rest/api/3/mypermissions')) {
      return makeApiResponse(200, {
        permissions: {
          BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: true },
          EDIT_ISSUES: { key: 'EDIT_ISSUES', havePermission: true },
          CREATE_ISSUES: {
            key: 'CREATE_ISSUES',
            havePermission: options?.denyCreateIssues ? false : true,
          },
          LINK_ISSUES: { key: 'LINK_ISSUES', havePermission: true },
        },
      });
    }

    if (reqPath === '/rest/api/3/issue' && method === 'POST') {
      nextIssueNum += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      const fields = body.fields as { project: { key: string } };
      const key = `${fields.project.key}-${nextIssueNum}`;
      createdIssues.push({ key, body });
      return makeApiResponse(201, { id: String(50000 + nextIssueNum), key });
    }

    if (reqPath === '/rest/api/3/issueLink' && method === 'POST') {
      createdIssueLinks.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return makeApiResponse(201, {});
    }

    if (reqPath.includes('/remotelink') && method === 'POST') {
      createdRemoteLinks.push(JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>);
      return makeApiResponse(201, { id: 8801 });
    }

    return makeApiResponse(404, { errorMessages: [`Unhandled Jira route: ${reqPath}`] });
  });

  mockState.requestConfluenceUserMock.mockImplementation(async (routeObj, init) => {
    const reqPath = String(routeObj);
    const method = init?.method ?? 'GET';

    if (reqPath.startsWith('/wiki/api/v2/spaces?')) {
      if (options?.denyConfluenceSpace) {
        return makeApiResponse(403, { message: 'Forbidden space access' });
      }
      return makeApiResponse(200, {
        results: [{ id: 'space-ev-1', key: 'OPS', name: 'VoltDrive Operations' }],
      });
    }

    if (reqPath === '/wiki/api/v2/pages' && method === 'POST') {
      const pageId = String(nextPageNum);
      nextPageNum += 1;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      createdPages.push({ id: pageId, body });
      return makeApiResponse(201, {
        id: pageId,
        title: body.title,
        _links: {
          base: 'https://voltdrive.atlassian.net/wiki',
          webui: `/spaces/OPS/pages/${pageId}`,
        },
      });
    }

    return makeApiResponse(404, { message: `Unhandled Confluence route: ${reqPath}` });
  });

  return {
    createdPages,
    createdIssues,
    createdIssueLinks,
    createdRemoteLinks,
  };
}

describe('Prompt 12 — 1-Click Demo Scenario Seeder & Safe Resetter', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    resetTelemetry();
  });

  it('builds deterministic VoltDrive EV blueprint matching calculateBlastRadius math and vendorCatalog AVL markers 1:1', () => {
    const generatedAt = '2026-12-16T12:00:00.000Z';
    const blueprint = buildDemoScenarioBlueprint({
      projectKey: 'EVD',
      generatedAt,
    });

    expect(blueprint.scenarioId).toBe(DEMO_SCENARIO_ID);
    expect(blueprint.epics).toHaveLength(3);
    expect(blueprint.incidents).toHaveLength(3);
    expect(blueprint.incidents.map((i) => i.tier)).toEqual(['CRITICAL', 'HIGH', 'MEDIUM']);
    expect(blueprint.incidents.map((i) => i.incidentKey)).toEqual([
      'EVD-101',
      'EVD-102',
      'EVD-103',
    ]);
    expect(blueprint.bomDependencies).toHaveLength(5);
    expect(blueprint.snapshots).toHaveLength(3);
    expect(blueprint.dlqJob.incidentKey).toBe('EVD-102');
    expect(blueprint.dlqJob.retryCount).toBe(3);

    // Verify snapshots match fresh calculateBlastRadius() outputs 1:1 (no hardcoded drift)
    for (const incident of blueprint.incidents) {
      const matchingDeps = blueprint.bomDependencies.filter(
        (d) => d.partNumber === incident.partNumber,
      );
      const recomputed = calculateBlastRadius({
        graph: {
          incidentKey: incident.incidentKey,
          incidentSummary: incident.summary,
          incidentStatus: 'Open',
          delayDays: incident.delayDays,
          nodes: [],
          edges: [],
          bomDependencies: [...matchingDeps],
          dataSource: 'KVS_HYBRID',
          cached: false,
          fetchedAt: generatedAt,
          latencyMs: 0,
        },
        computedAt: generatedAt,
      });

      expect(incident.assessment).toEqual(recomputed);
      const snap = blueprint.snapshots.find((s) => s.incidentKey === incident.incidentKey);
      expect(snap).toEqual(recomputed.snapshots[0]);
      expect(snap?.severity).toBe(incident.tier);
    }

    // Verify Confluence AVL Storage XHTML parses cleanly through parseConfluenceAvlVendors
    const batPage = blueprint.confluencePages.find((p) => p.partNumber === 'BOM-BAT-72V');
    expect(batPage).toBeDefined();
    const parsedBatVendors = parseConfluenceAvlVendors(
      batPage?.storageXhtml ?? '',
      'BOM-BAT-72V',
      batPage?.pageId ?? 'demo-avl-bat-72v',
    );
    expect(parsedBatVendors).toHaveLength(4);
    expect(parsedBatVendors.map((v) => v.vendorKey)).toEqual([
      'VND-PANASONIC-JP',
      'VND-LG-KR',
      'VND-BYD-VN',
      'VND-UNQUAL-XX',
    ]);
  });

  it('seeds in KVS_ONLY mode, integrates directly with vendorCatalog.ts, and safely resets without deleting production or audit logs', async () => {
    setupAtlassianMocks();

    // Unrelated production record that MUST NOT be deleted by resetDemoScenario
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-PROD-999',
      supplierKey: 'SUP-REAL-01',
      confluencePageId: '999001',
      epicKey: 'PROD-500',
      dailyUnitRate: 40,
      unitMarginUsd: 100,
      leadTimeDays: 10,
    });

    const manifest = await seedDemoScenario({
      mode: 'KVS_ONLY',
      projectKey: 'SUP',
      cloudId: 'cloud-demo-1',
      actorAccountId: 'acc-judge-1',
      source: 'CONTROL_TOWER',
    });

    expect(manifest.mode).toBe('KVS_ONLY');
    expect(manifest.summary.incidentCount).toBe(3);
    expect(manifest.summary.bomCount).toBe(5);
    expect(manifest.summary.snapshotCount).toBe(3);
    expect(manifest.summary.vendorCount).toBe(8);
    expect(manifest.summary.dlqCount).toBe(1);

    const statusBeforeReset = await getDemoSeedStatus({ cloudId: 'cloud-demo-1' });
    expect(statusBeforeReset.seeded).toBe(true);
    expect(statusBeforeReset.manifest?.scenarioId).toBe(DEMO_SCENARIO_ID);

    // Live vendorCatalog lookup reads seeded KVS AVL entries cleanly & excludes RESTRICTED by default
    const batVendors = await resolveAlternateVendorsForPart({
      partNumber: 'BOM-BAT-72V',
      authMode: 'asApp',
    });
    expect(
      batVendors.filter((v) => v.source === 'CONFLUENCE_AVL').map((v) => v.vendorKey),
    ).toEqual(['VND-PANASONIC-JP', 'VND-LG-KR', 'VND-BYD-VN']);
    expect(batVendors.some((v) => v.vendorKey === 'VND-UNQUAL-XX')).toBe(false);

    const batVendorsWithRestricted = await resolveAlternateVendorsForPart({
      partNumber: 'BOM-BAT-72V',
      includeRestricted: true,
      authMode: 'asApp',
    });
    expect(batVendorsWithRestricted.some((v) => v.vendorKey === 'VND-UNQUAL-XX')).toBe(true);

    const dlqCheck = await dlqJobRepo.getByJobId('dlq-demo-voltdrive-001');
    expect(dlqCheck?.value.incidentKey).toBe('SUP-102');

    // Reset demo scenario safely
    const resetRes = await resetDemoScenario({
      cloudId: 'cloud-demo-1',
      actorAccountId: 'acc-judge-1',
      source: 'CONTROL_TOWER',
    });

    expect(resetRes.reset).toBe(true);
    expect(resetRes.deletedCounts).toEqual({
      bom: 5,
      snapshots: 3,
      avl: 3,
      dlq: 1,
    });

    // Production record & audit logs remain intact
    const prodStillExists = await bomDependencyRepo.findByPart('BOM-PROD-999');
    expect(prodStillExists.items).toHaveLength(1);
    expect(prodStillExists.items[0]?.value.epicKey).toBe('PROD-500');

    const demoSnapshotsAfter = await blastRadiusSnapshotRepo.findByIncident('SUP-101');
    expect(demoSnapshotsAfter.items).toHaveLength(0);

    const statusAfterReset = await getDemoSeedStatus({ cloudId: 'cloud-demo-1' });
    expect(statusAfterReset.seeded).toBe(false);
    expect(statusAfterReset.manifest).toBeNull();

    const auditHistory = await mitigationAuditLogRepo.findByTarget('supplypulse:demo:cloud-demo-1');
    expect(auditHistory.items.map((i) => i.value.actionName)).toEqual([
      'SEED_DEMO_SCENARIO',
      'RESET_DEMO_SCENARIO',
    ]);
  });

  it('enforces FULL_ATLASSIAN RBAC fail-closed, stamps SELF_GENERATED_LABELS, and prevents duplicate creation on double-click', async () => {
    // 1. Fail-closed on denied CREATE_ISSUES
    const deniedIssuesMock = setupAtlassianMocks({ denyCreateIssues: true });
    await expect(
      seedDemoScenario({
        mode: 'FULL_ATLASSIAN',
        projectKey: 'EVD',
        spaceKey: 'OPS',
        cloudId: 'cloud-full-1',
        actorAccountId: 'acc-1',
        source: 'CONTROL_TOWER',
      }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(deniedIssuesMock.createdIssues).toHaveLength(0);
    expect(deniedIssuesMock.createdPages).toHaveLength(0);

    // 2. Fail-closed on denied Confluence space access
    mockState.reset();
    const deniedConfluenceMock = setupAtlassianMocks({ denyConfluenceSpace: true });
    await expect(
      seedDemoScenario({
        mode: 'FULL_ATLASSIAN',
        projectKey: 'EVD',
        spaceKey: 'OPS',
        cloudId: 'cloud-full-1',
        actorAccountId: 'acc-1',
        source: 'CONTROL_TOWER',
      }),
    ).rejects.toMatchObject({ code: 'PERMISSION_DENIED' });
    expect(deniedConfluenceMock.createdIssues).toHaveLength(0);
    expect(deniedConfluenceMock.createdPages).toHaveLength(0);

    // 3. Authorized FULL_ATLASSIAN run creates 3 Confluence pages + 6 Jira issues (3 Epics + 3 Incidents)
    mockState.reset();
    const allowedMock = setupAtlassianMocks();
    const manifest = await seedDemoScenario({
      mode: 'FULL_ATLASSIAN',
      projectKey: 'EVD',
      spaceKey: 'OPS',
      cloudId: 'cloud-full-1',
      actorAccountId: 'acc-2',
      source: 'CONTROL_TOWER',
    });

    expect(manifest.mode).toBe('FULL_ATLASSIAN');
    expect(manifest.alreadySeeded).toBe(false);
    expect(manifest.createdConfluencePages).toHaveLength(3);
    expect(manifest.createdJiraIssues).toHaveLength(6);
    expect(allowedMock.createdPages).toHaveLength(3);
    expect(allowedMock.createdIssues).toHaveLength(6);
    expect(allowedMock.createdIssueLinks).toHaveLength(5);
    expect(allowedMock.createdRemoteLinks).toHaveLength(3);

    for (const issue of allowedMock.createdIssues) {
      const fields = issue.body.fields as { labels: string[] };
      for (const guardLabel of ASYNC_PIPELINE_DEFAULTS.SELF_GENERATED_LABELS) {
        expect(fields.labels).toContain(guardLabel);
      }
    }

    // Double-click idempotency guard: second invocation returns existing manifest without duplicate writes
    const secondClick = await seedDemoScenario({
      mode: 'FULL_ATLASSIAN',
      projectKey: 'EVD',
      spaceKey: 'OPS',
      cloudId: 'cloud-full-1',
      actorAccountId: 'acc-2',
      source: 'CONTROL_TOWER',
    });

    expect(secondClick.alreadySeeded).toBe(true);
    expect(allowedMock.createdPages).toHaveLength(3);
    expect(allowedMock.createdIssues).toHaveLength(6);

    // Safe reset reports untouched Atlassian entities cleanly
    const resetRes = await resetDemoScenario({
      cloudId: 'cloud-full-1',
      actorAccountId: 'acc-2',
      source: 'CONTROL_TOWER',
    });
    expect(resetRes.reset).toBe(true);
    expect(resetRes.untouchedAtlassianEntities).toEqual({
      jiraIssues: 6,
      confluencePages: 3,
    });
  });

  it('wires getDemoSeedStatus, seedDemoScenario, and resetDemoScenario into controlTowerResolver with strict AuthN/AuthZ', async () => {
    setupAtlassianMocks();

    const unauthStatus = await getDemoSeedStatusHandler({
      payload: {},
      context: {},
    });
    expect(unauthStatus.ok).toBe(false);
    if (!unauthStatus.ok) {
      expect(unauthStatus.error.code).toBe('PERMISSION_DENIED');
    }

    const strictBadProject = await seedDemoScenarioHandler({
      payload: { mode: 'KVS_ONLY', projectKey: 'bad-key' },
      context: { accountId: 'acc-ui', cloudId: 'cloud-ui' },
    });
    expect(strictBadProject.ok).toBe(false);
    if (!strictBadProject.ok) {
      expect(strictBadProject.error.code).toBe('VALIDATION_ERROR');
    }

    const ctHandler = rootIndex.controlTowerResolver as unknown as (
      req: Record<string, unknown>,
      backendCtx: Record<string, unknown>,
    ) => Promise<Record<string, unknown>>;

    const seededRes = await ctHandler(
      {
        call: {
          functionKey: 'seedDemoScenario',
          payload: { mode: 'KVS_ONLY', projectKey: 'SUP' },
        },
        context: { cloudId: 'cloud-ui' },
      },
      { principal: { accountId: 'acc-ui' } },
    );
    expect(seededRes.ok).toBe(true);

    const statusRes = await getDemoSeedStatusHandler({
      payload: {},
      context: { accountId: 'acc-ui', cloudId: 'cloud-ui' },
    });
    expect(statusRes.ok).toBe(true);
    if (statusRes.ok) {
      expect(statusRes.data.seeded).toBe(true);
    }

    const resetRes = await resetDemoScenarioHandler({
      payload: {},
      context: { accountId: 'acc-ui', cloudId: 'cloud-ui' },
    });
    expect(resetRes.ok).toBe(true);
    if (resetRes.ok) {
      expect(resetRes.data.reset).toBe(true);
    }
  });
});
