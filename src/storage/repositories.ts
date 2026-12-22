import { randomUUID } from 'node:crypto';
import { kvs, Sort, WhereConditions } from '@forge/kvs';
import { z } from 'zod';
import { ENTITY_INDEXES, ENTITY_NAMES, type EntityName } from '../config/constants';
import {
  type AuditSource,
  AuditSourceSchema,
  type BlastRadiusSnapshot,
  BlastRadiusSnapshotSchema,
  type BomDependency,
  BomDependencySchema,
  type DlqJob,
  DlqJobSchema,
  type JiraKey,
  JiraKeySchema,
  type MitigationAuditLog,
  MitigationAuditLogSchema,
  type Severity,
  SeveritySchema,
} from '../schemas/domain';

export const DEFAULT_PAGE_LIMIT = 50;
export const MAX_PAGE_LIMIT = 100;

export interface StoredRecord<T> {
  readonly key: string;
  readonly value: T;
}

export interface PaginatedResult<T> {
  readonly items: ReadonlyArray<StoredRecord<T>>;
  readonly nextCursor?: string;
}

export interface PaginationOptions {
  readonly limit?: number;
  readonly cursor?: string;
}

export class RepositoryError extends Error {
  public readonly entity: string;
  public readonly operation: string;

  constructor(message: string, entity: string, operation: string, options?: ErrorOptions) {
    super(message, options);
    this.name = 'RepositoryError';
    this.entity = entity;
    this.operation = operation;
  }
}

export const keyBuilders = {
  bomDependency: (record: Pick<BomDependency, 'partNumber' | 'supplierKey' | 'epicKey'>): string =>
    `bom:${record.partNumber}:${record.supplierKey}:${record.epicKey}`,
  blastRadiusSnapshot: (
    record: Pick<BlastRadiusSnapshot, 'incidentKey' | 'partNumber'>,
  ): string => `snap:${record.incidentKey}:${record.partNumber}`,
  mitigationAuditLog: (record: Pick<MitigationAuditLog, 'createdAt'>): string =>
    `audit:${record.createdAt}:${randomUUID()}`,
  dlqJob: (recordOrJobId: string | Pick<DlqJob, 'jobId'>): string =>
    `dlq:${typeof recordOrJobId === 'string' ? recordOrJobId : recordOrJobId.jobId}`,
} as const;

const NonEmptyStringSchema = z.string().trim().min(1);

function normalizeLimit(limit: number | undefined, entity: string, operation: string): number {
  if (limit === undefined) {
    return DEFAULT_PAGE_LIMIT;
  }
  if (!Number.isFinite(limit) || !Number.isInteger(limit) || limit <= 0) {
    throw new RepositoryError(
      `Invalid pagination limit (${String(limit)}); expected a positive integer.`,
      entity,
      operation,
    );
  }
  return Math.min(limit, MAX_PAGE_LIMIT);
}

function validateValue<T>(
  schema: z.ZodType<T>,
  input: unknown,
  entity: string,
  operation: string,
): T {
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issueSummary = parsed.error.issues
      .map((issue) => `${issue.path.join('.') || 'root'}: ${issue.message}`)
      .join('; ');
    throw new RepositoryError(
      `Validation failed for ${entity}.${operation}: ${issueSummary}`,
      entity,
      operation,
      { cause: parsed.error },
    );
  }
  return parsed.data;
}

async function runKvsOperation<R>(
  entity: string,
  operation: string,
  fn: () => Promise<R>,
): Promise<R> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof RepositoryError) {
      throw err;
    }
    const reason = err instanceof Error ? err.message : 'Unknown KVS error';
    throw new RepositoryError(
      `KVS failure during ${entity}.${operation}: ${reason}`,
      entity,
      operation,
      { cause: err },
    );
  }
}

async function writeEntityRecord<T>(
  entity: EntityName,
  key: string,
  schema: z.ZodType<T>,
  record: unknown,
  operation: string,
  keyPolicy?: 'OVERRIDE' | 'FAIL_IF_EXISTS',
): Promise<StoredRecord<T>> {
  const validated = validateValue(schema, record, entity, operation);
  const safeKey = validateValue(NonEmptyStringSchema, key, entity, operation);

  await runKvsOperation(entity, operation, async () => {
    if (keyPolicy !== undefined) {
      await kvs.entity<T>(entity).set(safeKey, validated, { keyPolicy });
    } else {
      await kvs.entity<T>(entity).set(safeKey, validated);
    }
  });

  return { key: safeKey, value: validated };
}

async function getEntityRecordByKey<T>(
  entity: EntityName,
  key: string,
  schema: z.ZodType<T>,
  operation: string,
): Promise<StoredRecord<T> | null> {
  const safeKey = validateValue(NonEmptyStringSchema, key, entity, operation);
  const raw = await runKvsOperation(entity, operation, () =>
    kvs.entity<unknown>(entity).get(safeKey),
  );
  if (raw === undefined) {
    return null;
  }
  const validated = validateValue(schema, raw, entity, operation);
  return { key: safeKey, value: validated };
}

async function deleteEntityRecordByKey(
  entity: EntityName,
  key: string,
  operation: string,
): Promise<void> {
  const safeKey = validateValue(NonEmptyStringSchema, key, entity, operation);
  await runKvsOperation(entity, operation, () => kvs.entity(entity).delete(safeKey));
}

async function queryEntityByIndex<T>(
  entity: EntityName,
  indexName: string,
  schema: z.ZodType<T>,
  operation: string,
  whereValue?: string,
  options?: PaginationOptions & { readonly sort?: Sort },
): Promise<PaginatedResult<T>> {
  const boundedLimit = normalizeLimit(options?.limit, entity, operation);

  const rawResult = await runKvsOperation(entity, operation, async () => {
    let builder = kvs.entity<unknown>(entity).query().index(indexName).limit(boundedLimit);

    if (whereValue !== undefined) {
      const safeWhere = validateValue(NonEmptyStringSchema, whereValue, entity, operation);
      builder = builder.where(WhereConditions.equalTo(safeWhere));
    }
    if (options?.sort !== undefined) {
      builder = builder.sort(options.sort);
    }
    if (options?.cursor !== undefined) {
      const safeCursor = validateValue(NonEmptyStringSchema, options.cursor, entity, operation);
      builder = builder.cursor(safeCursor);
    }

    return builder.getMany();
  });

  const items: StoredRecord<T>[] = rawResult.results.map((entry) => ({
    key: entry.key,
    value: validateValue(schema, entry.value, entity, operation),
  }));

  return rawResult.nextCursor !== undefined
    ? { items, nextCursor: rawResult.nextCursor }
    : { items };
}

export const bomDependencyRepo = {
  upsert(record: BomDependency): Promise<StoredRecord<BomDependency>> {
    const validated = validateValue(
      BomDependencySchema,
      record,
      ENTITY_NAMES.BOM_DEPENDENCIES,
      'upsert',
    );
    const key = keyBuilders.bomDependency(validated);
    return writeEntityRecord(
      ENTITY_NAMES.BOM_DEPENDENCIES,
      key,
      BomDependencySchema,
      validated,
      'upsert',
      'OVERRIDE',
    );
  },

  getByKey(key: string): Promise<StoredRecord<BomDependency> | null> {
    return getEntityRecordByKey(
      ENTITY_NAMES.BOM_DEPENDENCIES,
      key,
      BomDependencySchema,
      'getByKey',
    );
  },

  findByPart(
    partNumber: string,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<BomDependency>> {
    const safePart = validateValue(
      NonEmptyStringSchema,
      partNumber,
      ENTITY_NAMES.BOM_DEPENDENCIES,
      'findByPart',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.BOM_DEPENDENCIES,
      ENTITY_INDEXES.BOM_DEPENDENCIES.BY_PART,
      BomDependencySchema,
      'findByPart',
      safePart,
      options,
    );
  },

  findBySupplier(
    supplierKey: string,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<BomDependency>> {
    const safeSupplier = validateValue(
      NonEmptyStringSchema,
      supplierKey,
      ENTITY_NAMES.BOM_DEPENDENCIES,
      'findBySupplier',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.BOM_DEPENDENCIES,
      ENTITY_INDEXES.BOM_DEPENDENCIES.BY_SUPPLIER,
      BomDependencySchema,
      'findBySupplier',
      safeSupplier,
      options,
    );
  },

  findByEpic(
    epicKey: JiraKey,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<BomDependency>> {
    const safeEpic = validateValue(
      JiraKeySchema,
      epicKey,
      ENTITY_NAMES.BOM_DEPENDENCIES,
      'findByEpic',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.BOM_DEPENDENCIES,
      ENTITY_INDEXES.BOM_DEPENDENCIES.BY_EPIC,
      BomDependencySchema,
      'findByEpic',
      safeEpic,
      options,
    );
  },

  listAll(limit?: number, cursor?: string): Promise<PaginatedResult<BomDependency>> {
    const paginationOptions: PaginationOptions = {
      ...(limit !== undefined ? { limit } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    };
    return queryEntityByIndex(
      ENTITY_NAMES.BOM_DEPENDENCIES,
      ENTITY_INDEXES.BOM_DEPENDENCIES.BY_PART,
      BomDependencySchema,
      'listAll',
      undefined,
      paginationOptions,
    );
  },

  deleteByKey(key: string): Promise<void> {
    return deleteEntityRecordByKey(ENTITY_NAMES.BOM_DEPENDENCIES, key, 'deleteByKey');
  },
} as const;

export const blastRadiusSnapshotRepo = {
  upsert(record: BlastRadiusSnapshot): Promise<StoredRecord<BlastRadiusSnapshot>> {
    const validated = validateValue(
      BlastRadiusSnapshotSchema,
      record,
      ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS,
      'upsert',
    );
    const key = keyBuilders.blastRadiusSnapshot(validated);
    return writeEntityRecord(
      ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS,
      key,
      BlastRadiusSnapshotSchema,
      validated,
      'upsert',
      'OVERRIDE',
    );
  },

  findByIncident(
    incidentKey: JiraKey,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<BlastRadiusSnapshot>> {
    const safeIncident = validateValue(
      JiraKeySchema,
      incidentKey,
      ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS,
      'findByIncident',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS,
      ENTITY_INDEXES.BLAST_RADIUS_SNAPSHOTS.BY_INCIDENT,
      BlastRadiusSnapshotSchema,
      'findByIncident',
      safeIncident,
      options,
    );
  },

  findBySeverity(
    severity: Severity,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<BlastRadiusSnapshot>> {
    const safeSeverity = validateValue(
      SeveritySchema,
      severity,
      ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS,
      'findBySeverity',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS,
      ENTITY_INDEXES.BLAST_RADIUS_SNAPSHOTS.BY_SEVERITY,
      BlastRadiusSnapshotSchema,
      'findBySeverity',
      safeSeverity,
      options,
    );
  },

  listAll(limit?: number, cursor?: string): Promise<PaginatedResult<BlastRadiusSnapshot>> {
    const paginationOptions: PaginationOptions = {
      ...(limit !== undefined ? { limit } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    };
    return queryEntityByIndex(
      ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS,
      ENTITY_INDEXES.BLAST_RADIUS_SNAPSHOTS.BY_INCIDENT,
      BlastRadiusSnapshotSchema,
      'listAll',
      undefined,
      paginationOptions,
    );
  },

  deleteByKey(key: string): Promise<void> {
    return deleteEntityRecordByKey(ENTITY_NAMES.BLAST_RADIUS_SNAPSHOTS, key, 'deleteByKey');
  },
} as const;

/**
 * Immutable append-only audit trail repository.
 * Intentionally exposes NO delete or update operations.
 */
export const mitigationAuditLogRepo = {
  append(record: MitigationAuditLog): Promise<StoredRecord<MitigationAuditLog>> {
    const validated = validateValue(
      MitigationAuditLogSchema,
      record,
      ENTITY_NAMES.MITIGATION_AUDIT_LOG,
      'append',
    );
    const key = keyBuilders.mitigationAuditLog(validated);
    return writeEntityRecord(
      ENTITY_NAMES.MITIGATION_AUDIT_LOG,
      key,
      MitigationAuditLogSchema,
      validated,
      'append',
      'FAIL_IF_EXISTS',
    );
  },

  findByTarget(
    targetAri: string,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<MitigationAuditLog>> {
    const safeTarget = validateValue(
      NonEmptyStringSchema,
      targetAri,
      ENTITY_NAMES.MITIGATION_AUDIT_LOG,
      'findByTarget',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.MITIGATION_AUDIT_LOG,
      ENTITY_INDEXES.MITIGATION_AUDIT_LOG.BY_TARGET,
      MitigationAuditLogSchema,
      'findByTarget',
      safeTarget,
      { ...options, sort: Sort.DESC },
    );
  },

  findBySource(
    source: AuditSource,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<MitigationAuditLog>> {
    const safeSource = validateValue(
      AuditSourceSchema,
      source,
      ENTITY_NAMES.MITIGATION_AUDIT_LOG,
      'findBySource',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.MITIGATION_AUDIT_LOG,
      ENTITY_INDEXES.MITIGATION_AUDIT_LOG.BY_SOURCE,
      MitigationAuditLogSchema,
      'findBySource',
      safeSource,
      { ...options, sort: Sort.DESC },
    );
  },

  async listRecent(limit?: number, cursor?: string): Promise<PaginatedResult<MitigationAuditLog>> {
    const page = await queryEntityByIndex(
      ENTITY_NAMES.MITIGATION_AUDIT_LOG,
      ENTITY_INDEXES.MITIGATION_AUDIT_LOG.BY_SOURCE,
      MitigationAuditLogSchema,
      'listRecent',
      undefined,
      {
        ...(limit !== undefined ? { limit } : {}),
        ...(cursor !== undefined ? { cursor } : {}),
        sort: Sort.DESC,
      },
    );

    const sortedItems = [...page.items].sort((a, b) =>
      b.value.createdAt.localeCompare(a.value.createdAt),
    );

    return page.nextCursor !== undefined
      ? { items: sortedItems, nextCursor: page.nextCursor }
      : { items: sortedItems };
  },
} as const;

export const dlqJobRepo = {
  enqueue(record: DlqJob): Promise<StoredRecord<DlqJob>> {
    const validated = validateValue(DlqJobSchema, record, ENTITY_NAMES.DLQ_JOBS, 'enqueue');
    const key = keyBuilders.dlqJob(validated);
    return writeEntityRecord(
      ENTITY_NAMES.DLQ_JOBS,
      key,
      DlqJobSchema,
      validated,
      'enqueue',
      'OVERRIDE',
    );
  },

  getByJobId(jobId: string): Promise<StoredRecord<DlqJob> | null> {
    const safeJobId = validateValue(
      NonEmptyStringSchema,
      jobId,
      ENTITY_NAMES.DLQ_JOBS,
      'getByJobId',
    );
    return getEntityRecordByKey(
      ENTITY_NAMES.DLQ_JOBS,
      keyBuilders.dlqJob(safeJobId),
      DlqJobSchema,
      'getByJobId',
    );
  },

  findByIncident(
    incidentKey: JiraKey,
    options?: PaginationOptions,
  ): Promise<PaginatedResult<DlqJob>> {
    const safeIncident = validateValue(
      JiraKeySchema,
      incidentKey,
      ENTITY_NAMES.DLQ_JOBS,
      'findByIncident',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.DLQ_JOBS,
      ENTITY_INDEXES.DLQ_JOBS.BY_INCIDENT,
      DlqJobSchema,
      'findByIncident',
      safeIncident,
      options,
    );
  },

  findByError(errorCode: string, options?: PaginationOptions): Promise<PaginatedResult<DlqJob>> {
    const safeErrorCode = validateValue(
      NonEmptyStringSchema,
      errorCode,
      ENTITY_NAMES.DLQ_JOBS,
      'findByError',
    );
    return queryEntityByIndex(
      ENTITY_NAMES.DLQ_JOBS,
      ENTITY_INDEXES.DLQ_JOBS.BY_ERROR,
      DlqJobSchema,
      'findByError',
      safeErrorCode,
      options,
    );
  },

  listAll(limit?: number, cursor?: string): Promise<PaginatedResult<DlqJob>> {
    const paginationOptions: PaginationOptions = {
      ...(limit !== undefined ? { limit } : {}),
      ...(cursor !== undefined ? { cursor } : {}),
    };
    return queryEntityByIndex(
      ENTITY_NAMES.DLQ_JOBS,
      ENTITY_INDEXES.DLQ_JOBS.BY_INCIDENT,
      DlqJobSchema,
      'listAll',
      undefined,
      paginationOptions,
    );
  },

  deleteByKey(key: string): Promise<void> {
    return deleteEntityRecordByKey(ENTITY_NAMES.DLQ_JOBS, key, 'deleteByKey');
  },
} as const;
