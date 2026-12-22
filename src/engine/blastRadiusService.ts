import { resolveIncidentGraph } from '../graph/graphService';
import type { DependencyGraphResult } from '../graph/types';
import type { AuditSource, JiraKey } from '../schemas/domain';
import { createLogger } from '../security/logger';
import { blastRadiusSnapshotRepo, mitigationAuditLogRepo } from '../storage/repositories';
import { calculateBlastRadius } from './blastRadiusCalculator';
import type { BlastRadiusAssessment } from './types';

export interface AssessBlastRadiusParams {
  readonly incidentKey: JiraKey;
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly authMode?: 'asUser' | 'asApp';
  readonly delayDaysOverride?: number;
  readonly bypassCache?: boolean;
  readonly persistSnapshots?: boolean;
  readonly source: AuditSource;
  readonly correlationId?: string;
}

export interface AssessBlastRadiusResult {
  readonly assessment: BlastRadiusAssessment;
  readonly graph: DependencyGraphResult;
  readonly persistedCount: number;
}

export async function assessAndPersistBlastRadius(
  params: AssessBlastRadiusParams,
): Promise<AssessBlastRadiusResult> {
  const logger = createLogger('blast-radius-engine', params.correlationId);

  const graph = await resolveIncidentGraph({
    incidentKey: params.incidentKey,
    cloudId: params.cloudId,
    actorAccountId: params.actorAccountId,
    ...(params.authMode !== undefined ? { authMode: params.authMode } : {}),
    ...(params.bypassCache !== undefined ? { bypassCache: params.bypassCache } : {}),
    ...(params.correlationId !== undefined ? { correlationId: params.correlationId } : {}),
  });

  const assessment = calculateBlastRadius({
    graph,
    ...(params.delayDaysOverride !== undefined
      ? { delayDaysOverride: params.delayDaysOverride }
      : {}),
  });

  // Simulation overrides MUST NEVER overwrite live production KVS snapshots.
  const shouldPersist =
    params.persistSnapshots !== false && params.delayDaysOverride === undefined;

  let persistedCount = 0;

  if (shouldPersist) {
    if (assessment.snapshots.length > 0) {
      await Promise.all(
        assessment.snapshots.map((snapshot) => blastRadiusSnapshotRepo.upsert(snapshot)),
      );
      persistedCount = assessment.snapshots.length;
    }

    await mitigationAuditLogRepo.append({
      actorAccountId: params.actorAccountId,
      actionName: 'COMPUTE_BLAST_RADIUS',
      source: params.source,
      targetAri: `jira:issue:${params.incidentKey}`,
      status: 'SUCCESS',
      createdAt: assessment.computedAt,
    });
  }

  logger.info('blast_radius_assessed', {
    incidentKey: params.incidentKey,
    source: params.source,
    dataSource: assessment.dataSource,
    totalImpactedParts: assessment.totalImpactedParts,
    totalImpactedEpics: assessment.totalImpactedEpics,
    totalUnitsAtRisk: assessment.totalUnitsAtRisk,
    totalRevenueAtRiskUsd: assessment.totalRevenueAtRiskUsd,
    overallSeverity: assessment.overallSeverity,
    persistedCount,
    isSimulation: params.delayDaysOverride !== undefined,
  });

  return {
    assessment,
    graph,
    persistedCount,
  };
}
