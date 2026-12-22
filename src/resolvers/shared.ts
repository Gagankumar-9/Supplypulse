import { z } from 'zod';
import { SEVERITY_THRESHOLDS } from '../config/constants';
import { JiraKeySchema, type BlastRadiusSnapshot, type JiraKey, type Severity } from '../schemas/domain';
import { ValidationError } from '../security/errors';
import type { PaginatedResult, PaginationOptions, StoredRecord } from '../storage/repositories';
import type { AuthzTarget, ResolverContextInfo } from './router';

export const BoundedLimitSchema = z.number().int().min(1).max(100).optional();
export const CursorSchema = z.string().trim().min(1).max(512).optional();
export const NonEmptyFilterSchema = z.string().trim().min(1).max(256);

export function toPaginationOptions(input: {
  readonly limit?: number | undefined;
  readonly cursor?: string | undefined;
}): PaginationOptions {
  return {
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
    ...(input.cursor !== undefined ? { cursor: input.cursor } : {}),
  };
}

export function buildIssueOrContextAuthzTarget(
  explicitIssueKey: JiraKey | undefined,
  ctx: ResolverContextInfo,
): AuthzTarget {
  if (explicitIssueKey !== undefined) {
    return {
      issueKey: explicitIssueKey,
      targetAri: `jira:issue:${explicitIssueKey}`,
    };
  }
  const targetAri = ctx.issueKey
    ? `jira:issue:${ctx.issueKey}`
    : ctx.projectKey
      ? `jira:project:${ctx.projectKey}`
      : 'jira:site:tenant';

  return {
    ...(ctx.projectKey !== undefined ? { projectKey: ctx.projectKey } : {}),
    ...(ctx.issueKey !== undefined ? { issueKey: ctx.issueKey } : {}),
    targetAri,
  };
}

const STRICT_JIRA_ISSUE_KEY_REGEX = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;
const STRICT_JIRA_PROJECT_KEY_REGEX = /^[A-Z][A-Z0-9_]{1,10}$/;

/**
 * Strictly extracts a Jira issueKey or projectKey from `targetAri` for per-target RBAC binding.
 * Rejects malformed `jira:issue:...` / `jira:project:...` strings with `ValidationError`.
 */
export function parseTargetAriAuthzBinding(
  targetAri: string | undefined,
  fallback: {
    readonly projectKey?: string;
    readonly issueKey?: string;
    readonly cloudId?: string;
  },
): AuthzTarget {
  const trimmed = targetAri?.trim();
  const lower = trimmed?.toLowerCase();

  if (trimmed !== undefined && lower?.startsWith('jira:issue:')) {
    const issueKey = trimmed.slice('jira:issue:'.length);
    if (!STRICT_JIRA_ISSUE_KEY_REGEX.test(issueKey) || !JiraKeySchema.safeParse(issueKey).success) {
      throw new ValidationError('Invalid jira:issue targetAri parameter.');
    }
    return {
      issueKey,
      targetAri: `jira:issue:${issueKey}`,
    };
  }

  if (trimmed !== undefined && lower?.startsWith('jira:project:')) {
    const projectKey = trimmed.slice('jira:project:'.length);
    if (!STRICT_JIRA_PROJECT_KEY_REGEX.test(projectKey)) {
      throw new ValidationError('Invalid jira:project targetAri parameter.');
    }
    return {
      projectKey,
      targetAri: `jira:project:${projectKey}`,
    };
  }

  const fallbackTargetAri = fallback.issueKey
    ? `jira:issue:${fallback.issueKey}`
    : fallback.projectKey
      ? `jira:project:${fallback.projectKey}`
      : `jira:site:${fallback.cloudId ?? 'tenant'}`;

  return {
    ...(fallback.projectKey !== undefined ? { projectKey: fallback.projectKey } : {}),
    ...(fallback.issueKey !== undefined ? { issueKey: fallback.issueKey } : {}),
    targetAri: trimmed && trimmed.length > 0 ? trimmed : fallbackTargetAri,
  };
}

export function resolveRequiredIssueKey(
  inputIssueKey: JiraKey | undefined,
  contextIssueKey: string | undefined,
): JiraKey {
  const candidate = inputIssueKey ?? contextIssueKey;
  if (candidate === undefined || candidate.trim().length === 0) {
    throw new ValidationError(
      'A valid Jira issueKey is required in the payload or active issue context.',
    );
  }
  const parsed = JiraKeySchema.safeParse(candidate.trim());
  if (!parsed.success) {
    throw new ValidationError('Invalid Jira issueKey in issue context.', { cause: parsed.error });
  }
  return parsed.data;
}

export function computeSnapshotRiskTotals(
  snapshots: ReadonlyArray<StoredRecord<BlastRadiusSnapshot>>,
): {
  readonly totalUnitsAtRisk: number;
  readonly totalRevenueAtRiskUsd: number;
  readonly highestSeverity: Severity | null;
} {
  let totalUnitsAtRisk = 0;
  let totalRevenueAtRiskUsd = 0;
  let highestSeverity: Severity | null = null;
  let highestRank = -1;

  for (const snapshot of snapshots) {
    totalUnitsAtRisk += snapshot.value.unitsAtRisk;
    totalRevenueAtRiskUsd += snapshot.value.revenueAtRiskUsd;
    const rank = SEVERITY_THRESHOLDS[snapshot.value.severity].priorityRank;
    if (rank > highestRank) {
      highestRank = rank;
      highestSeverity = snapshot.value.severity;
    }
  }

  return {
    totalUnitsAtRisk,
    totalRevenueAtRiskUsd,
    highestSeverity,
  };
}

export async function countPaginatedRecords<T>(
  fetchPage: (limit: number, cursor?: string) => Promise<PaginatedResult<T>>,
  maxPages: number = 10,
): Promise<number> {
  let count = 0;
  let cursor: string | undefined;

  for (let pageIndex = 0; pageIndex < maxPages; pageIndex += 1) {
    const page = await fetchPage(100, cursor);
    count += page.items.length;
    if (page.nextCursor === undefined) {
      break;
    }
    cursor = page.nextCursor;
  }

  return count;
}
