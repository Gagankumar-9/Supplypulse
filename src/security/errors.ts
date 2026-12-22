import { ZodError } from 'zod';
import { AtlassianApiError } from '../storage/atlassianClient';
import { RepositoryError } from '../storage/repositories';

export type ErrorCode =
  | 'VALIDATION_ERROR'
  | 'PERMISSION_DENIED'
  | 'NOT_FOUND'
  | 'RATE_LIMITED'
  | 'UPSTREAM_UNAVAILABLE'
  | 'IDEMPOTENCY_CONFLICT'
  | 'STORAGE_ERROR'
  | 'INTERNAL_ERROR';

export interface SafeErrorPayload {
  readonly ok: false;
  readonly error: {
    readonly code: ErrorCode;
    readonly message: string;
    readonly retryable: boolean;
    readonly correlationId?: string;
    readonly retryAfterMs?: number;
  };
}

export interface SupplyPulseErrorOptions extends ErrorOptions {
  readonly code: ErrorCode;
  readonly httpStatus: number;
  readonly retryable: boolean;
  readonly safeMessage: string;
  readonly correlationId?: string;
  readonly retryAfterMs?: number;
  readonly details?: Record<string, unknown>;
}

export class SupplyPulseError extends Error {
  public readonly code: ErrorCode;
  public readonly httpStatus: number;
  public readonly retryable: boolean;
  public readonly safeMessage: string;
  private _correlationId?: string;
  public readonly retryAfterMs?: number;
  public readonly details?: Record<string, unknown>;

  constructor(options: SupplyPulseErrorOptions, internalMessage?: string) {
    super(internalMessage ?? options.safeMessage, options);
    this.name = 'SupplyPulseError';
    this.code = options.code;
    this.httpStatus = options.httpStatus;
    this.retryable = options.retryable;
    this.safeMessage = options.safeMessage;

    if (options.correlationId !== undefined) {
      this._correlationId = options.correlationId;
    }
    if (options.retryAfterMs !== undefined) {
      this.retryAfterMs = options.retryAfterMs;
    }
    if (options.details !== undefined) {
      this.details = options.details;
    }
  }

  public get correlationId(): string | undefined {
    return this._correlationId;
  }

  /**
   * Attaches a correlationId if one has not already been recorded, preserving subclass identity.
   */
  public attachCorrelationId(correlationId: string | undefined): this {
    if (correlationId !== undefined && this._correlationId === undefined) {
      this._correlationId = correlationId;
    }
    return this;
  }

  public toSafePayload(): SafeErrorPayload {
    return {
      ok: false,
      error: {
        code: this.code,
        message: this.safeMessage,
        retryable: this.retryable,
        ...(this._correlationId !== undefined ? { correlationId: this._correlationId } : {}),
        ...(this.retryAfterMs !== undefined ? { retryAfterMs: this.retryAfterMs } : {}),
      },
    };
  }
}

export interface SubclassErrorInit extends ErrorOptions {
  readonly safeMessage?: string;
  readonly correlationId?: string;
  readonly details?: Record<string, unknown>;
}

export class ValidationError extends SupplyPulseError {
  constructor(safeMessage: string, options?: SubclassErrorInit, internalMessage?: string) {
    super(
      {
        code: 'VALIDATION_ERROR',
        httpStatus: 400,
        retryable: false,
        safeMessage,
        ...(options?.correlationId !== undefined ? { correlationId: options.correlationId } : {}),
        ...(options?.details !== undefined ? { details: options.details } : {}),
        ...(options?.cause !== undefined ? { cause: options.cause } : {}),
      },
      internalMessage,
    );
    this.name = 'ValidationError';
  }
}

export class PermissionDeniedError extends SupplyPulseError {
  constructor(
    safeMessage: string = 'You do not have permission to perform this action.',
    options?: SubclassErrorInit,
    internalMessage?: string,
  ) {
    super(
      {
        code: 'PERMISSION_DENIED',
        httpStatus: 403,
        retryable: false,
        safeMessage,
        ...(options?.correlationId !== undefined ? { correlationId: options.correlationId } : {}),
        ...(options?.details !== undefined ? { details: options.details } : {}),
        ...(options?.cause !== undefined ? { cause: options.cause } : {}),
      },
      internalMessage,
    );
    this.name = 'PermissionDeniedError';
  }
}

export class ResourceNotFoundError extends SupplyPulseError {
  constructor(
    safeMessage: string = 'The requested resource was not found.',
    options?: SubclassErrorInit,
    internalMessage?: string,
  ) {
    super(
      {
        code: 'NOT_FOUND',
        httpStatus: 404,
        retryable: false,
        safeMessage,
        ...(options?.correlationId !== undefined ? { correlationId: options.correlationId } : {}),
        ...(options?.details !== undefined ? { details: options.details } : {}),
        ...(options?.cause !== undefined ? { cause: options.cause } : {}),
      },
      internalMessage,
    );
    this.name = 'ResourceNotFoundError';
  }
}

export class RateLimitError extends SupplyPulseError {
  constructor(
    safeMessage: string = 'Upstream API rate limit exceeded. Please retry shortly.',
    options?: SubclassErrorInit & { readonly retryAfterMs?: number },
    internalMessage?: string,
  ) {
    super(
      {
        code: 'RATE_LIMITED',
        httpStatus: 429,
        retryable: true,
        safeMessage,
        ...(options?.retryAfterMs !== undefined ? { retryAfterMs: options.retryAfterMs } : {}),
        ...(options?.correlationId !== undefined ? { correlationId: options.correlationId } : {}),
        ...(options?.details !== undefined ? { details: options.details } : {}),
        ...(options?.cause !== undefined ? { cause: options.cause } : {}),
      },
      internalMessage,
    );
    this.name = 'RateLimitError';
  }
}

export class UpstreamDependencyError extends SupplyPulseError {
  constructor(
    safeMessage: string = 'An upstream Atlassian service is temporarily unavailable.',
    options?: SubclassErrorInit,
    internalMessage?: string,
  ) {
    super(
      {
        code: 'UPSTREAM_UNAVAILABLE',
        httpStatus: 503,
        retryable: true,
        safeMessage,
        ...(options?.correlationId !== undefined ? { correlationId: options.correlationId } : {}),
        ...(options?.details !== undefined ? { details: options.details } : {}),
        ...(options?.cause !== undefined ? { cause: options.cause } : {}),
      },
      internalMessage,
    );
    this.name = 'UpstreamDependencyError';
  }
}

export class IdempotencyConflictError extends SupplyPulseError {
  constructor(
    safeMessage: string = 'This operation conflicts with an already-processed request.',
    options?: SubclassErrorInit,
    internalMessage?: string,
  ) {
    super(
      {
        code: 'IDEMPOTENCY_CONFLICT',
        httpStatus: 409,
        retryable: false,
        safeMessage,
        ...(options?.correlationId !== undefined ? { correlationId: options.correlationId } : {}),
        ...(options?.details !== undefined ? { details: options.details } : {}),
        ...(options?.cause !== undefined ? { cause: options.cause } : {}),
      },
      internalMessage,
    );
    this.name = 'IdempotencyConflictError';
  }
}

function summarizeZodError(err: ZodError): string {
  const parts = err.issues.map((issue) => {
    const path = issue.path.length > 0 ? issue.path.join('.') : 'input';
    return `${path}: ${issue.message}`;
  });
  return parts.length > 0 ? `Invalid input (${parts.join('; ')})` : 'Invalid input payload.';
}

export function normalizeError(err: unknown, correlationId?: string): SupplyPulseError {
  if (err instanceof SupplyPulseError) {
    return err.attachCorrelationId(correlationId);
  }

  if (err instanceof ZodError) {
    return new ValidationError(summarizeZodError(err), {
      ...(correlationId !== undefined ? { correlationId } : {}),
      details: { issueCount: err.issues.length },
      cause: err,
    });
  }

  if (err instanceof AtlassianApiError) {
    const baseOpts: SubclassErrorInit = {
      ...(correlationId !== undefined ? { correlationId } : {}),
      details: { endpoint: err.endpoint, upstreamStatus: err.status },
      cause: err,
    };

    if (err.status === 401 || err.status === 403) {
      return new PermissionDeniedError(
        'Access denied by Atlassian permissions.',
        baseOpts,
        err.message,
      );
    }
    if (err.status === 404) {
      return new ResourceNotFoundError(
        'Requested Atlassian resource was not found.',
        baseOpts,
        err.message,
      );
    }
    if (err.status === 409) {
      return new IdempotencyConflictError(
        'Atlassian resource state conflict.',
        baseOpts,
        err.message,
      );
    }
    if (err.status === 429) {
      return new RateLimitError(
        'Atlassian API rate limit reached; retry later.',
        {
          ...baseOpts,
          ...(err.retryAfterMs !== undefined ? { retryAfterMs: err.retryAfterMs } : {}),
        },
        err.message,
      );
    }
    if (err.status >= 500) {
      return new UpstreamDependencyError(
        'Upstream Atlassian service returned a transient error.',
        baseOpts,
        err.message,
      );
    }
    if (err.status === 400 || err.status === 422) {
      return new ValidationError(
        'Atlassian API rejected the request payload.',
        baseOpts,
        err.message,
      );
    }

    return new SupplyPulseError(
      {
        code: 'INTERNAL_ERROR',
        httpStatus: 500,
        retryable: false,
        safeMessage: 'An unexpected error occurred while communicating with Atlassian.',
        ...baseOpts,
      },
      err.message,
    );
  }

  if (err instanceof RepositoryError) {
    return new SupplyPulseError(
      {
        code: 'STORAGE_ERROR',
        httpStatus: 500,
        retryable: true,
        safeMessage: 'A storage error occurred while accessing SupplyPulse data.',
        ...(correlationId !== undefined ? { correlationId } : {}),
        details: { entity: err.entity, operation: err.operation },
        cause: err,
      },
      err.message,
    );
  }

  return new SupplyPulseError(
    {
      code: 'INTERNAL_ERROR',
      httpStatus: 500,
      retryable: false,
      safeMessage: 'An unexpected internal error occurred.',
      ...(correlationId !== undefined ? { correlationId } : {}),
      cause: err,
    },
    err instanceof Error ? err.message : 'Unknown non-Error exception',
  );
}
