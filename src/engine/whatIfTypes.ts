import type { JiraKey, Severity } from '../schemas/domain';
import type { BlastRadiusAssessment } from './types';

export type VendorQualificationStatus = 'APPROVED' | 'CONDITIONAL' | 'RESTRICTED';

export type VendorSource = 'CONFLUENCE_AVL' | 'KVS_BOM';

export type RecommendationVerdict =
  | 'STRONGLY_RECOMMENDED'
  | 'RECOMMENDED'
  | 'MARGINAL'
  | 'NOT_RECOMMENDED';

export interface AlternateVendorOption {
  readonly vendorKey: string;
  readonly vendorName: string;
  readonly partNumber: string;
  readonly leadTimeDays: number;
  readonly expeditedLeadTimeDays: number;
  readonly unitCostPremiumUsd: number;
  readonly expediteFreightFlatUsd: number;
  readonly capacityUnitsPerDay: number;
  readonly qualificationStatus: VendorQualificationStatus;
  readonly region: string;
  readonly source: VendorSource;
  readonly confluencePageId?: string;
}

export interface WhatIfScenarioInput {
  readonly delayDaysOverride?: number;
  readonly partNumber?: string;
  readonly targetVendorKey?: string;
  readonly useExpeditedFreight?: boolean;
  readonly customExpediteCostUsd?: number;
  readonly unitPremiumOverrideUsd?: number;
}

export interface WhatIfSimulationResult {
  readonly incidentKey: JiraKey;
  readonly targetPartNumber: string | null;
  readonly selectedVendor: AlternateVendorOption | null;
  readonly useExpeditedFreight: boolean;
  readonly baselineDelayDays: number;
  readonly mitigatedDelayDays: number;
  readonly daysSaved: number;
  readonly capacityCoveragePercent: number;
  readonly baselineUnitsAtRisk: number;
  readonly mitigatedUnitsAtRisk: number;
  readonly unitsSaved: number;
  readonly baselineRevenueAtRiskUsd: number;
  readonly mitigatedRevenueAtRiskUsd: number;
  readonly avoidedDowntimeUsd: number;
  readonly expediteFreightCostUsd: number;
  readonly unitPremiumCostUsd: number;
  readonly totalMitigationCostUsd: number;
  readonly netSavingsUsd: number;
  readonly roiPercent: number;
  readonly breakEvenDelayDays: number | null;
  readonly baselineSeverity: Severity;
  readonly mitigatedSeverity: Severity;
  readonly verdict: RecommendationVerdict;
  readonly rationale: string;
  readonly computedAt: string;
}

export interface WhatIfExecutiveReport {
  readonly incidentKey: JiraKey;
  readonly baseline: BlastRadiusAssessment;
  readonly activeSimulation: WhatIfSimulationResult;
  readonly rankedVendorOptions: WhatIfSimulationResult[];
  readonly availableVendors: AlternateVendorOption[];
}
