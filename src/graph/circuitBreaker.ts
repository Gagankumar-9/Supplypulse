import { GRAPH_DEFAULTS } from '../config/constants';
import {
  type ErrorCode,
  PermissionDeniedError,
  RateLimitError,
  UpstreamDependencyError,
  ValidationError,
  normalizeError,
} from '../security/errors';

export type CircuitState = 'CLOSED' | 'OPEN' | 'HALF_OPEN';

export interface CircuitBreakerOptions {
  readonly name: string;
  readonly failureThreshold?: number;
  readonly cooldownMs?: number;
  readonly halfOpenMaxProbes?: number;
  readonly nowFn?: () => number;
  readonly shouldTrip?: (err: unknown) => boolean;
}

export interface CircuitBreakerSnapshot {
  readonly name: string;
  readonly state: CircuitState;
  readonly consecutiveFailures: number;
  readonly failureThreshold: number;
  readonly cooldownMs: number;
  readonly openedAt: number | null;
  readonly lastFailureAt: number | null;
  readonly lastErrorCode: ErrorCode | null;
  readonly totalTrips: number;
}

function defaultShouldTrip(err: unknown): boolean {
  const normalized = normalizeError(err);
  if (normalized instanceof PermissionDeniedError || normalized instanceof ValidationError) {
    return false;
  }
  return (
    normalized instanceof UpstreamDependencyError ||
    normalized instanceof RateLimitError ||
    normalized.retryable
  );
}

export class CircuitBreaker {
  private readonly name: string;
  private readonly failureThreshold: number;
  private readonly cooldownMs: number;
  private readonly halfOpenMaxProbes: number;
  private readonly nowFn: () => number;
  private readonly shouldTripFn: (err: unknown) => boolean;

  private state: CircuitState = 'CLOSED';
  private consecutiveFailures = 0;
  private halfOpenInFlight = 0;
  private openedAt: number | null = null;
  private lastFailureAt: number | null = null;
  private lastErrorCode: ErrorCode | null = null;
  private totalTrips = 0;

  constructor(options: CircuitBreakerOptions) {
    this.name = options.name;
    this.failureThreshold = Math.max(
      1,
      Math.trunc(options.failureThreshold ?? GRAPH_DEFAULTS.CB_FAILURE_THRESHOLD),
    );
    this.cooldownMs = Math.max(1, Math.trunc(options.cooldownMs ?? GRAPH_DEFAULTS.CB_COOLDOWN_MS));
    this.halfOpenMaxProbes = Math.max(1, Math.trunc(options.halfOpenMaxProbes ?? 1));
    this.nowFn = options.nowFn ?? (() => Date.now());
    this.shouldTripFn = options.shouldTrip ?? defaultShouldTrip;
  }

  public async execute<T>(operation: () => Promise<T>): Promise<T> {
    const now = this.nowFn();

    if (this.state === 'OPEN') {
      if (this.openedAt !== null && now - this.openedAt < this.cooldownMs) {
        throw new UpstreamDependencyError(
          `Circuit breaker '${this.name}' is OPEN`,
          {
            details: {
              breaker: this.name,
              state: this.state,
              cooldownRemainingMs: this.cooldownMs - (now - this.openedAt),
            },
          },
        );
      }
      this.state = 'HALF_OPEN';
      this.halfOpenInFlight = 0;
    }

    const enteredHalfOpen = this.state === 'HALF_OPEN';
    if (enteredHalfOpen) {
      if (this.halfOpenInFlight >= this.halfOpenMaxProbes) {
        throw new UpstreamDependencyError(
          `Circuit breaker '${this.name}' is HALF_OPEN and probe capacity is saturated`,
          { details: { breaker: this.name, state: this.state } },
        );
      }
      this.halfOpenInFlight += 1;
    }

    try {
      const result = await operation();
      this.onSuccess(enteredHalfOpen);
      return result;
    } catch (err) {
      this.onFailure(err, enteredHalfOpen);
      throw err;
    }
  }

  private onSuccess(enteredHalfOpen: boolean): void {
    if (enteredHalfOpen) {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
    }
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.openedAt = null;
  }

  private onFailure(err: unknown, enteredHalfOpen: boolean): void {
    if (enteredHalfOpen) {
      this.halfOpenInFlight = Math.max(0, this.halfOpenInFlight - 1);
    }

    if (!this.shouldTripFn(err)) {
      return;
    }

    const now = this.nowFn();
    const normalized = normalizeError(err);
    this.lastFailureAt = now;
    this.lastErrorCode = normalized.code;

    if (enteredHalfOpen || this.state === 'HALF_OPEN') {
      this.consecutiveFailures += 1;
      this.tripOpen(now);
      return;
    }

    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= this.failureThreshold) {
      this.tripOpen(now);
    }
  }

  private tripOpen(now: number): void {
    this.state = 'OPEN';
    this.openedAt = now;
    this.totalTrips += 1;
  }

  public getSnapshot(): CircuitBreakerSnapshot {
    return {
      name: this.name,
      state: this.state,
      consecutiveFailures: this.consecutiveFailures,
      failureThreshold: this.failureThreshold,
      cooldownMs: this.cooldownMs,
      openedAt: this.openedAt,
      lastFailureAt: this.lastFailureAt,
      lastErrorCode: this.lastErrorCode,
      totalTrips: this.totalTrips,
    };
  }

  public reset(): void {
    this.state = 'CLOSED';
    this.consecutiveFailures = 0;
    this.halfOpenInFlight = 0;
    this.openedAt = null;
    this.lastFailureAt = null;
    this.lastErrorCode = null;
    this.totalTrips = 0;
  }
}
