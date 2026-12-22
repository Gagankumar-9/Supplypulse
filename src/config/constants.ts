/**
 * Central typed configuration constants for SupplyPulse.
 * Keep entity names, index names, and queue names synchronized with manifest.yml.
 */

export const ENTITY_NAMES = {
  BOM_DEPENDENCIES: 'bom-dependencies',
  BLAST_RADIUS_SNAPSHOTS: 'blast-radius-snapshots',
  MITIGATION_AUDIT_LOG: 'mitigation-audit-log',
  DLQ_JOBS: 'dlq-jobs',
} as const;

export type EntityName = (typeof ENTITY_NAMES)[keyof typeof ENTITY_NAMES];

export const ENTITY_INDEXES = {
  BOM_DEPENDENCIES: {
    BY_PART: 'by-part',
    BY_SUPPLIER: 'by-supplier',
    BY_EPIC: 'by-epic',
  },
  BLAST_RADIUS_SNAPSHOTS: {
    BY_INCIDENT: 'by-incident',
    BY_SEVERITY: 'by-severity',
  },
  MITIGATION_AUDIT_LOG: {
    BY_TARGET: 'by-target',
    BY_SOURCE: 'by-source',
  },
  DLQ_JOBS: {
    BY_INCIDENT: 'by-incident',
    BY_ERROR: 'by-error',
  },
} as const;

export const QUEUE_NAMES = {
  BLAST_RADIUS: 'blast-radius-queue',
} as const;

export type QueueName = (typeof QUEUE_NAMES)[keyof typeof QUEUE_NAMES];

export const SEVERITY_LEVELS = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'] as const;

export type SeverityLevel = (typeof SEVERITY_LEVELS)[number];

export interface SeverityThreshold {
  readonly level: SeverityLevel;
  readonly minRevenueAtRiskUsd: number;
  readonly minDelayDays: number;
  readonly minUnitsAtRisk: number;
  readonly priorityRank: number;
}

export const SEVERITY_THRESHOLDS: Readonly<Record<SeverityLevel, SeverityThreshold>> = {
  CRITICAL: {
    level: 'CRITICAL',
    minRevenueAtRiskUsd: 250_000,
    minDelayDays: 14,
    minUnitsAtRisk: 2_500,
    priorityRank: 4,
  },
  HIGH: {
    level: 'HIGH',
    minRevenueAtRiskUsd: 75_000,
    minDelayDays: 7,
    minUnitsAtRisk: 750,
    priorityRank: 3,
  },
  MEDIUM: {
    level: 'MEDIUM',
    minRevenueAtRiskUsd: 15_000,
    minDelayDays: 3,
    minUnitsAtRisk: 150,
    priorityRank: 2,
  },
  LOW: {
    level: 'LOW',
    minRevenueAtRiskUsd: 0,
    minDelayDays: 0,
    minUnitsAtRisk: 0,
    priorityRank: 1,
  },
} as const;

export const TTL_SECONDS = {
  GRAPH_CACHE: 5 * 60,
  SNAPSHOT_CACHE: 15 * 60,
  IDEMPOTENCY_KEY: 24 * 60 * 60,
  DLQ_RETENTION: 14 * 24 * 60 * 60,
  AUDIT_RETENTION: 90 * 24 * 60 * 60,
} as const;

export const TTL_MS = {
  GRAPH_CACHE: TTL_SECONDS.GRAPH_CACHE * 1_000,
  SNAPSHOT_CACHE: TTL_SECONDS.SNAPSHOT_CACHE * 1_000,
  IDEMPOTENCY_KEY: TTL_SECONDS.IDEMPOTENCY_KEY * 1_000,
  DLQ_RETENTION: TTL_SECONDS.DLQ_RETENTION * 1_000,
  AUDIT_RETENTION: TTL_SECONDS.AUDIT_RETENTION * 1_000,
} as const;

export const ACTION_KEYS = {
  ANALYZE_BLAST_RADIUS: 'analyze-blast-radius',
  FIND_ALTERNATE_VENDORS: 'find-alternate-vendors',
  CREATE_WAR_ROOM_PAGE: 'create-war-room-page',
  CREATE_RECOVERY_TASKS: 'create-recovery-tasks',
} as const;

export const RETRY_CONFIG = {
  MAX_QUEUE_RETRIES: 3,
  BASE_BACKOFF_MS: 500,
  MAX_BACKOFF_MS: 8_000,
} as const;

export const TWG_QUERY_KEYS = {
  INCIDENT_DEPENDENCY_LINEAGE: 'supplypulse-incident-lineage-v1',
} as const;

export const GRAPH_DEFAULTS = {
  CACHE_TTL_MS: 60_000,
  CACHE_MAX_ENTRIES: 200,
  CB_FAILURE_THRESHOLD: 3,
  CB_COOLDOWN_MS: 30_000,
} as const;

export const RISK_SCORE_WEIGHTS = {
  FINANCIAL: 0.45,
  DELAY: 0.25,
  FAN_OUT: 0.20,
  LEAD_TIME: 0.10,
} as const;

export const SEVERITY_SCORE_BANDS = {
  CRITICAL: 75,
  HIGH: 50,
  MEDIUM: 25,
} as const;

export const ASYNC_PIPELINE_DEFAULTS = {
  MAX_QUEUE_RETRIES: 3,
  MAX_DLQ_MANUAL_RETRIES: 10,
  MAX_DLQ_BATCH_SIZE: 10,
  DLQ_CRITICAL_DEPTH_THRESHOLD: 10,
  IDEMPOTENCY_LOCK_TTL_MS: 300_000,
  IDEMPOTENCY_COMPLETED_TTL_MS: 86_400_000,
  SELF_GENERATED_LABELS: ['supplypulse-recovery', 'supplypulse-auto-generated'],
} as const;

export const ACTION_DEFAULTS = {
  MAX_RECOVERY_TASKS_PER_RUN: 8,
  MAX_WAR_ROOM_TITLE_LENGTH: 200,
  DEFAULT_RECOVERY_ISSUE_TYPE: 'Task',
} as const;
