import { beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

const mockState = vi.hoisted(() => {
  const entities = new Map<string, Map<string, unknown>>();
  const requestJiraUserMock = vi.fn();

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
    reset(): void {
      entities.clear();
      requestJiraUserMock.mockReset();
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
      set: async (
        key: string,
        value: T,
        options?: { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' },
      ): Promise<void> => {
        const store = mockState.getStore(entityName);
        if (options?.keyPolicy === 'FAIL_IF_EXISTS' && store.has(key)) {
          throw new Error(`Key already exists: ${key}`);
        }
        store.set(key, value);
      },
      delete: async (key: string): Promise<void> => {
        mockState.getStore(entityName).delete(key);
      },
      query: () => ({
        index: (indexName: string) => {
          let whereValue: unknown;
          let limitCount = 50;
          let sortDir: 'ASC' | 'DESC' = 'ASC';

          const builder = {
            where: (clause: { values: unknown[] }) => {
              whereValue = clause.values[0];
              return builder;
            },
            sort: (dir: 'ASC' | 'DESC') => {
              sortDir = dir;
              return builder;
            },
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

              if (sortDir === 'DESC') {
                results.reverse();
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
      requestConfluence: vi.fn(),
      requestGraph: vi.fn(),
    }),
    asApp: () => ({
      requestJira: vi.fn(),
    }),
  };

  return { default: api, route };
});

import { JiraKeySchema } from '../src/schemas/domain';
import { AtlassianApiError } from '../src/storage/atlassianClient';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  mitigationAuditLogRepo,
} from '../src/storage/repositories';
import {
  RateLimitError,
  ValidationError,
  normalizeError,
} from '../src/security/errors';
import { redactPii } from '../src/security/logger';
import { withRetry } from '../src/security/resilientClient';
import { createSafeResolverHandler } from '../src/resolvers/router';
import { getIncidentDetailHandler } from '../src/resolvers/controlTower';
import { getIssueRippleContextHandler } from '../src/resolvers/rippleCard';
import { getTelemetrySnapshot, resetTelemetry } from '../src/resolvers/telemetry';

function mockPermissionsResponse(havePermission: boolean): void {
  mockState.requestJiraUserMock.mockResolvedValue({
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: new Headers(),
    text: async () =>
      JSON.stringify({
        permissions: {
          BROWSE_PROJECTS: {
            id: '10',
            key: 'BROWSE_PROJECTS',
            havePermission,
          },
        },
      }),
  });
}

describe('SupplyPulse Core Security, Resilience & Resolver Router', () => {
  beforeEach(() => {
    mockState.reset();
    resetTelemetry();
  });

  it('redactPii scrubs emails, Bearer tokens, JWTs, sensitive keys, and circular references', () => {
    const sampleJwt =
      'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.SflKxwRJSMeKKF2QT4fwpMeJf36POk6yJV_adQssw5c';

    const payload: Record<string, unknown> = {
      incidentKey: 'SUP-101',
      emailAddress: 'operator@acme-supply.com',
      displayName: 'Jane Doe',
      token: 'tok_live_12345',
      nested: {
        message: `Contact supply.lead@acme.com with Bearer superSecretToken99 and jwt ${sampleJwt}`,
      },
    };
    payload['self'] = payload;

    const redacted = redactPii(payload) as Record<string, unknown>;
    const nested = redacted['nested'] as Record<string, unknown>;

    expect(redacted['incidentKey']).toBe('SUP-101');
    expect(redacted['emailAddress']).toBe('[REDACTED]');
    expect(redacted['displayName']).toBe('[REDACTED]');
    expect(redacted['token']).toBe('[REDACTED]');
    expect(redacted['self']).toBe('[CIRCULAR]');
    expect(nested['message']).toBe(
      'Contact [REDACTED_EMAIL] with Bearer [REDACTED] and jwt [REDACTED_JWT]',
    );
  });

  it('normalizeError maps ZodError, AtlassianApiError(403/429), and hides raw internal Error messages', () => {
    const zodParsed = JiraKeySchema.safeParse('bad-key');
    expect(zodParsed.success).toBe(false);
    if (!zodParsed.success) {
      const normalizedZod = normalizeError(zodParsed.error, 'corr-zod');
      expect(normalizedZod.code).toBe('VALIDATION_ERROR');
      expect(normalizedZod.httpStatus).toBe(400);
      expect(normalizedZod.correlationId).toBe('corr-zod');
    }

    const forbidden = normalizeError(new AtlassianApiError('Forbidden', 403, 'jira:/test'));
    expect(forbidden.code).toBe('PERMISSION_DENIED');
    expect(forbidden.httpStatus).toBe(403);
    expect(forbidden.retryable).toBe(false);

    const rateLimited = normalizeError(
      new AtlassianApiError('Too many requests', 429, 'jira:/test', 3, { retryAfterMs: 3000 }),
    );
    expect(rateLimited.code).toBe('RATE_LIMITED');
    expect(rateLimited.httpStatus).toBe(429);
    expect(rateLimited.retryable).toBe(true);
    expect(rateLimited.retryAfterMs).toBe(3000);

    const internal = normalizeError(new Error('secret internal db detail'), 'corr-int');
    expect(internal.code).toBe('INTERNAL_ERROR');
    expect(internal.httpStatus).toBe(500);
    expect(internal.safeMessage).not.toContain('secret internal db detail');
    expect(internal.toSafePayload().error.message).not.toContain('secret internal db detail');
  });

  it('withRetry retries RateLimitError with injected sleepFn, skips ValidationError, and aborts over budget', async () => {
    const sleepCalls: number[] = [];
    const fakeSleep = async (ms: number): Promise<void> => {
      sleepCalls.push(ms);
    };

    let transientAttempts = 0;
    const recovered = await withRetry(
      async () => {
        transientAttempts += 1;
        if (transientAttempts === 1) {
          throw new RateLimitError('Rate limited', { retryAfterMs: 500 });
        }
        return 'ok';
      },
      { sleepFn: fakeSleep, maxAttempts: 3, maxTotalWaitMs: 7000, correlationId: 'corr-retry' },
    );
    expect(recovered).toBe('ok');
    expect(transientAttempts).toBe(2);
    expect(sleepCalls).toEqual([500]);

    const validationSleepCalls: number[] = [];
    let validationAttempts = 0;
    await expect(
      withRetry(
        async () => {
          validationAttempts += 1;
          throw new ValidationError('Invalid input');
        },
        {
          sleepFn: async (ms) => {
            validationSleepCalls.push(ms);
          },
          maxAttempts: 3,
        },
      ),
    ).rejects.toMatchObject({ code: 'VALIDATION_ERROR' });
    expect(validationAttempts).toBe(1);
    expect(validationSleepCalls).toEqual([]);

    const budgetSleepCalls: number[] = [];
    let overBudgetAttempts = 0;
    await expect(
      withRetry(
        async () => {
          overBudgetAttempts += 1;
          throw new RateLimitError('Long cooldown', { retryAfterMs: 10_000 });
        },
        {
          sleepFn: async (ms) => {
            budgetSleepCalls.push(ms);
          },
          maxAttempts: 3,
          maxTotalWaitMs: 7000,
        },
      ),
    ).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    expect(overBudgetAttempts).toBe(1);
    expect(budgetSleepCalls).toEqual([]);
  });

  it('createSafeResolverHandler enforces signed AuthN, strict Zod validation, RBAC/IDOR AuthZ, and telemetry', async () => {
    const innerSpy = vi.fn(async ({ input }: { input: { incidentKey: string } }) => ({
      echoed: input.incidentKey,
    }));

    const guardedHandler = createSafeResolverHandler({
      name: 'testGuardedEndpoint',
      component: 'test-resolver',
      source: 'CONTROL_TOWER',
      schema: z.object({ incidentKey: JiraKeySchema }).strict(),
      requiredPermissions: ['BROWSE_PROJECTS'],
      resolveAuthzTarget: (input) => ({
        issueKey: input.incidentKey,
        targetAri: `jira:issue:${input.incidentKey}`,
      }),
      handler: innerSpy,
    });

    // 1. AuthN failure: missing accountId or cloudId in req.context even if spoofed in req.payload
    const missingAccountRes = await guardedHandler({
      payload: {
        incidentKey: 'SUP-101',
        accountId: 'spoofed-acc',
        cloudId: 'spoofed-cloud',
      },
      context: { cloudId: 'cloud-1' },
    });
    expect(missingAccountRes.ok).toBe(false);
    if (!missingAccountRes.ok) {
      expect(missingAccountRes.error.code).toBe('PERMISSION_DENIED');
    }
    expect(innerSpy).not.toHaveBeenCalled();

    const missingCloudRes = await guardedHandler({
      payload: {
        incidentKey: 'SUP-101',
        cloudId: 'spoofed-cloud',
      },
      context: { accountId: 'acc-1' },
    });
    expect(missingCloudRes.ok).toBe(false);
    if (!missingCloudRes.ok) {
      expect(missingCloudRes.error.code).toBe('PERMISSION_DENIED');
    }
    expect(innerSpy).not.toHaveBeenCalled();

    // 2. Strict validation failure: extra property or invalid JiraKey
    const extraPropRes = await guardedHandler({
      payload: { incidentKey: 'SUP-101', unexpectedField: true },
      context: { accountId: 'acc-1', cloudId: 'cloud-1' },
    });
    expect(extraPropRes.ok).toBe(false);
    if (!extraPropRes.ok) {
      expect(extraPropRes.error.code).toBe('VALIDATION_ERROR');
    }

    const badKeyRes = await guardedHandler({
      payload: { incidentKey: 'not_a_key' },
      context: { accountId: 'acc-1', cloudId: 'cloud-1' },
    });
    expect(badKeyRes.ok).toBe(false);
    if (!badKeyRes.ok) {
      expect(badKeyRes.error.code).toBe('VALIDATION_ERROR');
    }

    // 3. AuthZ / IDOR denial: mypermissions returns havePermission: false
    mockPermissionsResponse(false);
    const idorDeniedRes = await guardedHandler({
      payload: { incidentKey: 'SECRET-999' },
      context: { accountId: 'acc-1', cloudId: 'cloud-1' },
    });
    expect(idorDeniedRes.ok).toBe(false);
    if (!idorDeniedRes.ok) {
      expect(idorDeniedRes.error.code).toBe('PERMISSION_DENIED');
    }
    expect(innerSpy).not.toHaveBeenCalled();

    const deniedAudits = await mitigationAuditLogRepo.findByTarget('jira:issue:SECRET-999');
    expect(deniedAudits.items).toHaveLength(1);
    expect(deniedAudits.items[0]?.value.status).toBe('DENIED');

    // 4. Authorized success + telemetry update
    mockPermissionsResponse(true);
    const okRes = await guardedHandler({
      payload: { incidentKey: 'SUP-101' },
      context: { accountId: 'acc-1', cloudId: 'cloud-1' },
    });
    expect(okRes.ok).toBe(true);
    if (okRes.ok) {
      expect(okRes.data).toEqual({ echoed: 'SUP-101' });
      expect(okRes.meta.handler).toBe('testGuardedEndpoint');
      expect(okRes.meta.correlationId.length).toBeGreaterThan(10);
      expect(okRes.meta.durationMs).toBeGreaterThanOrEqual(0);
    }
    expect(innerSpy).toHaveBeenCalledTimes(1);

    const snapshot = getTelemetrySnapshot();
    expect(snapshot.totalCalls).toBe(6);
    expect(snapshot.successCount).toBe(1);
    expect(snapshot.errorCount).toBe(5);
    expect(snapshot.lastErrorCode).toBe('PERMISSION_DENIED');
    expect(snapshot.p95DurationMs).toBeGreaterThanOrEqual(0);
  });

  it('controlTower and rippleCard resolvers hydrate KVS domain entities safely under RBAC', async () => {
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUP-ALPHA',
      confluencePageId: '987654',
      epicKey: 'ENG-42',
      dailyUnitRate: 120,
      unitMarginUsd: 45,
      leadTimeDays: 10,
    });
    await blastRadiusSnapshotRepo.upsert({
      incidentKey: 'SUP-101',
      partNumber: 'BOM-MCU-7740',
      severity: 'HIGH',
      delayDays: 10,
      unitsAtRisk: 1200,
      revenueAtRiskUsd: 54000,
      computedAt: '2026-12-16T05:00:00.000Z',
    });

    mockPermissionsResponse(true);

    const incidentRes = await getIncidentDetailHandler({
      payload: { incidentKey: 'SUP-101' },
      context: { accountId: 'acc-1', cloudId: 'cloud-1' },
    });
    expect(incidentRes.ok).toBe(true);
    if (incidentRes.ok) {
      expect(incidentRes.data.summary.snapshotCount).toBe(1);
      expect(incidentRes.data.summary.bomDependencyCount).toBe(1);
      expect(incidentRes.data.summary.totalUnitsAtRisk).toBe(1200);
      expect(incidentRes.data.summary.totalRevenueAtRiskUsd).toBe(54000);
      expect(incidentRes.data.summary.highestSeverity).toBe('HIGH');
    }

    const rippleRes = await getIssueRippleContextHandler({
      payload: {},
      context: {
        accountId: 'acc-1',
        cloudId: 'cloud-1',
        extension: { issue: { key: 'SUP-101' } },
      },
    });
    expect(rippleRes.ok).toBe(true);
    if (rippleRes.ok) {
      expect(rippleRes.data.issueKey).toBe('SUP-101');
      expect(rippleRes.data.role).toBe('INCIDENT');
      expect(rippleRes.data.totalRevenueAtRiskUsd).toBe(54000);
    }
  });
});
