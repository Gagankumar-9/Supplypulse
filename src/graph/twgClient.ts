import { z } from 'zod';
import { TWG_QUERY_KEYS } from '../config/constants';
import type { JiraKey } from '../schemas/domain';
import { PermissionDeniedError, UpstreamDependencyError } from '../security/errors';
import { resilientGraphAsUser } from '../security/resilientClient';
import {
  GraphAccumulator,
  type GraphEdge,
  type GraphNode,
} from './types';

/**
 * Static parameterized GraphQL document for Teamwork Graph customQuery.
 * User inputs are NEVER interpolated into Cypher or query strings.
 */
const TWG_LINEAGE_CUSTOM_QUERY = `
  query SupplyPulseIncidentLineage($queryKey: String!, $params: JSON!) {
    teamworkGraph {
      customQuery(queryKey: $queryKey, params: $params) {
        incident {
          key
          summary
          status
          delayDays
        }
        nodes {
          id
          ari
          type
          key
          label
          metadata
        }
        edges {
          id
          fromId
          toId
          relation
        }
      }
    }
  }
`;

const TwgNodeTypeSchema = z.enum([
  'INCIDENT',
  'SUPPLIER',
  'PART',
  'BOM_DOC',
  'EPIC',
  'OWNER',
]);

const TwgEdgeRelationSchema = z.enum([
  'IMPACTS_PART',
  'SUPPLIED_BY',
  'DOCUMENTED_IN',
  'BLOCKS_EPIC',
  'OWNED_BY',
]);

const TwgMetadataValueSchema = z.union([z.string(), z.number(), z.boolean()]);

const TwgRawNodeSchema = z.object({
  id: z.string().min(1),
  ari: z.string().min(1),
  type: TwgNodeTypeSchema,
  key: z.string().min(1),
  label: z.string().min(1),
  metadata: z.record(TwgMetadataValueSchema).optional(),
});

const TwgRawEdgeSchema = z.object({
  id: z.string().min(1),
  fromId: z.string().min(1),
  toId: z.string().min(1),
  relation: TwgEdgeRelationSchema,
});

const TwgGraphQlErrorSchema = z.object({
  message: z.string(),
  extensions: z.record(z.unknown()).optional(),
});

export const TwgLineageResponseSchema = z.object({
  data: z
    .object({
      teamworkGraph: z
        .object({
          customQuery: z
            .object({
              incident: z
                .object({
                  key: z.string().optional(),
                  summary: z.string().optional(),
                  status: z.string().optional(),
                  delayDays: z.number().int().nonnegative().optional(),
                })
                .nullable()
                .optional(),
              nodes: z.array(TwgRawNodeSchema).optional(),
              edges: z.array(TwgRawEdgeSchema).optional(),
            })
            .nullable()
            .optional(),
        })
        .nullable()
        .optional(),
    })
    .nullable()
    .optional(),
  errors: z.array(TwgGraphQlErrorSchema).optional(),
});

export interface TwgLineageResult {
  readonly incidentSummary: string;
  readonly incidentStatus: string;
  readonly delayDays: number;
  readonly nodes: GraphNode[];
  readonly edges: GraphEdge[];
  readonly partNumbers: string[];
}

function isAuthzGraphQlError(err: z.infer<typeof TwgGraphQlErrorSchema>): boolean {
  const code = String(err.extensions?.['code'] ?? '').toUpperCase();
  const errorType = String(err.extensions?.['errorType'] ?? '').toUpperCase();
  const statusCode = err.extensions?.['statusCode'];
  if (
    statusCode === 401 ||
    statusCode === 403 ||
    code === 'FORBIDDEN' ||
    code === 'UNAUTHORIZED' ||
    code === 'PERMISSION_DENIED' ||
    errorType === 'PERMISSION_DENIED'
  ) {
    return true;
  }
  return /\b(unauthorized|forbidden|permission denied)\b/i.test(err.message);
}

export async function fetchTwgIncidentLineage(params: {
  readonly incidentKey: JiraKey;
  readonly cloudId: string;
  readonly correlationId?: string;
}): Promise<TwgLineageResult> {
  const response = await resilientGraphAsUser<unknown>(
    TWG_LINEAGE_CUSTOM_QUERY,
    {
      queryKey: TWG_QUERY_KEYS.INCIDENT_DEPENDENCY_LINEAGE,
      params: {
        incidentKey: params.incidentKey,
        cloudId: params.cloudId,
      },
    },
    {
      ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
      operationName: 'twg_incident_lineage_custom_query',
    },
  );

  const parsed = TwgLineageResponseSchema.safeParse(response.data);
  if (!parsed.success) {
    throw new UpstreamDependencyError(
      'Teamwork Graph returned a malformed customQuery response.',
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        cause: parsed.error,
      },
    );
  }

  const graphErrors = parsed.data.errors;
  if (graphErrors !== undefined && graphErrors.length > 0) {
    if (graphErrors.some(isAuthzGraphQlError)) {
      throw new PermissionDeniedError(
        'Access denied by Atlassian Teamwork Graph permissions.',
        {
          ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
          details: { incidentKey: params.incidentKey },
        },
      );
    }

    const summary = graphErrors.map((e) => e.message).join('; ').slice(0, 240);
    throw new UpstreamDependencyError(
      `Teamwork Graph query unavailable: ${summary}`,
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        details: { incidentKey: params.incidentKey },
      },
    );
  }

  const customQuery = parsed.data.data?.teamworkGraph?.customQuery;
  if (!customQuery) {
    throw new UpstreamDependencyError(
      'Teamwork Graph customQuery returned no lineage data.',
      {
        ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        details: { incidentKey: params.incidentKey },
      },
    );
  }

  const graph = new GraphAccumulator();
  const partSet = new Set<string>();

  for (const rawNode of customQuery.nodes ?? []) {
    graph.addNode({
      id: rawNode.id,
      ari: rawNode.ari,
      type: rawNode.type,
      key: rawNode.key,
      label: rawNode.label,
      metadata: rawNode.metadata ?? {},
    });
    if (rawNode.type === 'PART') {
      partSet.add(rawNode.key);
    }
  }

  for (const rawEdge of customQuery.edges ?? []) {
    graph.addEdge({
      id: rawEdge.id,
      fromId: rawEdge.fromId,
      toId: rawEdge.toId,
      relation: rawEdge.relation,
    });
  }

  const incidentMetaNode = graph.getNodes().find((n) => n.type === 'INCIDENT');
  const incidentSummary =
    customQuery.incident?.summary ??
    incidentMetaNode?.label ??
    `Disruption Incident ${params.incidentKey}`;
  const incidentStatus =
    customQuery.incident?.status ??
    (typeof incidentMetaNode?.metadata['status'] === 'string'
      ? incidentMetaNode.metadata['status']
      : 'Open');
  const delayDays =
    customQuery.incident?.delayDays ??
    (typeof incidentMetaNode?.metadata['delayDays'] === 'number'
      ? Math.max(0, Math.trunc(incidentMetaNode.metadata['delayDays']))
      : 3);

  return {
    incidentSummary,
    incidentStatus,
    delayDays,
    nodes: graph.getNodes(),
    edges: graph.getEdges(),
    partNumbers: [...partSet],
  };
}
