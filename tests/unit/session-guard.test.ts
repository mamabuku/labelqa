import { describe, expect, it } from 'vitest';
import { computeAudioFingerprint, SessionGuard } from '../../src/core/session-guard';
import { analyzeAudio } from '../../src/core/audio-metrics';

describe('SessionGuard regression tests (Invariant I3: strict taskId <-> metric binding)', () => {
  it('handles 20 rapid SPA task switches with out-of-order async returns and only accepts the active session', async () => {
    const guard = new SessionGuard(16);
    const totalTasks = 20;

    interface InFlightJob {
      taskKey: string;
      sessionId: number;
      delayMs: number;
      payload: { taskKey: string; metricScore: number };
    }

    const jobs: InFlightJob[] = [];
    for (let i = 1; i <= totalTasks; i++) {
      const taskKey = `task-${i}`;
      const { sessionId, changed } = guard.ensureTask(taskKey);
      expect(changed).toBe(true);
      expect(sessionId).toBe(i);

      // Re-ensuring same task is idempotent and does not bump sessionId
      const repeat = guard.ensureTask(taskKey);
      expect(repeat).toEqual({ sessionId: i, changed: false });

      // Intentionally invert delays so older tasks return AFTER newer tasks
      jobs.push({
        taskKey,
        sessionId,
        delayMs: (totalTasks - i) * 2,
        payload: { taskKey, metricScore: i * 10 },
      });
    }

    // Active task is task-20 (sessionId = 20)
    expect(guard.currentSessionId).toBe(20);
    expect(guard.currentTaskKey).toBe('task-20');

    // Simulate out-of-order arrivals (e.g., 20 arrives first, then 5, 19, 1, ...)
    const shuffledOrder = [19, 4, 18, 0, 12, 7, 15, 2, 17, 11, 9, 16, 3, 14, 1, 13, 6, 8, 10, 5];
    const accepted: Array<{ taskKey: string; metricScore: number }> = [];

    for (const idx of shuffledOrder) {
      const job = jobs[idx];
      const result = guard.acceptResult(job.sessionId, job.payload);
      if (result !== null) {
        accepted.push(result);
      }
    }

    expect(accepted).toHaveLength(1);
    expect(accepted[0]).toEqual({ taskKey: 'task-20', metricScore: 200 });
  });

  it('rejects sessionId <= 0 and stale sessions after nextSession', () => {
    const guard = new SessionGuard();
    expect(guard.isCurrent(0)).toBe(false);
    expect(guard.acceptResult(0, 'x')).toBeNull();

    const s1 = guard.nextSession('a');
    expect(guard.acceptResult(s1, 'a-metrics')).toBe('a-metrics');

    const s2 = guard.nextSession('b');
    expect(s2).toBeGreaterThan(s1);
    expect(guard.acceptResult(s1, 'stale-a')).toBeNull();
    expect(guard.acceptResult(s2, 'fresh-b')).toBe('fresh-b');
  });

  it('maintains bounded LRU metrics cache and refreshes recently hit fingerprints', () => {
    const guard = new SessionGuard(2);
    const m1 = analyzeAudio(new Float32Array(1600), 16000);
    const m2 = analyzeAudio(new Float32Array(3200), 16000);
    const m3 = analyzeAudio(new Float32Array(4800), 16000);

    guard.setCachedMetrics('fp-1', m1);
    guard.setCachedMetrics('fp-2', m2);
    // Touch fp-1 so fp-2 becomes least-recently-used
    expect(guard.getCachedMetrics('fp-1')).toBe(m1);

    guard.setCachedMetrics('fp-3', m3);
    expect(guard.getCachedMetrics('fp-2')).toBeUndefined();
    expect(guard.getCachedMetrics('fp-1')).toBe(m1);
    expect(guard.getCachedMetrics('fp-3')).toBe(m3);

    guard.clearCache();
    expect(guard.getCachedMetrics('fp-1')).toBeUndefined();
  });

  it('computes fast deterministic audio fingerprints safely for empty and NaN inputs', () => {
    const a = new Float32Array([0.1, -0.2, 0.3, 0.4]);
    const b = new Float32Array([0.1, -0.2, 0.3, 0.4]);
    const c = new Float32Array([0.1, -0.2, 0.3, -0.4]);

    expect(computeAudioFingerprint(a, 16000)).toBe(computeAudioFingerprint(b, 16000));
    expect(computeAudioFingerprint(a, 16000)).not.toBe(computeAudioFingerprint(c, 16000));
    expect(computeAudioFingerprint(new Float32Array(0), 16000)).toMatch(/^16000:0:/);
    expect(computeAudioFingerprint([Number.NaN, Number.POSITIVE_INFINITY], 16000)).toMatch(/^16000:2:/);
  });
});
