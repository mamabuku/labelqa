import type { AudioMetrics } from './types';

/**
 * Computes a fast deterministic 64-bit-ish hex fingerprint from PCM samples + sampleRate.
 * Samples at up to 256 evenly distributed points so even 120s 48kHz audio hashes in <0.05ms.
 */
export function computeAudioFingerprint(
  pcm: Float32Array | ArrayLike<number>,
  sampleRate: number
): string {
  const len = pcm.length;
  let h1 = 0x811c9dc5 ^ len;
  let h2 = 0x9e3779b9 ^ Math.round(sampleRate);

  const step = Math.max(1, Math.floor(len / 256));
  for (let i = 0; i < len; i += step) {
    const s = pcm[i];
    const q = s - s === 0 ? Math.round(s * 32767) : 0x7fff;
    h1 = Math.imul(h1 ^ (q & 0xffff), 0x01000193);
    h2 = Math.imul(h2 ^ ((q >> 4) ^ i), 0x01000193);
  }
  return `${sampleRate}:${len}:${(h1 >>> 0).toString(16)}:${(h2 >>> 0).toString(16)}`;
}

/**
 * SessionGuard enforces Invariant I3 (strict taskId <-> metric binding):
 * - Every SPA task switch or media source change increments mediaSessionId monotonically.
 * - Any async DSP worker result returning with an older mediaSessionId is dropped.
 * - Keeps a bounded LRU cache keyed by audio fingerprint to avoid redundant DSP scans.
 */
export class SessionGuard {
  private sessionId = 0;
  private taskKey = '';
  private readonly cache = new Map<string, AudioMetrics>();
  private readonly maxCacheSize: number;

  constructor(maxCacheSize = 64) {
    this.maxCacheSize = Math.max(1, maxCacheSize);
  }

  get currentSessionId(): number {
    return this.sessionId;
  }

  get currentTaskKey(): string {
    return this.taskKey;
  }

  /**
   * Advances to a new media session, invalidating all previous in-flight tasks.
   */
  nextSession(taskKey = ''): number {
    this.sessionId += 1;
    this.taskKey = taskKey;
    return this.sessionId;
  }

  /**
   * Advances only if taskKey changed; returns { sessionId, changed }.
   */
  ensureTask(taskKey: string): { sessionId: number; changed: boolean } {
    if (taskKey && taskKey === this.taskKey && this.sessionId > 0) {
      return { sessionId: this.sessionId, changed: false };
    }
    return { sessionId: this.nextSession(taskKey), changed: true };
  }

  isCurrent(sessionId: number): boolean {
    return sessionId > 0 && sessionId === this.sessionId;
  }

  /**
   * Accepts an async result ONLY if its sessionId matches the active session.
   * Returns null for stale results.
   */
  acceptResult<T>(sessionId: number, result: T): T | null {
    return this.isCurrent(sessionId) ? result : null;
  }

  getCachedMetrics(fingerprint: string): AudioMetrics | undefined {
    const hit = this.cache.get(fingerprint);
    if (!hit) return undefined;
    // Refresh LRU order
    this.cache.delete(fingerprint);
    this.cache.set(fingerprint, hit);
    return hit;
  }

  setCachedMetrics(fingerprint: string, metrics: AudioMetrics): void {
    if (this.cache.has(fingerprint)) {
      this.cache.delete(fingerprint);
    } else if (this.cache.size >= this.maxCacheSize) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey !== undefined) {
        this.cache.delete(oldestKey);
      }
    }
    this.cache.set(fingerprint, metrics);
  }

  clearCache(): void {
    this.cache.clear();
  }
}
