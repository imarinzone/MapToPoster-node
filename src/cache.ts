interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

/**
 * Simple in-memory TTL cache with optional maximum size eviction.
 */
export class TTLCache<T = unknown> {
  private readonly entries = new Map<string, CacheEntry<T>>();
  private readonly ttlMs: number;
  private readonly maxSize: number;

  constructor(ttlMs: number, maxSize = 500) {
    this.ttlMs = ttlMs;
    this.maxSize = maxSize;
  }

  get(key: string): T | undefined {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (Date.now() > entry.expiresAt) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  set(key: string, value: T): void {
    const expiresAt = Date.now() + this.ttlMs;
    if (this.maxSize > 0 && this.entries.size >= this.maxSize && !this.entries.has(key)) {
      this.evictOne();
    }
    this.entries.set(key, { value, expiresAt });
  }

  private evictOne(): void {
    const now = Date.now();
    let oldestKey: string | undefined;
    let oldestExp = Infinity;

    for (const [key, entry] of this.entries.entries()) {
      if (now > entry.expiresAt) {
        this.entries.delete(key);
        return;
      }
      if (entry.expiresAt < oldestExp) {
        oldestExp = entry.expiresAt;
        oldestKey = key;
      }
    }

    if (oldestKey !== undefined) {
      this.entries.delete(oldestKey);
    }
  }
}
