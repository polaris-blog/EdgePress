interface MemoryEntry {
  value: unknown;
  expires: number;
}

const memory = new Map<string, MemoryEntry>();
const inflight = new Map<string, Promise<unknown>>();
const MEMORY_MAX = 200;
let generation = 0;

function memGet<T>(key: string): T | null {
  const hit = memory.get(key);
  if (!hit) return null;
  if (hit.expires < Date.now()) {
    memory.delete(key);
    return null;
  }
  // Refresh insertion order so the eviction below behaves like an LRU.
  memory.delete(key);
  memory.set(key, hit);
  return hit.value as T;
}

function memPut(key: string, value: unknown, ttl: number) {
  if (memory.size >= MEMORY_MAX) {
    const oldest = memory.keys().next().value;
    if (oldest !== undefined) memory.delete(oldest);
  }
  memory.set(key, { value, expires: Date.now() + ttl * 1000 });
}

export function clearMemoryCache() {
  generation += 1;
  memory.clear();
  inflight.clear();
}

/**
 * Per-isolate memoization for expensive read-only queries (site totals,
 * taxonomies, ...). Deduplicates concurrent callers and never touches KV, so
 * it costs no billed KV operations.
 */
export async function memo<T>(key: string, ttlSeconds: number, produce: () => Promise<T>): Promise<T> {
  const hit = memGet<T>(key);
  if (hit !== null) return hit;
  const pending = inflight.get(key);
  if (pending) return pending as Promise<T>;
  const startedAt = generation;
  const promise = produce().then(
    (value) => {
      inflight.delete(key);
      if (startedAt === generation) memPut(key, value, ttlSeconds);
      return value;
    },
    (error) => {
      inflight.delete(key);
      throw error;
    },
  );
  inflight.set(key, promise);
  return promise;
}

/** KV-backed JSON cache with per-isolate memory L1 and graceful no-KV fallback. */
export async function cacheGet<T>(kv: KVNamespace | undefined, key: string): Promise<T | null> {
  const hit = memGet<T>(key);
  if (hit !== null) return hit;
  if (!kv) return null;
  try {
    const raw = await kv.get(key);
    if (!raw) return null;
    const value = JSON.parse(raw) as T;
    memPut(key, value, 30);
    return value;
  } catch {
    return null;
  }
}

export async function cachePut(
  kv: KVNamespace | undefined,
  key: string,
  value: unknown,
  ttl = 300,
): Promise<void> {
  memPut(key, value, Math.min(ttl, 30));
  if (!kv) return;
  try {
    await kv.put(key, JSON.stringify(value), { expirationTtl: Math.max(60, ttl) });
  } catch {
    // Cache is best-effort. The blog must keep working without KV.
  }
}

export async function cacheDelete(kv: KVNamespace | undefined, keys: string[]): Promise<void> {
  for (const key of keys) memory.delete(key);
  if (!kv) return;
  await Promise.all(keys.map((key) => kv.delete(key).catch(() => undefined)));
}
