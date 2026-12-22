import { route } from '@forge/api';
import type { BomDependency, JiraKey } from '../schemas/domain';
import { PermissionDeniedError, ResourceNotFoundError } from '../security/errors';
import { createLogger } from '../security/logger';
import {
  resilientConfluenceAsUser,
  resilientJiraAsApp,
  resilientJiraAsUser,
} from '../security/resilientClient';
import { bomDependencyRepo } from '../storage/repositories';
import {
  type DependencyGraphResult,
  GraphAccumulator,
  dedupeBomDependencies,
} from './types';

const DEFAULT_DELAY_DAYS = 3;
const DELAY_LABEL_REGEX = /^(?:delay-days|delay):(\d+)$/i;
const DELAY_TEXT_REGEX =
  /(?:(\d+)\s*(?:-|\s)?days?\s+delay|delay(?:ed)?\s*(?:by|of|:)?\s*(\d+)\s*days?)/i;
const PART_LABEL_REGEX = /^(?:part|bom):([A-Z0-9][A-Z0-9_-]+)$/i;
const PART_TEXT_REGEX = /\b(BOM-[A-Z0-9][A-Z0-9-]*)\b/gi;
const CONFLUENCE_PAGE_URL_REGEX = /\/pages\/(\d+)(?:\/|$|\?)/;

interface JiraIssueLink {
  readonly type?: {
    readonly name?: string;
    readonly outward?: string;
    readonly inward?: string;
  };
  readonly outwardIssue?: {
    readonly key?: string;
    readonly fields?: {
      readonly summary?: string;
      readonly status?: { readonly name?: string };
      readonly issuetype?: { readonly name?: string };
    };
  };
  readonly inwardIssue?: {
    readonly key?: string;
    readonly fields?: {
      readonly summary?: string;
      readonly status?: { readonly name?: string };
      readonly issuetype?: { readonly name?: string };
    };
  };
}

interface JiraIssueRestResponse {
  readonly id?: string;
  readonly key: string;
  readonly fields?: {
    readonly summary?: string;
    readonly status?: { readonly name?: string };
    readonly priority?: { readonly name?: string };
    readonly labels?: ReadonlyArray<string>;
    readonly issuelinks?: ReadonlyArray<JiraIssueLink>;
    readonly assignee?: {
      readonly accountId?: string;
      readonly displayName?: string;
    } | null;
    readonly description?: unknown;
  };
}

interface JiraRemoteLink {
  readonly id?: number;
  readonly object?: {
    readonly url?: string;
    readonly title?: string;
  };
}

interface ConfluencePageV2Response {
  readonly id: string;
  readonly title?: string;
  readonly spaceId?: string;
}

function extractTextFromAdf(node: unknown, depth: number = 0): string {
  if (depth > 12 || node === null || node === undefined) {
    return '';
  }
  if (typeof node === 'string') {
    return node;
  }
  if (Array.isArray(node)) {
    return node.map((item) => extractTextFromAdf(item, depth + 1)).join(' ');
  }
  if (typeof node === 'object') {
    const rec = node as Record<string, unknown>;
    const ownText = typeof rec['text'] === 'string' ? rec['text'] : '';
    const contentText = rec['content'] !== undefined ? extractTextFromAdf(rec['content'], depth + 1) : '';
    return `${ownText} ${contentText}`.trim();
  }
  return '';
}

function parseDelayDays(labels: ReadonlyArray<string>, text: string): number {
  for (const label of labels) {
    const match = DELAY_LABEL_REGEX.exec(label.trim());
    if (match?.[1] !== undefined) {
      const parsed = Number(match[1]);
      if (Number.isInteger(parsed) && parsed >= 0) {
        return parsed;
      }
    }
  }

  const textMatch = DELAY_TEXT_REGEX.exec(text);
  const candidate = textMatch?.[1] ?? textMatch?.[2];
  if (candidate !== undefined) {
    const parsed = Number(candidate);
    if (Number.isInteger(parsed) && parsed >= 0) {
      return parsed;
    }
  }

  return DEFAULT_DELAY_DAYS;
}

function extractPartNumbers(labels: ReadonlyArray<string>, text: string): string[] {
  const parts = new Set<string>();

  for (const label of labels) {
    const labelMatch = PART_LABEL_REGEX.exec(label.trim());
    if (labelMatch?.[1] !== undefined) {
      parts.add(labelMatch[1].toUpperCase());
    }
  }

  for (const match of text.matchAll(PART_TEXT_REGEX)) {
    if (match[1] !== undefined) {
      parts.add(match[1].toUpperCase());
    }
  }

  return [...parts];
}

function extractConfluencePageIdFromUrl(url: string | undefined): string | undefined {
  if (!url) {
    return undefined;
  }
  const match = CONFLUENCE_PAGE_URL_REGEX.exec(url);
  return match?.[1];
}

export async function fetchGraphViaRestFallback(params: {
  readonly incidentKey: JiraKey;
  readonly cloudId: string;
  readonly authMode: 'asUser' | 'asApp';
  readonly correlationId?: string;
}): Promise<Omit<DependencyGraphResult, 'cached' | 'latencyMs'>> {
  const logger = createLogger('rest-fallback', params.correlationId);
  const callJira =
    params.authMode === 'asApp' ? resilientJiraAsApp : resilientJiraAsUser;

  const fieldsQuery = new URLSearchParams({
    fields: 'summary,status,priority,labels,issuelinks,assignee,description',
  });

  // Fetch root issue first so 401/403 fails closed immediately.
  const issueResponse = await callJira<JiraIssueRestResponse>(
    route`/rest/api/3/issue/${params.incidentKey}?${fieldsQuery}`,
    undefined,
    {
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
      operationName: 'rest_fallback_get_issue',
    },
  );

  let remoteLinks: ReadonlyArray<JiraRemoteLink> = [];
  try {
    const remoteLinksRes = await callJira<ReadonlyArray<JiraRemoteLink>>(
      route`/rest/api/3/issue/${params.incidentKey}/remotelink`,
      undefined,
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        operationName: 'rest_fallback_get_remotelinks',
      },
    );
    remoteLinks = Array.isArray(remoteLinksRes.data) ? remoteLinksRes.data : [];
  } catch (err) {
    if (err instanceof PermissionDeniedError) {
      throw err;
    }
    logger.warn('remotelink_fetch_degraded', {
      incidentKey: params.incidentKey,
      reason: err instanceof Error ? err.message : 'unknown_error',
    });
  }

  const issue = issueResponse.data;
  const fields = issue.fields ?? {};
  const incidentSummary = fields.summary ?? `Incident ${params.incidentKey}`;
  const incidentStatus = fields.status?.name ?? 'Open';
  const labels = fields.labels ?? [];
  const descriptionText = extractTextFromAdf(fields.description);
  const linkedSummaries = (fields.issuelinks ?? [])
    .map((l) => l.outwardIssue?.fields?.summary ?? l.inwardIssue?.fields?.summary ?? '')
    .join(' ');
  const combinedText = `${incidentSummary} ${descriptionText} ${linkedSummaries}`;

  const delayDays = parseDelayDays(labels, combinedText);
  const discoveredParts = extractPartNumbers(labels, combinedText);

  const partPages = await Promise.all(
    discoveredParts.map((part) => bomDependencyRepo.findByPart(part, { limit: 100 })),
  );
  const supplierMatches = await bomDependencyRepo.findBySupplier(params.incidentKey, { limit: 100 });

  const allBomDeps: BomDependency[] = dedupeBomDependencies([
    ...partPages.flatMap((page) => page.items.map((entry) => entry.value)),
    ...supplierMatches.items.map((entry) => entry.value),
  ]);

  const graph = new GraphAccumulator();
  const incidentNodeId = `incident:${params.incidentKey}`;
  graph.addNode({
    id: incidentNodeId,
    ari: `ari:cloud:jira:${params.cloudId}:issue/${params.incidentKey}`,
    type: 'INCIDENT',
    key: params.incidentKey,
    label: incidentSummary,
    metadata: {
      status: incidentStatus,
      delayDays,
      ...(fields.priority?.name !== undefined ? { priority: fields.priority.name } : {}),
    },
  });

  if (fields.assignee?.accountId) {
    const ownerNodeId = `owner:${fields.assignee.accountId}`;
    graph.addNode({
      id: ownerNodeId,
      ari: `ari:cloud:identity::account/${fields.assignee.accountId}`,
      type: 'OWNER',
      key: fields.assignee.accountId,
      label: 'Incident Owner',
      metadata: {
        accountId: fields.assignee.accountId,
      },
    });
    graph.addEdge({
      id: `edge:${incidentNodeId}:OWNED_BY:${ownerNodeId}`,
      fromId: incidentNodeId,
      toId: ownerNodeId,
      relation: 'OWNED_BY',
    });
  }

  const allPartNumbers = new Set<string>([
    ...discoveredParts,
    ...allBomDeps.map((dep) => dep.partNumber),
  ]);

  for (const partNumber of allPartNumbers) {
    const partNodeId = `part:${partNumber}`;
    graph.addNode({
      id: partNodeId,
      ari: `ari:cloud:supplypulse:${params.cloudId}:part/${partNumber}`,
      type: 'PART',
      key: partNumber,
      label: partNumber,
      metadata: { partNumber },
    });
    graph.addEdge({
      id: `edge:${incidentNodeId}:IMPACTS_PART:${partNodeId}`,
      fromId: incidentNodeId,
      toId: partNodeId,
      relation: 'IMPACTS_PART',
    });
  }

  const confluencePageIds = new Set<string>();
  const pageIdToParts = new Map<string, Set<string>>();

  for (const dep of allBomDeps) {
    const partNodeId = `part:${dep.partNumber}`;
    const supplierNodeId = `supplier:${dep.supplierKey}`;
    const epicNodeId = `epic:${dep.epicKey}`;

    graph.addNode({
      id: supplierNodeId,
      ari: `ari:cloud:supplypulse:${params.cloudId}:supplier/${dep.supplierKey}`,
      type: 'SUPPLIER',
      key: dep.supplierKey,
      label: dep.supplierKey,
      metadata: {
        leadTimeDays: dep.leadTimeDays,
      },
    });
    graph.addEdge({
      id: `edge:${partNodeId}:SUPPLIED_BY:${supplierNodeId}`,
      fromId: partNodeId,
      toId: supplierNodeId,
      relation: 'SUPPLIED_BY',
    });

    graph.addNode({
      id: epicNodeId,
      ari: `ari:cloud:jira:${params.cloudId}:issue/${dep.epicKey}`,
      type: 'EPIC',
      key: dep.epicKey,
      label: dep.epicKey,
      metadata: {
        dailyUnitRate: dep.dailyUnitRate,
        unitMarginUsd: dep.unitMarginUsd,
      },
    });
    graph.addEdge({
      id: `edge:${partNodeId}:BLOCKS_EPIC:${epicNodeId}`,
      fromId: partNodeId,
      toId: epicNodeId,
      relation: 'BLOCKS_EPIC',
    });

    confluencePageIds.add(dep.confluencePageId);
    const linkedParts = pageIdToParts.get(dep.confluencePageId) ?? new Set<string>();
    linkedParts.add(dep.partNumber);
    pageIdToParts.set(dep.confluencePageId, linkedParts);
  }

  let liveLinkCount = 0;
  for (const link of fields.issuelinks ?? []) {
    const linkedIssue = link.outwardIssue ?? link.inwardIssue;
    if (!linkedIssue?.key) {
      continue;
    }
    liveLinkCount += 1;
    const epicNodeId = `epic:${linkedIssue.key}`;
    graph.addNode({
      id: epicNodeId,
      ari: `ari:cloud:jira:${params.cloudId}:issue/${linkedIssue.key}`,
      type: 'EPIC',
      key: linkedIssue.key,
      label: linkedIssue.fields?.summary ?? linkedIssue.key,
      metadata: {
        ...(linkedIssue.fields?.status?.name !== undefined
          ? { status: linkedIssue.fields.status.name }
          : {}),
      },
    });
    graph.addEdge({
      id: `edge:${incidentNodeId}:BLOCKS_EPIC:${epicNodeId}`,
      fromId: incidentNodeId,
      toId: epicNodeId,
      relation: 'BLOCKS_EPIC',
    });
  }

  for (const remoteLink of remoteLinks) {
    const pageId = extractConfluencePageIdFromUrl(remoteLink.object?.url);
    if (pageId !== undefined) {
      liveLinkCount += 1;
      confluencePageIds.add(pageId);
    }
  }

  if (params.authMode === 'asUser' && confluencePageIds.size > 0) {
    await Promise.all(
      [...confluencePageIds].map(async (pageId) => {
        try {
          const pageRes = await resilientConfluenceAsUser<ConfluencePageV2Response>(
            route`/wiki/api/v2/pages/${pageId}`,
            undefined,
            {
              ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
              maxAttempts: 2,
              operationName: 'rest_fallback_get_confluence_page',
            },
          );
          const docNodeId = `bomdoc:${pageId}`;
          graph.addNode({
            id: docNodeId,
            ari: `ari:cloud:confluence:${params.cloudId}:page/${pageId}`,
            type: 'BOM_DOC',
            key: pageId,
            label: pageRes.data.title ?? `BOM Specification ${pageId}`,
            metadata: {
              pageId,
              ...(pageRes.data.spaceId !== undefined ? { spaceId: pageRes.data.spaceId } : {}),
            },
          });

          const partsForPage = pageIdToParts.get(pageId);
          if (partsForPage && partsForPage.size > 0) {
            for (const part of partsForPage) {
              graph.addEdge({
                id: `edge:part:${part}:DOCUMENTED_IN:${docNodeId}`,
                fromId: `part:${part}`,
                toId: docNodeId,
                relation: 'DOCUMENTED_IN',
              });
            }
          } else {
            graph.addEdge({
              id: `edge:${incidentNodeId}:DOCUMENTED_IN:${docNodeId}`,
              fromId: incidentNodeId,
              toId: docNodeId,
              relation: 'DOCUMENTED_IN',
            });
          }
        } catch (err) {
          // Omit inaccessible or missing Confluence pages cleanly without leaking existence.
          if (err instanceof PermissionDeniedError || err instanceof ResourceNotFoundError) {
            return;
          }
          logger.warn('confluence_page_enrichment_skipped', {
            pageId,
            reason: err instanceof Error ? err.message : 'unknown_error',
          });
        }
      }),
    );
  }

  const hasLiveJiraSignals = liveLinkCount > 0 || discoveredParts.length > 0;
  const dataSource = hasLiveJiraSignals ? 'REST_FALLBACK' : 'KVS_HYBRID';

  return {
    incidentKey: params.incidentKey,
    incidentSummary,
    incidentStatus,
    delayDays,
    nodes: graph.getNodes(),
    edges: graph.getEdges(),
    bomDependencies: allBomDeps,
    dataSource,
    fetchedAt: new Date().toISOString(),
  };
}
