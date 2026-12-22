import type { RequestInit, Route } from '@forge/api';
import {
  type AtlassianApiResponse,
  parseRetryAfterHeaderMs,
  requestConfluenceAsUser,
  requestGraphAsUser,
  requestJiraAsApp,
  requestJiraAsUser,
} from '../storage/atlassianClient';
import { normalizeError } from './errors';
import { createLogger } from './logger';

export const DEFAULT_MAX_ATTEMPTS = 3;
export const DEFAULT_BASE_DELAY_MS = 300;
export const DEFAULT_MAX_DELAY_MS = 3_000;
export const DEFAULT_MAX_TOTAL_WAIT_MS = 7_000;

export interface RetryOptions {
  readonly maxAttempts?: number;
  readonly baseDelayMs?: number;
  readonly maxDelayMs?: number;
  readonly maxTotalWaitMs?: number;
  readonly correlationId?: string;
  readonly operationName?: string;
  readonly sleepFn?: (ms: number) => Promise<void>;
}

export function parseRetryAfterMs(headerValue: string | null | undefined): number | undefined {
  return parseRetryAfterHeaderMs(headerValue);
}

function defaultSleep(ms: number): Promise<void> {
  return new Promise((resolve) => {
    setTimeout(resolve, ms);
  });
}

function computeFullJitterBackoffMs(
  attempt: number,
  baseDelayMs: number,
  maxDelayMs: number,
): number {
  const exponentialCap = Math.min(maxDelayMs, baseDelayMs * 2 ** (attempt - 1));
  return Math.floor(Math.random() * (exponentialCap + 1));
}

export async function withRetry<T>(
  operation: () => Promise<T>,
  options?: RetryOptions,
): Promise<T> {
  const maxAttempts = Math.max(1, options?.maxAttempts ?? DEFAULT_MAX_ATTEMPTS);
  const baseDelayMs = Math.max(0, options?.baseDelayMs ?? DEFAULT_BASE_DELAY_MS);
  const maxDelayMs = Math.max(baseDelayMs, options?.maxDelayMs ?? DEFAULT_MAX_DELAY_MS);
  const maxTotalWaitMs = Math.max(0, options?.maxTotalWaitMs ?? DEFAULT_MAX_TOTAL_WAIT_MS);
  const sleep = options?.sleepFn ?? defaultSleep;
  const logger = createLogger('resilient-client', options?.correlationId);
  const operationName = options?.operationName ?? 'atlassian_operation';

  let totalWaitedMs = 0;

  for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
    try {
      return await operation();
    } catch (err) {
      const normalized = normalizeError(err, options?.correlationId);
      const isLastAttempt = attempt >= maxAttempts;

      if (!normalized.retryable || isLastAttempt) {
        throw normalized;
      }

      const remainingBudgetMs = maxTotalWaitMs - totalWaitedMs;
      if (remainingBudgetMs <= 0) {
        throw normalized;
      }

      if (normalized.retryAfterMs !== undefined && normalized.retryAfterMs > remainingBudgetMs) {
        throw normalized;
      }

      const desiredDelayMs =
        normalized.retryAfterMs !== undefined
          ? Math.max(0, normalized.retryAfterMs)
          : computeFullJitterBackoffMs(attempt, baseDelayMs, maxDelayMs);

      const delayMs = Math.min(desiredDelayMs, remainingBudgetMs);
      totalWaitedMs += delayMs;

      logger.warn('retrying_transient_failure', {
        operationName,
        attempt,
        maxAttempts,
        delayMs,
        totalWaitedMs,
        errorCode: normalized.code,
        httpStatus: normalized.httpStatus,
        ...(normalized.retryAfterMs !== undefined ? { retryAfterMs: normalized.retryAfterMs } : {}),
      });

      if (delayMs > 0) {
        await sleep(delayMs);
      }
    }
  }

  throw normalizeError(new Error(`Retry loop exhausted for ${operationName}`), options?.correlationId);
}

export function resilientJiraAsUser<T>(
  path: Route,
  init?: RequestInit,
  retryOpts?: RetryOptions,
): Promise<AtlassianApiResponse<T>> {
  return withRetry(() => requestJiraAsUser<T>(path, init), {
    operationName: `jira:${path.value}`,
    ...retryOpts,
  });
}

export function resilientConfluenceAsUser<T>(
  path: Route,
  init?: RequestInit,
  retryOpts?: RetryOptions,
): Promise<AtlassianApiResponse<T>> {
  return withRetry(() => requestConfluenceAsUser<T>(path, init), {
    operationName: `confluence:${path.value}`,
    ...retryOpts,
  });
}

export function resilientGraphAsUser<T>(
  query: string,
  variables?: Record<string, unknown>,
  retryOpts?: RetryOptions,
): Promise<AtlassianApiResponse<T>> {
  return withRetry(() => requestGraphAsUser<T>(query, variables), {
    operationName: 'graphql:/graphql',
    ...retryOpts,
  });
}

/**
 * Resilient Jira REST API wrapper under the app service account (`api.asApp()`).
 *
 * @security WARNING: ONLY invoke this helper from background Forge Triggers or Async Queue
 * consumers where no interactive user context exists. NEVER call this from UI resolvers,
 * Rovo Agent actions, or Rovo MCP tools—doing so bypasses per-user Jira ACLs.
 */
export function resilientJiraAsApp<T>(
  path: Route,
  init?: RequestInit,
  retryOpts?: RetryOptions,
): Promise<AtlassianApiResponse<T>> {
  return withRetry(() => requestJiraAsApp<T>(path, init), {
    operationName: `jira-as-app:${path.value}`,
    ...retryOpts,
  });
}
