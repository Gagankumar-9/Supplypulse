import { randomUUID } from 'node:crypto';
import { Queue } from '@forge/events';
import { ASYNC_PIPELINE_DEFAULTS, QUEUE_NAMES } from '../config/constants';
import { JiraKeySchema } from '../schemas/domain';
import { createLogger } from '../security/logger';
import { computeEventIdempotencyKey } from './idempotency';
import { recordPipelineEvent } from './pipelineMetrics';
import {
  type BlastRadiusQueuePayload,
  BlastRadiusQueuePayloadSchema,
  type TriggerDecision,
  type TriggerEventName,
  TriggerEventNameSchema,
  type TriggerResult,
} from './types';

const RELEVANT_CHANGELOG_FIELDS = new Set([
  'summary',
  'description',
  'labels',
  'status',
  'priority',
  'issuelinks',
]);

const DISRUPTION_LABELS = new Set([
  'supply-delay',
  'supplier-delay',
  'quality-hold',
  'supplypulse',
]);

const DISRUPTION_ISSUE_TYPES = new Set([
  'incident',
  'supply disruption',
  'supplier alert',
  '[system] incident',
]);

const PART_LABEL_REGEX = /^(?:part|bom):([A-Z0-9][A-Z0-9_-]+)$/i;
const PART_TEXT_REGEX = /\b(BOM-[A-Z0-9][A-Z0-9-]*)\b/gi;
const DELAY_LABEL_REGEX = /^(?:delay-days|delay):(\d+)$/i;
const DELAY_TEXT_REGEX =
  /(?:(\d+)\s*(?:-|\s)?days?\s+delay|delay(?:ed)?\s*(?:by|of|:)?\s*(\d+)\s*days?)/i;
const SUMMARY_KEYWORD_REGEX = /\b(delay|delayed|shortage|hold|disruption|outage|stall)\b/i;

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

function readStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) {
    return [];
  }
  const out: string[] = [];
  for (const item of value) {
    if (typeof item === 'string' && item.trim().length > 0) {
      out.push(item.trim());
    }
  }
  return out;
}

function extractAdfOrPlainText(value: unknown, depth: number = 0): string {
  if (depth > 12 || value === null || value === undefined) {
    return '';
  }
  if (typeof value === 'string') {
    return value;
  }
  if (Array.isArray(value)) {
    return value.map((item) => extractAdfOrPlainText(item, depth + 1)).join(' ');
  }
  if (typeof value === 'object') {
    const rec = value as Record<string, unknown>;
    const ownText = typeof rec['text'] === 'string' ? rec['text'] : '';
    const nested =
      rec['content'] !== undefined ? extractAdfOrPlainText(rec['content'], depth + 1) : '';
    return `${ownText} ${nested}`.trim();
  }
  return '';
}

function extractPartHints(labels: ReadonlyArray<string>, text: string): string[] {
  const parts = new Set<string>();

  for (const label of labels) {
    const match = PART_LABEL_REGEX.exec(label);
    if (match?.[1] !== undefined) {
      parts.add(match[1].toUpperCase());
    }
  }

  for (const match of text.matchAll(PART_TEXT_REGEX)) {
    if (match[1] !== undefined) {
      parts.add(match[1].toUpperCase());
    }
  }

  return [...parts].sort().slice(0, 25);
}

function extractDelayDaysHint(labels: ReadonlyArray<string>, text: string): number | undefined {
  for (const label of labels) {
    const match = DELAY_LABEL_REGEX.exec(label);
    if (match?.[1] !== undefined) {
      const parsed = Number(match[1]);
      if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 365) {
        return parsed;
      }
    }
  }

  const textMatch = DELAY_TEXT_REGEX.exec(text);
  const candidate = textMatch?.[1] ?? textMatch?.[2];
  if (candidate !== undefined) {
    const parsed = Number(candidate);
    if (Number.isInteger(parsed) && parsed >= 0 && parsed <= 365) {
      return parsed;
    }
  }

  return undefined;
}

export function evaluateTriggerEvent(event: unknown): TriggerDecision {
  const eventRec = asRecord(event);
  const issueRec = asRecord(eventRec?.['issue']);
  const fieldsRec = asRecord(issueRec?.['fields']);
  const labels = readStringArray(fieldsRec?.['labels']);
  const lowerLabels = labels.map((l) => l.toLowerCase());

  // 1. Mandatory infinite-loop prevention
  const hasSelfLabel = ASYNC_PIPELINE_DEFAULTS.SELF_GENERATED_LABELS.some((selfLabel) =>
    lowerLabels.includes(selfLabel),
  );
  if (hasSelfLabel) {
    return {
      shouldEnqueue: false,
      reason: 'SELF_GENERATED_RECOVERY_ISSUE',
      partHints: [],
    };
  }

  // 2. Validate Jira issue key
  const rawIssueKey = readString(issueRec?.['key']);
  const parsedKey = JiraKeySchema.safeParse(rawIssueKey);
  if (!parsedKey.success) {
    return {
      shouldEnqueue: false,
      reason: 'INVALID_OR_MISSING_ISSUE_KEY',
      partHints: [],
    };
  }
  const incidentKey = parsedKey.data;

  // 3. Changelog noise filtering for issue updated events
  const eventType = readString(eventRec?.['eventType']);
  const changelogRec = asRecord(eventRec?.['changelog']);
  const changelogItems = Array.isArray(changelogRec?.['items'])
    ? (changelogRec['items'] as unknown[])
    : [];

  if (eventType === 'avi:jira:updated:issue' && changelogItems.length > 0) {
    const hasRelevantChange = changelogItems.some((item) => {
      const fieldName = readString(asRecord(item)?.['field'])?.toLowerCase();
      return fieldName !== undefined && RELEVANT_CHANGELOG_FIELDS.has(fieldName);
    });
    if (!hasRelevantChange) {
      return {
        shouldEnqueue: false,
        reason: 'IRRELEVANT_FIELD_UPDATE',
        incidentKey,
        partHints: [],
      };
    }
  }

  // 4. Disruption signal detection
  const summary = readString(fieldsRec?.['summary']) ?? '';
  const description = extractAdfOrPlainText(fieldsRec?.['description']);
  const combinedText = `${summary} ${description}`.trim();

  const partHints = extractPartHints(labels, combinedText);
  const delayDaysHint = extractDelayDaysHint(labels, combinedText);

  const hasDisruptionLabel = lowerLabels.some(
    (label) =>
      DISRUPTION_LABELS.has(label) ||
      DELAY_LABEL_REGEX.test(label) ||
      PART_LABEL_REGEX.test(label),
  );

  const issueTypeName =
    readString(asRecord(fieldsRec?.['issuetype'])?.['name'])?.toLowerCase() ?? '';
  const hasDisruptionIssueTypeAndKeyword =
    DISRUPTION_ISSUE_TYPES.has(issueTypeName) && SUMMARY_KEYWORD_REGEX.test(summary);

  if (!hasDisruptionLabel && partHints.length === 0 && !hasDisruptionIssueTypeAndKeyword) {
    return {
      shouldEnqueue: false,
      reason: 'NO_DISRUPTION_SIGNAL',
      incidentKey,
      partHints: [],
    };
  }

  return {
    shouldEnqueue: true,
    reason: hasDisruptionLabel
      ? 'DISRUPTION_LABEL_SIGNAL'
      : partHints.length > 0
        ? 'BOM_PART_SIGNAL'
        : 'INCIDENT_KEYWORD_SIGNAL',
    incidentKey,
    partHints,
    ...(delayDaysHint !== undefined ? { delayDaysHint } : {}),
  };
}

function extractCloudId(event: unknown, context: unknown): string | undefined {
  const eventRec = asRecord(event);
  const eventContextRec = asRecord(eventRec?.['context']);
  const contextRec = asRecord(context);

  return (
    readString(eventRec?.['cloudId']) ??
    readString(eventContextRec?.['cloudId']) ??
    readString(contextRec?.['cloudId'])
  );
}

function resolveTriggerEventName(event: unknown): TriggerEventName {
  const eventType = readString(asRecord(event)?.['eventType']);
  const parsed = TriggerEventNameSchema.safeParse(eventType);
  return parsed.success ? parsed.data : 'avi:jira:updated:issue';
}

export async function onIssueEvent(
  event: unknown,
  context?: unknown,
): Promise<TriggerResult> {
  const startMs = Date.now();
  const correlationId = randomUUID();
  const logger = createLogger('issue-trigger', correlationId);

  const decision = evaluateTriggerEvent(event);
  if (!decision.shouldEnqueue || decision.incidentKey === undefined) {
    recordPipelineEvent({
      stage: 'TRIGGER',
      status: 'IGNORED',
      ...(decision.incidentKey !== undefined ? { incidentKey: decision.incidentKey } : {}),
      durationMs: Math.max(0, Date.now() - startMs),
      timestamp: new Date().toISOString(),
    });
    logger.info('issue_trigger_ignored', {
      reason: decision.reason,
      ...(decision.incidentKey !== undefined ? { incidentKey: decision.incidentKey } : {}),
    });
    return {
      status: 'IGNORED',
      reason: decision.reason,
      ...(decision.incidentKey !== undefined ? { incidentKey: decision.incidentKey } : {}),
    };
  }

  const cloudId = extractCloudId(event, context);
  if (cloudId === undefined) {
    recordPipelineEvent({
      stage: 'TRIGGER',
      status: 'IGNORED',
      incidentKey: decision.incidentKey,
      durationMs: Math.max(0, Date.now() - startMs),
      timestamp: new Date().toISOString(),
    });
    logger.warn('issue_trigger_missing_cloud_id', {
      incidentKey: decision.incidentKey,
    });
    return {
      status: 'IGNORED',
      reason: 'MISSING_CLOUD_ID',
      incidentKey: decision.incidentKey,
    };
  }

  const eventRec = asRecord(event);
  const issueRec = asRecord(eventRec?.['issue']);
  const fieldsRec = asRecord(issueRec?.['fields']);
  const labels = readStringArray(fieldsRec?.['labels']);
  const summary = readString(fieldsRec?.['summary']);
  const statusName = readString(asRecord(fieldsRec?.['status'])?.['name']);
  const issueUpdatedAt = readString(fieldsRec?.['updated']);
  const eventType = resolveTriggerEventName(event);

  const idempotencyKey = computeEventIdempotencyKey({
    cloudId,
    incidentKey: decision.incidentKey,
    eventType,
    ...(summary !== undefined ? { summary } : {}),
    ...(statusName !== undefined ? { status: statusName } : {}),
    labels,
    partHints: decision.partHints,
    ...(decision.delayDaysHint !== undefined ? { delayDaysHint: decision.delayDaysHint } : {}),
    ...(issueUpdatedAt !== undefined ? { issueUpdatedAt } : {}),
  });

  const jobId = randomUUID();
  const queuePayload = BlastRadiusQueuePayloadSchema.parse({
    jobId,
    idempotencyKey,
    eventType,
    incidentKey: decision.incidentKey,
    cloudId,
    triggeredAt: new Date().toISOString(),
    partHints: decision.partHints,
    ...(decision.delayDaysHint !== undefined ? { delayDaysHint: decision.delayDaysHint } : {}),
    correlationId,
    attemptHint: 0,
  });

  const queue = new Queue<BlastRadiusQueuePayload>({ key: QUEUE_NAMES.BLAST_RADIUS });
  const pushResult = await queue.push({ body: queuePayload });
  const resolvedJobId = readString(pushResult?.jobId) ?? jobId;

  recordPipelineEvent({
    stage: 'TRIGGER',
    status: 'ENQUEUED',
    incidentKey: decision.incidentKey,
    durationMs: Math.max(0, Date.now() - startMs),
    timestamp: new Date().toISOString(),
  });

  logger.info('issue_trigger_enqueued', {
    incidentKey: decision.incidentKey,
    jobId: resolvedJobId,
    idempotencyKey,
    reason: decision.reason,
    partCount: decision.partHints.length,
  });

  return {
    status: 'ENQUEUED',
    reason: decision.reason,
    jobId: resolvedJobId,
    idempotencyKey,
    incidentKey: decision.incidentKey,
  };
}
