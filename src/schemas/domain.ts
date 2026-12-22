import { z } from 'zod';

/**
 * 1. Enums & Primitive Validators
 */
export const SeveritySchema = z.enum(['CRITICAL', 'HIGH', 'MEDIUM', 'LOW']);
export type Severity = z.infer<typeof SeveritySchema>;

export const AuditSourceSchema = z.enum([
  'ROVO_AGENT',
  'ROVO_MCP',
  'CONTROL_TOWER',
  'RIPPLE_CARD',
  'ASYNC_QUEUE',
]);
export type AuditSource = z.infer<typeof AuditSourceSchema>;

export const AuditStatusSchema = z.enum(['SUCCESS', 'DENIED', 'FAILED']);
export type AuditStatus = z.infer<typeof AuditStatusSchema>;

export const JiraKeySchema = z
  .string()
  .regex(/^[A-Z][A-Z0-9_]+-\d+$/, 'Invalid Jira issue key');
export type JiraKey = z.infer<typeof JiraKeySchema>;

export const IsoTimestampSchema = z.string().datetime();
export type IsoTimestamp = z.infer<typeof IsoTimestampSchema>;

const NonEmptyKeySegmentSchema = z.string().trim().min(1).max(128);
const SpaceKeySchema = z
  .string()
  .trim()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_~-]+$/, 'Invalid Confluence space key');

/**
 * 2. Custom Entity Schemas (1:1 parity with manifest.yml storage.entities)
 */
export const BomDependencySchema = z.object({
  partNumber: NonEmptyKeySegmentSchema,
  supplierKey: NonEmptyKeySegmentSchema,
  confluencePageId: z.string().trim().min(1).max(64),
  epicKey: JiraKeySchema,
  dailyUnitRate: z.number().int().nonnegative(),
  unitMarginUsd: z.number().int().nonnegative(),
  leadTimeDays: z.number().int().positive(),
});
export type BomDependency = z.infer<typeof BomDependencySchema>;

export const BlastRadiusSnapshotSchema = z.object({
  incidentKey: JiraKeySchema,
  partNumber: NonEmptyKeySegmentSchema,
  severity: SeveritySchema,
  delayDays: z.number().int().nonnegative(),
  unitsAtRisk: z.number().int().nonnegative(),
  revenueAtRiskUsd: z.number().int().nonnegative(),
  computedAt: IsoTimestampSchema,
});
export type BlastRadiusSnapshot = z.infer<typeof BlastRadiusSnapshotSchema>;

export const MitigationAuditLogSchema = z.object({
  actorAccountId: NonEmptyKeySegmentSchema,
  actionName: NonEmptyKeySegmentSchema,
  source: AuditSourceSchema,
  targetAri: z.string().trim().min(1).max(512),
  status: AuditStatusSchema,
  createdAt: IsoTimestampSchema,
});
export type MitigationAuditLog = z.infer<typeof MitigationAuditLogSchema>;

export const DlqJobSchema = z.object({
  jobId: NonEmptyKeySegmentSchema,
  eventType: NonEmptyKeySegmentSchema,
  incidentKey: JiraKeySchema,
  errorCode: NonEmptyKeySegmentSchema,
  retryCount: z.number().int().nonnegative(),
  failedAt: IsoTimestampSchema,
});
export type DlqJob = z.infer<typeof DlqJobSchema>;

/**
 * 3. Action Input Schemas (matching manifest.yml action inputs)
 */
export const AnalyzeBlastRadiusInputSchema = z.object({
  incidentKey: JiraKeySchema,
  delayDaysOverride: z.number().int().positive().optional(),
});
export type AnalyzeBlastRadiusInput = z.infer<typeof AnalyzeBlastRadiusInputSchema>;

export const FindAlternateVendorsInputSchema = z.object({
  partNumber: NonEmptyKeySegmentSchema,
  maxLeadTimeDays: z.number().int().positive().optional(),
});
export type FindAlternateVendorsInput = z.infer<typeof FindAlternateVendorsInputSchema>;

export const CreateWarRoomPageInputSchema = z.object({
  incidentKey: JiraKeySchema,
  spaceKey: SpaceKeySchema,
  title: z.string().trim().min(1).max(255).optional(),
});
export type CreateWarRoomPageInput = z.infer<typeof CreateWarRoomPageInputSchema>;

export const CreateRecoveryTasksInputSchema = z.object({
  incidentKey: JiraKeySchema,
  targetVendorKey: NonEmptyKeySegmentSchema.optional(),
});
export type CreateRecoveryTasksInput = z.infer<typeof CreateRecoveryTasksInputSchema>;
