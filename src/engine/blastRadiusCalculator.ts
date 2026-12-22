import {
  RISK_SCORE_WEIGHTS,
  SEVERITY_SCORE_BANDS,
  SEVERITY_THRESHOLDS,
} from '../config/constants';
import type { DependencyGraphResult } from '../graph/types';
import {
  type BlastRadiusSnapshot,
  BlastRadiusSnapshotSchema,
  type BomDependency,
  IsoTimestampSchema,
  type JiraKey,
  type Severity,
} from '../schemas/domain';
import { ValidationError } from '../security/errors';
import type {
  BlastRadiusAssessment,
  EpicBlastImpact,
  PartBlastImpact,
  RiskScoreBreakdown,
} from './types';

const MAX_DELAY_OVERRIDE_DAYS = 365;
const FINANCIAL_SCALE_CEILING_USD = 250_000;
const DELAY_SCALE_CEILING_DAYS = 14;
const FAN_OUT_SCALE_CEILING_EPICS = 5;
const LEAD_TIME_SCALE_CEILING_DAYS = 30;

function assertNonNegativeInt(value: number, fieldName: string): number {
  if (!Number.isFinite(value) || !Number.isInteger(value) || value < 0) {
    throw new ValidationError(`${fieldName} must be a non-negative integer.`);
  }
  if (value > Number.MAX_SAFE_INTEGER) {
    throw new ValidationError(`${fieldName} exceeds MAX_SAFE_INTEGER.`);
  }
  return value;
}

export function safeIntMultiply(a: number, b: number): number {
  const left = assertNonNegativeInt(a, 'multiplier');
  const right = assertNonNegativeInt(b, 'multiplicand');
  if (left === 0 || right === 0) {
    return 0;
  }
  if (left > Math.floor(Number.MAX_SAFE_INTEGER / right)) {
    throw new ValidationError('Integer multiplication overflow exceeds MAX_SAFE_INTEGER.');
  }
  return left * right;
}

export function safeIntAdd(a: number, b: number): number {
  const left = assertNonNegativeInt(a, 'addendLeft');
  const right = assertNonNegativeInt(b, 'addendRight');
  if (left > Number.MAX_SAFE_INTEGER - right) {
    throw new ValidationError('Integer addition overflow exceeds MAX_SAFE_INTEGER.');
  }
  return left + right;
}

export function computeRiskScore(params: {
  readonly revenueAtRiskUsd: number;
  readonly delayDays: number;
  readonly impactedEpicCount: number;
  readonly maxLeadTimeDays: number;
}): RiskScoreBreakdown {
  const revenue = assertNonNegativeInt(params.revenueAtRiskUsd, 'revenueAtRiskUsd');
  const delayDays = assertNonNegativeInt(params.delayDays, 'delayDays');
  const epicCount = assertNonNegativeInt(params.impactedEpicCount, 'impactedEpicCount');
  const maxLeadTime = assertNonNegativeInt(params.maxLeadTimeDays, 'maxLeadTimeDays');

  const financialScore = Math.min(
    100,
    Math.round((revenue / FINANCIAL_SCALE_CEILING_USD) * 100),
  );
  const delayScore = Math.min(100, Math.round((delayDays / DELAY_SCALE_CEILING_DAYS) * 100));
  const fanOutScore = Math.min(
    100,
    Math.round((epicCount / FAN_OUT_SCALE_CEILING_EPICS) * 100),
  );
  const leadTimeRiskScore = Math.min(
    100,
    Math.round((maxLeadTime / LEAD_TIME_SCALE_CEILING_DAYS) * 100),
  );

  const compositeScore = Math.min(
    100,
    Math.max(
      0,
      Math.round(
        financialScore * RISK_SCORE_WEIGHTS.FINANCIAL +
          delayScore * RISK_SCORE_WEIGHTS.DELAY +
          fanOutScore * RISK_SCORE_WEIGHTS.FAN_OUT +
          leadTimeRiskScore * RISK_SCORE_WEIGHTS.LEAD_TIME,
      ),
    ),
  );

  return {
    financialScore,
    delayScore,
    fanOutScore,
    leadTimeRiskScore,
    compositeScore,
  };
}

export function classifySeverity(params: {
  readonly revenueAtRiskUsd: number;
  readonly delayDays: number;
  readonly compositeScore: number;
}): Severity {
  const revenue = assertNonNegativeInt(params.revenueAtRiskUsd, 'revenueAtRiskUsd');
  const delayDays = assertNonNegativeInt(params.delayDays, 'delayDays');
  const compositeScore = assertNonNegativeInt(params.compositeScore, 'compositeScore');

  if (delayDays === 0 || (revenue === 0 && compositeScore === 0)) {
    return 'LOW';
  }

  if (
    compositeScore >= SEVERITY_SCORE_BANDS.CRITICAL ||
    revenue >= 250_000 ||
    delayDays >= SEVERITY_THRESHOLDS.CRITICAL.minDelayDays
  ) {
    return 'CRITICAL';
  }

  if (
    compositeScore >= SEVERITY_SCORE_BANDS.HIGH ||
    revenue >= 100_000 ||
    delayDays >= SEVERITY_THRESHOLDS.HIGH.minDelayDays
  ) {
    return 'HIGH';
  }

  if (
    compositeScore >= SEVERITY_SCORE_BANDS.MEDIUM ||
    revenue >= 25_000 ||
    delayDays >= SEVERITY_THRESHOLDS.MEDIUM.minDelayDays
  ) {
    return 'MEDIUM';
  }

  return 'LOW';
}

interface DeduplicatedPartEpicLink {
  readonly partNumber: string;
  readonly epicKey: JiraKey;
  readonly supplierKeys: string[];
  readonly confluencePageIds: string[];
  readonly dailyUnitRate: number;
  readonly unitMarginUsd: number;
  readonly leadTimeDays: number;
}

function deduplicatePartEpicLinks(
  bomDependencies: ReadonlyArray<BomDependency>,
): DeduplicatedPartEpicLink[] {
  const grouped = new Map<
    string,
    {
      partNumber: string;
      epicKey: JiraKey;
      suppliers: Set<string>;
      pages: Set<string>;
      dailyUnitRate: number;
      unitMarginUsd: number;
      leadTimeDays: number;
    }
  >();

  for (const dep of bomDependencies) {
    const dailyUnitRate = assertNonNegativeInt(dep.dailyUnitRate, 'dailyUnitRate');
    const unitMarginUsd = assertNonNegativeInt(dep.unitMarginUsd, 'unitMarginUsd');
    const leadTimeDays = assertNonNegativeInt(dep.leadTimeDays, 'leadTimeDays');
    const compositeKey = `${dep.partNumber}::${dep.epicKey}`;

    const existing = grouped.get(compositeKey);
    if (!existing) {
      grouped.set(compositeKey, {
        partNumber: dep.partNumber,
        epicKey: dep.epicKey,
        suppliers: new Set([dep.supplierKey]),
        pages: new Set([dep.confluencePageId]),
        dailyUnitRate,
        unitMarginUsd,
        leadTimeDays,
      });
    } else {
      existing.suppliers.add(dep.supplierKey);
      existing.pages.add(dep.confluencePageId);
      existing.dailyUnitRate = Math.max(existing.dailyUnitRate, dailyUnitRate);
      existing.unitMarginUsd = Math.max(existing.unitMarginUsd, unitMarginUsd);
      existing.leadTimeDays = Math.max(existing.leadTimeDays, leadTimeDays);
    }
  }

  return [...grouped.values()].map((entry) => ({
    partNumber: entry.partNumber,
    epicKey: entry.epicKey,
    supplierKeys: [...entry.suppliers].sort(),
    confluencePageIds: [...entry.pages].sort(),
    dailyUnitRate: entry.dailyUnitRate,
    unitMarginUsd: entry.unitMarginUsd,
    leadTimeDays: entry.leadTimeDays,
  }));
}

function resolveDelayDays(
  baseDelayDays: number,
  delayDaysOverride: number | undefined,
): number {
  if (delayDaysOverride === undefined) {
    return baseDelayDays;
  }
  if (
    !Number.isFinite(delayDaysOverride) ||
    !Number.isInteger(delayDaysOverride) ||
    delayDaysOverride < 0 ||
    delayDaysOverride > MAX_DELAY_OVERRIDE_DAYS
  ) {
    throw new ValidationError(
      `delayDaysOverride must be an integer between 0 and ${String(MAX_DELAY_OVERRIDE_DAYS)}.`,
    );
  }
  return delayDaysOverride;
}

export function calculateBlastRadius(params: {
  readonly graph: DependencyGraphResult;
  readonly delayDaysOverride?: number;
  readonly computedAt?: string;
}): BlastRadiusAssessment {
  const baseDelayDays = assertNonNegativeInt(params.graph.delayDays, 'graph.delayDays');
  const effectiveDelayDays = resolveDelayDays(baseDelayDays, params.delayDaysOverride);

  const computedAt = params.computedAt ?? new Date().toISOString();
  const parsedTimestamp = IsoTimestampSchema.safeParse(computedAt);
  if (!parsedTimestamp.success) {
    throw new ValidationError('computedAt must be a valid ISO-8601 timestamp.', {
      cause: parsedTimestamp.error,
    });
  }

  const uniqueLinks = deduplicatePartEpicLinks(params.graph.bomDependencies);

  if (uniqueLinks.length === 0) {
    return {
      incidentKey: params.graph.incidentKey,
      incidentSummary: params.graph.incidentSummary,
      incidentStatus: params.graph.incidentStatus,
      baseDelayDays,
      effectiveDelayDays,
      totalImpactedParts: 0,
      totalImpactedEpics: 0,
      totalUnitsAtRisk: 0,
      totalRevenueAtRiskUsd: 0,
      overallSeverity: 'LOW',
      overallRiskScore: {
        financialScore: 0,
        delayScore: 0,
        fanOutScore: 0,
        leadTimeRiskScore: 0,
        compositeScore: 0,
      },
      partImpacts: [],
      epicImpacts: [],
      snapshots: [],
      dataSource: params.graph.dataSource,
      ...(params.graph.degradedReason !== undefined
        ? { degradedReason: params.graph.degradedReason }
        : {}),
      computedAt: parsedTimestamp.data,
    };
  }

  // 1. Group by partNumber
  const linksByPart = new Map<string, DeduplicatedPartEpicLink[]>();
  for (const link of uniqueLinks) {
    const bucket = linksByPart.get(link.partNumber);
    if (bucket) {
      bucket.push(link);
    } else {
      linksByPart.set(link.partNumber, [link]);
    }
  }

  const partImpacts: PartBlastImpact[] = [];
  for (const [partNumber, rows] of linksByPart.entries()) {
    const supplierCandidates = rows.flatMap((r) => r.supplierKeys).sort();
    const supplierKey = supplierCandidates[0] ?? 'UNKNOWN_SUPPLIER';
    const impactedEpicKeys = [...new Set(rows.map((r) => r.epicKey))].sort() as JiraKey[];
    const confluencePageIds = [...new Set(rows.flatMap((r) => r.confluencePageIds))].sort();

    let dailyUnitsAtRisk = 0;
    let dailyRevenueUsd = 0;
    let maxLeadTimeDays = 0;

    for (const row of rows) {
      dailyUnitsAtRisk = safeIntAdd(dailyUnitsAtRisk, row.dailyUnitRate);
      const rowDailyRev = safeIntMultiply(row.dailyUnitRate, row.unitMarginUsd);
      dailyRevenueUsd = safeIntAdd(dailyRevenueUsd, rowDailyRev);
      maxLeadTimeDays = Math.max(maxLeadTimeDays, row.leadTimeDays);
    }

    const unitsAtRisk = safeIntMultiply(dailyUnitsAtRisk, effectiveDelayDays);
    const revenueAtRiskUsd = safeIntMultiply(dailyRevenueUsd, effectiveDelayDays);
    const riskScore = computeRiskScore({
      revenueAtRiskUsd,
      delayDays: effectiveDelayDays,
      impactedEpicCount: impactedEpicKeys.length,
      maxLeadTimeDays,
    });
    const severity = classifySeverity({
      revenueAtRiskUsd,
      delayDays: effectiveDelayDays,
      compositeScore: riskScore.compositeScore,
    });

    partImpacts.push({
      partNumber,
      supplierKey,
      effectiveDelayDays,
      impactedEpicKeys,
      confluencePageIds,
      dailyUnitsAtRisk,
      unitsAtRisk,
      revenueAtRiskUsd,
      maxLeadTimeDays,
      severity,
      riskScore,
    });
  }

  partImpacts.sort((a, b) => {
    if (b.revenueAtRiskUsd !== a.revenueAtRiskUsd) {
      return b.revenueAtRiskUsd - a.revenueAtRiskUsd;
    }
    return a.partNumber.localeCompare(b.partNumber);
  });

  // 2. Group by epicKey using critical-path deduplication
  const linksByEpic = new Map<JiraKey, DeduplicatedPartEpicLink[]>();
  for (const link of uniqueLinks) {
    const bucket = linksByEpic.get(link.epicKey);
    if (bucket) {
      bucket.push(link);
    } else {
      linksByEpic.set(link.epicKey, [link]);
    }
  }

  const epicImpacts: EpicBlastImpact[] = [];
  let totalUnitsAtRisk = 0;
  let totalRevenueAtRiskUsd = 0;

  for (const [epicKey, rows] of linksByEpic.entries()) {
    const blockingPartNumbers = [...new Set(rows.map((r) => r.partNumber))].sort();
    const criticalPathDelayDays = effectiveDelayDays;

    let maxDailyUnitRate = 0;
    let maxDailyRevenueUsd = 0;
    let maxLeadTimeDays = 0;

    for (const row of rows) {
      maxDailyUnitRate = Math.max(maxDailyUnitRate, row.dailyUnitRate);
      const rowDailyRev = safeIntMultiply(row.dailyUnitRate, row.unitMarginUsd);
      maxDailyRevenueUsd = Math.max(maxDailyRevenueUsd, rowDailyRev);
      maxLeadTimeDays = Math.max(maxLeadTimeDays, row.leadTimeDays);
    }

    const unitsAtRisk = safeIntMultiply(maxDailyUnitRate, criticalPathDelayDays);
    const revenueAtRiskUsd = safeIntMultiply(maxDailyRevenueUsd, criticalPathDelayDays);

    totalUnitsAtRisk = safeIntAdd(totalUnitsAtRisk, unitsAtRisk);
    totalRevenueAtRiskUsd = safeIntAdd(totalRevenueAtRiskUsd, revenueAtRiskUsd);

    const epicScore = computeRiskScore({
      revenueAtRiskUsd,
      delayDays: criticalPathDelayDays,
      impactedEpicCount: 1,
      maxLeadTimeDays,
    });
    const severity = classifySeverity({
      revenueAtRiskUsd,
      delayDays: criticalPathDelayDays,
      compositeScore: epicScore.compositeScore,
    });

    epicImpacts.push({
      epicKey,
      blockingPartNumbers,
      criticalPathDelayDays,
      unitsAtRisk,
      revenueAtRiskUsd,
      severity,
    });
  }

  epicImpacts.sort((a, b) => {
    if (b.revenueAtRiskUsd !== a.revenueAtRiskUsd) {
      return b.revenueAtRiskUsd - a.revenueAtRiskUsd;
    }
    return a.epicKey.localeCompare(b.epicKey);
  });

  const overallMaxLeadTimeDays = Math.max(...partImpacts.map((p) => p.maxLeadTimeDays));
  const overallRiskScore = computeRiskScore({
    revenueAtRiskUsd: totalRevenueAtRiskUsd,
    delayDays: effectiveDelayDays,
    impactedEpicCount: epicImpacts.length,
    maxLeadTimeDays: overallMaxLeadTimeDays,
  });
  const overallSeverity = classifySeverity({
    revenueAtRiskUsd: totalRevenueAtRiskUsd,
    delayDays: effectiveDelayDays,
    compositeScore: overallRiskScore.compositeScore,
  });

  const snapshots: BlastRadiusSnapshot[] = partImpacts.map((partImpact) =>
    BlastRadiusSnapshotSchema.parse({
      incidentKey: params.graph.incidentKey,
      partNumber: partImpact.partNumber,
      severity: partImpact.severity,
      delayDays: effectiveDelayDays,
      unitsAtRisk: partImpact.unitsAtRisk,
      revenueAtRiskUsd: partImpact.revenueAtRiskUsd,
      computedAt: parsedTimestamp.data,
    }),
  );

  return {
    incidentKey: params.graph.incidentKey,
    incidentSummary: params.graph.incidentSummary,
    incidentStatus: params.graph.incidentStatus,
    baseDelayDays,
    effectiveDelayDays,
    totalImpactedParts: partImpacts.length,
    totalImpactedEpics: epicImpacts.length,
    totalUnitsAtRisk,
    totalRevenueAtRiskUsd,
    overallSeverity,
    overallRiskScore,
    partImpacts,
    epicImpacts,
    snapshots,
    dataSource: params.graph.dataSource,
    ...(params.graph.degradedReason !== undefined
      ? { degradedReason: params.graph.degradedReason }
      : {}),
    computedAt: parsedTimestamp.data,
  };
}
