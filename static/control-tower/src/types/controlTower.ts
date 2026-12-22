export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';
export type SystemHealthStatus = 'HEALTHY' | 'DEGRADED' | 'CRITICAL';
export type ControlTowerTab = 'overview' | 'graph' | 'simulator' | 'audit';
export type DemoSeedMode = 'KVS_ONLY' | 'FULL_ATLASSIAN';

export interface ResolverMeta {
  readonly correlationId: string;
  readonly durationMs: number;
  readonly timestamp: string;
  readonly handler: string;
}

export interface SafeErrorInfo {
  readonly code: string;
  readonly message: string;
  readonly retryable: boolean;
  readonly correlationId?: string;
  readonly retryAfterMs?: number;
}

export interface ResolverSuccess<T> {
  readonly ok: true;
  readonly data: T;
  readonly meta: ResolverMeta;
}

export interface ResolverFailure {
  readonly ok: false;
  readonly error: SafeErrorInfo;
  readonly meta: ResolverMeta;
}

export type ResolverResponse<T> = ResolverSuccess<T> | ResolverFailure;

export interface StoredRecord<T> {
  readonly key: string;
  readonly value: T;
}

export interface PaginatedResult<T> {
  readonly items: ReadonlyArray<StoredRecord<T>>;
  readonly nextCursor?: string;
}

export type PaginatedResponse<T> = PaginatedResult<T>;

export interface BlastRadiusSnapshot {
  readonly incidentKey: string;
  readonly partNumber: string;
  readonly severity: Severity;
  readonly delayDays: number;
  readonly unitsAtRisk: number;
  readonly revenueAtRiskUsd: number;
  readonly computedAt: string;
}

export interface BomDependency {
  readonly partNumber: string;
  readonly supplierKey: string;
  readonly confluencePageId: string;
  readonly epicKey: string;
  readonly dailyUnitRate: number;
  readonly unitMarginUsd: number;
  readonly leadTimeDays: number;
}

export interface ResolverMetricEntry {
  readonly handler: string;
  readonly ok: boolean;
  readonly durationMs: number;
  readonly errorCode?: string;
  readonly timestamp: string;
}

export interface PipelineEventEntry {
  readonly stage: 'TRIGGER' | 'CONSUMER' | 'DLQ';
  readonly status: string;
  readonly incidentKey?: string;
  readonly durationMs?: number;
  readonly errorCode?: string;
  readonly timestamp: string;
}

export interface SystemHealthReport {
  readonly overallStatus: SystemHealthStatus;
  readonly healthReasons: string[];
  readonly telemetry: {
    readonly totalCalls: number;
    readonly successCount: number;
    readonly errorCount: number;
    readonly avgDurationMs: number;
    readonly p95DurationMs: number;
    readonly lastErrorCode: string | null;
    readonly recentErrors?: ReadonlyArray<ResolverMetricEntry>;
    readonly startedAt: string;
  };
  readonly graphEngine: {
    readonly circuitBreaker: {
      readonly name: string;
      readonly state: CircuitState;
      readonly consecutiveFailures: number;
      readonly failureThreshold?: number;
      readonly cooldownMs?: number;
      readonly openedAt?: number | null;
      readonly lastFailureAt?: number | null;
      readonly lastErrorCode?: string | null;
      readonly totalTrips: number;
    };
    readonly cache: {
      readonly size: number;
      readonly maxEntries: number;
      readonly hits: number;
      readonly misses: number;
      readonly evictions?: number;
      readonly hitRate: number;
    };
  };
  readonly pipelineMetrics: {
    readonly triggersReceived: number;
    readonly triggersEnqueued: number;
    readonly triggersIgnored?: number;
    readonly jobsProcessed: number;
    readonly jobsDuplicateSkipped?: number;
    readonly jobsRetried?: number;
    readonly jobsDeadLettered: number;
    readonly dlqManualRetries: number;
    readonly dlqDismissals: number;
    readonly lastProcessedAt?: string | null;
    readonly lastDeadLetterAt?: string | null;
    readonly recentEvents?: ReadonlyArray<PipelineEventEntry>;
  };
  readonly dlqSummary: {
    readonly totalDeadLettered: number;
    readonly affectedIncidentCount: number;
    readonly byErrorCode: Record<string, number>;
    readonly oldestFailedAt: string | null;
    readonly newestFailedAt: string | null;
  };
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
  readonly runtime?: {
    readonly zeroExternalEgress: true;
    readonly authMode: 'asUser';
    readonly rbacEnforced: true;
  };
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
  readonly summary: {
    readonly incidentCount: number;
    readonly bomCount: number;
    readonly snapshotCount: number;
    readonly vendorCount: number;
    readonly dlqCount: number;
    readonly totalRevenueAtRiskUsd: number;
  };
}

export interface DemoSeedStatus {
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

export interface ComputeBlastRadiusResult {
  readonly assessment: BlastRadiusAssessment;
  readonly graph: DependencyGraphResult;
  readonly persistedCount: number;
}

export type GraphNodeType =
  | 'INCIDENT'
  | 'SUPPLIER'
  | 'PART'
  | 'BOM_DOC'
  | 'EPIC'
  | 'OWNER';

export type GraphEdgeRelation =
  | 'IMPACTS_PART'
  | 'SUPPLIED_BY'
  | 'DOCUMENTED_IN'
  | 'BLOCKS_EPIC'
  | 'OWNED_BY';

export type GraphDataSource = 'TEAMWORK_GRAPH' | 'REST_FALLBACK' | 'KVS_HYBRID';

export type GraphVisualMode = 'neon' | 'standard';

export interface GraphNode {
  readonly id: string;
  readonly ari: string;
  readonly type: GraphNodeType;
  readonly key: string;
  readonly label: string;
  readonly metadata: Record<string, string | number | boolean>;
}

export interface GraphEdge {
  readonly id: string;
  readonly fromId: string;
  readonly toId: string;
  readonly relation: GraphEdgeRelation;
}

export interface DependencyGraphResult {
  readonly incidentKey: string;
  readonly incidentSummary: string;
  readonly incidentStatus: string;
  readonly delayDays: number;
  readonly nodes: GraphNode[];
  readonly edges: GraphEdge[];
  readonly bomDependencies: BomDependency[];
  readonly dataSource: GraphDataSource;
  readonly cached: boolean;
  readonly fetchedAt: string;
  readonly latencyMs: number;
  readonly degradedReason?: string;
}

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
  readonly impactedEpicKeys: string[];
  readonly confluencePageIds: string[];
  readonly dailyUnitsAtRisk: number;
  readonly unitsAtRisk: number;
  readonly revenueAtRiskUsd: number;
  readonly maxLeadTimeDays: number;
  readonly severity: Severity;
  readonly riskScore: RiskScoreBreakdown;
}

export interface EpicBlastImpact {
  readonly epicKey: string;
  readonly blockingPartNumbers: string[];
  readonly criticalPathDelayDays: number;
  readonly unitsAtRisk: number;
  readonly revenueAtRiskUsd: number;
  readonly severity: Severity;
}

export interface BlastRadiusAssessment {
  readonly incidentKey: string;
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

export interface IncidentSummaryRow {
  readonly incidentKey: string;
  readonly highestSeverity: Severity;
  readonly maxDelayDays: number;
  readonly totalUnitsAtRisk: number;
  readonly totalRevenueAtRiskUsd: number;
  readonly partNumbers: string[];
  readonly epicKeys: string[];
  readonly supplierKeys: string[];
  readonly latestComputedAt: string;
}

export type AuditSource =
  | 'ROVO_AGENT'
  | 'ROVO_MCP'
  | 'CONTROL_TOWER'
  | 'RIPPLE_CARD'
  | 'ASYNC_QUEUE';

export type AuditStatus = 'SUCCESS' | 'DENIED' | 'FAILED';

export interface MitigationAuditLog {
  readonly actorAccountId?: string;
  readonly actionName: string;
  readonly source: AuditSource;
  readonly targetAri: string;
  readonly status: AuditStatus;
  readonly createdAt: string;
}

export interface DlqJob {
  readonly jobId: string;
  readonly eventType: string;
  readonly incidentKey: string;
  readonly errorCode: string;
  readonly retryCount: number;
  readonly failedAt: string;
}

export interface IncidentDetailResult {
  readonly incidentKey: string;
  readonly snapshots: ReadonlyArray<StoredRecord<BlastRadiusSnapshot>>;
  readonly bomDependencies: ReadonlyArray<StoredRecord<BomDependency>>;
  readonly auditLogs: ReadonlyArray<StoredRecord<MitigationAuditLog>>;
  readonly dlqJobs: ReadonlyArray<StoredRecord<DlqJob>>;
  readonly summary: {
    readonly snapshotCount: number;
    readonly bomDependencyCount: number;
    readonly totalUnitsAtRisk: number;
    readonly totalRevenueAtRiskUsd: number;
    readonly highestSeverity: Severity | null;
    readonly openDlqCount: number;
  };
}

export type VendorQualificationStatus = 'APPROVED' | 'CONDITIONAL' | 'RESTRICTED';
export type VendorSource = 'CONFLUENCE_AVL' | 'KVS_BOM';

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

export interface CreateWarRoomPageResult {
  readonly pageId: string;
  readonly title: string;
  readonly spaceKey: string;
  readonly spaceId: string;
  readonly webUrl: string;
  readonly remoteLinkAttached: boolean;
  readonly incidentKey: string;
  readonly overallSeverity: Severity;
  readonly totalRevenueAtRiskUsd: number;
}

export interface CreatedRecoveryTask {
  readonly issueKey: string;
  readonly issueId: string;
  readonly summary: string;
  readonly priorityName: string;
  readonly labels: string[];
  readonly linkedToIncident: boolean;
  readonly linkedEpicKey?: string;
}

export interface CreateRecoveryTasksResult {
  readonly incidentKey: string;
  readonly projectKey: string;
  readonly createdCount: number;
  readonly createdTasks: CreatedRecoveryTask[];
  readonly linkedVendorKey: string | null;
}

export type RecommendationVerdict =
  | 'STRONGLY_RECOMMENDED'
  | 'RECOMMENDED'
  | 'MARGINAL'
  | 'NOT_RECOMMENDED';

export interface WhatIfScenarioInput {
  readonly delayDaysOverride?: number;
  readonly partNumber?: string;
  readonly targetVendorKey?: string;
  readonly useExpeditedFreight?: boolean;
  readonly customExpediteCostUsd?: number;
  readonly unitPremiumOverrideUsd?: number;
  readonly bypassCache?: boolean;
}

export interface WhatIfSimulationResult {
  readonly incidentKey: string;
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
  readonly incidentKey: string;
  readonly baseline: BlastRadiusAssessment;
  readonly activeSimulation: WhatIfSimulationResult;
  readonly rankedVendorOptions: WhatIfSimulationResult[];
  readonly availableVendors: AlternateVendorOption[];
}

export interface CommandPaletteItem {
  readonly id: string;
  readonly kind: 'INCIDENT' | 'PART' | 'TAB' | 'ACTION';
  readonly title: string;
  readonly subtitle: string;
  readonly keywords: string;
  readonly badge?: string;
}

export type OperationsVisualMode = 'neon' | 'standard';

export interface DlqRetryResult {
  readonly oldJobId: string;
  readonly newJobId: string;
  readonly incidentKey: string;
  readonly idempotencyKey: string;
  readonly attemptHint: number;
  readonly requeuedAt: string;
}

export interface DlqBatchRetryFailureItem {
  readonly jobId: string;
  readonly incidentKey: string;
  readonly errorCode: string;
  readonly message: string;
}

export interface DlqBatchRetryResult {
  readonly requestedCount: number;
  readonly succeeded: DlqRetryResult[];
  readonly failed: DlqBatchRetryFailureItem[];
}

export interface DlqDismissResult {
  readonly jobId: string;
  readonly incidentKey: string;
  readonly dismissedAt: string;
}

export interface McpToolInputField {
  readonly name: string;
  readonly type: 'string' | 'integer';
  readonly required: boolean;
  readonly description: string;
}

export interface McpToolContract {
  readonly toolKey:
    | 'analyze-blast-radius'
    | 'find-alternate-vendors'
    | 'create-war-room-page'
    | 'create-recovery-tasks';
  readonly handlerExport:
    | 'analyzeBlastRadius'
    | 'findAlternateVendors'
    | 'createWarRoomPage'
    | 'createRecoveryTasks';
  readonly displayName: string;
  readonly actionVerb: 'GET' | 'CREATE';
  readonly readOnly: boolean;
  readonly requiresUserConfirmation: boolean;
  readonly requiredPermissions: ReadonlyArray<string>;
  readonly description: string;
  readonly inputFields: ReadonlyArray<McpToolInputField>;
  readonly examplePrompt: string;
}

export interface McpServerMetadata {
  readonly serverKey: string;
  readonly serverName: string;
  readonly rovoTag: string;
  readonly endpointTemplate: string;
  readonly authModel: string;
  readonly zeroExternalEgress: boolean;
}

export interface McpAuditCallSummary {
  readonly actionName: string;
  readonly targetAri: string;
  readonly status: string;
  readonly createdAt: string;
  readonly source: 'ROVO_MCP';
}

export interface McpIntegrationInfo {
  readonly server: McpServerMetadata;
  readonly tools: ReadonlyArray<McpToolContract>;
  readonly recentMcpAuditCalls: ReadonlyArray<McpAuditCallSummary>;
  readonly totalRecentMcpCalls: number;
  readonly clientConfigSnippet: string;
}
