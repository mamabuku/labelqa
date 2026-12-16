import { describe, expect, it } from 'vitest';
import { analyzeAudio } from '../../src/core/audio-metrics';

function buildSpeechLikeSignal(sampleRate: number, durationSec: number): Float32Array {
  const total = Math.round(sampleRate * durationSec);
  const pcm = new Float32Array(total);
  const w1 = (2 * Math.PI * 220) / sampleRate;
  const w2 = (2 * Math.PI * 520) / sampleRate;
  const cycle = Math.round(sampleRate * 1.5);
  const speechLen = Math.round(sampleRate * 1.2);

  for (let i = 0; i < total; i++) {
    const pos = i % cycle;
    if (pos < speechLen) {
      pcm[i] = 0.25 * Math.sin(w1 * i) + 0.15 * Math.sin(w2 * i);
    } else {
      pcm[i] = 0.0005 * Math.sin(w1 * i);
    }
  }
  return pcm;
}

describe('audio-metrics performance benchmark (30s target < 30ms)', () => {
  it('analyzes 30s 16kHz PCM in < 30ms', () => {
    const pcm = buildSpeechLikeSignal(16000, 30);

    // Warm up JIT once
    analyzeAudio(pcm, 16000);

    const runs: number[] = [];
    let lastMetrics = analyzeAudio(pcm, 16000);
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      lastMetrics = analyzeAudio(pcm, 16000);
      runs.push(performance.now() - t0);
    }

    runs.sort((a, b) => a - b);
    const medianMs = runs[Math.floor(runs.length / 2)];
    console.log(
      `[bench] 30s 16kHz (480k samples): median=${medianMs.toFixed(2)}ms, runs=[${runs.map((r) => r.toFixed(2)).join(', ')}]ms`
    );

    expect(lastMetrics.durationSec).toBe(30);
    expect(lastMetrics.severity).toBe('ok');
    expect(medianMs).toBeLessThan(30);
  });

  it('analyzes 30s 44.1kHz PCM in < 30ms', () => {
    const pcm = buildSpeechLikeSignal(44100, 30);

    // Warm up JIT once
    analyzeAudio(pcm, 44100);

    const runs: number[] = [];
    let lastMetrics = analyzeAudio(pcm, 44100);
    for (let i = 0; i < 5; i++) {
      const t0 = performance.now();
      lastMetrics = analyzeAudio(pcm, 44100);
      runs.push(performance.now() - t0);
    }

    runs.sort((a, b) => a - b);
    const medianMs = runs[Math.floor(runs.length / 2)];
    console.log(
      `[bench] 30s 44.1kHz (1.323M samples): median=${medianMs.toFixed(2)}ms, runs=[${runs.map((r) => r.toFixed(2)).join(', ')}]ms`
    );

    expect(lastMetrics.durationSec).toBe(30);
    expect(lastMetrics.severity).toBe('ok');
    expect(medianMs).toBeLessThan(30);
  });
});
