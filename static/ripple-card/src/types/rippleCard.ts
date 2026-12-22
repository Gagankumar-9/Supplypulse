export type Severity = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type IssueRippleRole = 'INCIDENT' | 'EPIC' | 'SUPPLIER' | 'UNMAPPED';
export type AuditSource =
  | 'ROVO_AGENT'
  | 'ROVO_MCP'
  | 'CONTROL_TOWER'
  | 'RIPPLE_CARD'
  | 'ASYNC_QUEUE';
export type AuditStatus = 'SUCCESS' | 'DENIED' | 'FAILED';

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

export interface MitigationAuditLog {
  readonly actorAccountId?: string;
  readonly actionName: string;
  readonly source: AuditSource;
  readonly targetAri: string;
  readonly status: AuditStatus;
  readonly createdAt: string;
}

export interface IssueRippleContextResult {
  readonly issueKey: string;
  readonly role: IssueRippleRole;
  readonly snapshots: ReadonlyArray<StoredRecord<BlastRadiusSnapshot>>;
  readonly bomDependencies: ReadonlyArray<StoredRecord<BomDependency>>;
  readonly totalUnitsAtRisk: number;
  readonly totalRevenueAtRiskUsd: number;
  readonly highestSeverity: Severity | null;
}

export interface IssueAuditHistoryResult {
  readonly issueKey: string;
  readonly items: ReadonlyArray<StoredRecord<MitigationAuditLog>>;
  readonly nextCursor?: string;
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
