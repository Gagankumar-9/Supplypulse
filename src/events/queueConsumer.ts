import { randomUUID } from 'node:crypto';
import { ASYNC_PIPELINE_DEFAULTS } from '../config/constants';
import { assessAndPersistBlastRadius } from '../engine/blastRadiusService';
import { JiraKeySchema } from '../schemas/domain';
import { normalizeError } from '../security/errors';
import { createLogger } from '../security/logger';
import { dlqJobRepo, mitigationAuditLogRepo } from '../storage/repositories';
import {
  claimIdempotencyKey,
  markIdempotencyCompleted,
  releaseIdempotencyKey,
} from './idempotency';
import { recordPipelineEvent } from './pipelineMetrics';
import {
  BlastRadiusQueuePayloadSchema,
  type QueueJobResult,
} from './types';

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

function readString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function extractRetryCount(
  eventRec: Record<string, unknown> | undefined,
  contextRec: Record<string, unknown> | undefined,
  rawBodyRec: Record<string, unknown> | undefined,
): number {
  const candidates = [
    asRecord(asRecord(eventRec?.['context'])?.['retryContext'])?.['retryCount'],
    asRecord(eventRec?.['retryContext'])?.['retryCount'],
    asRecord(contextRec?.['retryContext'])?.['retryCount'],
    rawBodyRec?.['attemptHint'],
  ];

  for (const candidate of candidates) {
    if (typeof candidate === 'number' && Number.isInteger(candidate) && candidate >= 0) {
      return candidate;
    }
  }
  return 0;
}

export async function processBlastRadiusJob(
  event: unknown,
  context?: unknown,
): Promise<QueueJobResult> {
  const startMs = Date.now();
  const eventRec = asRecord(event);
  const contextRec = asRecord(context);
  const rawBody = eventRec?.['body'] !== undefined ? eventRec['body'] : event;
  const rawBodyRec = asRecord(rawBody);

  const correlationId = readString(rawBodyRec?.['correlationId']) ?? randomUUID();
  const logger = createLogger('queue-consumer', correlationId);
  const retryCount = extractRetryCount(eventRec, contextRec, rawBodyRec);

  const parsedPayload = BlastRadiusQueuePayloadSchema.safeParse(rawBody);
  if (!parsedPayload.success) {
    const fallbackJobId =
      readString(rawBodyRec?.['jobId'])?.slice(0, 128) ??
      readString(eventRec?.['jobId'])?.slice(0, 128) ??
      randomUUID();
    const fallbackEventType =
      readString(rawBodyRec?.['eventType'])?.slice(0, 128) ?? 'UNKNOWN';
    const rawIncident = readString(rawBodyRec?.['incidentKey']);
    const parsedIncident = JiraKeySchema.safeParse(rawIncident);
    const safeIncidentKey = parsedIncident.success ? parsedIncident.data : 'UNKNOWN-0';

    try {
      await dlqJobRepo.enqueue({
        jobId: fallbackJobId,
        eventType: fallbackEventType,
        incidentKey: safeIncidentKey,
        errorCode: 'VALIDATION_ERROR',
        retryCount,
        failedAt: new Date().toISOString(),
      });
    } catch (dlqErr) {
      logger.error('poison_pill_dlq_enqueue_failed', {
        jobId: fallbackJobId,
        reason: dlqErr instanceof Error ? dlqErr.message : 'unknown_error',
      });
    }

    recordPipelineEvent({
      stage: 'CONSUMER',
      status: 'DEAD_LETTERED',
      incidentKey: safeIncidentKey,
      durationMs: Math.max(0, Date.now() - startMs),
      errorCode: 'VALIDATION_ERROR',
      timestamp: new Date().toISOString(),
    });

    logger.error('poison_pill_dead_lettered', {
      jobId: fallbackJobId,
      errorCode: 'VALIDATION_ERROR',
      retryCount,
    });

    return {
      status: 'DEAD_LETTERED',
      jobId: fallbackJobId,
      errorCode: 'VALIDATION_ERROR',
    };
  }

  const payload = parsedPayload.data;

  const claim = await claimIdempotencyKey({
    idempotencyKey: payload.idempotencyKey,
    incidentKey: payload.incidentKey,
    jobId: payload.jobId,
  });

  if (!claim.acquired) {
    recordPipelineEvent({
      stage: 'CONSUMER',
      status: 'DUPLICATE_SKIPPED',
      incidentKey: payload.incidentKey,
      durationMs: Math.max(0, Date.now() - startMs),
      timestamp: new Date().toISOString(),
    });

    logger.info('DUPLICATE_SKIPPED', {
      jobId: payload.jobId,
      incidentKey: payload.incidentKey,
      existingStatus: claim.existingStatus,
    });
    return {
      status: 'DUPLICATE_SKIPPED',
      jobId: payload.jobId,
      incidentKey: payload.incidentKey,
    };
  }

  try {
    const result = await assessAndPersistBlastRadius({
      incidentKey: payload.incidentKey,
      cloudId: payload.cloudId,
      actorAccountId: 'system:async-queue',
      authMode: 'asApp',
      persistSnapshots: true,
      source: 'ASYNC_QUEUE',
      correlationId,
    });

    await markIdempotencyCompleted({
      idempotencyKey: payload.idempotencyKey,
      incidentKey: payload.incidentKey,
      jobId: payload.jobId,
    });

    recordPipelineEvent({
      stage: 'CONSUMER',
      status: 'PROCESSED',
      incidentKey: payload.incidentKey,
      durationMs: Math.max(0, Date.now() - startMs),
      timestamp: new Date().toISOString(),
    });

    logger.info('blast_radius_job_processed', {
      jobId: payload.jobId,
      incidentKey: payload.incidentKey,
      persistedCount: result.persistedCount,
      overallSeverity: result.assessment.overallSeverity,
      totalRevenueAtRiskUsd: result.assessment.totalRevenueAtRiskUsd,
      ...(claim.recoveredStaleLock === true ? { recoveredStaleLock: true } : {}),
    });

    return {
      status: 'PROCESSED',
      jobId: payload.jobId,
      incidentKey: payload.incidentKey,
      persistedSnapshots: result.persistedCount,
    };
  } catch (err) {
    const normalized = normalizeError(err, correlationId);

    try {
      await releaseIdempotencyKey(payload.idempotencyKey);
    } catch (releaseErr) {
      logger.warn('idempotency_release_failed', {
        jobId: payload.jobId,
        incidentKey: payload.incidentKey,
        reason: releaseErr instanceof Error ? releaseErr.message : 'unknown_error',
      });
    }

    const shouldDeadLetter =
      !normalized.retryable || retryCount >= ASYNC_PIPELINE_DEFAULTS.MAX_QUEUE_RETRIES;

    if (shouldDeadLetter) {
      await dlqJobRepo.enqueue({
        jobId: payload.jobId,
        eventType: payload.eventType,
        incidentKey: payload.incidentKey,
        errorCode: normalized.code,
        retryCount,
        failedAt: new Date().toISOString(),
      });

      await mitigationAuditLogRepo.append({
        actorAccountId: 'system:async-queue',
        actionName: 'ASYNC_BLAST_RADIUS_JOB',
        source: 'ASYNC_QUEUE',
        targetAri: `jira:issue:${payload.incidentKey}`,
        status: 'FAILED',
        createdAt: new Date().toISOString(),
      });

      recordPipelineEvent({
        stage: 'CONSUMER',
        status: 'DEAD_LETTERED',
        incidentKey: payload.incidentKey,
        durationMs: Math.max(0, Date.now() - startMs),
        errorCode: normalized.code,
        timestamp: new Date().toISOString(),
      });

      logger.error('blast_radius_job_dead_lettered', {
        jobId: payload.jobId,
        incidentKey: payload.incidentKey,
        errorCode: normalized.code,
        retryCount,
      });

      return {
        status: 'DEAD_LETTERED',
        jobId: payload.jobId,
        incidentKey: payload.incidentKey,
        errorCode: normalized.code,
      };
    }

    recordPipelineEvent({
      stage: 'CONSUMER',
      status: 'RETRIED',
      incidentKey: payload.incidentKey,
      durationMs: Math.max(0, Date.now() - startMs),
      errorCode: normalized.code,
      timestamp: new Date().toISOString(),
    });

    logger.warn('RETRYING_BLAST_RADIUS_JOB', {
      jobId: payload.jobId,
      incidentKey: payload.incidentKey,
      retryCount,
      errorCode: normalized.code,
    });

    throw normalized;
  }
}
