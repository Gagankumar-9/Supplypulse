import { randomUUID } from 'node:crypto';
import type { Request } from '@forge/resolver';
import type { z } from 'zod';
import type { AuditSource } from '../schemas/domain';
import { PermissionDeniedError, normalizeError, type SafeErrorPayload } from '../security/errors';
import { createLogger, type StructuredLogger } from '../security/logger';
import { assertJiraPermissions, requireActorAccountId, type JiraPermissionKey } from '../security/rbac';
import { recordResolverMetric } from './telemetry';

export interface ResolverMeta {
  readonly correlationId: string;
  readonly durationMs: number;
  readonly timestamp: string;
  readonly handler: string;
}

export interface ResolverSuccess<T> {
  readonly ok: true;
  readonly data: T;
  readonly meta: ResolverMeta;
}

export interface ResolverFailure {
  readonly ok: false;
  readonly error: SafeErrorPayload['error'];
  readonly meta: ResolverMeta;
}

export type ResolverResponse<T> = ResolverSuccess<T> | ResolverFailure;

export interface ResolverContextInfo {
  readonly actorAccountId?: string;
  readonly cloudId?: string;
  readonly projectKey?: string;
  readonly issueKey?: string;
  readonly localId?: string;
  readonly moduleKey?: string;
}

export interface AuthzTarget {
  readonly projectKey?: string;
  readonly issueKey?: string;
  readonly targetAri: string;
}

export interface SafeResolverHandlerArgs<TInput> {
  readonly input: TInput;
  readonly ctx: ResolverContextInfo;
  readonly actorAccountId: string;
  readonly cloudId: string;
  readonly correlationId: string;
  readonly logger: StructuredLogger;
}

export interface SafeResolverOptions<TInput, TOutput> {
  readonly name: string;
  readonly component: string;
  readonly source: AuditSource;
  readonly schema: z.ZodType<TInput>;
  readonly requireAuth?: boolean;
  readonly requiredPermissions?: ReadonlyArray<JiraPermissionKey>;
  readonly resolveAuthzTarget?: (input: TInput, ctx: ResolverContextInfo) => AuthzTarget;
  readonly handler: (args: SafeResolverHandlerArgs<TInput>) => Promise<TOutput>;
}

function readNonEmptyString(value: unknown): string | undefined {
  if (typeof value !== 'string') {
    return undefined;
  }
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : undefined;
}

function asRecord(value: unknown): Record<string, unknown> | undefined {
  if (typeof value === 'object' && value !== null && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  return undefined;
}

/**
 * Extracts signed server-side context strictly from `req.context`.
 * Never inspects `req.payload` for identity or tenant identifiers.
 */
export function extractContextInfo(req: Pick<Request<unknown>, 'context'>): ResolverContextInfo {
  const contextRecord = asRecord(req.context);
  const extensionRecord = asRecord(contextRecord?.['extension']);
  const projectRecord = asRecord(extensionRecord?.['project']);
  const issueRecord = asRecord(extensionRecord?.['issue']);

  const actorAccountId = readNonEmptyString(contextRecord?.['accountId']);
  const cloudId = readNonEmptyString(contextRecord?.['cloudId']);
  const projectKey = readNonEmptyString(projectRecord?.['key']);
  const issueKey = readNonEmptyString(issueRecord?.['key']);
  const localId = readNonEmptyString(contextRecord?.['localId']);
  const moduleKey = readNonEmptyString(contextRecord?.['moduleKey']);

  return {
    ...(actorAccountId !== undefined ? { actorAccountId } : {}),
    ...(cloudId !== undefined ? { cloudId } : {}),
    ...(projectKey !== undefined ? { projectKey } : {}),
    ...(issueKey !== undefined ? { issueKey } : {}),
    ...(localId !== undefined ? { localId } : {}),
    ...(moduleKey !== undefined ? { moduleKey } : {}),
  };
}

function buildDefaultAuthzTarget(ctx: ResolverContextInfo, cloudId: string): AuthzTarget {
  const targetAri = ctx.issueKey
    ? `jira:issue:${ctx.issueKey}`
    : ctx.projectKey
      ? `jira:project:${ctx.projectKey}`
      : `jira:site:${cloudId}`;

  return {
    ...(ctx.projectKey !== undefined ? { projectKey: ctx.projectKey } : {}),
    ...(ctx.issueKey !== undefined ? { issueKey: ctx.issueKey } : {}),
    targetAri,
  };
}

export function createSafeResolverHandler<TInput, TOutput>(
  options: SafeResolverOptions<TInput, TOutput>,
): (req: Request<unknown>) => Promise<ResolverResponse<TOutput>> {
  const requireAuth = options.requireAuth !== false;
  const requiredPermissions: ReadonlyArray<JiraPermissionKey> =
    options.requiredPermissions ?? (requireAuth ? ['BROWSE_PROJECTS'] : []);

  return async (req: Request<unknown>): Promise<ResolverResponse<TOutput>> => {
    const correlationId = randomUUID();
    const startMs = Date.now();
    const logger = createLogger(options.component, correlationId);

    try {
      const ctx = extractContextInfo(req);

      let actorAccountId = 'anonymous';
      let cloudId = 'unknown';

      if (requireAuth) {
        actorAccountId = requireActorAccountId(
          ctx.actorAccountId,
          options.name,
          options.source,
          correlationId,
        );

        if (ctx.cloudId === undefined) {
          logger.warn('missing_tenant_cloud_id', {
            handler: options.name,
            source: options.source,
          });
          throw new PermissionDeniedError(
            `Missing authenticated Atlassian tenant context for ${options.name}.`,
            {
              correlationId,
              details: { actionName: options.name, source: options.source },
            },
          );
        }
        cloudId = ctx.cloudId;
      } else {
        if (ctx.actorAccountId !== undefined) {
          actorAccountId = ctx.actorAccountId;
        }
        if (ctx.cloudId !== undefined) {
          cloudId = ctx.cloudId;
        }
      }

      const input = options.schema.parse(req.payload ?? {});

      if (requireAuth && requiredPermissions.length > 0) {
        const target = options.resolveAuthzTarget
          ? options.resolveAuthzTarget(input, ctx)
          : buildDefaultAuthzTarget(ctx, cloudId);

        await assertJiraPermissions({
          required: requiredPermissions,
          ...(target.projectKey !== undefined ? { projectKey: target.projectKey } : {}),
          ...(target.issueKey !== undefined ? { issueKey: target.issueKey } : {}),
          actorAccountId,
          actionName: options.name,
          source: options.source,
          targetAri: target.targetAri,
          correlationId,
        });
      }

      const data = await options.handler({
        input,
        ctx,
        actorAccountId,
        cloudId,
        correlationId,
        logger,
      });

      const durationMs = Math.max(0, Date.now() - startMs);
      const timestamp = new Date().toISOString();

      recordResolverMetric({
        handler: options.name,
        ok: true,
        durationMs,
        timestamp,
      });

      logger.info(
        'resolver_succeeded',
        { handler: options.name, source: options.source },
        durationMs,
      );

      return {
        ok: true,
        data,
        meta: {
          correlationId,
          durationMs,
          timestamp,
          handler: options.name,
        },
      };
    } catch (err) {
      const normalized = normalizeError(err, correlationId);
      const durationMs = Math.max(0, Date.now() - startMs);
      const timestamp = new Date().toISOString();

      recordResolverMetric({
        handler: options.name,
        ok: false,
        durationMs,
        errorCode: normalized.code,
        timestamp,
      });

      logger.error(
        'resolver_failed',
        {
          handler: options.name,
          source: options.source,
          errorCode: normalized.code,
          httpStatus: normalized.httpStatus,
          retryable: normalized.retryable,
        },
        durationMs,
      );

      return {
        ok: false,
        error: normalized.toSafePayload().error,
        meta: {
          correlationId,
          durationMs,
          timestamp,
          handler: options.name,
        },
      };
    }
  };
}
