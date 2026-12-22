import Resolver from '@forge/resolver';
import { z } from 'zod';
import {
  type CreateRecoveryTasksResult,
  type CreateWarRoomPageResult,
  executeCreateRecoveryTasks,
  executeCreateWarRoomPage,
} from '../actions/handlers';
import {
  type BlastRadiusSnapshot,
  type BomDependency,
  CreateRecoveryTasksInputSchema,
  CreateWarRoomPageInputSchema,
  JiraKeySchema,
  type MitigationAuditLog,
  type Severity,
} from '../schemas/domain';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  mitigationAuditLogRepo,
  type PaginatedResult,
  type StoredRecord,
} from '../storage/repositories';
import { createSafeResolverHandler } from './router';
import {
  BoundedLimitSchema,
  computeSnapshotRiskTotals,
  resolveRequiredIssueKey,
} from './shared';

const GetIssueRippleContextInputSchema = z
  .object({
    issueKey: JiraKeySchema.optional(),
  })
  .strict();

const GetIssueAuditHistoryInputSchema = z
  .object({
    issueKey: JiraKeySchema.optional(),
    limit: BoundedLimitSchema,
  })
  .strict();

const RippleCreateWarRoomInputSchema = CreateWarRoomPageInputSchema.partial({
  incidentKey: true,
}).strict();

const RippleCreateRecoveryTasksInputSchema = CreateRecoveryTasksInputSchema.partial({
  incidentKey: true,
}).strict();

export type IssueRippleRole = 'INCIDENT' | 'EPIC' | 'SUPPLIER' | 'UNMAPPED';

export interface IssueRippleContextPayload {
  readonly issueKey: string;
  readonly role: IssueRippleRole;
  readonly snapshots: ReadonlyArray<StoredRecord<BlastRadiusSnapshot>>;
  readonly bomDependencies: ReadonlyArray<StoredRecord<BomDependency>>;
  readonly totalUnitsAtRisk: number;
  readonly totalRevenueAtRiskUsd: number;
  readonly highestSeverity: Severity | null;
}

export interface IssueAuditHistoryPayload extends PaginatedResult<MitigationAuditLog> {
  readonly issueKey: string;
}

export const getIssueRippleContextHandler = createSafeResolverHandler<
  z.infer<typeof GetIssueRippleContextInputSchema>,
  IssueRippleContextPayload
>({
  name: 'getIssueRippleContext',
  component: 'ripple-card-resolver',
  source: 'RIPPLE_CARD',
  schema: GetIssueRippleContextInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input, ctx) => {
    const targetKey = resolveRequiredIssueKey(input.issueKey, ctx.issueKey);
    return {
      issueKey: targetKey,
      targetAri: `jira:issue:${targetKey}`,
    };
  },
  handler: async ({ input, ctx }) => {
    const targetKey = resolveRequiredIssueKey(input.issueKey, ctx.issueKey);

    const [snapshotsPage, epicDepsPage, supplierDepsPage] = await Promise.all([
      blastRadiusSnapshotRepo.findByIncident(targetKey, { limit: 100 }),
      bomDependencyRepo.findByEpic(targetKey, { limit: 100 }),
      bomDependencyRepo.findBySupplier(targetKey, { limit: 100 }),
    ]);

    let role: IssueRippleRole = 'UNMAPPED';
    if (snapshotsPage.items.length > 0) {
      role = 'INCIDENT';
    } else if (epicDepsPage.items.length > 0) {
      role = 'EPIC';
    } else if (supplierDepsPage.items.length > 0) {
      role = 'SUPPLIER';
    }

    const bomByKey = new Map<string, StoredRecord<BomDependency>>();
    for (const dep of epicDepsPage.items) {
      bomByKey.set(dep.key, dep);
    }
    for (const dep of supplierDepsPage.items) {
      bomByKey.set(dep.key, dep);
    }

    const riskTotals = computeSnapshotRiskTotals(snapshotsPage.items);

    return {
      issueKey: targetKey,
      role,
      snapshots: snapshotsPage.items,
      bomDependencies: [...bomByKey.values()],
      totalUnitsAtRisk: riskTotals.totalUnitsAtRisk,
      totalRevenueAtRiskUsd: riskTotals.totalRevenueAtRiskUsd,
      highestSeverity: riskTotals.highestSeverity,
    };
  },
});

export const getIssueAuditHistoryHandler = createSafeResolverHandler<
  z.infer<typeof GetIssueAuditHistoryInputSchema>,
  IssueAuditHistoryPayload
>({
  name: 'getIssueAuditHistory',
  component: 'ripple-card-resolver',
  source: 'RIPPLE_CARD',
  schema: GetIssueAuditHistoryInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input, ctx) => {
    const targetKey = resolveRequiredIssueKey(input.issueKey, ctx.issueKey);
    return {
      issueKey: targetKey,
      targetAri: `jira:issue:${targetKey}`,
    };
  },
  handler: async ({ input, ctx }) => {
    const targetKey = resolveRequiredIssueKey(input.issueKey, ctx.issueKey);
    const page = await mitigationAuditLogRepo.findByTarget(`jira:issue:${targetKey}`, {
      ...(input.limit !== undefined ? { limit: input.limit } : {}),
    });

    return {
      issueKey: targetKey,
      items: page.items,
      ...(page.nextCursor !== undefined ? { nextCursor: page.nextCursor } : {}),
    };
  },
});

export const createWarRoomPageHandler = createSafeResolverHandler<
  z.infer<typeof RippleCreateWarRoomInputSchema>,
  CreateWarRoomPageResult
>({
  name: 'createWarRoomPage',
  component: 'ripple-card-resolver',
  source: 'RIPPLE_CARD',
  schema: RippleCreateWarRoomInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input, ctx) => {
    const targetKey = resolveRequiredIssueKey(input.incidentKey, ctx.issueKey);
    return {
      issueKey: targetKey,
      targetAri: `jira:issue:${targetKey}`,
    };
  },
  handler: async ({ input, ctx, actorAccountId, cloudId, correlationId }) => {
    const incidentKey = resolveRequiredIssueKey(input.incidentKey, ctx.issueKey);
    const result = await executeCreateWarRoomPage(
      {
        incidentKey,
        spaceKey: input.spaceKey,
        ...(input.title !== undefined ? { title: input.title } : {}),
      },
      {
        actorAccountId,
        cloudId,
        source: 'RIPPLE_CARD',
        correlationId,
      },
    );
    return result.data;
  },
});

export const createRecoveryTasksHandler = createSafeResolverHandler<
  z.infer<typeof RippleCreateRecoveryTasksInputSchema>,
  CreateRecoveryTasksResult
>({
  name: 'createRecoveryTasks',
  component: 'ripple-card-resolver',
  source: 'RIPPLE_CARD',
  schema: RippleCreateRecoveryTasksInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS', 'CREATE_ISSUES'],
  resolveAuthzTarget: (input, ctx) => {
    const targetKey = resolveRequiredIssueKey(input.incidentKey, ctx.issueKey);
    return {
      issueKey: targetKey,
      targetAri: `jira:issue:${targetKey}`,
    };
  },
  handler: async ({ input, ctx, actorAccountId, cloudId, correlationId }) => {
    const incidentKey = resolveRequiredIssueKey(input.incidentKey, ctx.issueKey);
    const result = await executeCreateRecoveryTasks(
      {
        incidentKey,
        ...(input.targetVendorKey !== undefined
          ? { targetVendorKey: input.targetVendorKey }
          : {}),
      },
      {
        actorAccountId,
        cloudId,
        source: 'RIPPLE_CARD',
        correlationId,
      },
    );
    return result.data;
  },
});

const resolver = new Resolver();
resolver.define('getIssueRippleContext', getIssueRippleContextHandler);
resolver.define('getIssueAuditHistory', getIssueAuditHistoryHandler);
resolver.define('createWarRoomPage', createWarRoomPageHandler);
resolver.define('createRecoveryTasks', createRecoveryTasksHandler);

export const rippleCardResolver = resolver.getDefinitions();
