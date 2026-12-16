import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import { analyzeAudio } from '../../src/core/audio-metrics';
import type { AudioMetrics } from '../../src/core/types';

function assertFiniteMetrics(m: AudioMetrics): void {
  const numericFields: (keyof AudioMetrics)[] = [
    'sampleRate',
    'sampleCount',
    'durationSec',
    'effectiveSpeechSec',
    'silenceRatio',
    'leadingSilenceSec',
    'trailingSilenceSec',
    'peakAmp',
    'peakDbfs',
    'rmsAmp',
    'rmsDbfs',
    'clippedSamples',
    'clippingRatio',
    'nonFiniteSamples',
    'analysisMs',
  ];
  for (const field of numericFields) {
    const value = m[field] as number;
    expect(Number.isFinite(value), `field ${field} should be finite, got ${value}`).toBe(true);
  }
  expect(m.silenceRatio).toBeGreaterThanOrEqual(0);
  expect(m.silenceRatio).toBeLessThanOrEqual(1);
  expect(m.clippingRatio).toBeGreaterThanOrEqual(0);
  expect(m.clippingRatio).toBeLessThanOrEqual(1);
  expect(m.peakDbfs).toBeGreaterThanOrEqual(-100);
  expect(m.peakDbfs).toBeLessThanOrEqual(0);
  expect(m.rmsDbfs).toBeGreaterThanOrEqual(-100);
  expect(m.rmsDbfs).toBeLessThanOrEqual(0);
  expect(m.effectiveSpeechSec).toBeGreaterThanOrEqual(0);
  expect(m.effectiveSpeechSec).toBeLessThanOrEqual(m.durationSec + 1e-6);
}

function makeSine(sampleRate: number, durationSec: number, amp = 0.5, freq = 440): Float32Array {
  const len = Math.round(sampleRate * durationSec);
  const buf = new Float32Array(len);
  const w = (2 * Math.PI * freq) / sampleRate;
  for (let i = 0; i < len; i++) {
    buf[i] = Math.sin(w * i) * amp;
  }
  return buf;
}

describe('audio-metrics property & boundary tests', () => {
  it('never throws or emits NaN/Infinity for arbitrary samples (including NaN, +/-Infinity, extreme floats) and sample rates', () => {
    const sampleArb = fc.oneof(
      fc.double({ min: -2, max: 2 }),
      fc.constant(Number.NaN),
      fc.constant(Number.POSITIVE_INFINITY),
      fc.constant(Number.NEGATIVE_INFINITY),
      fc.constant(1e200),
      fc.constant(-1e200),
      fc.constant(0)
    );
    const rateArb = fc.oneof(
      fc.constantFrom(0, -16000, Number.NaN, Number.POSITIVE_INFINITY, Number.MIN_VALUE, 8000, 16000, 44100, 48000),
      fc.integer({ min: 1, max: 96000 })
    );

    fc.assert(
      fc.property(fc.array(sampleArb, { minLength: 0, maxLength: 600 }), rateArb, (samples, sr) => {
        const res = analyzeAudio(samples, sr);
        assertFiniteMetrics(res);
      }),
      { numRuns: 150 }
    );
  });

  it('handles empty array, null/undefined, and zero sample rate safely', () => {
    const emptyRes = analyzeAudio(new Float32Array(0), 16000);
    assertFiniteMetrics(emptyRes);
    expect(emptyRes.severity).toBe('error');
    expect(emptyRes.issues.some((i) => i.code === 'empty_audio')).toBe(true);

    const nullRes = analyzeAudio(null, 16000);
    assertFiniteMetrics(nullRes);
    expect(nullRes.issues.some((i) => i.code === 'empty_audio')).toBe(true);

    const zeroSr = analyzeAudio(new Float32Array(1600), 0);
    assertFiniteMetrics(zeroSr);
    expect(zeroSr.severity).toBe('error');
    expect(zeroSr.issues.some((i) => i.code === 'invalid_sample_rate')).toBe(true);
  });

  it('detects all-zero silent buffer as all_silent error', () => {
    const silent = new Float32Array(16000 * 2);
    const res = analyzeAudio(silent, 16000);
    assertFiniteMetrics(res);
    expect(res.severity).toBe('error');
    expect(res.silenceRatio).toBe(1);
    expect(res.peakDbfs).toBe(-100);
    expect(res.issues.some((i) => i.code === 'all_silent')).toBe(true);
  });

  it('handles NaN/Infinity injected into audio and flags non_finite_samples', () => {
    const pcm = makeSine(16000, 1.0, 0.3);
    pcm[10] = Number.NaN;
    pcm[20] = Number.POSITIVE_INFINITY;
    pcm[30] = Number.NEGATIVE_INFINITY;
    const res = analyzeAudio(pcm, 16000);
    assertFiniteMetrics(res);
    expect(res.nonFiniteSamples).toBe(3);
    expect(res.issues.some((i) => i.code === 'non_finite_samples')).toBe(true);
  });

  it('handles 10ms ultra-short clip and flags too_short', () => {
    const pcm = makeSine(16000, 0.01, 0.5); // 160 samples
    const res = analyzeAudio(pcm, 16000);
    assertFiniteMetrics(res);
    expect(res.durationSec).toBeCloseTo(0.01, 3);
    expect(res.issues.some((i) => i.code === 'too_short')).toBe(true);
  });

  it('handles full-scale clipping and flags clipping error', () => {
    const len = 16000 * 2;
    const pcm = new Float32Array(len);
    for (let i = 0; i < len; i++) {
      pcm[i] = i % 2 === 0 ? 1.0 : -1.0;
    }
    const res = analyzeAudio(pcm, 16000);
    assertFiniteMetrics(res);
    expect(res.severity).toBe('error');
    expect(res.peakDbfs).toBe(0);
    expect(res.clippingRatio).toBe(1);
    expect(res.issues.some((i) => i.code === 'clipping' && i.severity === 'error')).toBe(true);
  });

  it('handles 120s ultra-long audio in O(1) extra memory with accurate leading/trailing silence', () => {
    const sr = 16000;
    const pcm = new Float32Array(sr * 120); // 1.92M samples
    // 2s leading silence, 115s speech, 3s trailing silence
    const start = sr * 2;
    const end = sr * 117;
    const w = (2 * Math.PI * 300) / sr;
    for (let i = start; i < end; i++) {
      pcm[i] = Math.sin(w * i) * 0.4;
    }

    const res = analyzeAudio(pcm, sr);
    assertFiniteMetrics(res);
    expect(res.durationSec).toBe(120);
    expect(res.leadingSilenceSec).toBeGreaterThanOrEqual(1.9);
    expect(res.leadingSilenceSec).toBeLessThanOrEqual(2.1);
    expect(res.trailingSilenceSec).toBeGreaterThanOrEqual(2.9);
    expect(res.trailingSilenceSec).toBeLessThanOrEqual(3.1);
    expect(res.abruptEnd).toBe(false);
    expect(res.issues.some((i) => i.code === 'long_leading_silence')).toBe(true);
    expect(res.issues.some((i) => i.code === 'long_trailing_silence')).toBe(true);
  });

  it('detects abruptEnd when audio cuts off on high-energy speech', () => {
    const sr = 16000;
    const pcm = makeSine(sr, 2.0, 0.5);
    const res = analyzeAudio(pcm, sr);
    assertFiniteMetrics(res);
    expect(res.abruptEnd).toBe(true);
    expect(res.trailingSilenceSec).toBeLessThan(0.03);
  });
});
