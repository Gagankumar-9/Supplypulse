import { randomUUID } from 'node:crypto';
import { Queue } from '@forge/events';
import { ASYNC_PIPELINE_DEFAULTS, QUEUE_NAMES } from '../config/constants';
import type { AuditSource, DlqJob, JiraKey } from '../schemas/domain';
import {
  type ErrorCode,
  ResourceNotFoundError,
  ValidationError,
  normalizeError,
} from '../security/errors';
import { createLogger } from '../security/logger';
import { assertJiraPermissions } from '../security/rbac';
import { dlqJobRepo, mitigationAuditLogRepo, type StoredRecord } from '../storage/repositories';
import { computeEventIdempotencyKey } from './idempotency';
import { recordPipelineEvent } from './pipelineMetrics';
import { type BlastRadiusQueuePayload, BlastRadiusQueuePayloadSchema } from './types';

export interface DlqHealthSummary {
  readonly totalDeadLettered: number;
  readonly affectedIncidentCount: number;
  readonly byErrorCode: Record<string, number>;
  readonly oldestFailedAt: string | null;
  readonly newestFailedAt: string | null;
}

export interface DlqRetryResult {
  readonly oldJobId: string;
  readonly newJobId: string;
  readonly incidentKey: JiraKey;
  readonly idempotencyKey: string;
  readonly attemptHint: number;
  readonly requeuedAt: string;
}

export interface DlqBatchRetryResult {
  readonly requestedCount: number;
  readonly succeeded: DlqRetryResult[];
  readonly failed: Array<{
    readonly jobId: string;
    readonly incidentKey: JiraKey;
    readonly errorCode: ErrorCode;
    readonly message: string;
  }>;
}

export interface DlqDismissResult {
  readonly jobId: string;
  readonly incidentKey: JiraKey;
  readonly dismissedAt: string;
}

export async function getDlqHealthSummary(limit: number = 100): Promise<DlqHealthSummary> {
  const page = await dlqJobRepo.listAll(limit);
  const incidents = new Set<string>();
  const byErrorCode: Record<string, number> = {};
  let oldestFailedAt: string | null = null;
  let newestFailedAt: string | null = null;

  for (const item of page.items) {
    const job = item.value;
    incidents.add(job.incidentKey);
    byErrorCode[job.errorCode] = (byErrorCode[job.errorCode] ?? 0) + 1;

    if (oldestFailedAt === null || job.failedAt < oldestFailedAt) {
      oldestFailedAt = job.failedAt;
    }
    if (newestFailedAt === null || job.failedAt > newestFailedAt) {
      newestFailedAt = job.failedAt;
    }
  }

  return {
    totalDeadLettered: page.items.length,
    affectedIncidentCount: incidents.size,
    byErrorCode,
    oldestFailedAt,
    newestFailedAt,
  };
}

export async function retryDlqJob(params: {
  readonly jobId: string;
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly source: AuditSource;
  readonly correlationId?: string;
}): Promise<DlqRetryResult> {
  const logger = createLogger('dlq-manager', params.correlationId);
  const record = await dlqJobRepo.getByJobId(params.jobId);
  if (!record) {
    throw new ResourceNotFoundError(`DLQ job '${params.jobId}' was not found.`, {
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
    });
  }

  const targetAri = `jira:issue:${record.value.incidentKey}`;
  await assertJiraPermissions({
    required: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
    issueKey: record.value.incidentKey,
    actorAccountId: params.actorAccountId,
    actionName: 'RETRY_DLQ_JOB',
    source: params.source,
    targetAri,
    ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
  });

  if (record.value.retryCount >= ASYNC_PIPELINE_DEFAULTS.MAX_DLQ_MANUAL_RETRIES) {
    throw new ValidationError(
      'Maximum manual retry limit reached for this DLQ job; inspect or dismiss it instead.',
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        details: {
          jobId: record.value.jobId,
          retryCount: record.value.retryCount,
        },
      },
    );
  }

  const newJobId = randomUUID();
  const requeuedAt = new Date().toISOString();
  const attemptHint = record.value.retryCount + 1;
  const idempotencyKey = computeEventIdempotencyKey({
    cloudId: params.cloudId,
    incidentKey: record.value.incidentKey,
    eventType: 'MANUAL_REQUEUE',
    issueUpdatedAt: newJobId,
  });

  const queuePayload = BlastRadiusQueuePayloadSchema.parse({
    jobId: newJobId,
    idempotencyKey,
    eventType: 'MANUAL_REQUEUE',
    incidentKey: record.value.incidentKey,
    cloudId: params.cloudId,
    triggeredAt: requeuedAt,
    partHints: [],
    correlationId: params.correlationId ?? randomUUID(),
    attemptHint,
  });

  // At-least-once safety: enqueue FIRST; delete DLQ record ONLY AFTER queue.push succeeds.
  const queue = new Queue<BlastRadiusQueuePayload>({ key: QUEUE_NAMES.BLAST_RADIUS });
  const pushResult = await queue.push({ body: queuePayload });
  const resolvedNewJobId =
    typeof pushResult?.jobId === 'string' && pushResult.jobId.trim().length > 0
      ? pushResult.jobId.trim()
      : newJobId;

  await dlqJobRepo.deleteByKey(record.key);

  await mitigationAuditLogRepo.append({
    actorAccountId: params.actorAccountId,
    actionName: 'RETRY_DLQ_JOB',
    source: params.source,
    targetAri,
    status: 'SUCCESS',
    createdAt: requeuedAt,
  });

  recordPipelineEvent({
    stage: 'DLQ',
    status: 'RETRIED',
    incidentKey: record.value.incidentKey,
    timestamp: requeuedAt,
  });

  logger.info('dlq_job_retried', {
    oldJobId: record.value.jobId,
    newJobId: resolvedNewJobId,
    incidentKey: record.value.incidentKey,
    attemptHint,
  });

  return {
    oldJobId: record.value.jobId,
    newJobId: resolvedNewJobId,
    incidentKey: record.value.incidentKey,
    idempotencyKey,
    attemptHint,
    requeuedAt,
  };
}

export async function retryDlqJobsBatch(params: {
  readonly incidentKey?: JiraKey;
  readonly errorCode?: string;
  readonly maxBatch?: number;
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly source: AuditSource;
  readonly correlationId?: string;
}): Promise<DlqBatchRetryResult> {
  const maxBatch = Math.min(
    ASYNC_PIPELINE_DEFAULTS.MAX_DLQ_BATCH_SIZE,
    Math.max(1, Math.trunc(params.maxBatch ?? ASYNC_PIPELINE_DEFAULTS.MAX_DLQ_BATCH_SIZE)),
  );

  let items: ReadonlyArray<StoredRecord<DlqJob>>;
  if (params.incidentKey !== undefined) {
    items = (await dlqJobRepo.findByIncident(params.incidentKey, { limit: maxBatch })).items;
  } else if (params.errorCode !== undefined) {
    items = (await dlqJobRepo.findByError(params.errorCode, { limit: maxBatch })).items;
  } else {
    items = (await dlqJobRepo.listAll(maxBatch)).items;
  }

  const succeeded: DlqRetryResult[] = [];
  const failed: Array<{
    readonly jobId: string;
    readonly incidentKey: JiraKey;
    readonly errorCode: ErrorCode;
    readonly message: string;
  }> = [];

  for (const item of items) {
    try {
      const retried = await retryDlqJob({
        jobId: item.value.jobId,
        cloudId: params.cloudId,
        actorAccountId: params.actorAccountId,
        source: params.source,
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
      });
      succeeded.push(retried);
    } catch (err) {
      const safeErr = normalizeError(err, params.correlationId).toSafePayload().error;
      failed.push({
        jobId: item.value.jobId,
        incidentKey: item.value.incidentKey,
        errorCode: safeErr.code,
        message: safeErr.message,
      });
    }
  }

  return {
    requestedCount: items.length,
    succeeded,
    failed,
  };
}

export async function dismissDlqJob(params: {
  readonly jobId: string;
  readonly reason: string;
  readonly actorAccountId: string;
  readonly source: AuditSource;
  readonly correlationId?: string;
}): Promise<DlqDismissResult> {
  const logger = createLogger('dlq-manager', params.correlationId);
  const trimmedReason = params.reason.trim();
  if (trimmedReason.length < 3 || trimmedReason.length > 200) {
    throw new ValidationError('Dismissal reason must be between 3 and 200 characters.', {
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
    });
  }

  const record = await dlqJobRepo.getByJobId(params.jobId);
  if (!record) {
    throw new ResourceNotFoundError(`DLQ job '${params.jobId}' was not found.`, {
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
    });
  }

  const targetAri = `jira:issue:${record.value.incidentKey}`;
  await assertJiraPermissions({
    required: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
    issueKey: record.value.incidentKey,
    actorAccountId: params.actorAccountId,
    actionName: 'DISMISS_DLQ_JOB',
    source: params.source,
    targetAri,
    ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
  });

  await dlqJobRepo.deleteByKey(record.key);

  const dismissedAt = new Date().toISOString();
  await mitigationAuditLogRepo.append({
    actorAccountId: params.actorAccountId,
    actionName: 'DISMISS_DLQ_JOB',
    source: params.source,
    targetAri,
    status: 'SUCCESS',
    createdAt: dismissedAt,
  });

  recordPipelineEvent({
    stage: 'DLQ',
    status: 'DISMISSED',
    incidentKey: record.value.incidentKey,
    timestamp: dismissedAt,
  });

  logger.info('dlq_job_dismissed', {
    jobId: record.value.jobId,
    incidentKey: record.value.incidentKey,
    reasonLength: trimmedReason.length,
  });

  return {
    jobId: record.value.jobId,
    incidentKey: record.value.incidentKey,
    dismissedAt,
  };
}
