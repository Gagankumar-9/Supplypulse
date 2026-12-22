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
          let whereCondition: string | undefined;
          let limitCount = 50;

          const builder = {
            where: (clause: { condition: string; values: unknown[] }) => {
              whereCondition = clause.condition;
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
                  ? entries.filter(([, val]) => {
                      const raw = (val as Record<string, unknown>)[field];
                      if (whereCondition === 'BEGINS_WITH') {
                        return typeof raw === 'string' && raw.startsWith(String(whereValue));
                      }
                      return raw === whereValue;
                    })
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

import {
  analyzeBlastRadius,
  createRecoveryTasks,
  createWarRoomPage,
  findAlternateVendors,
} from '../src/actions/handlers';
import {
  buildRecoveryTaskPlan,
  extractProjectKeyFromIssueKey,
} from '../src/actions/recoveryTaskBuilder';
import {
  buildWarRoomStorageXhtml,
  buildWarRoomTitle,
  escapeXml,
} from '../src/actions/warRoomBuilder';
import { ACTION_DEFAULTS, ASYNC_PIPELINE_DEFAULTS } from '../src/config/constants';
import { resetGraphEngineState } from '../src/graph/graphService';
import * as rootIndex from '../src/index';
import type { BlastRadiusAssessment } from '../src/engine/types';
import { resetTelemetry } from '../src/resolvers/telemetry';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  mitigationAuditLogRepo,
} from '../src/storage/repositories';

function makeApiResponse(status: number, body: unknown, headersMap?: Record<string, string>) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: {
      get: (name: string) => headersMap?.[name.toLowerCase()] ?? null,
    },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => body,
  };
}

function buildSampleAssessment(epicCount: number): BlastRadiusAssessment {
  const epicImpacts = Array.from({ length: epicCount }, (_, idx) => ({
    epicKey: `PROD-${10 + idx}` as `${string}-${number}`,
    blockingPartNumbers: ['BOM-MCU-7740'],
    criticalPathDelayDays: 10,
    unitsAtRisk: 1000,
    revenueAtRiskUsd: 120_000 - idx * 5_000,
    severity: 'HIGH' as const,
  }));

  return {
    incidentKey: 'SUP-101',
    incidentSummary: 'Wafer fab hold <script>alert("xss")</script> & delay',
    incidentStatus: 'In Progress',
    baseDelayDays: 10,
    effectiveDelayDays: 10,
    totalImpactedParts: 1,
    totalImpactedEpics: epicCount,
    totalUnitsAtRisk: epicCount * 1000,
    totalRevenueAtRiskUsd: 260_000,
    overallSeverity: 'CRITICAL',
    overallRiskScore: {
      financialScore: 100,
      delayScore: 71,
      fanOutScore: 100,
      leadTimeRiskScore: 80,
      compositeScore: 91,
    },
    partImpacts: [
      {
        partNumber: 'BOM-MCU-7740',
        supplierKey: 'SUPPLIER-ALPHA & CO',
        effectiveDelayDays: 10,
        impactedEpicKeys: epicImpacts.map((e) => e.epicKey),
        confluencePageIds: ['88001'],
        dailyUnitsAtRisk: 500,
        unitsAtRisk: 5000,
        revenueAtRiskUsd: 260_000,
        maxLeadTimeDays: 24,
        severity: 'CRITICAL',
        riskScore: {
          financialScore: 100,
          delayScore: 71,
          fanOutScore: 100,
          leadTimeRiskScore: 80,
          compositeScore: 91,
        },
      },
    ],
    epicImpacts,
    snapshots: [],
    dataSource: 'REST_FALLBACK',
    computedAt: '2026-12-16T00:00:00.000Z',
  };
}

async function seedIncidentScenario(): Promise<void> {
  await bomDependencyRepo.upsert({
    partNumber: 'BOM-MCU-7740',
    supplierKey: 'SUP-ALPHA',
    confluencePageId: '88001',
    epicKey: 'PROD-10',
    dailyUnitRate: 120,
    unitMarginUsd: 200,
    leadTimeDays: 21,
  });
  await bomDependencyRepo.upsert({
    partNumber: 'BOM-MCU-7740',
    supplierKey: 'SUP-ALPHA',
    confluencePageId: '88001',
    epicKey: 'PROD-11',
    dailyUnitRate: 80,
    unitMarginUsd: 250,
    leadTimeDays: 21,
  });
}

function setupDefaultAtlassianMocks(options?: {
  readonly denyConfluenceSpace?: boolean;
  readonly denyCreateIssues?: boolean;
}) {
  const createdPages: Array<{ body: Record<string, unknown> }> = [];
  const createdIssues: Array<{ body: Record<string, unknown> }> = [];
  const createdIssueLinks: Array<{ body: Record<string, unknown> }> = [];
  const createdRemoteLinks: Array<{ body: Record<string, unknown> }> = [];

  mockState.requestGraphUserMock.mockResolvedValue(
    makeApiResponse(503, { message: 'TWG indexing in progress' }),
  );

  mockState.requestJiraUserMock.mockImplementation(async (routeObj, init) => {
    const path = String(routeObj);
    const method = init?.method ?? 'GET';

    if (path.startsWith('/rest/api/3/mypermissions')) {
      return makeApiResponse(200, {
        permissions: {
          BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: true },
          CREATE_ISSUES: {
            key: 'CREATE_ISSUES',
            havePermission: options?.denyCreateIssues ? false : true,
          },
          EDIT_ISSUES: { key: 'EDIT_ISSUES', havePermission: true },
        },
      });
    }

    if (path.startsWith('/rest/api/3/issue/SUP-101/remotelink') && method === 'POST') {
      createdRemoteLinks.push({ body: JSON.parse(String(init?.body ?? '{}')) });
      return makeApiResponse(201, { id: 9001 });
    }

    if (path.startsWith('/rest/api/3/issue/SUP-101/remotelink') && method === 'GET') {
      return makeApiResponse(200, []);
    }

    if (path.startsWith('/rest/api/3/issue/SUP-101?')) {
      return makeApiResponse(200, {
        key: 'SUP-101',
        fields: {
          summary: 'Wafer hold on BOM-MCU-7740 <script>alert(1)</script>',
          status: { name: 'In Progress' },
          labels: ['supply-delay', 'delay-days:7', 'part:BOM-MCU-7740'],
          issuelinks: [],
        },
      });
    }

    if (path === '/rest/api/3/issue' && method === 'POST') {
      const idx = createdIssues.length + 201;
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      createdIssues.push({ body });
      return makeApiResponse(201, { id: String(10000 + idx), key: `SUP-${idx}` });
    }

    if (path === '/rest/api/3/issueLink' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      createdIssueLinks.push({ body });
      return makeApiResponse(201, {});
    }

    return makeApiResponse(404, { errorMessages: [`Unhandled mock route: ${path}`] });
  });

  mockState.requestConfluenceUserMock.mockImplementation(async (routeObj, init) => {
    const path = String(routeObj);
    const method = init?.method ?? 'GET';

    if (path.startsWith('/wiki/api/v2/spaces?')) {
      if (options?.denyConfluenceSpace) {
        return makeApiResponse(403, { message: 'Forbidden' });
      }
      return makeApiResponse(200, {
        results: [{ id: '42001', key: 'OPS', name: 'Supply Chain Operations' }],
      });
    }

    if (path.startsWith('/wiki/api/v2/pages/88001')) {
      return makeApiResponse(200, {
        id: '88001',
        title: 'BOM-MCU-7740 Approved Vendor List',
        body: {
          storage: {
            value: [
              '<p>AVL_VENDOR | VENDOR-ALT-FAST | Pacific Aero Chips &amp; Devices | BOM-MCU-7740 | 6 | 3 | 12 | 4500 | 250 | APPROVED | APAC</p>',
              '<p>AVL_VENDOR | VENDOR-ALT-BLOCKED | Restricted Fab | BOM-MCU-7740 | 4 | 2 | 5 | 2000 | 300 | RESTRICTED | EMEA</p>',
            ].join(''),
          },
        },
      });
    }

    if (path === '/wiki/api/v2/pages' && method === 'POST') {
      const body = JSON.parse(String(init?.body ?? '{}')) as Record<string, unknown>;
      createdPages.push({ body });
      return makeApiResponse(201, {
        id: '777888',
        title: body.title,
        _links: {
          base: 'https://tenant.atlassian.net/wiki',
          webui: '/spaces/OPS/pages/777888',
        },
      });
    }

    return makeApiResponse(404, { message: `Unhandled Confluence route: ${path}` });
  });

  return {
    createdPages,
    createdIssues,
    createdIssueLinks,
    createdRemoteLinks,
  };
}

describe('Prompt 10 — Zero-Trust Rovo & MCP Actions + Builders', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    resetTelemetry();
  });

  describe('warRoomBuilder & recoveryTaskBuilder', () => {
    it('escapes XML/XSS characters across all interpolated War-Room XHTML sections', () => {
      const assessment = buildSampleAssessment(2);
      const html = buildWarRoomStorageXhtml({
        assessment,
        alternateVendors: [
          {
            vendorKey: 'VND-<1>',
            vendorName: 'Nordic <script>Fab</script> & Co',
            partNumber: 'BOM-MCU-7740',
            leadTimeDays: 8,
            expeditedLeadTimeDays: 3,
            unitCostPremiumUsd: 14,
            expediteFreightFlatUsd: 4000,
            capacityUnitsPerDay: 200,
            qualificationStatus: 'APPROVED',
            region: 'EU',
            source: 'CONFLUENCE_AVL',
          },
        ],
        generatedAt: '2026-12-16T01:02:03.000Z',
        correlationId: 'corr-123',
      });

      expect(escapeXml(`<div attr="a" & 'b'>`)).toBe(
        '&lt;div attr=&quot;a&quot; &amp; &apos;b&apos;&gt;',
      );
      expect(html).not.toContain('<script>');
      expect(html).toContain('&lt;script&gt;alert(&quot;xss&quot;)&lt;/script&gt;');
      expect(html).toContain('Nordic &lt;script&gt;Fab&lt;/script&gt; &amp; Co');
      expect(html).toContain('<ac:task-list>');
      expect(
        buildWarRoomTitle({
          incidentKey: 'SUP-101',
          overallSeverity: 'CRITICAL',
          customTitle: 'A'.repeat(250),
        }).length,
      ).toBe(ACTION_DEFAULTS.MAX_WAR_ROOM_TITLE_LENGTH);
    });

    it('caps recovery task plans strictly at 8 tasks and always includes self-generated loop-prevention labels', () => {
      const assessment = buildSampleAssessment(12);
      const plan = buildRecoveryTaskPlan({ assessment });

      expect(extractProjectKeyFromIssueKey('SUP-101')).toBe('SUP');
      expect(plan).toHaveLength(ACTION_DEFAULTS.MAX_RECOVERY_TASKS_PER_RUN);

      for (const task of plan) {
        for (const guardLabel of ASYNC_PIPELINE_DEFAULTS.SELF_GENERATED_LABELS) {
          expect(task.labels).toContain(guardLabel);
        }
        expect(task.descriptionAdf).toMatchObject({
          version: 1,
          type: 'doc',
        });
      }
    });
  });

  describe('AuthN, Context Stripping, and Source Detection', () => {
    it('fails closed when accountId or cloudId is absent in Forge context even if spoofed in payload', async () => {
      setupDefaultAtlassianMocks();

      const res = await analyzeBlastRadius(
        {
          incidentKey: 'SUP-101',
          accountId: 'spoofed-admin',
          cloudId: 'spoofed-tenant',
        },
        {},
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('PERMISSION_DENIED');
      }
    });

    it('strips injected Forge runtime context key before strict validation and detects ROVO_MCP', async () => {
      await seedIncidentScenario();
      setupDefaultAtlassianMocks();

      const res = await analyzeBlastRadius(
        {
          incidentKey: 'SUP-101',
          context: { conversationId: 'conv-1', moduleKey: 'supplypulse-mcp' },
        },
        {
          accountId: 'user-mcp-1',
          cloudId: 'cloud-1',
          moduleKey: 'supplypulse-mcp',
        },
      );

      expect(res.ok).toBe(true);
      expect(res.source).toBe('ROVO_MCP');
    });

    it('rejects arbitrary unexpected payload keys via strict schema validation', async () => {
      setupDefaultAtlassianMocks();

      const res = await analyzeBlastRadius(
        {
          incidentKey: 'SUP-101',
          unexpectedInjectionKey: 'bad',
        },
        {
          accountId: 'user-1',
          cloudId: 'cloud-1',
        },
      );

      expect(res.ok).toBe(false);
      if (!res.ok) {
        expect(res.error.code).toBe('VALIDATION_ERROR');
      }
    });
  });

  describe('Four End-to-End Rovo & MCP Action Entrypoints', () => {
    it('analyzeBlastRadius skips KVS snapshot mutation on preview overrides and persists live snapshots without override', async () => {
      await seedIncidentScenario();
      setupDefaultAtlassianMocks();

      const previewRes = await analyzeBlastRadius(
        { incidentKey: 'SUP-101', delayDaysOverride: 10 },
        { accountId: 'user-1', cloudId: 'cloud-1' },
      );
      expect(previewRes.ok).toBe(true);
      if (previewRes.ok) {
        expect(previewRes.data.persistedCount).toBe(0);
        expect(previewRes.data.assessment.effectiveDelayDays).toBe(10);
      }
      expect((await blastRadiusSnapshotRepo.findByIncident('SUP-101')).items).toHaveLength(0);

      const liveRes = await analyzeBlastRadius(
        { incidentKey: 'SUP-101' },
        { accountId: 'user-1', cloudId: 'cloud-1' },
      );
      expect(liveRes.ok).toBe(true);
      if (liveRes.ok) {
        expect(liveRes.data.persistedCount).toBe(1);
      }
      expect((await blastRadiusSnapshotRepo.findByIncident('SUP-101')).items).toHaveLength(1);
    });

    it('findAlternateVendors parses AVL pages, filters out RESTRICTED vendors, and appends audit log', async () => {
      await seedIncidentScenario();
      setupDefaultAtlassianMocks();

      const res = await findAlternateVendors(
        { partNumber: 'BOM-MCU-7740', maxLeadTimeDays: 10 },
        { accountId: 'user-1', cloudId: 'cloud-1' },
      );

      expect(res.ok).toBe(true);
      if (res.ok) {
        expect(res.data.totalQualified).toBe(1);
        expect(res.data.vendors[0]?.vendorKey).toBe('VENDOR-ALT-FAST');
      }
      const logs = await mitigationAuditLogRepo.findByTarget('supplypulse:part:BOM-MCU-7740');
      expect(logs.items[0]?.value.actionName).toBe('FIND_ALTERNATE_VENDORS');
      expect(logs.items[0]?.value.status).toBe('SUCCESS');
    });

    it('createWarRoomPage enforces Confluence RBAC, escapes XHTML, creates Jira remote link, and records audit log', async () => {
      await seedIncidentScenario();
      const deniedMock = setupDefaultAtlassianMocks({ denyConfluenceSpace: true });

      const deniedRes = await createWarRoomPage(
        { incidentKey: 'SUP-101', spaceKey: 'OPS' },
        { accountId: 'user-1', cloudId: 'cloud-1' },
      );
      expect(deniedRes.ok).toBe(false);
      if (!deniedRes.ok) {
        expect(deniedRes.error.code).toBe('PERMISSION_DENIED');
      }
      expect(deniedMock.createdPages).toHaveLength(0);

      mockState.reset();
      await seedIncidentScenario();
      const allowedMock = setupDefaultAtlassianMocks({ denyConfluenceSpace: false });

      const okRes = await createWarRoomPage(
        { incidentKey: 'SUP-101', spaceKey: 'OPS' },
        { accountId: 'user-2', cloudId: 'cloud-1' },
      );
      expect(okRes.ok).toBe(true);
      if (okRes.ok) {
        expect(okRes.data.pageId).toBe('777888');
        expect(okRes.data.remoteLinkAttached).toBe(true);
        expect(allowedMock.createdPages).toHaveLength(1);
        const body = allowedMock.createdPages[0]?.body as {
          body: { value: string };
        };
        expect(body.body.value).not.toContain('<script>');
        expect(body.body.value).toContain('&lt;script&gt;alert(1)&lt;/script&gt;');
        expect(allowedMock.createdRemoteLinks).toHaveLength(1);
      }

      const logs = await mitigationAuditLogRepo.findByTarget('confluence:page:777888');
      expect(logs.items[0]?.value.actionName).toBe('CREATE_WAR_ROOM_PAGE');
      expect(logs.items[0]?.value.status).toBe('SUCCESS');
    });

    it('createRecoveryTasks enforces CREATE_ISSUES RBAC, attaches vendor details, links issues, and blocks trigger loops', async () => {
      await seedIncidentScenario();
      const deniedMock = setupDefaultAtlassianMocks({ denyCreateIssues: true });

      const deniedRes = await createRecoveryTasks(
        { incidentKey: 'SUP-101' },
        { accountId: 'user-1', cloudId: 'cloud-1' },
      );
      expect(deniedRes.ok).toBe(false);
      if (!deniedRes.ok) {
        expect(deniedRes.error.code).toBe('PERMISSION_DENIED');
      }
      expect(deniedMock.createdIssues).toHaveLength(0);

      mockState.reset();
      await seedIncidentScenario();
      const allowedMock = setupDefaultAtlassianMocks();

      const okRes = await createRecoveryTasks(
        { incidentKey: 'SUP-101', targetVendorKey: 'VENDOR-ALT-FAST' },
        { accountId: 'user-2', cloudId: 'cloud-1' },
      );

      expect(okRes.ok).toBe(true);
      if (okRes.ok) {
        expect(okRes.data.createdCount).toBe(4);
        expect(okRes.data.linkedVendorKey).toBe('VENDOR-ALT-FAST');
        for (const task of okRes.data.createdTasks) {
          expect(task.linkedToIncident).toBe(true);
          for (const guardLabel of ASYNC_PIPELINE_DEFAULTS.SELF_GENERATED_LABELS) {
            expect(task.labels).toContain(guardLabel);
          }
        }
        // 1 incident link per task + 2 epic links (PROD-10, PROD-11) = 6 issueLink calls
        expect(allowedMock.createdIssueLinks).toHaveLength(6);
      }
    });
  });

  describe('Manifest Entrypoints & UI Resolver Parity', () => {
    it('exports all 8 real Forge manifest entrypoints and wires write actions onto both UI resolvers', async () => {
      expect(typeof rootIndex.analyzeBlastRadius).toBe('function');
      expect(typeof rootIndex.findAlternateVendors).toBe('function');
      expect(typeof rootIndex.createWarRoomPage).toBe('function');
      expect(typeof rootIndex.createRecoveryTasks).toBe('function');
      expect(typeof rootIndex.onIssueEvent).toBe('function');
      expect(typeof rootIndex.processBlastRadiusJob).toBe('function');

      const ctHandler = rootIndex.controlTowerResolver as unknown as (
        req: Record<string, unknown>,
        ctx: Record<string, unknown>,
      ) => Promise<Record<string, unknown>>;
      const rcHandler = rootIndex.rippleCardResolver as unknown as (
        req: Record<string, unknown>,
        ctx: Record<string, unknown>,
      ) => Promise<Record<string, unknown>>;

      expect(typeof ctHandler).toBe('function');
      expect(typeof rcHandler).toBe('function');

      await seedIncidentScenario();
      setupDefaultAtlassianMocks();

      const ctRes = await ctHandler(
        {
          call: {
            functionKey: 'createWarRoomPage',
            payload: { incidentKey: 'SUP-101', spaceKey: 'OPS' },
          },
          context: {
            cloudId: 'cloud-1',
          },
        },
        {
          principal: { accountId: 'user-ct' },
        },
      );
      expect(ctRes.ok).toBe(true);

      const rcRes = await rcHandler(
        {
          call: {
            functionKey: 'createRecoveryTasks',
            payload: { targetVendorKey: 'VENDOR-ALT-FAST' },
          },
          context: {
            cloudId: 'cloud-1',
            extension: {
              project: { key: 'SUP' },
              issue: { key: 'SUP-101' },
            },
          },
        },
        {
          principal: { accountId: 'user-rc' },
        },
      );
      expect(rcRes.ok).toBe(true);
    });
  });
});
