import { GRAPH_DEFAULTS } from '../config/constants';
import { ValidationError } from '../security/errors';

export interface CacheScope {
  readonly cloudId: string;
  readonly actorAccountId: string;
  readonly authMode: 'asUser' | 'asApp';
}

export interface ScopedTtlCacheOptions {
  readonly maxEntries?: number;
  readonly defaultTtlMs?: number;
  readonly nowFn?: () => number;
}

export interface CacheStats {
  readonly size: number;
  readonly maxEntries: number;
  readonly hits: number;
  readonly misses: number;
  readonly evictions: number;
  readonly hitRate: number;
}

interface CacheEntry<T> {
  readonly value: T;
  readonly expiresAtMs: number;
}

function assertNonEmptySegment(value: string, fieldName: string): string {
  const trimmed = value.trim();
  if (trimmed.length === 0) {
    throw new ValidationError(`Cache scope ${fieldName} must not be empty.`);
  }
  return trimmed;
}

/**
 * Builds a strictly tenant- and actor-isolated cache key.
 */
export function buildScopedCacheKey(scope: CacheScope, key: string): string {
  const cloudId = assertNonEmptySegment(scope.cloudId, 'cloudId');
  const actorAccountId = assertNonEmptySegment(scope.actorAccountId, 'actorAccountId');
  const itemKey = assertNonEmptySegment(key, 'key');
  return `${cloudId}:${scope.authMode}:${actorAccountId}:${itemKey}`;
}

export class ScopedTtlCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private readonly maxEntries: number;
  private readonly defaultTtlMs: number;
  private readonly nowFn: () => number;
  private hits = 0;
  private misses = 0;
  private evictions = 0;

  constructor(options?: ScopedTtlCacheOptions) {
    this.maxEntries = Math.max(1, Math.trunc(options?.maxEntries ?? GRAPH_DEFAULTS.CACHE_MAX_ENTRIES));
    this.defaultTtlMs = Math.max(1, Math.trunc(options?.defaultTtlMs ?? GRAPH_DEFAULTS.CACHE_TTL_MS));
    this.nowFn = options?.nowFn ?? (() => Date.now());
  }

  public get(scopedKey: string): T | undefined {
    const entry = this.store.get(scopedKey);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }

    if (this.nowFn() >= entry.expiresAtMs) {
      this.store.delete(scopedKey);
      this.misses += 1;
      return undefined;
    }

    // Refresh LRU order on access
    this.store.delete(scopedKey);
    this.store.set(scopedKey, entry);
    this.hits += 1;
    return entry.value;
  }

  public set(scopedKey: string, value: T, ttlMs?: number): void {
    const effectiveTtlMs = ttlMs ?? this.defaultTtlMs;
    if (!Number.isFinite(effectiveTtlMs) || effectiveTtlMs <= 0) {
      this.store.delete(scopedKey);
      return;
    }

    if (this.store.has(scopedKey)) {
      this.store.delete(scopedKey);
    } else {
      while (this.store.size >= this.maxEntries) {
        const oldestKey = this.store.keys().next().value;
        if (oldestKey === undefined) {
          break;
        }
        this.store.delete(oldestKey);
        this.evictions += 1;
      }
    }

    this.store.set(scopedKey, {
      value,
      expiresAtMs: this.nowFn() + effectiveTtlMs,
    });
  }

  public delete(scopedKey: string): boolean {
    return this.store.delete(scopedKey);
  }

  public clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
    this.evictions = 0;
  }

  public getStats(): CacheStats {
    const totalLookups = this.hits + this.misses;
    const hitRate =
      totalLookups === 0 ? 0 : Math.round((this.hits / totalLookups) * 10_000) / 10_000;

    return {
      size: this.store.size,
      maxEntries: this.maxEntries,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
      hitRate,
    };
  }
}
