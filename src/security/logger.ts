const MAX_REDACT_DEPTH = 6;
const MAX_STRING_LENGTH = 500;

const SENSITIVE_KEY_PATTERN =
  /(?:email|emailaddress|displayname|password|secret|token|authorization|cookie|apikey|api_key|phone|ssn|address)/i;

const JWT_PATTERN = /\beyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\b/g;
const BEARER_PATTERN = /\bBearer\s+[A-Za-z0-9\-._~+/]+=*/gi;
const EMAIL_PATTERN = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

function sanitizeString(input: string): string {
  const sanitized = input
    .replace(JWT_PATTERN, '[REDACTED_JWT]')
    .replace(BEARER_PATTERN, 'Bearer [REDACTED]')
    .replace(EMAIL_PATTERN, '[REDACTED_EMAIL]');

  if (sanitized.length > MAX_STRING_LENGTH) {
    return `${sanitized.slice(0, MAX_STRING_LENGTH)}...[TRUNCATED]`;
  }
  return sanitized;
}

function redactRecursive(value: unknown, depth: number, seen: WeakSet<object>): unknown {
  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === 'string') {
    return sanitizeString(value);
  }

  if (typeof value === 'number' || typeof value === 'boolean') {
    return value;
  }

  if (typeof value === 'bigint') {
    return value.toString();
  }

  if (typeof value !== 'object') {
    return '[UNSERIALIZABLE]';
  }

  if (depth >= MAX_REDACT_DEPTH) {
    return '[REDACTED_DEPTH_LIMIT]';
  }

  if (seen.has(value)) {
    return '[CIRCULAR]';
  }
  seen.add(value);

  if (value instanceof Date) {
    return value.toISOString();
  }

  if (value instanceof Error) {
    return {
      name: value.name,
      message: sanitizeString(value.message),
    };
  }

  if (Array.isArray(value)) {
    return value.map((item) => redactRecursive(item, depth + 1, seen));
  }

  const out: Record<string, unknown> = {};
  for (const [key, entryValue] of Object.entries(value)) {
    if (SENSITIVE_KEY_PATTERN.test(key)) {
      out[key] = '[REDACTED]';
    } else {
      out[key] = redactRecursive(entryValue, depth + 1, seen);
    }
  }
  return out;
}

export function redactPii(value: unknown, depth: number = 0): unknown {
  return redactRecursive(value, depth, new WeakSet<object>());
}

export type LogLevel = 'DEBUG' | 'INFO' | 'WARN' | 'ERROR';

export interface StructuredLogEntry {
  readonly timestamp: string;
  readonly level: LogLevel;
  readonly component: string;
  readonly correlationId?: string;
  readonly event: string;
  readonly durationMs?: number;
  readonly meta?: Record<string, unknown>;
}

export interface StructuredLogger {
  debug(event: string, meta?: Record<string, unknown>, durationMs?: number): void;
  info(event: string, meta?: Record<string, unknown>, durationMs?: number): void;
  warn(event: string, meta?: Record<string, unknown>, durationMs?: number): void;
  error(event: string, meta?: Record<string, unknown>, durationMs?: number): void;
}

function emitLog(
  level: LogLevel,
  component: string,
  correlationId: string | undefined,
  event: string,
  meta?: Record<string, unknown>,
  durationMs?: number,
): void {
  const redactedMeta = meta !== undefined ? (redactPii(meta) as Record<string, unknown>) : undefined;

  const entry: StructuredLogEntry = {
    timestamp: new Date().toISOString(),
    level,
    component,
    ...(correlationId !== undefined ? { correlationId } : {}),
    event,
    ...(durationMs !== undefined ? { durationMs } : {}),
    ...(redactedMeta !== undefined ? { meta: redactedMeta } : {}),
  };

  const line = JSON.stringify(entry);
  if (level === 'ERROR') {
    console.error(line);
  } else if (level === 'WARN') {
    console.warn(line);
  } else {
    console.log(line);
  }
}

export function createLogger(component: string, correlationId?: string): StructuredLogger {
  return {
    debug(event: string, meta?: Record<string, unknown>, durationMs?: number): void {
      emitLog('DEBUG', component, correlationId, event, meta, durationMs);
    },
    info(event: string, meta?: Record<string, unknown>, durationMs?: number): void {
      emitLog('INFO', component, correlationId, event, meta, durationMs);
    },
    warn(event: string, meta?: Record<string, unknown>, durationMs?: number): void {
      emitLog('WARN', component, correlationId, event, meta, durationMs);
    },
    error(event: string, meta?: Record<string, unknown>, durationMs?: number): void {
      emitLog('ERROR', component, correlationId, event, meta, durationMs);
    },
  };
}
