import type { ErrorCode } from '../security/errors';

export const MAX_PIPELINE_RECENT_EVENTS = 50;

export type PipelineStage = 'TRIGGER' | 'CONSUMER' | 'DLQ';

export interface PipelineEventEntry {
  readonly stage: PipelineStage;
  readonly status: string;
  readonly incidentKey?: string;
  readonly durationMs?: number;
  readonly errorCode?: ErrorCode;
  readonly timestamp: string;
}

export interface PipelineMetricsSnapshot {
  readonly triggersReceived: number;
  readonly triggersEnqueued: number;
  readonly triggersIgnored: number;
  readonly jobsProcessed: number;
  readonly jobsDuplicateSkipped: number;
  readonly jobsRetried: number;
  readonly jobsDeadLettered: number;
  readonly dlqManualRetries: number;
  readonly dlqDismissals: number;
  readonly lastProcessedAt: string | null;
  readonly lastDeadLetterAt: string | null;
  readonly recentEvents: ReadonlyArray<PipelineEventEntry>;
}

interface PipelineMetricsState {
  triggersReceived: number;
  triggersEnqueued: number;
  triggersIgnored: number;
  jobsProcessed: number;
  jobsDuplicateSkipped: number;
  jobsRetried: number;
  jobsDeadLettered: number;
  dlqManualRetries: number;
  dlqDismissals: number;
  lastProcessedAt: string | null;
  lastDeadLetterAt: string | null;
  recentEvents: PipelineEventEntry[];
}

const state: PipelineMetricsState = {
  triggersReceived: 0,
  triggersEnqueued: 0,
  triggersIgnored: 0,
  jobsProcessed: 0,
  jobsDuplicateSkipped: 0,
  jobsRetried: 0,
  jobsDeadLettered: 0,
  dlqManualRetries: 0,
  dlqDismissals: 0,
  lastProcessedAt: null,
  lastDeadLetterAt: null,
  recentEvents: [],
};

function normalizeDurationMs(durationMs: number | undefined): number | undefined {
  if (durationMs === undefined || !Number.isFinite(durationMs) || durationMs < 0) {
    return undefined;
  }
  return Math.round(durationMs * 100) / 100;
}

export function recordPipelineEvent(entry: PipelineEventEntry): void {
  const normalizedDuration = normalizeDurationMs(entry.durationMs);
  const normalizedEntry: PipelineEventEntry = {
    stage: entry.stage,
    status: entry.status,
    ...(entry.incidentKey !== undefined ? { incidentKey: entry.incidentKey } : {}),
    ...(normalizedDuration !== undefined ? { durationMs: normalizedDuration } : {}),
    ...(entry.errorCode !== undefined ? { errorCode: entry.errorCode } : {}),
    timestamp: entry.timestamp,
  };

  state.recentEvents.push(normalizedEntry);
  if (state.recentEvents.length > MAX_PIPELINE_RECENT_EVENTS) {
    state.recentEvents.shift();
  }

  if (entry.stage === 'TRIGGER') {
    state.triggersReceived += 1;
    if (entry.status === 'ENQUEUED') {
      state.triggersEnqueued += 1;
    } else if (entry.status === 'IGNORED') {
      state.triggersIgnored += 1;
    }
    return;
  }

  if (entry.stage === 'CONSUMER') {
    if (entry.status === 'PROCESSED') {
      state.jobsProcessed += 1;
      state.lastProcessedAt = entry.timestamp;
    } else if (entry.status === 'DUPLICATE_SKIPPED') {
      state.jobsDuplicateSkipped += 1;
    } else if (entry.status === 'RETRIED') {
      state.jobsRetried += 1;
    } else if (entry.status === 'DEAD_LETTERED') {
      state.jobsDeadLettered += 1;
      state.lastDeadLetterAt = entry.timestamp;
    }
    return;
  }

  if (entry.stage === 'DLQ') {
    if (entry.status === 'RETRIED') {
      state.dlqManualRetries += 1;
    } else if (entry.status === 'DISMISSED') {
      state.dlqDismissals += 1;
    }
  }
}

export function getPipelineMetricsSnapshot(): PipelineMetricsSnapshot {
  return {
    triggersReceived: state.triggersReceived,
    triggersEnqueued: state.triggersEnqueued,
    triggersIgnored: state.triggersIgnored,
    jobsProcessed: state.jobsProcessed,
    jobsDuplicateSkipped: state.jobsDuplicateSkipped,
    jobsRetried: state.jobsRetried,
    jobsDeadLettered: state.jobsDeadLettered,
    dlqManualRetries: state.dlqManualRetries,
    dlqDismissals: state.dlqDismissals,
    lastProcessedAt: state.lastProcessedAt,
    lastDeadLetterAt: state.lastDeadLetterAt,
    recentEvents: state.recentEvents.map((entry) => ({ ...entry })),
  };
}

export function resetPipelineMetrics(): void {
  state.triggersReceived = 0;
  state.triggersEnqueued = 0;
  state.triggersIgnored = 0;
  state.jobsProcessed = 0;
  state.jobsDuplicateSkipped = 0;
  state.jobsRetried = 0;
  state.jobsDeadLettered = 0;
  state.dlqManualRetries = 0;
  state.dlqDismissals = 0;
  state.lastProcessedAt = null;
  state.lastDeadLetterAt = null;
  state.recentEvents = [];
}
