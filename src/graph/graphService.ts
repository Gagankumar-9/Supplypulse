import { GRAPH_DEFAULTS } from '../config/constants';
import { type BomDependency, type JiraKey, JiraKeySchema } from '../schemas/domain';
import { PermissionDeniedError, RateLimitError, UpstreamDependencyError } from '../security/errors';
import { createLogger } from '../security/logger';
import { bomDependencyRepo } from '../storage/repositories';
import { type CacheStats, ScopedTtlCache, buildScopedCacheKey } from './cache';
import { CircuitBreaker, type CircuitBreakerSnapshot } from './circuitBreaker';
import { fetchGraphViaRestFallback } from './restFallback';
import { fetchTwgIncidentLineage } from './twgClient';
import {
  type DependencyGraphResult,
  GraphAccumulator,
  dedupeBomDependencies,
} from './types';

const graphCache = new ScopedTtlCache<DependencyGraphResult>({
  maxEntries: GRAPH_DEFAULTS.CACHE_MAX_ENTRIES,
  defaultTtlMs: GRAPH_DEFAULTS.CACHE_TTL_MS,
});

const twgCircuitBreaker = new CircuitBreaker({
  name: 'teamwork-graph',
  failureThreshold: GRAPH_DEFAULTS.CB_FAILURE_THRESHOLD,
  cooldownMs: GRAPH_DEFAULTS.CB_COOLDOWN_MS,
});

export interface ResolveIncidentGraphParams {
  readonly incidentKey: JiraKey;
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly authMode?: 'asUser' | 'asApp';
  readonly bypassCache?: boolean;
  readonly correlationId?: string;
}

export interface GraphEngineHealth {
  readonly circuitBreaker: CircuitBreakerSnapshot;
  readonly cache: CacheStats;
}

function cloneCachedResult(
  cached: DependencyGraphResult,
  latencyMs: number,
): DependencyGraphResult {
  return {
    ...cached,
    nodes: cached.nodes.map((node) => ({ ...node, metadata: { ...node.metadata } })),
    edges: cached.edges.map((edge) => ({ ...edge })),
    bomDependencies: cached.bomDependencies.map((dep) => ({ ...dep })),
    cached: true,
    latencyMs,
  };
}

async function enrichTwgWithBomDependencies(
  cloudId: string,
  partNumbers: ReadonlyArray<string>,
  twgNodes: DependencyGraphResult['nodes'],
  twgEdges: DependencyGraphResult['edges'],
): Promise<{
  readonly nodes: DependencyGraphResult['nodes'];
  readonly edges: DependencyGraphResult['edges'];
  readonly bomDependencies: BomDependency[];
}> {
  const partResults = await Promise.all(
    partNumbers.map((part) => bomDependencyRepo.findByPart(part, { limit: 100 })),
  );
  const bomDependencies = dedupeBomDependencies(
    partResults.flatMap((page) => page.items.map((entry) => entry.value)),
  );

  const graph = new GraphAccumulator();
  for (const node of twgNodes) {
    graph.addNode(node);
  }
  for (const edge of twgEdges) {
    graph.addEdge(edge);
  }

  for (const dep of bomDependencies) {
    const partNodeId = `part:${dep.partNumber}`;
    const supplierNodeId = `supplier:${dep.supplierKey}`;
    const epicNodeId = `epic:${dep.epicKey}`;

    graph.addNode({
      id: partNodeId,
      ari: `ari:cloud:supplypulse:${cloudId}:part/${dep.partNumber}`,
      type: 'PART',
      key: dep.partNumber,
      label: dep.partNumber,
      metadata: { partNumber: dep.partNumber },
    });

    graph.addNode({
      id: supplierNodeId,
      ari: `ari:cloud:supplypulse:${cloudId}:supplier/${dep.supplierKey}`,
      type: 'SUPPLIER',
      key: dep.supplierKey,
      label: dep.supplierKey,
      metadata: { leadTimeDays: dep.leadTimeDays },
    });
    graph.addEdge({
      id: `edge:${partNodeId}:SUPPLIED_BY:${supplierNodeId}`,
      fromId: partNodeId,
      toId: supplierNodeId,
      relation: 'SUPPLIED_BY',
    });

    graph.addNode({
      id: epicNodeId,
      ari: `ari:cloud:jira:${cloudId}:issue/${dep.epicKey}`,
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
  }

  return {
    nodes: graph.getNodes(),
    edges: graph.getEdges(),
    bomDependencies,
  };
}

export async function resolveIncidentGraph(
  params: ResolveIncidentGraphParams,
): Promise<DependencyGraphResult> {
  const startMs = Date.now();
  const incidentKey = JiraKeySchema.parse(params.incidentKey);
  const authMode = params.authMode ?? 'asUser';
  const logger = createLogger('graph-service', params.correlationId);

  const scopedKey = buildScopedCacheKey(
    {
      cloudId: params.cloudId,
      actorAccountId: params.actorAccountId,
      authMode,
    },
    incidentKey,
  );

  if (params.bypassCache !== true) {
    const cached = graphCache.get(scopedKey);
    if (cached) {
      return cloneCachedResult(cached, Math.max(0, Date.now() - startMs));
    }
  }

  let degradedReason: string | undefined;

  if (authMode === 'asUser') {
    try {
      const twgLineage = await twgCircuitBreaker.execute(() =>
        fetchTwgIncidentLineage({
          incidentKey,
          cloudId: params.cloudId,
          ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
        }),
      );

      if (twgLineage.nodes.length > 0) {
        const enriched = await enrichTwgWithBomDependencies(
          params.cloudId,
          twgLineage.partNumbers,
          twgLineage.nodes,
          twgLineage.edges,
        );

        const result: DependencyGraphResult = {
          incidentKey,
          incidentSummary: twgLineage.incidentSummary,
          incidentStatus: twgLineage.incidentStatus,
          delayDays: twgLineage.delayDays,
          nodes: enriched.nodes,
          edges: enriched.edges,
          bomDependencies: enriched.bomDependencies,
          dataSource: 'TEAMWORK_GRAPH',
          cached: false,
          fetchedAt: new Date().toISOString(),
          latencyMs: Math.max(0, Date.now() - startMs),
        };

        graphCache.set(scopedKey, result);
        return result;
      }

      degradedReason = 'TWG_UNINDEXED';
      logger.warn('twg_empty_graph_fallback', {
        incidentKey,
        degradedReason,
      });
    } catch (err) {
      if (err instanceof PermissionDeniedError) {
        throw err;
      }

      if (err instanceof UpstreamDependencyError || err instanceof RateLimitError) {
        const breakerState = twgCircuitBreaker.getSnapshot().state;
        degradedReason = breakerState === 'OPEN' ? 'TWG_CIRCUIT_OPEN' : 'TWG_UNAVAILABLE';
        logger.warn('twg_degraded_to_rest_fallback', {
          incidentKey,
          degradedReason,
          breakerState,
          errorCode: err.code,
        });
      } else {
        throw err;
      }
    }
  } else {
    degradedReason = 'BACKGROUND_APP_MODE';
    logger.info('graph_background_app_fallback', {
      incidentKey,
      degradedReason,
    });
  }

  const fallbackResult = await fetchGraphViaRestFallback({
    incidentKey,
    cloudId: params.cloudId,
    authMode,
    ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
  });

  const finalResult: DependencyGraphResult = {
    ...fallbackResult,
    cached: false,
    latencyMs: Math.max(0, Date.now() - startMs),
    ...(degradedReason !== undefined ? { degradedReason } : {}),
  };

  graphCache.set(scopedKey, finalResult);
  return finalResult;
}

export function getGraphEngineHealth(): GraphEngineHealth {
  return {
    circuitBreaker: twgCircuitBreaker.getSnapshot(),
    cache: graphCache.getStats(),
  };
}

export function resetGraphEngineState(): void {
  graphCache.clear();
  twgCircuitBreaker.reset();
}
