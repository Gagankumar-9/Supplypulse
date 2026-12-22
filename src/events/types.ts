import { z } from 'zod';
import { IsoTimestampSchema, JiraKeySchema, type JiraKey } from '../schemas/domain';
import type { ErrorCode } from '../security/errors';

export const TriggerEventNameSchema = z.enum([
  'avi:jira:created:issue',
  'avi:jira:updated:issue',
  'MANUAL_REQUEUE',
]);
export type TriggerEventName = z.infer<typeof TriggerEventNameSchema>;

export const BlastRadiusQueuePayloadSchema = z
  .object({
    jobId: z.string().trim().min(1).max(128),
    idempotencyKey: z.string().regex(/^[a-f0-9]{64}$/),
    eventType: TriggerEventNameSchema,
    incidentKey: JiraKeySchema,
    cloudId: z.string().trim().min(1).max(128),
    triggeredAt: IsoTimestampSchema,
    partHints: z.array(z.string().trim().min(1).max(64)).max(25),
    delayDaysHint: z.number().int().min(0).max(365).optional(),
    correlationId: z.string().trim().min(1).max(128),
    attemptHint: z.number().int().min(0).max(20).optional(),
  })
  .strict();

export type BlastRadiusQueuePayload = z.infer<typeof BlastRadiusQueuePayloadSchema>;

export interface TriggerDecision {
  readonly shouldEnqueue: boolean;
  readonly reason: string;
  readonly incidentKey?: JiraKey;
  readonly partHints: string[];
  readonly delayDaysHint?: number;
}

export type IdempotencyStatus = 'IN_PROGRESS' | 'COMPLETED';

export interface IdempotencyRecord {
  readonly idempotencyKey: string;
  readonly incidentKey: JiraKey;
  readonly status: IdempotencyStatus;
  readonly jobId: string;
  readonly updatedAt: string;
  readonly expiresAt: string;
}

export interface TriggerResult {
  readonly status: 'ENQUEUED' | 'IGNORED';
  readonly reason: string;
  readonly jobId?: string;
  readonly idempotencyKey?: string;
  readonly incidentKey?: JiraKey;
}

export interface QueueJobResult {
  readonly status: 'PROCESSED' | 'DUPLICATE_SKIPPED' | 'DEAD_LETTERED';
  readonly jobId: string;
  readonly incidentKey?: JiraKey;
  readonly persistedSnapshots?: number;
  readonly errorCode?: ErrorCode;
}
