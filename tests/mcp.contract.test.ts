import fs from 'node:fs';
import path from 'node:path';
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

import { analyzeBlastRadius } from '../src/actions/handlers';
import {
  MCP_RESPONSE_LIMITS,
  MCP_SERVER_METADATA,
  MCP_TOOL_CONTRACTS,
  boundMcpPayload,
  buildMcpClientConfigSnippet,
  getMcpToolContract,
} from '../src/actions/mcpMetadata';
import { resetGraphEngineState } from '../src/graph/graphService';
import * as rootIndex from '../src/index';
import { getMcpIntegrationInfoHandler } from '../src/resolvers/controlTower';
import { resetTelemetry } from '../src/resolvers/telemetry';
import { bomDependencyRepo, mitigationAuditLogRepo } from '../src/storage/repositories';

interface ParsedManifestAction {
  key: string;
  name: string;
  description: string;
  actionVerb: string;
  fnKey: string;
  inputs: Array<{ name: string; type: string; required: boolean }>;
}

function parseManifestSections(manifestText: string): {
  rovoTag: string;
  agentActions: string[];
  mcpKey: string;
  mcpName: string;
  mcpTools: string[];
  actions: ParsedManifestAction[];
  functions: Map<string, string>;
} {
  const lines = manifestText.split(/\r?\n/);

  const rovoTagMatch = manifestText.match(/^\s{4}tag:\s*(\S+)/m);
  const rovoTag = rovoTagMatch?.[1] ?? '';

  const agentActions: string[] = [];
  const mcpTools: string[] = [];
  let mcpKey = '';
  let mcpName = '';
  const actions: ParsedManifestAction[] = [];
  const functions = new Map<string, string>();

  let section: 'none' | 'rovo:agent' | 'rovo:mcp' | 'action' | 'function' = 'none';
  let subList: 'none' | 'agentActions' | 'mcpTools' = 'none';
  let currentAction: ParsedManifestAction | null = null;
  let inInputs = false;
  let currentInput: { name: string; type: string; required: boolean } | null = null;
  let currentFnKey: string | null = null;

  for (const line of lines) {
    if (/^\s{2}[a-zA-Z0-9:_-]+:\s*$/.test(line)) {
      const header = line.trim().replace(/:$/, '');
      if (currentAction) {
        if (currentInput) {
          currentAction.inputs.push(currentInput);
          currentInput = null;
        }
        actions.push(currentAction);
        currentAction = null;
      }
      if (
        header === 'rovo:agent' ||
        header === 'rovo:mcp' ||
        header === 'action' ||
        header === 'function'
      ) {
        section = header;
      } else {
        section = 'none';
      }
      subList = 'none';
      inInputs = false;
      continue;
    }

    if (section === 'rovo:agent') {
      if (/^\s{6}actions:\s*$/.test(line)) {
        subList = 'agentActions';
        continue;
      }
      if (subList === 'agentActions') {
        const item = line.match(/^\s{8}-\s*(\S+)/);
        if (item?.[1]) {
          agentActions.push(item[1]);
        } else if (line.trim().length > 0 && !/^\s{8}/.test(line)) {
          subList = 'none';
        }
      }
    }

    if (section === 'rovo:mcp') {
      const keyMatch = line.match(/^\s{4}-\s*key:\s*(\S+)/);
      if (keyMatch?.[1]) {
        mcpKey = keyMatch[1];
        continue;
      }
      const nameMatch = line.match(/^\s{6}name:\s*(.+)/);
      if (nameMatch?.[1]) {
        mcpName = nameMatch[1].trim();
        continue;
      }
      if (/^\s{6}tools:\s*$/.test(line)) {
        subList = 'mcpTools';
        continue;
      }
      if (subList === 'mcpTools') {
        const item = line.match(/^\s{8}-\s*(\S+)/);
        if (item?.[1]) {
          mcpTools.push(item[1]);
        } else if (line.trim().length > 0 && !/^\s{8}/.test(line)) {
          subList = 'none';
        }
      }
    }

    if (section === 'action') {
      const actionKeyMatch = line.match(/^\s{4}- key:\s*(\S+)/);
      if (actionKeyMatch) {
        if (currentAction) {
          if (currentInput) {
            currentAction.inputs.push(currentInput);
            currentInput = null;
          }
          actions.push(currentAction);
        }
        currentAction = {
          key: actionKeyMatch[1] ?? '',
          name: '',
          description: '',
          actionVerb: '',
          fnKey: '',
          inputs: [],
        };
        inInputs = false;
        continue;
      }
      if (!currentAction) continue;

      if (/^\s{6}inputs:\s*$/.test(line)) {
        inInputs = true;
        continue;
      }

      if (!inInputs) {
        const kv = line.match(/^\s{6}(name|description|actionVerb|function):\s*(.+)/);
        if (kv) {
          const [, k, v] = kv;
          const val = (v ?? '').trim();
          if (k === 'name') currentAction.name = val;
          if (k === 'description') currentAction.description = val;
          if (k === 'actionVerb') currentAction.actionVerb = val;
          if (k === 'function') currentAction.fnKey = val;
        }
      } else {
        const inputHeader = line.match(/^\s{8}([A-Za-z0-9_]+):\s*$/);
        if (inputHeader) {
          if (currentInput) currentAction.inputs.push(currentInput);
          currentInput = { name: inputHeader[1] ?? '', type: '', required: false };
          continue;
        }
        const inputProp = line.match(/^\s{10}(type|required):\s*(\S+)/);
        if (inputProp && currentInput) {
          if (inputProp[1] === 'type') currentInput.type = inputProp[2] ?? '';
          if (inputProp[1] === 'required') currentInput.required = inputProp[2] === 'true';
        }
      }
    }

    if (section === 'function') {
      const fnKeyMatch = line.match(/^\s{4}- key:\s*(\S+)/);
      if (fnKeyMatch) {
        currentFnKey = fnKeyMatch[1] ?? null;
        continue;
      }
      const fnHandlerMatch = line.match(/^\s{6}handler:\s*(\S+)/);
      if (fnHandlerMatch && currentFnKey) {
        functions.set(currentFnKey, fnHandlerMatch[1] ?? '');
        currentFnKey = null;
      }
    }
  }

  if (currentAction) {
    if (currentInput) currentAction.inputs.push(currentInput);
    actions.push(currentAction);
  }

  return {
    rovoTag,
    agentActions,
    mcpKey,
    mcpName,
    mcpTools,
    actions,
    functions,
  };
}

function makeApiResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: () => null },
    text: async () => (typeof body === 'string' ? body : JSON.stringify(body)),
    json: async () => body,
  };
}

function setupJiraMocks(haveBrowsePermission = true) {
  mockState.requestGraphUserMock.mockResolvedValue(
    makeApiResponse(503, { message: 'TWG unavailable' }),
  );
  mockState.requestJiraUserMock.mockImplementation(async (routeObj) => {
    const reqPath = String(routeObj);
    if (reqPath.startsWith('/rest/api/3/mypermissions')) {
      return makeApiResponse(200, {
        permissions: {
          BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: haveBrowsePermission },
        },
      });
    }
    if (reqPath.startsWith('/rest/api/3/issue/SUP-101/remotelink')) {
      return makeApiResponse(200, []);
    }
    if (reqPath.startsWith('/rest/api/3/issue/SUP-101?')) {
      return makeApiResponse(200, {
        key: 'SUP-101',
        fields: {
          summary: 'Silicon wafer delay on BOM-MCU-7740',
          status: { name: 'In Progress' },
          labels: ['supply-delay', 'delay-days:6', 'part:BOM-MCU-7740'],
          issuelinks: [],
        },
      });
    }
    return makeApiResponse(404, { errorMessages: [`Unhandled route: ${reqPath}`] });
  });
}

describe('Prompt 11 — MCP Contract Hardening, Payload Bounding & SKILL.md Parity', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    resetTelemetry();
  });

  it('maintains 1:1 parity across manifest.yml, MCP_TOOL_CONTRACTS, src/index.ts, and SKILL.md with zero egress', () => {
    const manifestPath = path.resolve(process.cwd(), 'manifest.yml');
    const skillPath = path.resolve(process.cwd(), 'SKILL.md');

    const manifestText = fs.readFileSync(manifestPath, 'utf8');
    const skillText = fs.readFileSync(skillPath, 'utf8');
    const parsed = parseManifestSections(manifestText);

    expect(manifestText).not.toMatch(/external:\s*\n\s+fetch:/);
    expect(parsed.rovoTag).toBe(MCP_SERVER_METADATA.rovoTag);
    expect(parsed.mcpKey).toBe(MCP_SERVER_METADATA.serverKey);
    expect(parsed.mcpName).toBe(MCP_SERVER_METADATA.serverName);

    const contractToolKeys = MCP_TOOL_CONTRACTS.map((c) => c.toolKey);
    expect(parsed.mcpTools).toEqual(contractToolKeys);
    expect(parsed.agentActions).toEqual(contractToolKeys);
    expect(parsed.actions.map((a) => a.key)).toEqual(contractToolKeys);

    for (const contract of MCP_TOOL_CONTRACTS) {
      expect(getMcpToolContract(contract.toolKey)).toEqual(contract);

      const manifestAction = parsed.actions.find((a) => a.key === contract.toolKey);
      expect(manifestAction).toBeDefined();
      expect(manifestAction?.name).toBe(contract.displayName);
      expect(manifestAction?.actionVerb).toBe(contract.actionVerb);
      expect(manifestAction?.description).toBe(contract.description);
      expect(contract.readOnly).toBe(contract.actionVerb === 'GET');
      expect(contract.requiresUserConfirmation).toBe(contract.actionVerb === 'CREATE');

      expect(
        manifestAction?.inputs.map((i) => ({ name: i.name, type: i.type, required: i.required })),
      ).toEqual(
        contract.inputFields.map((f) => ({
          name: f.name,
          type: f.type,
          required: f.required,
        })),
      );

      const declaredHandler = parsed.functions.get(manifestAction?.fnKey ?? '');
      expect(declaredHandler).toBe(`index.${contract.handlerExport}`);
      expect(
        typeof (rootIndex as Record<string, unknown>)[contract.handlerExport],
      ).toBe('function');
    }

    const skillLines = skillText.split(/\r?\n/);
    expect(skillLines.length).toBeGreaterThan(40);
    expect(skillText).not.toMatch(/TODO|FIXME/);
    for (const key of contractToolKeys) {
      expect(skillText).toContain(key);
    }
    expect(skillText.toLowerCase()).toContain('confirmation');
  });

  it('detects ROVO_MCP, attaches mcpMeta, bounds large arrays cleanly while preserving KPIs, and records ROVO_MCP audits', async () => {
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUP-ALPHA',
      confluencePageId: '88001',
      epicKey: 'PROD-10',
      dailyUnitRate: 100,
      unitMarginUsd: 150,
      leadTimeDays: 14,
    });
    setupJiraMocks(true);

    const res = await analyzeBlastRadius(
      { incidentKey: 'SUP-101' },
      { accountId: 'acc-1', cloudId: 'cloud-1', moduleKey: 'supplypulse-mcp' },
    );

    expect(res.ok).toBe(true);
    expect(res.source).toBe('ROVO_MCP');
    if (res.ok) {
      expect(res.mcpMeta).toEqual({
        toolKey: 'analyze-blast-radius',
        actionVerb: 'GET',
        readOnly: true,
        requiresUserConfirmation: false,
        auditSource: 'ROVO_MCP',
        truncated: false,
        truncatedFields: [],
      });
    }

    const mcpChannelRes = await analyzeBlastRadius(
      { incidentKey: 'SUP-101', delayDaysOverride: 5 },
      { accountId: 'acc-2', cloudId: 'cloud-1', channel: 'mcp-bridge' },
    );
    expect(mcpChannelRes.ok).toBe(true);
    expect(mcpChannelRes.source).toBe('ROVO_MCP');

    const auditRecords = await mitigationAuditLogRepo.findBySource('ROVO_MCP');
    expect(auditRecords.items.length).toBeGreaterThanOrEqual(2);
    expect(auditRecords.items[0]?.value.source).toBe('ROVO_MCP');

    // boundMcpPayload caps arrays > MAX_ARRAY_ITEMS (20) while preserving scalar KPI totals
    const largePayload = {
      totalUnitsAtRisk: 9500,
      totalRevenueAtRiskUsd: 1_250_000,
      assessment: {
        partImpacts: Array.from({ length: 32 }, (_, idx) => ({
          partNumber: `BOM-PART-${idx + 1}`,
          unitsAtRisk: 100,
        })),
        epicImpacts: Array.from({ length: 5 }, (_, idx) => ({
          epicKey: `PROD-${idx + 1}`,
        })),
      },
    };

    const bounded = boundMcpPayload(largePayload);
    expect(bounded.truncated).toBe(true);
    expect(bounded.truncatedFields).toEqual(['assessment.partImpacts']);
    expect(bounded.data.assessment.partImpacts).toHaveLength(
      MCP_RESPONSE_LIMITS.MAX_ARRAY_ITEMS,
    );
    expect(bounded.data.assessment.epicImpacts).toHaveLength(5);
    expect(bounded.data.totalUnitsAtRisk).toBe(9500);
    expect(bounded.data.totalRevenueAtRiskUsd).toBe(1_250_000);

    const snippet = buildMcpClientConfigSnippet();
    expect(snippet).toContain('https://mcp.atlassian.com/forge/REPLACE_WITH_FORGE_APP_UUID');
    expect(snippet).not.toMatch(/bearer\s+[a-z0-9_-]{12,}/i);
  });

  it('enforces auth, strict schema, and BROWSE_PROJECTS on getMcpIntegrationInfo and returns sanitized MCP telemetry', async () => {
    setupJiraMocks(true);

    const unauthRes = await getMcpIntegrationInfoHandler({
      payload: {},
      context: {},
    });
    expect(unauthRes.ok).toBe(false);
    if (!unauthRes.ok) {
      expect(unauthRes.error.code).toBe('PERMISSION_DENIED');
    }

    const strictFailRes = await getMcpIntegrationInfoHandler({
      payload: { recentLimit: 5, unexpectedField: 'bad' },
      context: { accountId: 'acc-1', cloudId: 'cloud-1' },
    });
    expect(strictFailRes.ok).toBe(false);
    if (!strictFailRes.ok) {
      expect(strictFailRes.error.code).toBe('VALIDATION_ERROR');
    }

    await mitigationAuditLogRepo.append({
      actorAccountId: 'secret-actor-id-123',
      actionName: 'ANALYZE_BLAST_RADIUS_PREVIEW',
      source: 'ROVO_MCP',
      targetAri: 'jira:issue:SUP-101',
      status: 'SUCCESS',
      createdAt: '2026-12-16T10:00:00.000Z',
    });

    const okRes = await getMcpIntegrationInfoHandler({
      payload: { recentLimit: 10 },
      context: { accountId: 'acc-1', cloudId: 'cloud-1' },
    });

    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data.server.zeroExternalEgress).toBe(true);
      expect(okRes.data.tools).toHaveLength(4);
      expect(okRes.data.totalRecentMcpCalls).toBe(1);
      const entry = okRes.data.recentMcpAuditCalls[0];
      expect(entry).toEqual({
        actionName: 'ANALYZE_BLAST_RADIUS_PREVIEW',
        targetAri: 'jira:issue:SUP-101',
        status: 'SUCCESS',
        createdAt: '2026-12-16T10:00:00.000Z',
        source: 'ROVO_MCP',
      });
      expect(Object.prototype.hasOwnProperty.call(entry ?? {}, 'actorAccountId')).toBe(false);
      expect(okRes.data.clientConfigSnippet).toContain(
        'https://mcp.atlassian.com/forge/REPLACE_WITH_FORGE_APP_UUID',
      );
    }
  });
});
