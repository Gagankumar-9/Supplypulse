import type { ErrorCode } from '../security/errors';

export const MAX_TELEMETRY_BUFFER_SIZE = 100;
export const MAX_RECENT_ERRORS = 10;

export interface ResolverMetricEntry {
  readonly handler: string;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly errorCode?: ErrorCode;
  readonly timestamp: string;
}

export interface TelemetrySnapshot {
  readonly totalCalls: number;
  readonly successCount: number;
  readonly errorCount: number;
  readonly avgDurationMs: number;
  readonly p95DurationMs: number;
  readonly lastErrorCode: ErrorCode | null;
  readonly recentErrors: ReadonlyArray<ResolverMetricEntry>;
  readonly startedAt: string;
}

interface TelemetryState {
  entries: ResolverMetricEntry[];
  totalCalls: number;
  successCount: number;
  errorCount: number;
  lastErrorCode: ErrorCode | null;
  startedAt: string;
}

const state: TelemetryState = {
  entries: [],
  totalCalls: 0,
  successCount: 0,
  errorCount: 0,
  lastErrorCode: null,
  startedAt: new Date().toISOString(),
};

function sanitizeDurationMs(durationMs: number): number {
  if (!Number.isFinite(durationMs) || durationMs < 0) {
    return 0;
  }
  return Math.round(durationMs * 100) / 100;
}

function computeP95DurationMs(entries: ReadonlyArray<ResolverMetricEntry>): number {
  if (entries.length === 0) {
    return 0;
  }
  const sorted = entries.map((entry) => entry.durationMs).sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.95 * sorted.length) - 1));
  return sorted[index] ?? 0;
}

function computeAverageDurationMs(entries: ReadonlyArray<ResolverMetricEntry>): number {
  if (entries.length === 0) {
    return 0;
  }
  const total = entries.reduce((sum, entry) => sum + entry.durationMs, 0);
  return Math.round((total / entries.length) * 100) / 100;
}

export function recordResolverMetric(entry: ResolverMetricEntry): void {
  const normalizedEntry: ResolverMetricEntry = {
    handler: entry.handler,
    ok: entry.ok,
    durationMs: sanitizeDurationMs(entry.durationMs),
    ...(entry.errorCode !== undefined ? { errorCode: entry.errorCode } : {}),
    timestamp: entry.timestamp,
  };

  state.entries.push(normalizedEntry);
  if (state.entries.length > MAX_TELEMETRY_BUFFER_SIZE) {
    state.entries.shift();
  }

  state.totalCalls += 1;
  if (normalizedEntry.ok) {
    state.successCount += 1;
  } else {
    state.errorCount += 1;
    if (normalizedEntry.errorCode !== undefined) {
      state.lastErrorCode = normalizedEntry.errorCode;
    }
  }
}

export function getTelemetrySnapshot(): TelemetrySnapshot {
  const recentErrors = state.entries
    .filter((entry) => !entry.ok)
    .slice(-MAX_RECENT_ERRORS)
    .reverse();

  return {
    totalCalls: state.totalCalls,
    successCount: state.successCount,
    errorCount: state.errorCount,
    avgDurationMs: computeAverageDurationMs(state.entries),
    p95DurationMs: computeP95DurationMs(state.entries),
    lastErrorCode: state.lastErrorCode,
    recentErrors,
    startedAt: state.startedAt,
  };
}

export function resetTelemetry(): void {
  state.entries = [];
  state.totalCalls = 0;
  state.successCount = 0;
  state.errorCount = 0;
  state.lastErrorCode = null;
  state.startedAt = new Date().toISOString();
}
