import type {
  CircuitState,
  MitigationAuditLog,
  StoredRecord,
  SystemHealthReport,
  SystemHealthStatus,
} from '../types/controlTower';

export const MAX_DLQ_MANUAL_RETRIES = 10;
export const MAX_DLQ_BATCH_SIZE = 10;
export const DLQ_CRITICAL_THRESHOLD = 10;

export interface OperationsNeonToken {
  readonly accentHex: string;
  readonly borderRgba: string;
  readonly glowRgba: string;
  readonly badgeBg: string;
  readonly badgeText: string;
  readonly filterId: string;
}

const NEON_EMERALD: OperationsNeonToken = {
  accentHex: '#00F5A0',
  borderRgba: 'rgba(0, 245, 160, 0.48)',
  glowRgba: 'rgba(0, 245, 160, 0.24)',
  badgeBg: 'rgba(0, 245, 160, 0.16)',
  badgeText: '#A7F3D0',
  filterId: 'sp-ops-glow-emerald',
};

const NEON_AMBER: OperationsNeonToken = {
  accentHex: '#FFB020',
  borderRgba: 'rgba(255, 176, 32, 0.48)',
  glowRgba: 'rgba(255, 176, 32, 0.24)',
  badgeBg: 'rgba(255, 176, 32, 0.18)',
  badgeText: '#FDE68A',
  filterId: 'sp-ops-glow-amber',
};

const NEON_CRIMSON: OperationsNeonToken = {
  accentHex: '#FF3B6B',
  borderRgba: 'rgba(255, 59, 107, 0.52)',
  glowRgba: 'rgba(255, 59, 107, 0.26)',
  badgeBg: 'rgba(255, 59, 107, 0.18)',
  badgeText: '#FDA4AF',
  filterId: 'sp-ops-glow-crimson',
};

const NEON_SKY: OperationsNeonToken = {
  accentHex: '#38BDF8',
  borderRgba: 'rgba(56, 189, 248, 0.45)',
  glowRgba: 'rgba(56, 189, 248, 0.22)',
  badgeBg: 'rgba(56, 189, 248, 0.16)',
  badgeText: '#BAE6FD',
  filterId: 'sp-ops-glow-sky',
};

export function getHealthNeonToken(
  status: SystemHealthStatus | 'UNKNOWN',
): OperationsNeonToken {
  switch (status) {
    case 'HEALTHY':
      return NEON_EMERALD;
    case 'DEGRADED':
      return NEON_AMBER;
    case 'CRITICAL':
      return NEON_CRIMSON;
    case 'UNKNOWN':
    default:
      return NEON_SKY;
  }
}

export function getBreakerNeonToken(
  state: CircuitState | 'UNKNOWN',
): OperationsNeonToken {
  switch (state) {
    case 'CLOSED':
      return NEON_EMERALD;
    case 'HALF_OPEN':
      return NEON_AMBER;
    case 'OPEN':
      return NEON_CRIMSON;
    case 'UNKNOWN':
    default:
      return NEON_SKY;
  }
}

export function getAuditStatusNeonHex(status: string): string {
  switch (status.toUpperCase()) {
    case 'SUCCESS':
      return '#00F5A0';
    case 'DENIED':
      return '#FFB020';
    case 'FAILED':
      return '#FF3B6B';
    default:
      return '#38BDF8';
  }
}

export function getMcpVerbNeonHex(verb: 'GET' | 'CREATE'): string {
  return verb === 'CREATE' ? '#FFB020' : '#00E5FF';
}

export function computeRingArcGeometry(
  percent: number,
  radius: number = 36,
): {
  readonly clampedPct: number;
  readonly circumference: number;
  readonly dashOffset: number;
} {
  const safeRadius = Number.isFinite(radius) && radius > 0 ? radius : 36;
  const clampedPct = Number.isFinite(percent)
    ? Math.min(100, Math.max(0, Math.round(percent * 100) / 100))
    : 0;
  const circumference = Math.round(2 * Math.PI * safeRadius * 1000) / 1000;
  const dashOffset =
    Math.round(circumference * (1 - clampedPct / 100) * 1000) / 1000;

  return {
    clampedPct,
    circumference,
    dashOffset,
  };
}

export function validateDismissReason(reason: string): {
  readonly valid: boolean;
  readonly reason: string;
  readonly error?: string;
} {
  const trimmed = reason.trim();
  if (trimmed.length < 3 || trimmed.length > 200) {
    return {
      valid: false,
      reason: trimmed,
      error: 'Dismissal reason must be between 3 and 200 characters.',
    };
  }
  return {
    valid: true,
    reason: trimmed,
  };
}

const JIRA_KEY_PATTERN = /^[A-Z][A-Z0-9_]*-[1-9][0-9]*$/;

export function validateDlqBatchFilters(input: {
  readonly incidentKey: string;
  readonly errorCode: string;
  readonly maxBatch: number;
}): {
  readonly valid: boolean;
  readonly incidentKey?: string;
  readonly errorCode?: string;
  readonly maxBatch: number;
  readonly error?: string;
} {
  const cleanIncident = input.incidentKey.trim().toUpperCase();
  const cleanErrorCode = input.errorCode.trim();
  const rawMax = input.maxBatch;
  const clampedMax = Number.isFinite(rawMax)
    ? Math.min(MAX_DLQ_BATCH_SIZE, Math.max(1, Math.trunc(rawMax)))
    : MAX_DLQ_BATCH_SIZE;

  if (!Number.isInteger(rawMax) || rawMax < 1 || rawMax > MAX_DLQ_BATCH_SIZE) {
    return {
      valid: false,
      maxBatch: clampedMax,
      error: `Batch limit must be an integer between 1 and ${MAX_DLQ_BATCH_SIZE}.`,
    };
  }

  if (cleanIncident.length > 0 && !JIRA_KEY_PATTERN.test(cleanIncident)) {
    return {
      valid: false,
      maxBatch: rawMax,
      error: 'Incident Key must match Jira key format (e.g., SUP-101).',
    };
  }

  if (cleanErrorCode.length > 256) {
    return {
      valid: false,
      maxBatch: rawMax,
      error: 'Error code filter cannot exceed 256 characters.',
    };
  }

  return {
    valid: true,
    ...(cleanIncident.length > 0 ? { incidentKey: cleanIncident } : {}),
    ...(cleanErrorCode.length > 0 ? { errorCode: cleanErrorCode } : {}),
    maxBatch: rawMax,
  };
}

const FORMULA_TRIGGER_PREFIX = /^[=+\-@\t\r]/;

/**
 * RFC-4180 CSV cell escaping with spreadsheet formula-injection neutralization.
 */
export function escapeCsvCell(value: string): string {
  const raw = typeof value === 'string' ? value : String(value ?? '');
  const neutralized = FORMULA_TRIGGER_PREFIX.test(raw) ? `'${raw}` : raw;
  const doubledQuotes = neutralized.replace(/"/g, '""');
  return `"${doubledQuotes}"`;
}

/**
 * Serializes immutable audit records into formula-safe CSV, omitting PII fields such as actorAccountId.
 */
export function buildSanitizedAuditCsv(
  records: ReadonlyArray<StoredRecord<MitigationAuditLog>>,
): string {
  const header = 'createdAt,actionName,source,status,targetAri';
  const rows = records.map((entry) => {
    const v = entry.value;
    return [
      escapeCsvCell(v.createdAt),
      escapeCsvCell(v.actionName),
      escapeCsvCell(v.source),
      escapeCsvCell(v.status),
      escapeCsvCell(v.targetAri),
    ].join(',');
  });
  return [header, ...rows].join('\r\n');
}

export interface HealthPostureSummary {
  readonly overallStatus: SystemHealthStatus | 'UNKNOWN';
  readonly healthScorePct: number;
  readonly healthReasons: string[];
  readonly circuitBreaker: {
    readonly name: string;
    readonly state: CircuitState | 'UNKNOWN';
    readonly consecutiveFailures: number;
    readonly failureThreshold: number;
    readonly totalTrips: number;
  };
  readonly cacheHitRatePct: number;
  readonly cacheSize: number;
  readonly cacheMaxEntries: number;
  readonly dlqDepth: number;
  readonly dlqRatioPct: number;
  readonly affectedIncidentCount: number;
  readonly dlqByErrorCode: Readonly<Record<string, number>>;
  readonly resolverTotalCalls: number;
  readonly resolverAvgDurationMs: number;
  readonly resolverP95Ms: number;
  readonly resolverErrorRatePct: number;
  readonly pipelineFunnel: {
    readonly triggersReceived: number;
    readonly triggersEnqueued: number;
    readonly triggersIgnored: number;
    readonly jobsProcessed: number;
    readonly jobsDuplicateSkipped: number;
    readonly jobsRetried: number;
    readonly jobsDeadLettered: number;
    readonly dlqManualRetries: number;
    readonly dlqDismissals: number;
  };
  readonly storageCounts: {
    readonly bomDependencies: number;
    readonly snapshots: number;
    readonly auditLogs: number;
    readonly dlqJobs: number;
  };
  readonly securityBadges: ReadonlyArray<{
    readonly id: string;
    readonly label: string;
    readonly verified: boolean;
  }>;
}

export function summarizeHealthPosture(
  health: SystemHealthReport | null,
): HealthPostureSummary {
  if (!health) {
    return {
      overallStatus: 'UNKNOWN',
      healthScorePct: 0,
      healthReasons: ['Awaiting live backend telemetry from Control Tower resolver.'],
      circuitBreaker: {
        name: 'teamwork-graph',
        state: 'UNKNOWN',
        consecutiveFailures: 0,
        failureThreshold: 3,
        totalTrips: 0,
      },
      cacheHitRatePct: 0,
      cacheSize: 0,
      cacheMaxEntries: 200,
      dlqDepth: 0,
      dlqRatioPct: 0,
      affectedIncidentCount: 0,
      dlqByErrorCode: {},
      resolverTotalCalls: 0,
      resolverAvgDurationMs: 0,
      resolverP95Ms: 0,
      resolverErrorRatePct: 0,
      pipelineFunnel: {
        triggersReceived: 0,
        triggersEnqueued: 0,
        triggersIgnored: 0,
        jobsProcessed: 0,
        jobsDuplicateSkipped: 0,
        jobsRetried: 0,
        jobsDeadLettered: 0,
        dlqManualRetries: 0,
        dlqDismissals: 0,
      },
      storageCounts: {
        bomDependencies: 0,
        snapshots: 0,
        auditLogs: 0,
        dlqJobs: 0,
      },
      securityBadges: [
        { id: 'egress', label: 'Zero External Egress', verified: false },
        { id: 'auth', label: 'api.asUser() Pass-Through', verified: false },
        { id: 'rbac', label: 'RBAC + IDOR Enforced', verified: false },
        { id: 'audit', label: 'Append-Only Immutable Audit', verified: false },
      ],
    };
  }

  const totalCalls = Math.max(0, health.telemetry.totalCalls);
  const errorCount = Math.max(0, health.telemetry.errorCount);
  const resolverErrorRatePct =
    totalCalls > 0
      ? Math.min(100, Math.round((errorCount / totalCalls) * 1000) / 10)
      : 0;

  const rawHitRate = Number.isFinite(health.graphEngine.cache.hitRate)
    ? health.graphEngine.cache.hitRate
    : 0;
  const cacheHitRatePct = Math.min(100, Math.max(0, Math.round(rawHitRate * 100)));

  const dlqDepth = Math.max(0, health.dlqSummary.totalDeadLettered);
  const dlqRatioPct = Math.min(
    100,
    Math.max(0, Math.round((dlqDepth / DLQ_CRITICAL_THRESHOLD) * 100)),
  );

  const breakerState = health.graphEngine.circuitBreaker.state;
  const failureThreshold = health.graphEngine.circuitBreaker.failureThreshold ?? 3;

  let healthScorePct = 100;
  if (health.overallStatus === 'CRITICAL') {
    healthScorePct = Math.max(15, 42 - Math.min(25, dlqDepth * 2));
  } else if (health.overallStatus === 'DEGRADED') {
    healthScorePct = Math.max(52, 82 - Math.min(24, dlqDepth * 4));
  } else {
    healthScorePct = Math.max(85, Math.round(100 - resolverErrorRatePct * 0.5));
  }

  return {
    overallStatus: health.overallStatus,
    healthScorePct,
    healthReasons:
      health.healthReasons.length > 0
        ? [...health.healthReasons]
        : ['All subsystems operating within nominal thresholds.'],
    circuitBreaker: {
      name: health.graphEngine.circuitBreaker.name,
      state: breakerState,
      consecutiveFailures: health.graphEngine.circuitBreaker.consecutiveFailures,
      failureThreshold,
      totalTrips: health.graphEngine.circuitBreaker.totalTrips,
    },
    cacheHitRatePct,
    cacheSize: health.graphEngine.cache.size,
    cacheMaxEntries: health.graphEngine.cache.maxEntries,
    dlqDepth,
    dlqRatioPct,
    affectedIncidentCount: health.dlqSummary.affectedIncidentCount,
    dlqByErrorCode: { ...health.dlqSummary.byErrorCode },
    resolverTotalCalls: totalCalls,
    resolverAvgDurationMs: Math.max(0, Math.round(health.telemetry.avgDurationMs)),
    resolverP95Ms: Math.max(0, Math.round(health.telemetry.p95DurationMs)),
    resolverErrorRatePct,
    pipelineFunnel: {
      triggersReceived: health.pipelineMetrics.triggersReceived,
      triggersEnqueued: health.pipelineMetrics.triggersEnqueued,
      triggersIgnored: health.pipelineMetrics.triggersIgnored ?? 0,
      jobsProcessed: health.pipelineMetrics.jobsProcessed,
      jobsDuplicateSkipped: health.pipelineMetrics.jobsDuplicateSkipped ?? 0,
      jobsRetried: health.pipelineMetrics.jobsRetried ?? 0,
      jobsDeadLettered: health.pipelineMetrics.jobsDeadLettered,
      dlqManualRetries: health.pipelineMetrics.dlqManualRetries,
      dlqDismissals: health.pipelineMetrics.dlqDismissals,
    },
    storageCounts: {
      bomDependencies: health.storageCounts.bomDependencies,
      snapshots: health.storageCounts.snapshots,
      auditLogs: health.storageCounts.auditLogs,
      dlqJobs: health.storageCounts.dlqJobs,
    },
    securityBadges: [
      {
        id: 'egress',
        label: 'Zero External Egress',
        verified: health.securityPosture.zeroExternalEgress === true,
      },
      {
        id: 'auth',
        label: 'api.asUser() Pass-Through',
        verified: health.securityPosture.authMode === 'asUser',
      },
      {
        id: 'rbac',
        label: 'RBAC + IDOR Enforced',
        verified: health.securityPosture.rbacEnforced === true,
      },
      {
        id: 'audit',
        label: 'Append-Only Immutable Audit',
        verified: health.securityPosture.auditLogImmutable === true,
      },
    ],
  };
}

const SECRET_SNIPPET_PATTERNS: ReadonlyArray<RegExp> = [
  /\bBearer\s+\S+/i,
  /\bapi[_-]?key\b/i,
  /\bclient[_-]?secret\b/i,
  /\bpassword\b/i,
  /\bprivate[_-]?key\b/i,
  /\beyJ[A-Za-z0-9_-]{6,}\.[A-Za-z0-9_-]{6,}/,
];

/**
 * Ensures rendered MCP setup JSON snippets never contain credentials, API keys, Bearer tokens, or JWTs.
 */
export function assertConfigSnippetSecretFree(snippet: string): boolean {
  if (typeof snippet !== 'string' || snippet.trim().length === 0) {
    return false;
  }
  return !SECRET_SNIPPET_PATTERNS.some((pattern) => pattern.test(snippet));
}
