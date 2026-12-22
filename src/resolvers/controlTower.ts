import Resolver from '@forge/resolver';
import { z } from 'zod';
import {
  type CreateRecoveryTasksResult,
  CreateRecoveryTasksActionSchema,
  type CreateWarRoomPageResult,
  CreateWarRoomPageActionSchema,
  executeCreateRecoveryTasks,
  executeCreateWarRoomPage,
} from '../actions/handlers';
import {
  type DemoResetResult,
  type DemoSeedManifest,
  type DemoSeedStatusResult,
  getDemoSeedStatus,
  resetDemoScenario,
  seedDemoScenario,
} from '../seeder/demoSeeder';
import {
  MCP_SERVER_METADATA,
  MCP_TOOL_CONTRACTS,
  type McpToolContract,
  buildMcpClientConfigSnippet,
} from '../actions/mcpMetadata';
import {
  assessAndPersistBlastRadius,
  type AssessBlastRadiusResult,
} from '../engine/blastRadiusService';
import {
  findQualifiedAlternateVendors,
  runWhatIfSimulation,
} from '../engine/whatIfService';
import type {
  AlternateVendorOption,
  WhatIfExecutiveReport,
} from '../engine/whatIfTypes';
import {
  type DlqBatchRetryResult,
  type DlqDismissResult,
  type DlqRetryResult,
  dismissDlqJob,
  retryDlqJob,
  retryDlqJobsBatch,
} from '../events/dlqManager';
import {
  buildSystemHealthReport,
  type SystemHealthReport,
} from '../events/systemHealth';
import {
  resolveIncidentGraph,
} from '../graph/graphService';
import type { DependencyGraphResult } from '../graph/types';
import {
  AuditSourceSchema,
  type BlastRadiusSnapshot,
  type BomDependency,
  type DlqJob,
  JiraKeySchema,
  type MitigationAuditLog,
  SeveritySchema,
} from '../schemas/domain';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  dlqJobRepo,
  mitigationAuditLogRepo,
  type PaginatedResult,
  type StoredRecord,
} from '../storage/repositories';
import { createSafeResolverHandler } from './router';
import {
  BoundedLimitSchema,
  buildIssueOrContextAuthzTarget,
  computeSnapshotRiskTotals,
  CursorSchema,
  NonEmptyFilterSchema,
  parseTargetAriAuthzBinding,
  toPaginationOptions,
} from './shared';

const HealthTelemetryInputSchema = z.object({}).strict();

const ListSnapshotsInputSchema = z
  .object({
    severity: SeveritySchema.optional(),
    limit: BoundedLimitSchema,
    cursor: CursorSchema,
  })
  .strict();

const ListBomDependenciesInputSchema = z
  .object({
    partNumber: NonEmptyFilterSchema.optional(),
    supplierKey: NonEmptyFilterSchema.optional(),
    epicKey: JiraKeySchema.optional(),
    limit: BoundedLimitSchema,
    cursor: CursorSchema,
  })
  .strict();

const ListAuditLogsInputSchema = z
  .object({
    source: AuditSourceSchema.optional(),
    targetAri: NonEmptyFilterSchema.optional(),
    limit: BoundedLimitSchema,
    cursor: CursorSchema,
  })
  .strict();

const ListDlqJobsInputSchema = z
  .object({
    incidentKey: JiraKeySchema.optional(),
    errorCode: NonEmptyFilterSchema.optional(),
    limit: BoundedLimitSchema,
    cursor: CursorSchema,
  })
  .strict();

const GetIncidentDetailInputSchema = z
  .object({
    incidentKey: JiraKeySchema,
  })
  .strict();

const GetIncidentGraphInputSchema = z
  .object({
    incidentKey: JiraKeySchema,
    bypassCache: z.boolean().optional(),
  })
  .strict();

const ComputeBlastRadiusInputSchema = z
  .object({
    incidentKey: JiraKeySchema,
    delayDaysOverride: z.number().int().min(0).max(365).optional(),
    bypassCache: z.boolean().optional(),
    persist: z.boolean().optional(),
  })
  .strict();

const ListAlternateVendorsInputSchema = z
  .object({
    partNumber: NonEmptyFilterSchema,
    maxLeadTimeDays: z.number().int().min(1).max(365).optional(),
    includeRestricted: z.boolean().optional(),
  })
  .strict();

const SimulateWhatIfInputSchema = z
  .object({
    incidentKey: JiraKeySchema,
    delayDaysOverride: z.number().int().min(0).max(365).optional(),
    partNumber: NonEmptyFilterSchema.optional(),
    targetVendorKey: NonEmptyFilterSchema.optional(),
    useExpeditedFreight: z.boolean().optional(),
    customExpediteCostUsd: z.number().int().min(0).max(10_000_000).optional(),
    unitPremiumOverrideUsd: z.number().int().min(0).max(100_000).optional(),
    bypassCache: z.boolean().optional(),
  })
  .strict();

const RetryDlqJobInputSchema = z
  .object({
    jobId: NonEmptyFilterSchema,
  })
  .strict();

const RetryDlqBatchInputSchema = z
  .object({
    incidentKey: JiraKeySchema.optional(),
    errorCode: NonEmptyFilterSchema.optional(),
    maxBatch: z.number().int().min(1).max(10).optional(),
  })
  .strict();

const DismissDlqJobInputSchema = z
  .object({
    jobId: NonEmptyFilterSchema,
    reason: z.string().trim().min(3).max(200),
  })
  .strict();

export type ControlTowerHealthPayload = SystemHealthReport;

export interface IncidentDetailPayload {
  readonly incidentKey: string;
  readonly snapshots: ReadonlyArray<StoredRecord<BlastRadiusSnapshot>>;
  readonly bomDependencies: ReadonlyArray<StoredRecord<BomDependency>>;
  readonly auditLogs: ReadonlyArray<StoredRecord<MitigationAuditLog>>;
  readonly dlqJobs: ReadonlyArray<StoredRecord<DlqJob>>;
  readonly summary: {
    readonly snapshotCount: number;
    readonly bomDependencyCount: number;
    readonly totalUnitsAtRisk: number;
    readonly totalRevenueAtRiskUsd: number;
    readonly highestSeverity: BlastRadiusSnapshot['severity'] | null;
    readonly openDlqCount: number;
  };
}

export const getHealthTelemetryHandler = createSafeResolverHandler<
  z.infer<typeof HealthTelemetryInputSchema>,
  ControlTowerHealthPayload
>({
  name: 'getHealthTelemetry',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: HealthTelemetryInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  handler: async () => {
    return buildSystemHealthReport();
  },
});

export const listSnapshotsHandler = createSafeResolverHandler<
  z.infer<typeof ListSnapshotsInputSchema>,
  PaginatedResult<BlastRadiusSnapshot>
>({
  name: 'listSnapshots',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: ListSnapshotsInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  handler: async ({ input }) => {
    const pagination = toPaginationOptions(input);
    if (input.severity !== undefined) {
      return blastRadiusSnapshotRepo.findBySeverity(input.severity, pagination);
    }
    return blastRadiusSnapshotRepo.listAll(input.limit, input.cursor);
  },
});

export const listBomDependenciesHandler = createSafeResolverHandler<
  z.infer<typeof ListBomDependenciesInputSchema>,
  PaginatedResult<BomDependency>
>({
  name: 'listBomDependencies',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: ListBomDependenciesInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input, ctx) => buildIssueOrContextAuthzTarget(input.epicKey, ctx),
  handler: async ({ input }) => {
    const pagination = toPaginationOptions(input);
    if (input.partNumber !== undefined) {
      return bomDependencyRepo.findByPart(input.partNumber, pagination);
    }
    if (input.supplierKey !== undefined) {
      return bomDependencyRepo.findBySupplier(input.supplierKey, pagination);
    }
    if (input.epicKey !== undefined) {
      return bomDependencyRepo.findByEpic(input.epicKey, pagination);
    }
    return bomDependencyRepo.listAll(input.limit, input.cursor);
  },
});

export const listAuditLogsHandler = createSafeResolverHandler<
  z.infer<typeof ListAuditLogsInputSchema>,
  PaginatedResult<MitigationAuditLog>
>({
  name: 'listAuditLogs',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: ListAuditLogsInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input, ctx) => parseTargetAriAuthzBinding(input.targetAri, ctx),
  handler: async ({ input }) => {
    const pagination = toPaginationOptions(input);
    if (input.source !== undefined) {
      return mitigationAuditLogRepo.findBySource(input.source, pagination);
    }
    if (input.targetAri !== undefined) {
      return mitigationAuditLogRepo.findByTarget(input.targetAri, pagination);
    }
    return mitigationAuditLogRepo.listRecent(input.limit, input.cursor);
  },
});

export const listDlqJobsHandler = createSafeResolverHandler<
  z.infer<typeof ListDlqJobsInputSchema>,
  PaginatedResult<DlqJob>
>({
  name: 'listDlqJobs',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: ListDlqJobsInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input, ctx) => buildIssueOrContextAuthzTarget(input.incidentKey, ctx),
  handler: async ({ input }) => {
    const pagination = toPaginationOptions(input);
    if (input.incidentKey !== undefined) {
      return dlqJobRepo.findByIncident(input.incidentKey, pagination);
    }
    if (input.errorCode !== undefined) {
      return dlqJobRepo.findByError(input.errorCode, pagination);
    }
    return dlqJobRepo.listAll(input.limit, input.cursor);
  },
});

export const getIncidentDetailHandler = createSafeResolverHandler<
  z.infer<typeof GetIncidentDetailInputSchema>,
  IncidentDetailPayload
>({
  name: 'getIncidentDetail',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: GetIncidentDetailInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input) => ({
    issueKey: input.incidentKey,
    targetAri: `jira:issue:${input.incidentKey}`,
  }),
  handler: async ({ input }) => {
    const [snapshotsPage, auditPage, dlqPage] = await Promise.all([
      blastRadiusSnapshotRepo.findByIncident(input.incidentKey, { limit: 100 }),
      mitigationAuditLogRepo.findByTarget(`jira:issue:${input.incidentKey}`, { limit: 50 }),
      dlqJobRepo.findByIncident(input.incidentKey, { limit: 50 }),
    ]);

    const uniqueParts = [...new Set(snapshotsPage.items.map((item) => item.value.partNumber))];
    const partResults = await Promise.all(
      uniqueParts.map((partNumber) => bomDependencyRepo.findByPart(partNumber, { limit: 100 })),
    );

    const bomByKey = new Map<string, StoredRecord<BomDependency>>();
    for (const page of partResults) {
      for (const dep of page.items) {
        bomByKey.set(dep.key, dep);
      }
    }
    const bomDependencies = [...bomByKey.values()];

    const riskTotals = computeSnapshotRiskTotals(snapshotsPage.items);

    return {
      incidentKey: input.incidentKey,
      snapshots: snapshotsPage.items,
      bomDependencies,
      auditLogs: auditPage.items,
      dlqJobs: dlqPage.items,
      summary: {
        snapshotCount: snapshotsPage.items.length,
        bomDependencyCount: bomDependencies.length,
        totalUnitsAtRisk: riskTotals.totalUnitsAtRisk,
        totalRevenueAtRiskUsd: riskTotals.totalRevenueAtRiskUsd,
        highestSeverity: riskTotals.highestSeverity,
        openDlqCount: dlqPage.items.length,
      },
    };
  },
});

export const getIncidentGraphHandler = createSafeResolverHandler<
  z.infer<typeof GetIncidentGraphInputSchema>,
  DependencyGraphResult
>({
  name: 'getIncidentGraph',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: GetIncidentGraphInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input) => ({
    issueKey: input.incidentKey,
    targetAri: `jira:issue:${input.incidentKey}`,
  }),
  handler: async ({ input, actorAccountId, cloudId, correlationId }) => {
    return resolveIncidentGraph({
      incidentKey: input.incidentKey,
      cloudId,
      actorAccountId,
      authMode: 'asUser',
      ...(input.bypassCache !== undefined ? { bypassCache: input.bypassCache } : {}),
      correlationId,
    });
  },
});

export const computeBlastRadiusHandler = createSafeResolverHandler<
  z.infer<typeof ComputeBlastRadiusInputSchema>,
  AssessBlastRadiusResult
>({
  name: 'computeBlastRadius',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: ComputeBlastRadiusInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input) => ({
    issueKey: input.incidentKey,
    targetAri: `jira:issue:${input.incidentKey}`,
  }),
  handler: async ({ input, actorAccountId, cloudId, correlationId }) => {
    return assessAndPersistBlastRadius({
      incidentKey: input.incidentKey,
      cloudId,
      actorAccountId,
      authMode: 'asUser',
      ...(input.delayDaysOverride !== undefined
        ? { delayDaysOverride: input.delayDaysOverride }
        : {}),
      ...(input.bypassCache !== undefined ? { bypassCache: input.bypassCache } : {}),
      ...(input.persist !== undefined ? { persistSnapshots: input.persist } : {}),
      source: 'CONTROL_TOWER',
      correlationId,
    });
  },
});

export const listAlternateVendorsHandler = createSafeResolverHandler<
  z.infer<typeof ListAlternateVendorsInputSchema>,
  AlternateVendorOption[]
>({
  name: 'listAlternateVendors',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: ListAlternateVendorsInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  handler: async ({ input, correlationId }) => {
    return findQualifiedAlternateVendors({
      partNumber: input.partNumber,
      ...(input.maxLeadTimeDays !== undefined
        ? { maxLeadTimeDays: input.maxLeadTimeDays }
        : {}),
      ...(input.includeRestricted !== undefined
        ? { includeRestricted: input.includeRestricted }
        : {}),
      authMode: 'asUser',
      correlationId,
    });
  },
});

export const simulateWhatIfHandler = createSafeResolverHandler<
  z.infer<typeof SimulateWhatIfInputSchema>,
  WhatIfExecutiveReport
>({
  name: 'simulateWhatIf',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: SimulateWhatIfInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input) => ({
    issueKey: input.incidentKey,
    targetAri: `jira:issue:${input.incidentKey}`,
  }),
  handler: async ({ input, actorAccountId, cloudId, correlationId }) => {
    return runWhatIfSimulation({
      incidentKey: input.incidentKey,
      cloudId,
      actorAccountId,
      scenario: {
        ...(input.delayDaysOverride !== undefined
          ? { delayDaysOverride: input.delayDaysOverride }
          : {}),
        ...(input.partNumber !== undefined ? { partNumber: input.partNumber } : {}),
        ...(input.targetVendorKey !== undefined
          ? { targetVendorKey: input.targetVendorKey }
          : {}),
        ...(input.useExpeditedFreight !== undefined
          ? { useExpeditedFreight: input.useExpeditedFreight }
          : {}),
        ...(input.customExpediteCostUsd !== undefined
          ? { customExpediteCostUsd: input.customExpediteCostUsd }
          : {}),
        ...(input.unitPremiumOverrideUsd !== undefined
          ? { unitPremiumOverrideUsd: input.unitPremiumOverrideUsd }
          : {}),
      },
      ...(input.bypassCache !== undefined ? { bypassCache: input.bypassCache } : {}),
      correlationId,
    });
  },
});

export const retryDlqJobHandler = createSafeResolverHandler<
  z.infer<typeof RetryDlqJobInputSchema>,
  DlqRetryResult
>({
  name: 'retryDlqJob',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: RetryDlqJobInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
  handler: async ({ input, actorAccountId, cloudId, correlationId }) => {
    return retryDlqJob({
      jobId: input.jobId,
      cloudId,
      actorAccountId,
      source: 'CONTROL_TOWER',
      correlationId,
    });
  },
});

export const retryDlqBatchHandler = createSafeResolverHandler<
  z.infer<typeof RetryDlqBatchInputSchema>,
  DlqBatchRetryResult
>({
  name: 'retryDlqBatch',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: RetryDlqBatchInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
  resolveAuthzTarget: (input, ctx) => buildIssueOrContextAuthzTarget(input.incidentKey, ctx),
  handler: async ({ input, actorAccountId, cloudId, correlationId }) => {
    return retryDlqJobsBatch({
      ...(input.incidentKey !== undefined ? { incidentKey: input.incidentKey } : {}),
      ...(input.errorCode !== undefined ? { errorCode: input.errorCode } : {}),
      ...(input.maxBatch !== undefined ? { maxBatch: input.maxBatch } : {}),
      cloudId,
      actorAccountId,
      source: 'CONTROL_TOWER',
      correlationId,
    });
  },
});

export const dismissDlqJobHandler = createSafeResolverHandler<
  z.infer<typeof DismissDlqJobInputSchema>,
  DlqDismissResult
>({
  name: 'dismissDlqJob',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: DismissDlqJobInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
  handler: async ({ input, actorAccountId, correlationId }) => {
    return dismissDlqJob({
      jobId: input.jobId,
      reason: input.reason,
      actorAccountId,
      source: 'CONTROL_TOWER',
      correlationId,
    });
  },
});

export const createWarRoomPageHandler = createSafeResolverHandler<
  z.infer<typeof CreateWarRoomPageActionSchema>,
  CreateWarRoomPageResult
>({
  name: 'createWarRoomPage',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: CreateWarRoomPageActionSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  resolveAuthzTarget: (input) => ({
    issueKey: input.incidentKey,
    targetAri: `jira:issue:${input.incidentKey}`,
  }),
  handler: async ({ input, actorAccountId, cloudId, correlationId }) => {
    const result = await executeCreateWarRoomPage(input, {
      actorAccountId,
      cloudId,
      source: 'CONTROL_TOWER',
      correlationId,
    });
    return result.data;
  },
});

export const createRecoveryTasksHandler = createSafeResolverHandler<
  z.infer<typeof CreateRecoveryTasksActionSchema>,
  CreateRecoveryTasksResult
>({
  name: 'createRecoveryTasks',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: CreateRecoveryTasksActionSchema,
  requiredPermissions: ['BROWSE_PROJECTS', 'CREATE_ISSUES'],
  resolveAuthzTarget: (input) => ({
    issueKey: input.incidentKey,
    targetAri: `jira:issue:${input.incidentKey}`,
  }),
  handler: async ({ input, actorAccountId, cloudId, correlationId }) => {
    const result = await executeCreateRecoveryTasks(input, {
      actorAccountId,
      cloudId,
      source: 'CONTROL_TOWER',
      correlationId,
    });
    return result.data;
  },
});

const GetMcpIntegrationInfoInputSchema = z
  .object({
    recentLimit: z.number().int().min(1).max(25).optional(),
  })
  .strict();

export interface SanitizedMcpAuditCall {
  readonly actionName: string;
  readonly targetAri: string;
  readonly status: string;
  readonly createdAt: string;
  readonly source: 'ROVO_MCP';
}

export interface McpIntegrationInfoResult {
  readonly server: typeof MCP_SERVER_METADATA;
  readonly tools: McpToolContract[];
  readonly recentMcpAuditCalls: SanitizedMcpAuditCall[];
  readonly totalRecentMcpCalls: number;
  readonly clientConfigSnippet: string;
}

export const getMcpIntegrationInfoHandler = createSafeResolverHandler<
  z.infer<typeof GetMcpIntegrationInfoInputSchema>,
  McpIntegrationInfoResult
>({
  name: 'getMcpIntegrationInfo',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: GetMcpIntegrationInfoInputSchema,
  requireAuth: true,
  requiredPermissions: ['BROWSE_PROJECTS'],
  handler: async ({ input }) => {
    const auditPage = await mitigationAuditLogRepo.findBySource('ROVO_MCP', {
      limit: input.recentLimit ?? 10,
    });

    const recentMcpAuditCalls: SanitizedMcpAuditCall[] = auditPage.items.map((record) => ({
      actionName: record.value.actionName,
      targetAri: record.value.targetAri,
      status: record.value.status,
      createdAt: record.value.createdAt,
      source: 'ROVO_MCP',
    }));

    return {
      server: MCP_SERVER_METADATA,
      tools: [...MCP_TOOL_CONTRACTS],
      recentMcpAuditCalls,
      totalRecentMcpCalls: recentMcpAuditCalls.length,
      clientConfigSnippet: buildMcpClientConfigSnippet(),
    };
  },
});

const EmptySeederInputSchema = z.object({}).strict();

const SeedDemoScenarioInputSchema = z
  .object({
    mode: z.enum(['KVS_ONLY', 'FULL_ATLASSIAN']).optional(),
    projectKey: z.string().regex(/^[A-Z][A-Z0-9_]{1,9}$/).optional(),
    spaceKey: NonEmptyFilterSchema.optional(),
    forceRecreate: z.boolean().optional(),
  })
  .strict();

export const getDemoSeedStatusHandler = createSafeResolverHandler<
  z.infer<typeof EmptySeederInputSchema>,
  DemoSeedStatusResult
>({
  name: 'getDemoSeedStatus',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: EmptySeederInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS'],
  handler: async ({ cloudId }) => {
    return getDemoSeedStatus({ cloudId });
  },
});

export const seedDemoScenarioHandler = createSafeResolverHandler<
  z.infer<typeof SeedDemoScenarioInputSchema>,
  DemoSeedManifest
>({
  name: 'seedDemoScenario',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: SeedDemoScenarioInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
  resolveAuthzTarget: (input, ctx) => {
    const resolvedProjectKey = input.projectKey ?? ctx.projectKey;
    return {
      ...(resolvedProjectKey !== undefined ? { projectKey: resolvedProjectKey } : {}),
      targetAri: `supplypulse:demo:${resolvedProjectKey ?? 'SUP'}`,
    };
  },
  handler: async ({ input, ctx, actorAccountId, cloudId, correlationId }) => {
    return seedDemoScenario({
      mode: input.mode ?? 'KVS_ONLY',
      projectKey: input.projectKey ?? ctx.projectKey ?? 'SUP',
      ...(input.spaceKey !== undefined ? { spaceKey: input.spaceKey } : {}),
      ...(input.forceRecreate !== undefined ? { forceRecreate: input.forceRecreate } : {}),
      cloudId,
      actorAccountId,
      source: 'CONTROL_TOWER',
      correlationId,
    });
  },
});

export const resetDemoScenarioHandler = createSafeResolverHandler<
  z.infer<typeof EmptySeederInputSchema>,
  DemoResetResult
>({
  name: 'resetDemoScenario',
  component: 'control-tower-resolver',
  source: 'CONTROL_TOWER',
  schema: EmptySeederInputSchema,
  requiredPermissions: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
  handler: async ({ actorAccountId, cloudId, correlationId }) => {
    return resetDemoScenario({
      cloudId,
      actorAccountId,
      source: 'CONTROL_TOWER',
      correlationId,
    });
  },
});

const resolver = new Resolver();
resolver.define('getHealthTelemetry', getHealthTelemetryHandler);
resolver.define('listSnapshots', listSnapshotsHandler);
resolver.define('listBomDependencies', listBomDependenciesHandler);
resolver.define('listAuditLogs', listAuditLogsHandler);
resolver.define('listDlqJobs', listDlqJobsHandler);
resolver.define('getIncidentDetail', getIncidentDetailHandler);
resolver.define('getIncidentGraph', getIncidentGraphHandler);
resolver.define('computeBlastRadius', computeBlastRadiusHandler);
resolver.define('listAlternateVendors', listAlternateVendorsHandler);
resolver.define('simulateWhatIf', simulateWhatIfHandler);
resolver.define('retryDlqJob', retryDlqJobHandler);
resolver.define('retryDlqBatch', retryDlqBatchHandler);
resolver.define('dismissDlqJob', dismissDlqJobHandler);
resolver.define('createWarRoomPage', createWarRoomPageHandler);
resolver.define('createRecoveryTasks', createRecoveryTasksHandler);
resolver.define('getMcpIntegrationInfo', getMcpIntegrationInfoHandler);
resolver.define('getDemoSeedStatus', getDemoSeedStatusHandler);
resolver.define('seedDemoScenario', seedDemoScenarioHandler);
resolver.define('resetDemoScenario', resetDemoScenarioHandler);

export const controlTowerResolver = resolver.getDefinitions();
