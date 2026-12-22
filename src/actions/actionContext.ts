import { randomUUID } from 'node:crypto';
import type { z } from 'zod';
import type { AuditSource } from '../schemas/domain';
import {
  PermissionDeniedError,
  type SafeErrorPayload,
  normalizeError,
} from '../security/errors';
import { type StructuredLogger, createLogger } from '../security/logger';
import { requireActorAccountId } from '../security/rbac';
import {
  MCP_RESPONSE_LIMITS,
  type McpToolKey,
  boundMcpPayload,
  getMcpToolContract,
  resolveMcpToolKeyFromActionName,
} from './mcpMetadata';

export interface McpResponseMeta {
  readonly toolKey: string;
  readonly actionVerb: 'GET' | 'CREATE';
  readonly readOnly: boolean;
  readonly requiresUserConfirmation: boolean;
  readonly auditSource: 'ROVO_MCP';
  readonly truncated: boolean;
  readonly truncatedFields: string[];
}

export type ActionResponse<T> =
  | {
      readonly ok: true;
      readonly actionName: string;
      readonly source: AuditSource;
      readonly correlationId: string;
      readonly summary: string;
      readonly data: T;
      readonly mcpMeta?: McpResponseMeta;
    }
  | {
      readonly ok: false;
      readonly actionName: string;
      readonly source: AuditSource;
      readonly correlationId: string;
      readonly summary: string;
      readonly error: SafeErrorPayload['error'];
    };

export interface ActionActorContext {
  readonly actorAccountId: string;
  readonly cloudId: string;
  readonly source: AuditSource;
  readonly correlationId: string;
}

interface RawForgeActionContext {
  readonly accountId?: unknown;
  readonly cloudId?: unknown;
  readonly moduleKey?: unknown;
  readonly invocationSource?: unknown;
  readonly source?: unknown;
  readonly channel?: unknown;
  readonly principal?: {
    readonly accountId?: unknown;
  };
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function detectActionSource(
  forgeContext: unknown,
  explicitSource?: AuditSource,
): AuditSource {
  if (explicitSource !== undefined) {
    return explicitSource;
  }
  if (!isPlainRecord(forgeContext)) {
    return 'ROVO_AGENT';
  }
  const typed = forgeContext as RawForgeActionContext;
  const candidates = [
    typed.moduleKey,
    typed.invocationSource,
    typed.source,
    typed.channel,
  ];
  const isMcp = candidates.some(
    (val) => typeof val === 'string' && val.toLowerCase().includes('mcp'),
  );
  return isMcp ? 'ROVO_MCP' : 'ROVO_AGENT';
}

/**
 * Extracts and validates the signed Atlassian Forge caller context.
 * Strictly ignores any actor or tenant identifiers inside LLM/client payloads.
 */
export function extractActionContext(
  forgeContext: unknown,
  explicitSource?: AuditSource,
  correlationIdOverride?: string,
): ActionActorContext {
  const correlationId = correlationIdOverride ?? randomUUID();
  const source = detectActionSource(forgeContext, explicitSource);
  const rawCtx: RawForgeActionContext = isPlainRecord(forgeContext)
    ? (forgeContext as RawForgeActionContext)
    : {};

  const rawAccountId =
    typeof rawCtx.accountId === 'string'
      ? rawCtx.accountId
      : typeof rawCtx.principal?.accountId === 'string'
        ? rawCtx.principal.accountId
        : undefined;

  const actorAccountId = requireActorAccountId(
    rawAccountId,
    'ROVO_ACTION',
    source,
    correlationId,
  );

  const cloudId = typeof rawCtx.cloudId === 'string' ? rawCtx.cloudId.trim() : '';
  if (cloudId.length === 0) {
    throw new PermissionDeniedError(
      'Missing Atlassian Cloud tenant context for action execution.',
      {
        correlationId,
        details: { source },
      },
    );
  }

  return {
    actorAccountId,
    cloudId,
    source,
    correlationId,
  };
}

function stripInjectedForgeContext(payload: unknown): unknown {
  if (payload === undefined || payload === null) {
    return {};
  }
  if (!isPlainRecord(payload)) {
    return payload;
  }
  const { context: _forgeInjectedContext, ...rest } = payload;
  return rest;
}

export interface SafeActionOptions<TInput, TOutput> {
  readonly actionName: string;
  readonly toolKey?: McpToolKey;
  readonly schema: z.ZodType<TInput>;
  readonly explicitSource?: AuditSource;
  readonly handler: (args: {
    readonly input: TInput;
    readonly actorCtx: ActionActorContext;
    readonly logger: StructuredLogger;
  }) => Promise<{ readonly summary: string; readonly data: TOutput }>;
}

function clampMcpSummary(summary: string): string {
  if (summary.length <= MCP_RESPONSE_LIMITS.MAX_SUMMARY_CHARS) {
    return summary;
  }
  return `${summary.slice(0, MCP_RESPONSE_LIMITS.MAX_SUMMARY_CHARS - 3)}...`;
}

/**
 * Wraps a Rovo Agent / Rovo MCP action handler in strict AuthN extraction,
 * Zod input validation, correlation tracking, and fail-closed error normalization.
 */
export function runSafeAction<TInput, TOutput>(
  options: SafeActionOptions<TInput, TOutput>,
): (payload: unknown, forgeContext?: unknown) => Promise<ActionResponse<TOutput>> {
  return async (
    payload: unknown,
    forgeContext?: unknown,
  ): Promise<ActionResponse<TOutput>> => {
    const correlationId = randomUUID();
    const fallbackSource = detectActionSource(forgeContext, options.explicitSource);
    const logger = createLogger('rovo-actions', correlationId);
    const startedAt = Date.now();

    try {
      const actorCtx = extractActionContext(
        forgeContext,
        options.explicitSource,
        correlationId,
      );
      const sanitizedPayload = stripInjectedForgeContext(payload);
      const input = options.schema.parse(sanitizedPayload);

      const result = await options.handler({
        input,
        actorCtx,
        logger,
      });

      let responseData = result.data;
      let responseSummary = result.summary;
      let mcpMeta: McpResponseMeta | undefined;

      if (actorCtx.source === 'ROVO_MCP') {
        const resolvedToolKey =
          options.toolKey ?? resolveMcpToolKeyFromActionName(options.actionName);
        const contract =
          resolvedToolKey !== undefined ? getMcpToolContract(resolvedToolKey) : undefined;
        const bounded = boundMcpPayload(
          result.data,
          MCP_RESPONSE_LIMITS.MAX_ARRAY_ITEMS,
        );
        responseData = bounded.data;
        responseSummary = clampMcpSummary(result.summary);

        if (contract !== undefined) {
          mcpMeta = {
            toolKey: contract.toolKey,
            actionVerb: contract.actionVerb,
            readOnly: contract.readOnly,
            requiresUserConfirmation: contract.requiresUserConfirmation,
            auditSource: 'ROVO_MCP',
            truncated: bounded.truncated,
            truncatedFields: bounded.truncatedFields,
          };
        }
      }

      logger.info('action_completed', {
        actionName: options.actionName,
        source: actorCtx.source,
        durationMs: Date.now() - startedAt,
        ...(mcpMeta !== undefined ? { mcpTruncated: mcpMeta.truncated } : {}),
      });

      return {
        ok: true,
        actionName: options.actionName,
        source: actorCtx.source,
        correlationId,
        summary: responseSummary,
        data: responseData,
        ...(mcpMeta !== undefined ? { mcpMeta } : {}),
      };
    } catch (err) {
      const safeError = normalizeError(err, correlationId);
      logger.warn('action_failed', {
        actionName: options.actionName,
        source: fallbackSource,
        errorCode: safeError.code,
        durationMs: Date.now() - startedAt,
      });

      return {
        ok: false,
        actionName: options.actionName,
        source: fallbackSource,
        correlationId,
        summary: safeError.safeMessage,
        error: safeError.toSafePayload().error,
      };
    }
  };
}
