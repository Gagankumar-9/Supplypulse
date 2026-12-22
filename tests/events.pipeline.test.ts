import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const entities = new Map<string, Map<string, unknown>>();
  const kvStore = new Map<string, unknown>();
  const requestJiraAppMock = vi.fn();
  const queuePushMock = vi.fn();
  const queueConstructorMock = vi.fn();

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
    requestJiraAppMock,
    queuePushMock,
    queueConstructorMock,
    reset(): void {
      entities.clear();
      kvStore.clear();
      requestJiraAppMock.mockReset();
      queuePushMock.mockReset();
      queueConstructorMock.mockReset();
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
    set: async <T>(
      key: string,
      value: T,
      options?: { keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS' },
    ): Promise<void> => {
      if (options?.keyPolicy === 'FAIL_IF_EXISTS' && mockState.kvStore.has(key)) {
        throw new Error(`Key already exists: ${key}`);
      }
      mockState.kvStore.set(key, value);
    },
    delete: async (key: string): Promise<void> => {
      mockState.kvStore.delete(key);
    },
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

vi.mock('@forge/events', () => {
  class Queue {
    constructor(params: { key: string }) {
      mockState.queueConstructorMock(params);
    }

    async push(event: unknown) {
      return mockState.queuePushMock(event);
    }
  }

  return { Queue };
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
      requestJira: vi.fn(),
      requestConfluence: vi.fn(),
      requestGraph: vi.fn(),
    }),
    asApp: () => ({
      requestJira: mockState.requestJiraAppMock,
    }),
  };

  return { default: api, route };
});

import { ASYNC_PIPELINE_DEFAULTS, QUEUE_NAMES } from '../src/config/constants';
import * as blastRadiusService from '../src/engine/blastRadiusService';
import {
  claimIdempotencyKey,
  computeEventIdempotencyKey,
} from '../src/events/idempotency';
import { onIssueEvent } from '../src/events/issueTrigger';
import { processBlastRadiusJob } from '../src/events/queueConsumer';
import { resetGraphEngineState } from '../src/graph/graphService';
import { UpstreamDependencyError } from '../src/security/errors';
import {
  bomDependencyRepo,
  dlqJobRepo,
  mitigationAuditLogRepo,
} from '../src/storage/repositories';

function makeJsonResponse(status: number, body: unknown) {
  return {
    ok: status >= 200 && status < 300,
    status,
    statusText: status === 200 ? 'OK' : 'ERROR',
    headers: new Headers(),
    text: async () => JSON.stringify(body),
  };
}

describe('SupplyPulse Event-Driven Async Ingestion Pipeline', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    vi.restoreAllMocks();
  });

  it('prevents recovery-task loops, filters noise, and enqueues valid supply disruption tickets', async () => {
    // 1. Self-generated recovery labels MUST be ignored
    const loopRes1 = await onIssueEvent(
      {
        eventType: 'avi:jira:created:issue',
        issue: {
          key: 'SUP-900',
          fields: {
            summary: 'Expedite BOM-MCU-7740 recovery',
            labels: ['supplypulse-recovery', 'supplier-delay'],
          },
        },
      },
      { cloudId: 'cloud-1' },
    );
    expect(loopRes1.status).toBe('IGNORED');
    expect(loopRes1.reason).toBe('SELF_GENERATED_RECOVERY_ISSUE');

    const loopRes2 = await onIssueEvent(
      {
        eventType: 'avi:jira:created:issue',
        issue: {
          key: 'SUP-901',
          fields: {
            summary: 'Auto-created task',
            labels: ['supplypulse-auto-generated'],
          },
        },
      },
      { cloudId: 'cloud-1' },
    );
    expect(loopRes2.status).toBe('IGNORED');
    expect(loopRes2.reason).toBe('SELF_GENERATED_RECOVERY_ISSUE');

    // 2. Unrelated routine issue -> IGNORED
    const routineRes = await onIssueEvent(
      {
        eventType: 'avi:jira:created:issue',
        issue: {
          key: 'ENG-12',
          fields: {
            summary: 'Fix button alignment in settings',
            labels: ['ui', 'frontend'],
            issuetype: { name: 'Task' },
          },
        },
      },
      { cloudId: 'cloud-1' },
    );
    expect(routineRes.status).toBe('IGNORED');
    expect(routineRes.reason).toBe('NO_DISRUPTION_SIGNAL');

    // 3. Irrelevant changelog field update (assignee/watcher only) -> IGNORED
    const irrelevantUpdateRes = await onIssueEvent(
      {
        eventType: 'avi:jira:updated:issue',
        issue: {
          key: 'SUP-101',
          fields: {
            summary: 'Supplier delay on BOM-MCU-7740',
            labels: ['supplier-delay'],
          },
        },
        changelog: {
          items: [{ field: 'assignee' }, { field: 'watcher' }],
        },
      },
      { cloudId: 'cloud-1' },
    );
    expect(irrelevantUpdateRes.status).toBe('IGNORED');
    expect(irrelevantUpdateRes.reason).toBe('IRRELEVANT_FIELD_UPDATE');
    expect(mockState.queuePushMock).not.toHaveBeenCalled();

    // 4. Valid supplier delay ticket -> ENQUEUED onto blast-radius-queue
    mockState.queuePushMock.mockResolvedValueOnce({ jobId: 'forge-job-abc' });

    const validRes = await onIssueEvent(
      {
        eventType: 'avi:jira:updated:issue',
        issue: {
          key: 'SUP-101',
          fields: {
            summary: 'Foundry outage on BOM-MCU-7740',
            labels: ['supplier-delay', 'part:BOM-MCU-7740', 'delay-days:6'],
            status: { name: 'In Progress' },
            updated: '2026-12-16T06:00:00.000Z',
          },
        },
        changelog: {
          items: [{ field: 'labels' }],
        },
      },
      { cloudId: 'cloud-1' },
    );

    expect(validRes.status).toBe('ENQUEUED');
    expect(validRes.jobId).toBe('forge-job-abc');
    expect(validRes.incidentKey).toBe('SUP-101');
    expect(validRes.idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
    expect(mockState.queueConstructorMock).toHaveBeenCalledWith({
      key: QUEUE_NAMES.BLAST_RADIUS,
    });
    expect(mockState.queuePushMock).toHaveBeenCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          incidentKey: 'SUP-101',
          cloudId: 'cloud-1',
          partHints: ['BOM-MCU-7740'],
          delayDaysHint: 6,
          idempotencyKey: validRes.idempotencyKey,
        }),
      }),
    );
  });

  it('computes canonical SHA-256 keys, skips duplicate COMPLETED jobs, and recovers stale IN_PROGRESS locks', async () => {
    const baseKey = computeEventIdempotencyKey({
      cloudId: 'cloud-1',
      incidentKey: 'SUP-101',
      eventType: 'avi:jira:updated:issue',
      summary: 'Wafer delay',
      status: 'Open',
      labels: ['delay-days:6', 'supplier-delay'],
      partHints: ['BOM-MCU-7740'],
      delayDaysHint: 6,
    });
    const sameOrderIndependentKey = computeEventIdempotencyKey({
      cloudId: 'cloud-1',
      incidentKey: 'SUP-101',
      eventType: 'avi:jira:updated:issue',
      summary: 'Wafer delay',
      status: 'open',
      labels: ['SUPPLIER-DELAY', 'delay-days:6'],
      partHints: ['bom-mcu-7740'],
      delayDaysHint: 6,
    });
    const changedDelayKey = computeEventIdempotencyKey({
      cloudId: 'cloud-1',
      incidentKey: 'SUP-101',
      eventType: 'avi:jira:updated:issue',
      summary: 'Wafer delay',
      status: 'Open',
      labels: ['delay-days:8', 'supplier-delay'],
      partHints: ['BOM-MCU-7740'],
      delayDaysHint: 8,
    });

    expect(baseKey).toMatch(/^[a-f0-9]{64}$/);
    expect(sameOrderIndependentKey).toBe(baseKey);
    expect(changedDelayKey).not.toBe(baseKey);

    // Test stale IN_PROGRESS lock recovery using injectable nowFn
    let fakeNow = 1_000_000;
    const firstClaim = await claimIdempotencyKey({
      idempotencyKey: baseKey,
      incidentKey: 'SUP-101',
      jobId: 'worker-1',
      nowFn: () => fakeNow,
    });
    expect(firstClaim.acquired).toBe(true);

    // Active lock cannot be claimed before TTL expires
    const activeBlocked = await claimIdempotencyKey({
      idempotencyKey: baseKey,
      incidentKey: 'SUP-101',
      jobId: 'worker-2',
      nowFn: () => fakeNow + 60_000,
    });
    expect(activeBlocked).toEqual({
      acquired: false,
      existingStatus: 'IN_PROGRESS',
    });

    // Advance past IDEMPOTENCY_LOCK_TTL_MS -> crashed worker lock recovered
    fakeNow += ASYNC_PIPELINE_DEFAULTS.IDEMPOTENCY_LOCK_TTL_MS + 1;
    const recovered = await claimIdempotencyKey({
      idempotencyKey: baseKey,
      incidentKey: 'SUP-101',
      jobId: 'worker-3',
      nowFn: () => fakeNow,
    });
    expect(recovered).toEqual({
      acquired: true,
      recoveredStaleLock: true,
    });

    // Clear lock and run full consumer once -> PROCESSED, 2nd delivery -> DUPLICATE_SKIPPED
    mockState.kvStore.clear();
    await bomDependencyRepo.upsert({
      partNumber: 'BOM-MCU-7740',
      supplierKey: 'SUP-ALPHA',
      confluencePageId: '101',
      epicKey: 'ENG-42',
      dailyUnitRate: 100,
      unitMarginUsd: 50,
      leadTimeDays: 10,
    });
    mockState.requestJiraAppMock.mockImplementation(async (routeObj: { value: string }) => {
      if (routeObj.value.includes('/remotelink')) {
        return makeJsonResponse(200, []);
      }
      return makeJsonResponse(200, {
        key: 'SUP-101',
        fields: {
          summary: 'Wafer shortage on BOM-MCU-7740',
          status: { name: 'Open' },
          labels: ['delay-days:6', 'part:BOM-MCU-7740'],
          issuelinks: [],
          assignee: null,
          description: null,
        },
      });
    });

    const assessSpy = vi.spyOn(blastRadiusService, 'assessAndPersistBlastRadius');
    const queueEvent = {
      body: {
        jobId: 'job-run-1',
        idempotencyKey: baseKey,
        eventType: 'avi:jira:updated:issue',
        incidentKey: 'SUP-101',
        cloudId: 'cloud-1',
        triggeredAt: '2026-12-16T06:00:00.000Z',
        partHints: ['BOM-MCU-7740'],
        delayDaysHint: 6,
        correlationId: 'corr-consumer-1',
      },
    };

    const firstRun = await processBlastRadiusJob(queueEvent);
    expect(firstRun.status).toBe('PROCESSED');
    expect(firstRun.persistedSnapshots).toBe(1);
    expect(assessSpy).toHaveBeenCalledTimes(1);

    const duplicateRun = await processBlastRadiusJob(queueEvent);
    expect(duplicateRun.status).toBe('DUPLICATE_SKIPPED');
    expect(assessSpy).toHaveBeenCalledTimes(1);
  });

  it('retries transient errors under MAX_QUEUE_RETRIES and dead-letters exhausted, 403, and poison-pill jobs', async () => {
    const idempotencyKey = computeEventIdempotencyKey({
      cloudId: 'cloud-1',
      incidentKey: 'SUP-503',
      eventType: 'avi:jira:created:issue',
      summary: 'Transient failure test',
    });

    // 1. Transient UpstreamDependencyError at retryCount=0 -> releases lock, NO DLQ, throws for Forge retry
    mockState.requestJiraAppMock.mockResolvedValue(
      makeJsonResponse(503, { message: 'Upstream busy' }),
    );

    await expect(
      processBlastRadiusJob({
        body: {
          jobId: 'job-retry-0',
          idempotencyKey,
          eventType: 'avi:jira:created:issue',
          incidentKey: 'SUP-503',
          cloudId: 'cloud-1',
          triggeredAt: '2026-12-16T06:00:00.000Z',
          partHints: [],
          correlationId: 'corr-retry-0',
        },
        retryContext: { retryCount: 0, retryReason: 'NONE', retryData: {} },
      }),
    ).rejects.toBeInstanceOf(UpstreamDependencyError);

    expect(mockState.kvStore.has(`idem:${idempotencyKey}`)).toBe(false);
    expect((await dlqJobRepo.listAll()).items).toHaveLength(0);

    // 2. Transient UpstreamDependencyError at retryCount >= 3 -> dead-letters to DLQ + FAILED audit log
    const exhaustedRes = await processBlastRadiusJob({
      body: {
        jobId: 'job-retry-3',
        idempotencyKey,
        eventType: 'avi:jira:created:issue',
        incidentKey: 'SUP-503',
        cloudId: 'cloud-1',
        triggeredAt: '2026-12-16T06:00:00.000Z',
        partHints: [],
        correlationId: 'corr-retry-3',
      },
      retryContext: {
        retryCount: ASYNC_PIPELINE_DEFAULTS.MAX_QUEUE_RETRIES,
        retryReason: 'FUNCTION_ERROR',
        retryData: {},
      },
    });
    expect(exhaustedRes).toEqual({
      status: 'DEAD_LETTERED',
      jobId: 'job-retry-3',
      incidentKey: 'SUP-503',
      errorCode: 'UPSTREAM_UNAVAILABLE',
    });
    expect((await dlqJobRepo.findByIncident('SUP-503')).items).toHaveLength(1);
    const audits503 = await mitigationAuditLogRepo.findByTarget('jira:issue:SUP-503');
    expect(audits503.items[0]?.value.status).toBe('FAILED');

    // 3. Non-retryable PermissionDeniedError (403) at retryCount=0 -> immediately dead-letters
    mockState.requestJiraAppMock.mockResolvedValue(
      makeJsonResponse(403, { message: 'Forbidden' }),
    );
    const key403 = computeEventIdempotencyKey({
      cloudId: 'cloud-1',
      incidentKey: 'SUP-403',
      eventType: 'avi:jira:created:issue',
    });

    const deniedRes = await processBlastRadiusJob({
      body: {
        jobId: 'job-403',
        idempotencyKey: key403,
        eventType: 'avi:jira:created:issue',
        incidentKey: 'SUP-403',
        cloudId: 'cloud-1',
        triggeredAt: '2026-12-16T06:00:00.000Z',
        partHints: [],
        correlationId: 'corr-403',
      },
      retryContext: { retryCount: 0, retryReason: 'NONE', retryData: {} },
    });
    expect(deniedRes).toEqual({
      status: 'DEAD_LETTERED',
      jobId: 'job-403',
      incidentKey: 'SUP-403',
      errorCode: 'PERMISSION_DENIED',
    });
    expect((await dlqJobRepo.findByIncident('SUP-403')).items).toHaveLength(1);

    // 4. Poison-pill invalid payload -> DEAD_LETTERED with VALIDATION_ERROR without retrying
    const poisonRes = await processBlastRadiusJob({
      body: {
        jobId: 'job-poison',
        incidentKey: 'bad-key',
      },
    });
    expect(poisonRes.status).toBe('DEAD_LETTERED');
    expect(poisonRes.errorCode).toBe('VALIDATION_ERROR');
  });
});
