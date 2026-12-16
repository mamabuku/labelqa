import {
  DEFAULT_THRESHOLDS,
  type AudioMetrics,
  type QaIssue,
  type QaThresholds,
  type Severity,
} from './types';

const DB_FLOOR = -100;
const CLIP_THRESHOLD = 0.999;

function ampToDbfs(amp: number): number {
  if (!Number.isFinite(amp) || amp <= 0) return DB_FLOOR;
  const db = 20 * Math.log10(amp);
  if (!Number.isFinite(db) || db < DB_FLOOR) return DB_FLOOR;
  return db > 0 ? 0 : db;
}

function round(val: number, digits: number): number {
  if (!Number.isFinite(val)) return 0;
  const p = 10 ** digits;
  const scaled = val * p;
  if (!Number.isFinite(scaled)) return val;
  const res = Math.round(scaled) / p;
  return res === 0 ? 0 : res;
}

export interface AnalyzeAudioOptions {
  thresholds?: Partial<QaThresholds>;
  /**
   * Optional stride for ultra-long audio (>60s) streaming scan.
   * Defaults to 1 (exact sample-accurate scan).
   */
  stride?: number;
}

/**
 * Single-pass streaming PCM audio quality analyzer.
 * Extra heap allocation is O(1) regardless of PCM length.
 * Guaranteed never to throw or emit NaN/Infinity on degenerate inputs.
 */
export function analyzeAudio(
  pcm: Float32Array | ArrayLike<number> | null | undefined,
  sampleRate: number,
  options?: AnalyzeAudioOptions
): AudioMetrics {
  const t0 = typeof performance !== 'undefined' ? performance.now() : Date.now();
  const cfg: QaThresholds = {
    ...DEFAULT_THRESHOLDS,
    ...(options?.thresholds ?? {}),
  };

  const issues: QaIssue[] = [];
  let severity: Severity = 'ok';

  const pushIssue = (issue: QaIssue) => {
    issues.push(issue);
    if (issue.severity === 'error') severity = 'error';
    else if (severity !== 'error') severity = 'warn';
  };

  const totalLen = pcm ? pcm.length : 0;
  if (
    !Number.isFinite(sampleRate) ||
    sampleRate <= 0 ||
    (totalLen > 0 && !Number.isFinite(totalLen / sampleRate))
  ) {
    pushIssue({ code: 'invalid_sample_rate', severity: 'error', value: 0 });
    return {
      sampleRate: 0,
      sampleCount: totalLen,
      durationSec: 0,
      effectiveSpeechSec: 0,
      silenceRatio: 1,
      leadingSilenceSec: 0,
      trailingSilenceSec: 0,
      peakAmp: 0,
      peakDbfs: DB_FLOOR,
      rmsAmp: 0,
      rmsDbfs: DB_FLOOR,
      clippedSamples: 0,
      clippingRatio: 0,
      nonFiniteSamples: 0,
      abruptEnd: false,
      severity,
      issues,
      analysisMs: round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, 3),
    };
  }

  if (totalLen <= 0 || !pcm) {
    pushIssue({ code: 'empty_audio', severity: 'error', value: 0 });
    return {
      sampleRate,
      sampleCount: 0,
      durationSec: 0,
      effectiveSpeechSec: 0,
      silenceRatio: 1,
      leadingSilenceSec: 0,
      trailingSilenceSec: 0,
      peakAmp: 0,
      peakDbfs: DB_FLOOR,
      rmsAmp: 0,
      rmsDbfs: DB_FLOOR,
      clippedSamples: 0,
      clippingRatio: 0,
      nonFiniteSamples: 0,
      abruptEnd: false,
      severity,
      issues,
      analysisMs: round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, 3),
    };
  }

  const durationSec = totalLen / sampleRate;
  const stride = Math.max(1, Math.floor(options?.stride ?? 1));

  // 20ms analysis frames
  const rawFrameSize = Math.max(1, Math.round(sampleRate * 0.02));
  const frameDurationSec = rawFrameSize / sampleRate;
  const vadAmpThreshold = 10 ** (cfg.vadThresholdDbfs / 20);
  const vadSqThreshold = vadAmpThreshold * vadAmpThreshold;

  // Hysteresis debounce parameters (O(1) state)
  const requiredOnsetFrames = durationSec < 0.1 ? 1 : 2; // 40ms onset for normal clips, 20ms for ultra-short
  const hangoverFrames = durationSec < 0.2 ? 1 : 5; // 100ms hangover prevents syllable micro-gaps

  let peakAmp = 0;
  let totalSumSq = 0;
  let validSamples = 0;
  let clippedSamples = 0;
  let nonFiniteSamples = 0;

  // O(1) VAD state
  let frameIndex = 0;
  let inSpeech = false;
  let onsetCount = 0;
  let hangoverLeft = 0;
  let activeSpeechFrames = 0;
  let firstSpeechFrame = -1;
  let lastSpeechFrame = -1;
  let lastFrameMeanSq = 0;

  const minTailFrameSamples = rawFrameSize >> 2;

  for (let frameStart = 0; frameStart < totalLen; frameStart += rawFrameSize) {
    const frameEnd = frameStart + rawFrameSize < totalLen ? frameStart + rawFrameSize : totalLen;
    let frameSumSq = 0;
    let frameValid = 0;

    for (let i = frameStart; i < frameEnd; i += stride) {
      const s = pcm[i];
      // Fast inline finite check: s - s === 0 is false for NaN, +Infinity, -Infinity, undefined
      if (s - s !== 0) {
        nonFiniteSamples++;
        continue;
      }
      const abs = s < 0 ? -s : s;
      if (abs > peakAmp) peakAmp = abs;
      if (abs >= CLIP_THRESHOLD) clippedSamples++;
      const clamped = abs > 1e6 ? 1e6 : abs;
      frameSumSq += clamped * clamped;
      frameValid++;
    }

    totalSumSq += frameSumSq;
    validSamples += frameValid;

    const frameMeanSq = frameValid > 0 ? frameSumSq / frameValid : 0;
    if (frameIndex === 0 || frameEnd - frameStart >= minTailFrameSamples) {
      lastFrameMeanSq = frameMeanSq;
    }
    const isAbove = frameMeanSq >= vadSqThreshold;

    if (!inSpeech) {
      if (isAbove) {
        onsetCount++;
        if (onsetCount >= requiredOnsetFrames) {
          inSpeech = true;
          const speechStartFrame = frameIndex - onsetCount + 1;
          if (firstSpeechFrame === -1) {
            firstSpeechFrame = speechStartFrame;
          }
          activeSpeechFrames += onsetCount;
          lastSpeechFrame = frameIndex;
          hangoverLeft = hangoverFrames;
        }
      } else {
        onsetCount = 0;
      }
    } else {
      if (isAbove) {
        activeSpeechFrames++;
        lastSpeechFrame = frameIndex;
        hangoverLeft = hangoverFrames;
      } else if (hangoverLeft > 0) {
        hangoverLeft--;
        activeSpeechFrames++;
      } else {
        inSpeech = false;
        onsetCount = 0;
      }
    }

    frameIndex++;
  }

  const totalFrames = frameIndex;
  const clampedActiveFrames = Math.min(activeSpeechFrames, totalFrames);
  const effectiveSpeechSec = Math.min(durationSec, clampedActiveFrames * frameDurationSec);
  const silenceRatio = durationSec > 0 ? Math.max(0, Math.min(1, 1 - effectiveSpeechSec / durationSec)) : 1;

  let leadingSilenceSec = durationSec;
  let trailingSilenceSec = durationSec;
  if (firstSpeechFrame >= 0 && lastSpeechFrame >= 0) {
    leadingSilenceSec = Math.min(durationSec, firstSpeechFrame * frameDurationSec);
    trailingSilenceSec = Math.max(0, durationSec - (lastSpeechFrame + 1) * frameDurationSec);
  }

  const rmsAmp = validSamples > 0 ? Math.sqrt(totalSumSq / validSamples) : 0;
  const peakDbfs = ampToDbfs(peakAmp);
  const rmsDbfs = ampToDbfs(rmsAmp);
  const clippingRatio = validSamples > 0 ? clippedSamples / validSamples : 0;

  // Abrupt cutoff heuristic: ends right on active high-energy speech with <30ms trailing silence
  const abruptEnd =
    firstSpeechFrame >= 0 &&
    trailingSilenceSec < 0.03 &&
    lastFrameMeanSq >= vadSqThreshold * 4;

  // Evaluate issues against thresholds
  if (nonFiniteSamples > 0) {
    pushIssue({
      code: 'non_finite_samples',
      severity: 'warn',
      value: nonFiniteSamples,
    });
  }

  if (durationSec < cfg.minDurationSec) {
    pushIssue({
      code: 'too_short',
      severity: 'warn',
      value: round(durationSec, 3),
      threshold: cfg.minDurationSec,
    });
  }

  if (firstSpeechFrame === -1 || peakAmp === 0) {
    pushIssue({
      code: 'all_silent',
      severity: 'error',
      value: 1,
    });
  } else {
    if (silenceRatio >= cfg.silenceErrorRatio) {
      pushIssue({
        code: 'excessive_silence',
        severity: 'error',
        value: round(silenceRatio, 4),
        threshold: cfg.silenceErrorRatio,
      });
    } else if (silenceRatio >= cfg.silenceWarnRatio) {
      pushIssue({
        code: 'excessive_silence',
        severity: 'warn',
        value: round(silenceRatio, 4),
        threshold: cfg.silenceWarnRatio,
      });
    }

    if (leadingSilenceSec > cfg.maxLeadingSilenceSec) {
      pushIssue({
        code: 'long_leading_silence',
        severity: 'warn',
        value: round(leadingSilenceSec, 2),
        threshold: cfg.maxLeadingSilenceSec,
      });
    }

    if (trailingSilenceSec > cfg.maxTrailingSilenceSec) {
      pushIssue({
        code: 'long_trailing_silence',
        severity: 'warn',
        value: round(trailingSilenceSec, 2),
        threshold: cfg.maxTrailingSilenceSec,
      });
    }

    if (peakDbfs < cfg.lowPeakWarnDbfs) {
      pushIssue({
        code: 'low_volume',
        severity: 'warn',
        value: round(peakDbfs, 1),
        threshold: cfg.lowPeakWarnDbfs,
      });
    }
  }

  if (clippingRatio >= cfg.clippingErrorRatio) {
    pushIssue({
      code: 'clipping',
      severity: 'error',
      value: round(clippingRatio, 5),
      threshold: cfg.clippingErrorRatio,
    });
  } else if (clippingRatio >= cfg.clippingWarnRatio) {
    pushIssue({
      code: 'clipping',
      severity: 'warn',
      value: round(clippingRatio, 5),
      threshold: cfg.clippingWarnRatio,
    });
  }

  const analysisMs = round((typeof performance !== 'undefined' ? performance.now() : Date.now()) - t0, 3);

  return {
    sampleRate,
    sampleCount: totalLen,
    durationSec: round(durationSec, 3),
    effectiveSpeechSec: round(effectiveSpeechSec, 3),
    silenceRatio: round(silenceRatio, 4),
    leadingSilenceSec: round(leadingSilenceSec, 3),
    trailingSilenceSec: round(trailingSilenceSec, 3),
    peakAmp: round(peakAmp, 6),
    peakDbfs: round(peakDbfs, 1),
    rmsAmp: round(rmsAmp, 6),
    rmsDbfs: round(rmsDbfs, 1),
    clippedSamples,
    clippingRatio: round(clippingRatio, 5),
    nonFiniteSamples,
    abruptEnd,
    severity,
    issues,
    analysisMs,
  };
}
