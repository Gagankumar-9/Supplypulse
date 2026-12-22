import { createHash } from 'node:crypto';
import { kvs } from '@forge/kvs';
import { ASYNC_PIPELINE_DEFAULTS } from '../config/constants';
import type { JiraKey } from '../schemas/domain';
import { ValidationError } from '../security/errors';
import type { IdempotencyRecord, IdempotencyStatus, TriggerEventName } from './types';

const SHA256_HEX_REGEX = /^[a-f0-9]{64}$/;

function canonicalizeStringArray(items: ReadonlyArray<string> | undefined): string[] {
  if (!items || items.length === 0) {
    return [];
  }
  const unique = new Set<string>();
  for (const item of items) {
    const normalized = item.trim().toLowerCase();
    if (normalized.length > 0) {
      unique.add(normalized);
    }
  }
  return [...unique].sort();
}

function buildIdempotencyKvsKey(idempotencyKey: string): string {
  if (!SHA256_HEX_REGEX.test(idempotencyKey)) {
    throw new ValidationError('Invalid SHA-256 idempotencyKey format.');
  }
  return `idem:${idempotencyKey}`;
}

export function computeEventIdempotencyKey(params: {
  readonly cloudId: string;
  readonly incidentKey: JiraKey;
  readonly eventType: TriggerEventName;
  readonly summary?: string;
  readonly status?: string;
  readonly labels?: ReadonlyArray<string>;
  readonly partHints?: ReadonlyArray<string>;
  readonly delayDaysHint?: number;
  readonly issueUpdatedAt?: string;
}): string {
  const canonicalTuple = [
    params.cloudId.trim(),
    params.incidentKey.trim().toUpperCase(),
    params.eventType,
    (params.summary ?? '').trim(),
    (params.status ?? '').trim().toLowerCase(),
    canonicalizeStringArray(params.labels),
    canonicalizeStringArray(params.partHints),
    params.delayDaysHint ?? null,
    (params.issueUpdatedAt ?? '').trim(),
  ];

  return createHash('sha256')
    .update(JSON.stringify(canonicalTuple), 'utf8')
    .digest('hex');
}

export async function claimIdempotencyKey(params: {
  readonly idempotencyKey: string;
  readonly incidentKey: JiraKey;
  readonly jobId: string;
  readonly nowFn?: () => number;
}): Promise<{
  readonly acquired: boolean;
  readonly existingStatus?: IdempotencyStatus;
  readonly recoveredStaleLock?: boolean;
}> {
  const kvsKey = buildIdempotencyKvsKey(params.idempotencyKey);
  const now = (params.nowFn ?? (() => Date.now()))();

  const newLockRecord: IdempotencyRecord = {
    idempotencyKey: params.idempotencyKey,
    incidentKey: params.incidentKey,
    status: 'IN_PROGRESS',
    jobId: params.jobId,
    updatedAt: new Date(now).toISOString(),
    expiresAt: new Date(now + ASYNC_PIPELINE_DEFAULTS.IDEMPOTENCY_LOCK_TTL_MS).toISOString(),
  };

  try {
    await kvs.set(kvsKey, newLockRecord, { keyPolicy: 'FAIL_IF_EXISTS' });
    return { acquired: true };
  } catch (createErr) {
    const existing = await kvs.get<IdempotencyRecord>(kvsKey);
    if (!existing) {
      throw createErr;
    }

    const expiresAtMs = Date.parse(existing.expiresAt);
    const isExpired = Number.isFinite(expiresAtMs) && now >= expiresAtMs;

    if (existing.status === 'COMPLETED' && !isExpired) {
      return {
        acquired: false,
        existingStatus: 'COMPLETED',
      };
    }

    if (existing.status === 'IN_PROGRESS' && !isExpired) {
      return {
        acquired: false,
        existingStatus: 'IN_PROGRESS',
      };
    }

    // Stale IN_PROGRESS (crashed worker) or expired COMPLETED -> recover lock atomically
    await kvs.set(kvsKey, newLockRecord, { keyPolicy: 'OVERRIDE' });
    return {
      acquired: true,
      recoveredStaleLock: true,
    };
  }
}

export async function markIdempotencyCompleted(params: {
  readonly idempotencyKey: string;
  readonly incidentKey: JiraKey;
  readonly jobId: string;
  readonly nowFn?: () => number;
}): Promise<void> {
  const kvsKey = buildIdempotencyKvsKey(params.idempotencyKey);
  const now = (params.nowFn ?? (() => Date.now()))();

  const completedRecord: IdempotencyRecord = {
    idempotencyKey: params.idempotencyKey,
    incidentKey: params.incidentKey,
    status: 'COMPLETED',
    jobId: params.jobId,
    updatedAt: new Date(now).toISOString(),
    expiresAt: new Date(
      now + ASYNC_PIPELINE_DEFAULTS.IDEMPOTENCY_COMPLETED_TTL_MS,
    ).toISOString(),
  };

  await kvs.set(kvsKey, completedRecord, { keyPolicy: 'OVERRIDE' });
}

export async function releaseIdempotencyKey(idempotencyKey: string): Promise<void> {
  const kvsKey = buildIdempotencyKvsKey(idempotencyKey);
  await kvs.delete(kvsKey);
}
