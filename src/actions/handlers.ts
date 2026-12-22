import { route } from '@forge/api';
import { z } from 'zod';
import { ACTION_DEFAULTS, ACTION_KEYS } from '../config/constants';
import { assessAndPersistBlastRadius } from '../engine/blastRadiusService';
import type { BlastRadiusAssessment } from '../engine/types';
import { findQualifiedAlternateVendors } from '../engine/whatIfService';
import type { AlternateVendorOption } from '../engine/whatIfTypes';
import type { GraphDataSource } from '../graph/types';
import {
  AnalyzeBlastRadiusInputSchema,
  type AuditSource,
  CreateRecoveryTasksInputSchema,
  CreateWarRoomPageInputSchema,
  FindAlternateVendorsInputSchema,
  type JiraKey,
  JiraKeySchema,
} from '../schemas/domain';
import { ResourceNotFoundError } from '../security/errors';
import { createLogger } from '../security/logger';
import { assertConfluenceSpaceAccess, assertJiraPermissions } from '../security/rbac';
import { resilientConfluenceAsUser, resilientJiraAsUser } from '../security/resilientClient';
import { mitigationAuditLogRepo } from '../storage/repositories';
import { runSafeAction } from './actionContext';
import {
  buildRecoveryTaskPlan,
  extractProjectKeyFromIssueKey,
} from './recoveryTaskBuilder';
import { buildWarRoomStorageXhtml, buildWarRoomTitle } from './warRoomBuilder';

export const AnalyzeBlastRadiusActionSchema = AnalyzeBlastRadiusInputSchema.extend({
  delayDaysOverride: z.number().int().min(0).max(365).optional(),
}).strict();

export const FindAlternateVendorsActionSchema = FindAlternateVendorsInputSchema.strict();
export const CreateWarRoomPageActionSchema = CreateWarRoomPageInputSchema.strict();
export const CreateRecoveryTasksActionSchema = CreateRecoveryTasksInputSchema.strict();

export interface ActionExecutorActor {
  readonly actorAccountId: string;
  readonly cloudId: string;
  readonly source: AuditSource;
  readonly correlationId: string;
}

export interface AnalyzeBlastRadiusResult {
  readonly assessment: BlastRadiusAssessment;
  readonly graphMeta: {
    readonly dataSource: GraphDataSource;
    readonly cached: boolean;
    readonly degradedReason?: string;
    readonly nodeCount: number;
    readonly edgeCount: number;
  };
  readonly persistedCount: number;
}

export interface FindAlternateVendorsResult {
  readonly partNumber: string;
  readonly totalQualified: number;
  readonly vendors: AlternateVendorOption[];
}

export interface CreateWarRoomPageResult {
  readonly pageId: string;
  readonly title: string;
  readonly spaceKey: string;
  readonly spaceId: string;
  readonly webUrl: string;
  readonly remoteLinkAttached: boolean;
  readonly incidentKey: JiraKey;
  readonly overallSeverity: BlastRadiusAssessment['overallSeverity'];
  readonly totalRevenueAtRiskUsd: number;
}

export interface CreatedRecoveryTask {
  readonly issueKey: string;
  readonly issueId: string;
  readonly summary: string;
  readonly priorityName: string;
  readonly labels: string[];
  readonly linkedToIncident: boolean;
  readonly linkedEpicKey?: JiraKey;
}

export interface CreateRecoveryTasksResult {
  readonly incidentKey: JiraKey;
  readonly projectKey: string;
  readonly createdCount: number;
  readonly createdTasks: CreatedRecoveryTask[];
  readonly linkedVendorKey: string | null;
}

interface ConfluenceCreatePageApiResponse {
  readonly id?: string;
  readonly title?: string;
  readonly _links?: {
    readonly base?: string;
    readonly webui?: string;
  };
}

interface JiraCreateIssueApiResponse {
  readonly id?: string;
  readonly key?: string;
}

async function resolveSelectedVendorForIncident(params: {
  readonly targetVendorKey: string;
  readonly assessment: BlastRadiusAssessment;
  readonly correlationId: string;
}): Promise<AlternateVendorOption> {
  const candidateParts = params.assessment.partImpacts.map((part) => part.partNumber);
  for (const partNumber of candidateParts) {
    const vendors = await findQualifiedAlternateVendors({
      partNumber,
      includeRestricted: false,
      authMode: 'asUser',
      correlationId: params.correlationId,
    });
    const match = vendors.find((vendor) => vendor.vendorKey === params.targetVendorKey);
    if (match) {
      return match;
    }
  }

  throw new ResourceNotFoundError(
    `Qualified alternate vendor "${params.targetVendorKey}" was not found for incident ${params.assessment.incidentKey}.`,
    {
      correlationId: params.correlationId,
      details: {
        incidentKey: params.assessment.incidentKey,
        targetVendorKey: params.targetVendorKey,
      },
    },
  );
}

/**
 * Core zero-trust executor for Blast-Radius analysis (reusable by Rovo, MCP, and UI).
 */
export async function executeAnalyzeBlastRadius(
  input: z.infer<typeof AnalyzeBlastRadiusActionSchema>,
  actor: ActionExecutorActor,
): Promise<{ readonly summary: string; readonly data: AnalyzeBlastRadiusResult }> {
  const incidentKey = JiraKeySchema.parse(input.incidentKey);
  await assertJiraPermissions({
    required: ['BROWSE_PROJECTS'],
    issueKey: incidentKey,
    actorAccountId: actor.actorAccountId,
    actionName: 'ANALYZE_BLAST_RADIUS',
    source: actor.source,
    targetAri: `jira:issue:${incidentKey}`,
    correlationId: actor.correlationId,
  });

  const isPreview = input.delayDaysOverride !== undefined;
  const result = await assessAndPersistBlastRadius({
    incidentKey,
    cloudId: actor.cloudId,
    actorAccountId: actor.actorAccountId,
    authMode: 'asUser',
    ...(input.delayDaysOverride !== undefined
      ? { delayDaysOverride: input.delayDaysOverride }
      : {}),
    persistSnapshots: !isPreview,
    source: actor.source,
    correlationId: actor.correlationId,
  });

  if (isPreview) {
    await mitigationAuditLogRepo.append({
      actorAccountId: actor.actorAccountId,
      actionName: 'ANALYZE_BLAST_RADIUS_PREVIEW',
      source: actor.source,
      targetAri: `jira:issue:${incidentKey}`,
      status: 'SUCCESS',
      createdAt: new Date().toISOString(),
    });
  }

  const { assessment, graph } = result;
  const summary =
    `${assessment.incidentKey} (${assessment.overallSeverity}): ` +
    `${assessment.totalImpactedParts} part(s), ${assessment.totalImpactedEpics} epic(s), ` +
    `${assessment.totalUnitsAtRisk.toLocaleString('en-US')} units and ` +
    `$${assessment.totalRevenueAtRiskUsd.toLocaleString('en-US')} revenue at risk ` +
    `over ${assessment.effectiveDelayDays} day(s).`;

  return {
    summary,
    data: {
      assessment,
      graphMeta: {
        dataSource: graph.dataSource,
        cached: graph.cached,
        ...(graph.degradedReason !== undefined ? { degradedReason: graph.degradedReason } : {}),
        nodeCount: graph.nodes.length,
        edgeCount: graph.edges.length,
      },
      persistedCount: result.persistedCount,
    },
  };
}

/**
 * Core zero-trust executor for Alternate Vendor discovery.
 */
export async function executeFindAlternateVendors(
  input: z.infer<typeof FindAlternateVendorsActionSchema>,
  actor: ActionExecutorActor,
): Promise<{ readonly summary: string; readonly data: FindAlternateVendorsResult }> {
  await assertJiraPermissions({
    required: ['BROWSE_PROJECTS'],
    actorAccountId: actor.actorAccountId,
    actionName: 'FIND_ALTERNATE_VENDORS',
    source: actor.source,
    targetAri: `supplypulse:part:${input.partNumber}`,
    correlationId: actor.correlationId,
  });

  const vendors = await findQualifiedAlternateVendors({
    partNumber: input.partNumber,
    ...(input.maxLeadTimeDays !== undefined
      ? { maxLeadTimeDays: input.maxLeadTimeDays }
      : {}),
    includeRestricted: false,
    authMode: 'asUser',
    correlationId: actor.correlationId,
  });

  await mitigationAuditLogRepo.append({
    actorAccountId: actor.actorAccountId,
    actionName: 'FIND_ALTERNATE_VENDORS',
    source: actor.source,
    targetAri: `supplypulse:part:${input.partNumber}`,
    status: 'SUCCESS',
    createdAt: new Date().toISOString(),
  });

  const leadVendor = vendors[0];
  const summary = leadVendor
    ? `Found ${vendors.length} qualified alternate vendor(s) for ${input.partNumber}. Fastest: ${leadVendor.vendorName} (${leadVendor.vendorKey}, ${leadVendor.expeditedLeadTimeDays}d expedited, $${leadVendor.expediteFreightFlatUsd.toLocaleString('en-US')} freight).`
    : `No qualified alternate vendors matched criteria for ${input.partNumber}.`;

  return {
    summary,
    data: {
      partNumber: input.partNumber,
      totalQualified: vendors.length,
      vendors,
    },
  };
}

/**
 * Core zero-trust executor for Confluence War-Room page creation + Jira remote link.
 */
export async function executeCreateWarRoomPage(
  input: z.infer<typeof CreateWarRoomPageActionSchema>,
  actor: ActionExecutorActor,
): Promise<{ readonly summary: string; readonly data: CreateWarRoomPageResult }> {
  const logger = createLogger('war-room-action', actor.correlationId);
  const incidentKey = JiraKeySchema.parse(input.incidentKey);

  await assertJiraPermissions({
    required: ['BROWSE_PROJECTS'],
    issueKey: incidentKey,
    actorAccountId: actor.actorAccountId,
    actionName: 'CREATE_WAR_ROOM_PAGE',
    source: actor.source,
    targetAri: `jira:issue:${incidentKey}`,
    correlationId: actor.correlationId,
  });

  const space = await assertConfluenceSpaceAccess({
    spaceKey: input.spaceKey,
    actorAccountId: actor.actorAccountId,
    actionName: 'CREATE_WAR_ROOM_PAGE',
    source: actor.source,
    correlationId: actor.correlationId,
  });

  const { assessment } = await assessAndPersistBlastRadius({
    incidentKey,
    cloudId: actor.cloudId,
    actorAccountId: actor.actorAccountId,
    authMode: 'asUser',
    persistSnapshots: true,
    source: actor.source,
    correlationId: actor.correlationId,
  });

  const primaryPartNumber = assessment.partImpacts[0]?.partNumber;
  let alternateVendors: AlternateVendorOption[] = [];
  if (primaryPartNumber) {
    try {
      alternateVendors = await findQualifiedAlternateVendors({
        partNumber: primaryPartNumber,
        includeRestricted: false,
        authMode: 'asUser',
        correlationId: actor.correlationId,
      });
    } catch (vendorErr) {
      logger.warn('war_room_vendor_enrichment_skipped', {
        partNumber: primaryPartNumber,
        reason: vendorErr instanceof Error ? vendorErr.message : 'unknown_error',
      });
    }
  }

  const generatedAt = new Date().toISOString();
  const title = buildWarRoomTitle({
    incidentKey,
    overallSeverity: assessment.overallSeverity,
    ...(input.title !== undefined ? { customTitle: input.title } : {}),
  });
  const storageXhtml = buildWarRoomStorageXhtml({
    assessment,
    alternateVendors,
    generatedAt,
    correlationId: actor.correlationId,
  });

  const createRes = await resilientConfluenceAsUser<ConfluenceCreatePageApiResponse>(
    route`/wiki/api/v2/pages`,
    {
      method: 'POST',
      body: JSON.stringify({
        spaceId: space.spaceId,
        status: 'current',
        title,
        body: {
          representation: 'storage',
          value: storageXhtml,
        },
      }),
    },
    { correlationId: actor.correlationId, operationName: 'confluence_create_war_room' },
  );

  const pageId = createRes.data.id ?? 'unknown-page';
  const base = createRes.data._links?.base ?? '';
  const webui = createRes.data._links?.webui ?? '';
  const webUrl =
    webui.length > 0
      ? `${base}${webui}`
      : `/wiki/spaces/${space.spaceKey}/pages/${pageId}`;

  let remoteLinkAttached = false;
  try {
    await resilientJiraAsUser<unknown>(
      route`/rest/api/3/issue/${incidentKey}/remotelink`,
      {
        method: 'POST',
        body: JSON.stringify({
          globalId: `supplypulse:warroom:${incidentKey}:${pageId}`,
          application: {
            type: 'com.atlassian.confluence',
            name: 'Confluence',
          },
          relationship: 'War Room',
          object: {
            url: webUrl,
            title,
          },
        }),
      },
      { correlationId: actor.correlationId, operationName: 'jira_attach_war_room_remotelink' },
    );
    remoteLinkAttached = true;
  } catch (linkErr) {
    logger.warn('war_room_jira_remotelink_failed', {
      incidentKey,
      pageId,
      reason: linkErr instanceof Error ? linkErr.message : 'unknown_error',
    });
  }

  await mitigationAuditLogRepo.append({
    actorAccountId: actor.actorAccountId,
    actionName: 'CREATE_WAR_ROOM_PAGE',
    source: actor.source,
    targetAri: `confluence:page:${pageId}`,
    status: 'SUCCESS',
    createdAt: generatedAt,
  });

  return {
    summary: `Created Confluence War-Room page "${title}" (ID ${pageId}) in space ${space.spaceKey} for ${incidentKey}.`,
    data: {
      pageId,
      title,
      spaceKey: space.spaceKey,
      spaceId: space.spaceId,
      webUrl,
      remoteLinkAttached,
      incidentKey,
      overallSeverity: assessment.overallSeverity,
      totalRevenueAtRiskUsd: assessment.totalRevenueAtRiskUsd,
    },
  };
}

/**
 * Core zero-trust executor for loop-safe Jira recovery task creation.
 */
export async function executeCreateRecoveryTasks(
  input: z.infer<typeof CreateRecoveryTasksActionSchema>,
  actor: ActionExecutorActor,
): Promise<{ readonly summary: string; readonly data: CreateRecoveryTasksResult }> {
  const logger = createLogger('recovery-tasks-action', actor.correlationId);
  const incidentKey = JiraKeySchema.parse(input.incidentKey);
  const projectKey = extractProjectKeyFromIssueKey(incidentKey);

  await assertJiraPermissions({
    required: ['BROWSE_PROJECTS', 'CREATE_ISSUES'],
    issueKey: incidentKey,
    actorAccountId: actor.actorAccountId,
    actionName: 'CREATE_RECOVERY_TASKS',
    source: actor.source,
    targetAri: `jira:issue:${incidentKey}`,
    correlationId: actor.correlationId,
  });

  const { assessment } = await assessAndPersistBlastRadius({
    incidentKey,
    cloudId: actor.cloudId,
    actorAccountId: actor.actorAccountId,
    authMode: 'asUser',
    persistSnapshots: true,
    source: actor.source,
    correlationId: actor.correlationId,
  });

  const selectedVendor =
    input.targetVendorKey !== undefined
      ? await resolveSelectedVendorForIncident({
          targetVendorKey: input.targetVendorKey,
          assessment,
          correlationId: actor.correlationId,
        })
      : null;

  const taskPlan = buildRecoveryTaskPlan({
    assessment,
    selectedVendor,
    maxTasks: ACTION_DEFAULTS.MAX_RECOVERY_TASKS_PER_RUN,
  });

  const createdTasks: CreatedRecoveryTask[] = [];
  for (const spec of taskPlan) {
    const issueRes = await resilientJiraAsUser<JiraCreateIssueApiResponse>(
      route`/rest/api/3/issue`,
      {
        method: 'POST',
        body: JSON.stringify({
          fields: {
            project: { key: projectKey },
            summary: spec.summary,
            issuetype: { name: ACTION_DEFAULTS.DEFAULT_RECOVERY_ISSUE_TYPE },
            description: spec.descriptionAdf,
            labels: spec.labels,
            priority: { name: spec.priorityName },
          },
        }),
      },
      { correlationId: actor.correlationId, operationName: 'jira_create_recovery_task' },
    );

    const createdKey = issueRes.data.key ?? `${projectKey}-UNKNOWN`;
    const createdId = issueRes.data.id ?? '';
    let linkedToIncident = false;

    try {
      await resilientJiraAsUser<unknown>(
        route`/rest/api/3/issueLink`,
        {
          method: 'POST',
          body: JSON.stringify({
            type: { name: 'Relates' },
            inwardIssue: { key: createdKey },
            outwardIssue: { key: incidentKey },
          }),
        },
        { correlationId: actor.correlationId, operationName: 'jira_link_recovery_to_incident' },
      );
      linkedToIncident = true;
    } catch (linkErr) {
      logger.warn('recovery_task_incident_link_failed', {
        createdKey,
        incidentKey,
        reason: linkErr instanceof Error ? linkErr.message : 'unknown_error',
      });
    }

    if (spec.linkedEpicKey) {
      try {
        await resilientJiraAsUser<unknown>(
          route`/rest/api/3/issueLink`,
          {
            method: 'POST',
            body: JSON.stringify({
              type: { name: 'Relates' },
              inwardIssue: { key: createdKey },
              outwardIssue: { key: spec.linkedEpicKey },
            }),
          },
          { correlationId: actor.correlationId, operationName: 'jira_link_recovery_to_epic' },
        );
      } catch (epicLinkErr) {
        logger.warn('recovery_task_epic_link_failed', {
          createdKey,
          epicKey: spec.linkedEpicKey,
          reason: epicLinkErr instanceof Error ? epicLinkErr.message : 'unknown_error',
        });
      }
    }

    createdTasks.push({
      issueKey: createdKey,
      issueId: createdId,
      summary: spec.summary,
      priorityName: spec.priorityName,
      labels: spec.labels,
      linkedToIncident,
      ...(spec.linkedEpicKey !== undefined ? { linkedEpicKey: spec.linkedEpicKey } : {}),
    });
  }

  await mitigationAuditLogRepo.append({
    actorAccountId: actor.actorAccountId,
    actionName: 'CREATE_RECOVERY_TASKS',
    source: actor.source,
    targetAri: `jira:issue:${incidentKey}`,
    status: 'SUCCESS',
    createdAt: new Date().toISOString(),
  });

  const keysList = createdTasks.map((t) => t.issueKey).join(', ');
  return {
    summary: `Created ${createdTasks.length} loop-safe recovery task(s) in project ${projectKey} for ${incidentKey}: ${keysList}.`,
    data: {
      incidentKey,
      projectKey,
      createdCount: createdTasks.length,
      createdTasks,
      linkedVendorKey: selectedVendor?.vendorKey ?? null,
    },
  };
}

/**
 * Forge manifest action entrypoint: analyze-blast-radius-fn -> index.analyzeBlastRadius
 */
export const analyzeBlastRadius = runSafeAction<
  z.infer<typeof AnalyzeBlastRadiusActionSchema>,
  AnalyzeBlastRadiusResult
>({
  actionName: 'ANALYZE_BLAST_RADIUS',
  toolKey: ACTION_KEYS.ANALYZE_BLAST_RADIUS,
  schema: AnalyzeBlastRadiusActionSchema,
  handler: ({ input, actorCtx }) => executeAnalyzeBlastRadius(input, actorCtx),
});

/**
 * Forge manifest action entrypoint: find-alt-vendors-fn -> index.findAlternateVendors
 */
export const findAlternateVendors = runSafeAction<
  z.infer<typeof FindAlternateVendorsActionSchema>,
  FindAlternateVendorsResult
>({
  actionName: 'FIND_ALTERNATE_VENDORS',
  toolKey: ACTION_KEYS.FIND_ALTERNATE_VENDORS,
  schema: FindAlternateVendorsActionSchema,
  handler: ({ input, actorCtx }) => executeFindAlternateVendors(input, actorCtx),
});

/**
 * Forge manifest action entrypoint: create-war-room-page-fn -> index.createWarRoomPage
 */
export const createWarRoomPage = runSafeAction<
  z.infer<typeof CreateWarRoomPageActionSchema>,
  CreateWarRoomPageResult
>({
  actionName: 'CREATE_WAR_ROOM_PAGE',
  toolKey: ACTION_KEYS.CREATE_WAR_ROOM_PAGE,
  schema: CreateWarRoomPageActionSchema,
  handler: ({ input, actorCtx }) => executeCreateWarRoomPage(input, actorCtx),
});

/**
 * Forge manifest action entrypoint: create-recovery-fn -> index.createRecoveryTasks
 */
export const createRecoveryTasks = runSafeAction<
  z.infer<typeof CreateRecoveryTasksActionSchema>,
  CreateRecoveryTasksResult
>({
  actionName: 'CREATE_RECOVERY_TASKS',
  toolKey: ACTION_KEYS.CREATE_RECOVERY_TASKS,
  schema: CreateRecoveryTasksActionSchema,
  handler: ({ input, actorCtx }) => executeCreateRecoveryTasks(input, actorCtx),
});
