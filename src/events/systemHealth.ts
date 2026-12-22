import { ASYNC_PIPELINE_DEFAULTS } from '../config/constants';
import type { CircuitState } from '../graph/circuitBreaker';
import { getGraphEngineHealth, type GraphEngineHealth } from '../graph/graphService';
import { getTelemetrySnapshot, type TelemetrySnapshot } from '../resolvers/telemetry';
import {
  blastRadiusSnapshotRepo,
  bomDependencyRepo,
  dlqJobRepo,
  mitigationAuditLogRepo,
  type PaginatedResult,
} from '../storage/repositories';
import { type DlqHealthSummary, getDlqHealthSummary } from './dlqManager';
import { getPipelineMetricsSnapshot, type PipelineMetricsSnapshot } from './pipelineMetrics';

export type SystemHealthStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL';

export interface SystemHealthReport {
  readonly overallStatus: SystemHealthStatus;
  readonly healthReasons: string[];
  readonly telemetry: TelemetrySnapshot;
  readonly graphEngine: GraphEngineHealth;
  readonly pipelineMetrics: PipelineMetricsSnapshot;
  readonly dlqSummary: DlqHealthSummary;
  readonly storageCounts: {
    readonly bomDependencies: number;
    readonly snapshots: number;
    readonly auditLogs: number;
    readonly dlqJobs: number;
  };
  readonly securityPosture: {
    readonly zeroExternalEgress: true;
    readonly authMode: 'asUser';
    readonly rbacEnforced: true;
    readonly auditLogImmutable: true;
  };
  readonly runtime: {
    readonly zeroExternalEgress: true;
    readonly authMode: 'asUser';
    readonly rbacEnforced: true;
  };
}

async function countRepoRecords<T>(
  fetchPage: (limit: number, cursor?: string) => Promise<PaginatedResult<T>>,
  maxPages: number = 10,
): Promise<number> {
  let count = 0;
  let cursor: string | undefined;

  for (let pageIdx = 0; pageIdx < maxPages; pageIdx += 1) {
    const page = await fetchPage(100, cursor);
    count += page.items.length;
    if (page.nextCursor === undefined) {
      break;
    }
    cursor = page.nextCursor;
  }

  return count;
}

export function computeSystemHealthStatus(params: {
  readonly circuitBreakerState: CircuitState;
  readonly dlqDepth: number;
  readonly resolverTotalCalls: number;
  readonly resolverErrorCount: number;
}): { readonly status: SystemHealthStatus; readonly reasons: string[] } {
  const criticalReasons: string[] = [];
  const degradedReasons: string[] = [];

  if (params.circuitBreakerState === 'OPEN') {
    criticalReasons.push('Teamwork Graph circuit breaker is OPEN.');
  } else if (params.circuitBreakerState === 'HALF_OPEN') {
    degradedReasons.push('Teamwork Graph circuit breaker is HALF_OPEN (probing recovery).');
  }

  if (params.dlqDepth >= ASYNC_PIPELINE_DEFAULTS.DLQ_CRITICAL_DEPTH_THRESHOLD) {
    criticalReasons.push(
      `DLQ backlog reached critical threshold (${String(params.dlqDepth)} >= ${String(ASYNC_PIPELINE_DEFAULTS.DLQ_CRITICAL_DEPTH_THRESHOLD)}).`,
    );
  } else if (params.dlqDepth > 0) {
    degradedReasons.push(`DLQ contains ${String(params.dlqDepth)} pending dead-letter job(s).`);
  }

  if (
    params.resolverTotalCalls >= 5 &&
    params.resolverErrorCount / params.resolverTotalCalls > 0.2
  ) {
    degradedReasons.push('Resolver error rate exceeds 20%.');
  }

  if (criticalReasons.length > 0) {
    return {
      status: 'CRITICAL',
      reasons: [...criticalReasons, ...degradedReasons],
    };
  }

  if (degradedReasons.length > 0) {
    return {
      status: 'DEGRADED',
      reasons: degradedReasons,
    };
  }

  return {
    status: 'HEALTHY',
    reasons: ['All subsystems operating within nominal thresholds.'],
  };
}

export async function buildSystemHealthReport(): Promise<SystemHealthReport> {
  const telemetry = getTelemetrySnapshot();
  const graphEngine = getGraphEngineHealth();
  const pipelineMetrics = getPipelineMetricsSnapshot();

  const [dlqSummary, bomDependencies, snapshots, auditLogs, dlqJobs] = await Promise.all([
    getDlqHealthSummary(),
    countRepoRecords((limit, cursor) => bomDependencyRepo.listAll(limit, cursor)),
    countRepoRecords((limit, cursor) => blastRadiusSnapshotRepo.listAll(limit, cursor)),
    countRepoRecords((limit, cursor) => mitigationAuditLogRepo.listRecent(limit, cursor)),
    countRepoRecords((limit, cursor) => dlqJobRepo.listAll(limit, cursor)),
  ]);

  const { status, reasons } = computeSystemHealthStatus({
    circuitBreakerState: graphEngine.circuitBreaker.state,
    dlqDepth: dlqSummary.totalDeadLettered,
    resolverTotalCalls: telemetry.totalCalls,
    resolverErrorCount: telemetry.errorCount,
  });

  return {
    overallStatus: status,
    healthReasons: reasons,
    telemetry,
    graphEngine,
    pipelineMetrics,
    dlqSummary,
    storageCounts: {
      bomDependencies,
      snapshots,
      auditLogs,
      dlqJobs,
    },
    securityPosture: {
      zeroExternalEgress: true,
      authMode: 'asUser',
      rbacEnforced: true,
      auditLogImmutable: true,
    },
    runtime: {
      zeroExternalEgress: true,
      authMode: 'asUser',
      rbacEnforced: true,
    },
  };
}
