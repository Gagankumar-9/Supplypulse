import type { GraphDataSource } from '../graph/types';
import type { BlastRadiusSnapshot, JiraKey, Severity } from '../schemas/domain';

export interface RiskScoreBreakdown {
  readonly financialScore: number;
  readonly delayScore: number;
  readonly fanOutScore: number;
  readonly leadTimeRiskScore: number;
  readonly compositeScore: number;
}

export interface PartBlastImpact {
  readonly partNumber: string;
  readonly supplierKey: string;
  readonly effectiveDelayDays: number;
  readonly impactedEpicKeys: JiraKey[];
  readonly confluencePageIds: string[];
  readonly dailyUnitsAtRisk: number;
  readonly unitsAtRisk: number;
  readonly revenueAtRiskUsd: number;
  readonly maxLeadTimeDays: number;
  readonly severity: Severity;
  readonly riskScore: RiskScoreBreakdown;
}

export interface EpicBlastImpact {
  readonly epicKey: JiraKey;
  readonly blockingPartNumbers: string[];
  readonly criticalPathDelayDays: number;
  readonly unitsAtRisk: number;
  readonly revenueAtRiskUsd: number;
  readonly severity: Severity;
}

export interface BlastRadiusAssessment {
  readonly incidentKey: JiraKey;
  readonly incidentSummary: string;
  readonly incidentStatus: string;
  readonly baseDelayDays: number;
  readonly effectiveDelayDays: number;
  readonly totalImpactedParts: number;
  readonly totalImpactedEpics: number;
  readonly totalUnitsAtRisk: number;
  readonly totalRevenueAtRiskUsd: number;
  readonly overallSeverity: Severity;
  readonly overallRiskScore: RiskScoreBreakdown;
  readonly partImpacts: PartBlastImpact[];
  readonly epicImpacts: EpicBlastImpact[];
  readonly snapshots: BlastRadiusSnapshot[];
  readonly dataSource: GraphDataSource;
  readonly degradedReason?: string;
  readonly computedAt: string;
}
