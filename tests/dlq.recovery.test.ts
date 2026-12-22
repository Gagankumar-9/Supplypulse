import { beforeEach, describe, expect, it, vi } from 'vitest';

const mockState = vi.hoisted(() => {
  const entities = new Map<string, Map<string, unknown>>();
  const requestJiraUserMock = vi.fn();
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
    getStore,
    requestJiraUserMock,
    queuePushMock,
    queueConstructorMock,
    reset(): void {
      entities.clear();
      requestJiraUserMock.mockReset();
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

import { ASYNC_PIPELINE_DEFAULTS, QUEUE_NAMES } from '../src/config/constants';
import {
  dismissDlqJob,
  getDlqHealthSummary,
  retryDlqJob,
  retryDlqJobsBatch,
} from '../src/events/dlqManager';
import {
  getPipelineMetricsSnapshot,
  resetPipelineMetrics,
} from '../src/events/pipelineMetrics';
import { computeSystemHealthStatus } from '../src/events/systemHealth';
import { resetGraphEngineState } from '../src/graph/graphService';
import {
  dismissDlqJobHandler,
  getHealthTelemetryHandler,
  retryDlqBatchHandler,
  retryDlqJobHandler,
} from '../src/resolvers/controlTower';
import { resetTelemetry } from '../src/resolvers/telemetry';
import { PermissionDeniedError, ValidationError } from '../src/security/errors';
import { dlqJobRepo, mitigationAuditLogRepo } from '../src/storage/repositories';

function makePermissionsResponse(
  browse: boolean,
  edit: boolean,
) {
  return {
    ok: true,
    status: 200,
    statusText: 'OK',
    headers: new Headers(),
    text: async () =>
      JSON.stringify({
        permissions: {
          BROWSE_PROJECTS: { key: 'BROWSE_PROJECTS', havePermission: browse },
          EDIT_ISSUES: { key: 'EDIT_ISSUES', havePermission: edit },
        },
      }),
  };
}

describe('SupplyPulse DLQ Recovery Manager & System Health', () => {
  beforeEach(() => {
    mockState.reset();
    resetGraphEngineState();
    resetPipelineMetrics();
    resetTelemetry();
  });

  it('retries DLQ job safely with at-least-once ordering and never deletes on queue.push failure', async () => {
    await dlqJobRepo.enqueue({
      jobId: 'dlq-job-1',
      eventType: 'avi:jira:updated:issue',
      incidentKey: 'SUP-101',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      retryCount: 2,
      failedAt: '2026-12-16T06:00:00.000Z',
    });

    mockState.requestJiraUserMock.mockResolvedValue(makePermissionsResponse(true, true));

    // 1. Simulate queue.push failure -> old DLQ job MUST remain in KVS
    mockState.queuePushMock.mockRejectedValueOnce(new Error('Forge queue unavailable'));
    await expect(
      retryDlqJob({
        jobId: 'dlq-job-1',
        cloudId: 'cloud-1',
        actorAccountId: 'admin-1',
        source: 'CONTROL_TOWER',
        correlationId: 'corr-fail-push',
      }),
    ).rejects.toThrow('Forge queue unavailable');

    expect(await dlqJobRepo.getByJobId('dlq-job-1')).not.toBeNull();
    expect(getPipelineMetricsSnapshot().dlqManualRetries).toBe(0);

    // 2. Successful push -> deletes old DLQ record, appends audit log, increments dlqManualRetries
    mockState.queuePushMock.mockResolvedValueOnce({ jobId: 'new-forge-job-2' });
    const retried = await retryDlqJob({
      jobId: 'dlq-job-1',
      cloudId: 'cloud-1',
      actorAccountId: 'admin-1',
      source: 'CONTROL_TOWER',
      correlationId: 'corr-ok-push',
    });

    expect(retried.oldJobId).toBe('dlq-job-1');
    expect(retried.newJobId).toBe('new-forge-job-2');
    expect(retried.incidentKey).toBe('SUP-101');
    expect(retried.attemptHint).toBe(3);
    expect(retried.idempotencyKey).toMatch(/^[a-f0-9]{64}$/);
    expect(mockState.queueConstructorMock).toHaveBeenCalledWith({
      key: QUEUE_NAMES.BLAST_RADIUS,
    });
    expect(mockState.queuePushMock).toHaveBeenLastCalledWith(
      expect.objectContaining({
        body: expect.objectContaining({
          eventType: 'MANUAL_REQUEUE',
          incidentKey: 'SUP-101',
          attemptHint: 3,
          idempotencyKey: retried.idempotencyKey,
        }),
      }),
    );

    expect(await dlqJobRepo.getByJobId('dlq-job-1')).toBeNull();

    const audits = await mitigationAuditLogRepo.findByTarget('jira:issue:SUP-101');
    expect(audits.items.some((a) => a.value.actionName === 'RETRY_DLQ_JOB' && a.value.status === 'SUCCESS')).toBe(
      true,
    );
    expect(getPipelineMetricsSnapshot().dlqManualRetries).toBe(1);
  });

  it('enforces per-job RBAC/IDOR checks on retry/dismiss and caps manual retries at MAX_DLQ_MANUAL_RETRIES', async () => {
    await dlqJobRepo.enqueue({
      jobId: 'dlq-sec-1',
      eventType: 'avi:jira:created:issue',
      incidentKey: 'SEC-999',
      errorCode: 'PERMISSION_DENIED',
      retryCount: 1,
      failedAt: '2026-12-16T06:00:00.000Z',
    });

    // EDIT_ISSUES denied on SEC-999 -> both retryDlqJob and dismissDlqJob fail closed
    mockState.requestJiraUserMock.mockResolvedValue(makePermissionsResponse(true, false));

    await expect(
      retryDlqJob({
        jobId: 'dlq-sec-1',
        cloudId: 'cloud-1',
        actorAccountId: 'user-no-edit',
        source: 'CONTROL_TOWER',
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    await expect(
      dismissDlqJob({
        jobId: 'dlq-sec-1',
        reason: 'Duplicate alert no longer relevant',
        actorAccountId: 'user-no-edit',
        source: 'CONTROL_TOWER',
      }),
    ).rejects.toBeInstanceOf(PermissionDeniedError);

    expect(mockState.queuePushMock).not.toHaveBeenCalled();
    expect(await dlqJobRepo.getByJobId('dlq-sec-1')).not.toBeNull();

    // Retry storm cap (>= 10 retries) rejected with ValidationError
    await dlqJobRepo.enqueue({
      jobId: 'dlq-storm-10',
      eventType: 'MANUAL_REQUEUE',
      incidentKey: 'SUP-101',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      retryCount: ASYNC_PIPELINE_DEFAULTS.MAX_DLQ_MANUAL_RETRIES,
      failedAt: '2026-12-16T06:00:00.000Z',
    });

    mockState.requestJiraUserMock.mockResolvedValue(makePermissionsResponse(true, true));

    await expect(
      retryDlqJob({
        jobId: 'dlq-storm-10',
        cloudId: 'cloud-1',
        actorAccountId: 'admin-1',
        source: 'CONTROL_TOWER',
      }),
    ).rejects.toBeInstanceOf(ValidationError);
  });

  it('isolates per-job failures inside retryDlqJobsBatch without aborting valid jobs', async () => {
    await dlqJobRepo.enqueue({
      jobId: 'batch-ok',
      eventType: 'avi:jira:updated:issue',
      incidentKey: 'SUP-101',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      retryCount: 1,
      failedAt: '2026-12-16T06:00:00.000Z',
    });
    await dlqJobRepo.enqueue({
      jobId: 'batch-denied',
      eventType: 'avi:jira:updated:issue',
      incidentKey: 'SEC-999',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      retryCount: 1,
      failedAt: '2026-12-16T06:01:00.000Z',
    });

    mockState.requestJiraUserMock.mockImplementation(async (routeObj: { value: string }) => {
      if (routeObj.value.includes('issueKey=SEC-999')) {
        return makePermissionsResponse(true, false);
      }
      return makePermissionsResponse(true, true);
    });
    mockState.queuePushMock.mockResolvedValue({ jobId: 'batch-requeued-1' });

    const batchRes = await retryDlqJobsBatch({
      cloudId: 'cloud-1',
      actorAccountId: 'admin-1',
      source: 'CONTROL_TOWER',
    });

    expect(batchRes.requestedCount).toBe(2);
    expect(batchRes.succeeded).toHaveLength(1);
    expect(batchRes.succeeded[0]?.incidentKey).toBe('SUP-101');
    expect(batchRes.failed).toHaveLength(1);
    expect(batchRes.failed[0]).toMatchObject({
      jobId: 'batch-denied',
      incidentKey: 'SEC-999',
      errorCode: 'PERMISSION_DENIED',
    });
  });

  it('computes HEALTHY/DEGRADED/CRITICAL status, aggregates DLQ summary, and wires Control Tower handlers', async () => {
    expect(
      computeSystemHealthStatus({
        circuitBreakerState: 'CLOSED',
        dlqDepth: 0,
        resolverTotalCalls: 10,
        resolverErrorCount: 0,
      }).status,
    ).toBe('HEALTHY');

    expect(
      computeSystemHealthStatus({
        circuitBreakerState: 'CLOSED',
        dlqDepth: 2,
        resolverTotalCalls: 10,
        resolverErrorCount: 0,
      }).status,
    ).toBe('DEGRADED');

    expect(
      computeSystemHealthStatus({
        circuitBreakerState: 'HALF_OPEN',
        dlqDepth: 0,
        resolverTotalCalls: 10,
        resolverErrorCount: 0,
      }).status,
    ).toBe('DEGRADED');

    expect(
      computeSystemHealthStatus({
        circuitBreakerState: 'OPEN',
        dlqDepth: 0,
        resolverTotalCalls: 10,
        resolverErrorCount: 0,
      }).status,
    ).toBe('CRITICAL');

    expect(
      computeSystemHealthStatus({
        circuitBreakerState: 'CLOSED',
        dlqDepth: 10,
        resolverTotalCalls: 10,
        resolverErrorCount: 0,
      }).status,
    ).toBe('CRITICAL');

    await dlqJobRepo.enqueue({
      jobId: 'sum-1',
      eventType: 'avi:jira:created:issue',
      incidentKey: 'SUP-101',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      retryCount: 3,
      failedAt: '2026-12-16T05:00:00.000Z',
    });
    await dlqJobRepo.enqueue({
      jobId: 'sum-2',
      eventType: 'avi:jira:updated:issue',
      incidentKey: 'SUP-101',
      errorCode: 'RATE_LIMITED',
      retryCount: 3,
      failedAt: '2026-12-16T06:00:00.000Z',
    });
    await dlqJobRepo.enqueue({
      jobId: 'sum-3',
      eventType: 'avi:jira:updated:issue',
      incidentKey: 'SUP-202',
      errorCode: 'UPSTREAM_UNAVAILABLE',
      retryCount: 3,
      failedAt: '2026-12-16T05:30:00.000Z',
    });

    const summary = await getDlqHealthSummary();
    expect(summary).toEqual({
      totalDeadLettered: 3,
      affectedIncidentCount: 2,
      byErrorCode: {
        UPSTREAM_UNAVAILABLE: 2,
        RATE_LIMITED: 1,
      },
      oldestFailedAt: '2026-12-16T05:00:00.000Z',
      newestFailedAt: '2026-12-16T06:00:00.000Z',
    });

    // Control Tower endpoint integration (getHealthTelemetry, retryDlqJob, retryDlqBatch, dismissDlqJob)
    mockState.requestJiraUserMock.mockResolvedValue(makePermissionsResponse(true, true));
    mockState.queuePushMock.mockResolvedValue({ jobId: 'ct-requeue-1' });

    const healthRes = await getHealthTelemetryHandler({
      payload: {},
      context: { accountId: 'admin-1', cloudId: 'cloud-1' },
    });
    expect(healthRes.ok).toBe(true);
    if (healthRes.ok) {
      expect(healthRes.data.overallStatus).toBe('DEGRADED');
      expect(healthRes.data.dlqSummary.totalDeadLettered).toBe(3);
      expect(healthRes.data.securityPosture.auditLogImmutable).toBe(true);
    }

    const retryHandlerRes = await retryDlqJobHandler({
      payload: { jobId: 'sum-1' },
      context: { accountId: 'admin-1', cloudId: 'cloud-1' },
    });
    expect(retryHandlerRes.ok).toBe(true);

    const dismissHandlerRes = await dismissDlqJobHandler({
      payload: { jobId: 'sum-2', reason: 'Resolved manually by procurement lead' },
      context: { accountId: 'admin-1', cloudId: 'cloud-1' },
    });
    expect(dismissHandlerRes.ok).toBe(true);
    expect(getPipelineMetricsSnapshot().dlqDismissals).toBe(1);

    const batchHandlerRes = await retryDlqBatchHandler({
      payload: { incidentKey: 'SUP-202', maxBatch: 5 },
      context: { accountId: 'admin-1', cloudId: 'cloud-1' },
    });
    expect(batchHandlerRes.ok).toBe(true);
    if (batchHandlerRes.ok) {
      expect(batchHandlerRes.data.succeeded).toHaveLength(1);
    }
  });
});
