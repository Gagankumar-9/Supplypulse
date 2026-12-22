import { route } from '@forge/api';
import { kvs } from '@forge/kvs';
import { ASYNC_PIPELINE_DEFAULTS } from '../config/constants';
import { resetGraphEngineState } from '../graph/graphService';
import type { AuditSource, JiraKey } from '../schemas/domain';
import { ValidationError } from '../security/errors';
import { createLogger } from '../security/logger';
import { assertConfluenceSpaceAccess, assertJiraPermissions } from '../security/rbac';
import { resilientConfluenceAsUser, resilientJiraAsUser } from '../security/resilientClient';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  dlqJobRepo,
  mitigationAuditLogRepo,
} from '../storage/repositories';
import {
  DEMO_SCENARIO_ID,
  DEMO_SEED_MANIFEST_KEY_PREFIX,
  type DemoEpicSlot,
  type DemoIncidentTier,
  buildDemoScenarioBlueprint,
  normalizeDemoProjectKey,
} from './demoDataset';

export type DemoSeedMode = 'KVS_ONLY' | 'FULL_ATLASSIAN';

export interface DemoTrackedKvsKeys {
  readonly bomKeys: string[];
  readonly snapshotKeys: string[];
  readonly avlKeys: string[];
  readonly dlqKeys: string[];
}

export interface DemoCreatedJiraIssue {
  readonly key: JiraKey;
  readonly role: 'INCIDENT' | 'EPIC';
  readonly summary: string;
}

export interface DemoCreatedConfluencePage {
  readonly pageId: string;
  readonly title: string;
  readonly partNumber: string;
  readonly webUrl?: string;
}

export interface DemoSeedSummary {
  readonly incidentCount: number;
  readonly bomCount: number;
  readonly snapshotCount: number;
  readonly vendorCount: number;
  readonly dlqCount: number;
  readonly totalRevenueAtRiskUsd: number;
}

export interface DemoSeedManifest {
  readonly scenarioId: string;
  readonly cloudId: string;
  readonly mode: DemoSeedMode;
  readonly projectKey: string;
  readonly spaceKey?: string;
  readonly seededAt: string;
  readonly seededByAccountId: string;
  readonly alreadySeeded?: boolean;
  readonly trackedKvsKeys: DemoTrackedKvsKeys;
  readonly createdJiraIssues: DemoCreatedJiraIssue[];
  readonly createdConfluencePages: DemoCreatedConfluencePage[];
  readonly summary: DemoSeedSummary;
}

export interface DemoSeedStatusResult {
  readonly seeded: boolean;
  readonly manifest: DemoSeedManifest | null;
  readonly scenarioId: string;
}

export interface DemoResetResult {
  readonly reset: boolean;
  readonly reason?: string;
  readonly deletedCounts: {
    readonly bom: number;
    readonly snapshots: number;
    readonly avl: number;
    readonly dlq: number;
  };
  readonly untouchedAtlassianEntities: {
    readonly jiraIssues: number;
    readonly confluencePages: number;
  };
  readonly resetAt: string;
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

function buildManifestKey(cloudId: string): string {
  const trimmed = cloudId.trim();
  if (trimmed.length === 0) {
    throw new ValidationError('cloudId must not be empty for demo seeder operations.');
  }
  return `${DEMO_SEED_MANIFEST_KEY_PREFIX}${trimmed}`;
}

function buildPlainAdf(text: string): Record<string, unknown> {
  return {
    version: 1,
    type: 'doc',
    content: [
      {
        type: 'paragraph',
        content: [{ type: 'text', text }],
      },
    ],
  };
}

/**
 * Reads the current tenant's DemoSeedManifest from KVS.
 */
export async function getDemoSeedStatus(params: {
  readonly cloudId: string;
}): Promise<DemoSeedStatusResult> {
  const manifestKey = buildManifestKey(params.cloudId);
  const stored = await kvs.get<DemoSeedManifest>(manifestKey);
  const manifest = stored ?? null;

  return {
    seeded: manifest !== null,
    manifest,
    scenarioId: DEMO_SCENARIO_ID,
  };
}

/**
 * Seeds the VoltDrive Mobility Q4 EV disruption dataset in either instant KVS_ONLY mode
 * or FULL_ATLASSIAN mode (creating real Jira Epics, Incidents, IssueLinks, RemoteLinks,
 * and Confluence BOM/AVL pages via api.asUser()).
 */
export async function seedDemoScenario(params: {
  readonly mode: DemoSeedMode;
  readonly projectKey?: string;
  readonly spaceKey?: string;
  readonly forceRecreate?: boolean;
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly source: AuditSource;
  readonly correlationId?: string;
}): Promise<DemoSeedManifest> {
  const logger = createLogger('demo-seeder', params.correlationId);
  const projectKey = normalizeDemoProjectKey(params.projectKey);
  const manifestKey = buildManifestKey(params.cloudId);
  const targetAri = `supplypulse:demo:${params.cloudId}`;
  const trimmedSpaceKey = params.spaceKey?.trim();

  if (params.mode === 'FULL_ATLASSIAN') {
    if (!params.projectKey || params.projectKey.trim().length === 0) {
      throw new ValidationError(
        'projectKey is required when seeding in FULL_ATLASSIAN mode.',
      );
    }
    if (!trimmedSpaceKey || trimmedSpaceKey.length === 0) {
      throw new ValidationError(
        'spaceKey is required when seeding in FULL_ATLASSIAN mode.',
      );
    }
  }

  let verifiedSpace: { spaceId: string; spaceKey: string; name: string } | undefined;

  if (params.mode === 'FULL_ATLASSIAN') {
    await assertJiraPermissions({
      required: ['BROWSE_PROJECTS', 'CREATE_ISSUES', 'LINK_ISSUES'],
      projectKey,
      actorAccountId: params.actorAccountId,
      actionName: 'SEED_DEMO_SCENARIO',
      source: params.source,
      targetAri,
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
    });

    verifiedSpace = await assertConfluenceSpaceAccess({
      spaceKey: trimmedSpaceKey as string,
      actorAccountId: params.actorAccountId,
      actionName: 'SEED_DEMO_SCENARIO',
      source: params.source,
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
    });
  } else {
    await assertJiraPermissions({
      required: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
      projectKey,
      actorAccountId: params.actorAccountId,
      actionName: 'SEED_DEMO_SCENARIO',
      source: params.source,
      targetAri,
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
    });
  }

  const existingManifest = await kvs.get<DemoSeedManifest>(manifestKey);
  if (
    existingManifest &&
    existingManifest.mode === 'FULL_ATLASSIAN' &&
    params.forceRecreate !== true
  ) {
    logger.info('demo_seed_idempotent_hit', {
      cloudId: params.cloudId,
      mode: existingManifest.mode,
      projectKey: existingManifest.projectKey,
    });
    return {
      ...existingManifest,
      alreadySeeded: true,
    };
  }

  const generatedAt = new Date().toISOString();
  const draftBlueprint = buildDemoScenarioBlueprint({ projectKey, generatedAt });

  const createdJiraIssues: DemoCreatedJiraIssue[] = [];
  const createdConfluencePages: DemoCreatedConfluencePage[] = [];
  const confluencePageIds: Partial<Record<string, string>> = {};
  const epicKeyOverrides: Partial<Record<DemoEpicSlot, JiraKey>> = {};
  const incidentKeyOverrides: Partial<Record<DemoIncidentTier, JiraKey>> = {};
  const pageWebUrlById = new Map<string, string>();
  const pageTitleById = new Map<string, string>();

  if (params.mode === 'FULL_ATLASSIAN' && verifiedSpace) {
    // 1. Create Confluence BOM & AVL pages
    for (const pageSpec of draftBlueprint.confluencePages) {
      const pageRes = await resilientConfluenceAsUser<ConfluenceCreatePageApiResponse>(
        route`/wiki/api/v2/pages`,
        {
          method: 'POST',
          body: JSON.stringify({
            spaceId: verifiedSpace.spaceId,
            status: 'current',
            title: pageSpec.title,
            body: {
              representation: 'storage',
              value: pageSpec.storageXhtml,
            },
          }),
        },
        {
          ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
          operationName: 'demo_create_confluence_avl_page',
        },
      );

      const createdPageId = pageRes.data.id ?? pageSpec.pageId;
      const base = pageRes.data._links?.base ?? '';
      const webui = pageRes.data._links?.webui ?? '';
      const webUrl =
        webui.length > 0
          ? `${base}${webui}`
          : `/wiki/spaces/${verifiedSpace.spaceKey}/pages/${createdPageId}`;

      confluencePageIds[pageSpec.partNumber] = createdPageId;
      pageWebUrlById.set(createdPageId, webUrl);
      pageTitleById.set(createdPageId, pageSpec.title);
      createdConfluencePages.push({
        pageId: createdPageId,
        title: pageSpec.title,
        partNumber: pageSpec.partNumber,
        webUrl,
      });
    }

    // 2. Create Factory Epics with self-generated guard labels
    for (const epicSpec of draftBlueprint.epics) {
      const epicRes = await resilientJiraAsUser<JiraCreateIssueApiResponse>(
        route`/rest/api/3/issue`,
        {
          method: 'POST',
          body: JSON.stringify({
            fields: {
              project: { key: projectKey },
              summary: epicSpec.summary,
              issuetype: { name: 'Epic' },
              description: buildPlainAdf(epicSpec.description),
              labels: [...ASYNC_PIPELINE_DEFAULTS.SELF_GENERATED_LABELS, 'supplypulse-demo'],
            },
          }),
        },
        {
          ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
          operationName: 'demo_create_factory_epic',
        },
      );

      const realEpicKey = (epicRes.data.key ?? epicSpec.key) as JiraKey;
      epicKeyOverrides[epicSpec.slot] = realEpicKey;
      createdJiraIssues.push({
        key: realEpicKey,
        role: 'EPIC',
        summary: epicSpec.summary,
      });
    }

    // 3. Create Disruption Incidents with self-generated labels + link to Epics & Confluence AVL
    for (const incidentSpec of draftBlueprint.incidents) {
      const issueRes = await resilientJiraAsUser<JiraCreateIssueApiResponse>(
        route`/rest/api/3/issue`,
        {
          method: 'POST',
          body: JSON.stringify({
            fields: {
              project: { key: projectKey },
              summary: incidentSpec.summary,
              issuetype: { name: 'Task' },
              description: buildPlainAdf(incidentSpec.description),
              labels: [
                ...ASYNC_PIPELINE_DEFAULTS.SELF_GENERATED_LABELS,
                ...incidentSpec.labels,
              ],
            },
          }),
        },
        {
          ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
          operationName: 'demo_create_disruption_incident',
        },
      );

      const realIncidentKey = (issueRes.data.key ?? incidentSpec.incidentKey) as JiraKey;
      incidentKeyOverrides[incidentSpec.tier] = realIncidentKey;
      createdJiraIssues.push({
        key: realIncidentKey,
        role: 'INCIDENT',
        summary: incidentSpec.summary,
      });

      const resolvedEpicKeys = draftBlueprint.bomDependencies
        .filter((d) => d.partNumber === incidentSpec.partNumber)
        .map((d) => {
          const matchedTemplate = draftBlueprint.epics.find((e) => e.key === d.epicKey);
          return matchedTemplate
            ? (epicKeyOverrides[matchedTemplate.slot] ?? matchedTemplate.key)
            : d.epicKey;
        });

      for (const targetEpicKey of resolvedEpicKeys) {
        try {
          await resilientJiraAsUser<unknown>(
            route`/rest/api/3/issueLink`,
            {
              method: 'POST',
              body: JSON.stringify({
                type: { name: 'Blocks' },
                inwardIssue: { key: realIncidentKey },
                outwardIssue: { key: targetEpicKey },
              }),
            },
            {
              ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
              operationName: 'demo_link_incident_to_epic',
            },
          );
        } catch (linkErr) {
          logger.warn('demo_epic_link_skipped', {
            incidentKey: realIncidentKey,
            targetEpicKey,
            reason: linkErr instanceof Error ? linkErr.message : 'unknown_error',
          });
        }
      }

      const realPageId =
        confluencePageIds[incidentSpec.partNumber] ?? incidentSpec.confluencePageId;
      const pageUrl = pageWebUrlById.get(realPageId);
      const pageTitle = pageTitleById.get(realPageId);
      if (pageUrl && pageTitle) {
        try {
          await resilientJiraAsUser<unknown>(
            route`/rest/api/3/issue/${realIncidentKey}/remotelink`,
            {
              method: 'POST',
              body: JSON.stringify({
                globalId: `supplypulse:demo:avl:${realIncidentKey}:${realPageId}`,
                application: { type: 'com.atlassian.confluence', name: 'Confluence' },
                relationship: 'BOM & Approved Vendor List',
                object: { url: pageUrl, title: pageTitle },
              }),
            },
            {
              ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
              operationName: 'demo_link_incident_to_confluence_avl',
            },
          );
        } catch (remoteLinkErr) {
          logger.warn('demo_confluence_remotelink_skipped', {
            incidentKey: realIncidentKey,
            pageId: realPageId,
            reason: remoteLinkErr instanceof Error ? remoteLinkErr.message : 'unknown_error',
          });
        }
      }
    }
  }

  const finalBlueprint = buildDemoScenarioBlueprint({
    projectKey,
    confluencePageIds,
    epicKeyOverrides,
    incidentKeyOverrides,
    generatedAt,
  });

  const bomKeys: string[] = [];
  for (const dep of finalBlueprint.bomDependencies) {
    const stored = await bomDependencyRepo.upsert(dep);
    bomKeys.push(stored.key);
  }

  const snapshotKeys: string[] = [];
  for (const snapshot of finalBlueprint.snapshots) {
    const stored = await blastRadiusSnapshotRepo.upsert(snapshot);
    snapshotKeys.push(stored.key);
  }

  const avlKeys: string[] = [];
  let totalVendorCount = 0;
  for (const [partNumber, vendors] of Object.entries(finalBlueprint.vendorsByPart)) {
    const normalizedPart = partNumber.trim().toUpperCase();
    const avlKey = `avl:${normalizedPart}:catalog`;
    await kvs.set(avlKey, [...vendors]);
    avlKeys.push(avlKey);
    totalVendorCount += vendors.length;
  }

  const storedDlq = await dlqJobRepo.enqueue(finalBlueprint.dlqJob);
  const dlqKeys = [storedDlq.key];

  const manifest: DemoSeedManifest = {
    scenarioId: finalBlueprint.scenarioId,
    cloudId: params.cloudId,
    mode: params.mode,
    projectKey,
    ...(verifiedSpace !== undefined
      ? { spaceKey: verifiedSpace.spaceKey }
      : trimmedSpaceKey !== undefined && trimmedSpaceKey.length > 0
        ? { spaceKey: trimmedSpaceKey }
        : {}),
    seededAt: generatedAt,
    seededByAccountId: params.actorAccountId,
    alreadySeeded: false,
    trackedKvsKeys: {
      bomKeys,
      snapshotKeys,
      avlKeys,
      dlqKeys,
    },
    createdJiraIssues,
    createdConfluencePages,
    summary: {
      incidentCount: finalBlueprint.incidents.length,
      bomCount: bomKeys.length,
      snapshotCount: snapshotKeys.length,
      vendorCount: totalVendorCount,
      dlqCount: dlqKeys.length,
      totalRevenueAtRiskUsd: finalBlueprint.totalRevenueAtRiskUsd,
    },
  };

  await kvs.set(manifestKey, manifest);
  resetGraphEngineState();

  await mitigationAuditLogRepo.append({
    actorAccountId: params.actorAccountId,
    actionName: 'SEED_DEMO_SCENARIO',
    source: params.source,
    targetAri,
    status: 'SUCCESS',
    createdAt: generatedAt,
  });

  logger.info('demo_scenario_seeded', {
    cloudId: params.cloudId,
    mode: params.mode,
    projectKey,
    bomCount: bomKeys.length,
    snapshotCount: snapshotKeys.length,
    vendorCount: totalVendorCount,
  });

  return manifest;
}

/**
 * Safely deletes ONLY the exact demo KVS records tracked by DemoSeedManifest.
 * Strictly preserves immutable mitigation-audit-log records, unrelated production KVS data,
 * and Jira/Confluence entities.
 */
export async function resetDemoScenario(params: {
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly source: AuditSource;
  readonly correlationId?: string;
}): Promise<DemoResetResult> {
  const logger = createLogger('demo-seeder', params.correlationId);
  const manifestKey = buildManifestKey(params.cloudId);
  const existingManifest = await kvs.get<DemoSeedManifest>(manifestKey);
  const targetAri = `supplypulse:demo:${params.cloudId}`;

  await assertJiraPermissions({
    required: ['BROWSE_PROJECTS', 'EDIT_ISSUES'],
    ...(existingManifest?.projectKey !== undefined
      ? { projectKey: existingManifest.projectKey }
      : {}),
    actorAccountId: params.actorAccountId,
    actionName: 'RESET_DEMO_SCENARIO',
    source: params.source,
    targetAri,
    ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
  });

  const resetAt = new Date().toISOString();
  if (!existingManifest) {
    return {
      reset: false,
      reason: 'NO_DEMO_MANIFEST_FOUND',
      deletedCounts: { bom: 0, snapshots: 0, avl: 0, dlq: 0 },
      untouchedAtlassianEntities: { jiraIssues: 0, confluencePages: 0 },
      resetAt,
    };
  }

  for (const key of existingManifest.trackedKvsKeys.bomKeys) {
    await bomDependencyRepo.deleteByKey(key);
  }
  for (const key of existingManifest.trackedKvsKeys.snapshotKeys) {
    await blastRadiusSnapshotRepo.deleteByKey(key);
  }
  for (const key of existingManifest.trackedKvsKeys.avlKeys) {
    await kvs.delete(key);
  }
  for (const key of existingManifest.trackedKvsKeys.dlqKeys) {
    await dlqJobRepo.deleteByKey(key);
  }
  await kvs.delete(manifestKey);

  resetGraphEngineState();

  await mitigationAuditLogRepo.append({
    actorAccountId: params.actorAccountId,
    actionName: 'RESET_DEMO_SCENARIO',
    source: params.source,
    targetAri,
    status: 'SUCCESS',
    createdAt: resetAt,
  });

  const deletedCounts = {
    bom: existingManifest.trackedKvsKeys.bomKeys.length,
    snapshots: existingManifest.trackedKvsKeys.snapshotKeys.length,
    avl: existingManifest.trackedKvsKeys.avlKeys.length,
    dlq: existingManifest.trackedKvsKeys.dlqKeys.length,
  };

  logger.info('demo_scenario_reset', {
    cloudId: params.cloudId,
    ...deletedCounts,
  });

  return {
    reset: true,
    deletedCounts,
    untouchedAtlassianEntities: {
      jiraIssues: existingManifest.createdJiraIssues.length,
      confluencePages: existingManifest.createdConfluencePages.length,
    },
    resetAt,
  };
}
