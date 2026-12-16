import {
  DEFAULT_THRESHOLDS,
  type AudioMetrics,
  type QaIssue,
  type QaThresholds,
  type Severity,
  type TextLintResult,
} from './types';

// CJK ideographs, Hiragana/Katakana, Hangul
const CJK_REGEX = /[\u3400-\u4DBF\u4E00-\u9FFF\u3040-\u30FF\uAC00-\uD7AF]/g;
// Latin/numeric words (allowing apostrophes/hyphens inside words)
const EN_WORD_REGEX = /[A-Za-z0-9]+(?:['’-][A-Za-z0-9]+)*/g;
// Invisible zero-width, directional marks, BOM, and ASCII control chars (excluding \r and \n handled separately)
const INVISIBLE_CHAR_REGEX = /[\u200B-\u200F\u202A-\u202E\u2060\uFEFF\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const NEWLINE_REGEX = /[\r\n]/g;
const PIPE_REGEX = /\|/g;

function countMatches(text: string, regex: RegExp): number {
  const matches = text.match(regex);
  return matches ? matches.length : 0;
}

function round(val: number, digits: number): number {
  if (!Number.isFinite(val)) return 0;
  const p = 10 ** digits;
  return Math.round(val * p) / p;
}

export interface TextLintInput {
  text: string;
  audio?: AudioMetrics | null;
  effectiveSpeechSec?: number;
  durationSec?: number;
  abruptEnd?: boolean;
  thresholds?: Partial<QaThresholds>;
}

/**
 * Strictly read-only transcript linter (Invariant I1: never modifies input text).
 * Computes CJK/English/mixed speech rate, detects omissions, truncation, and dirty characters.
 */
export function lintTranscript(input: TextLintInput): TextLintResult {
  const raw = typeof input.text === 'string' ? input.text : '';
  const cfg: QaThresholds = {
    ...DEFAULT_THRESHOLDS,
    ...(input.thresholds ?? {}),
  };

  const issues: QaIssue[] = [];
  let severity: Severity = 'ok';
  const pushIssue = (issue: QaIssue) => {
    issues.push(issue);
    if (issue.severity === 'error') severity = 'error';
    else if (severity !== 'error') severity = 'warn';
  };

  const cjkCount = countMatches(raw, CJK_REGEX);
  const enWordCount = countMatches(raw, EN_WORD_REGEX);
  const unitCount = cjkCount + enWordCount;

  const invisibleCount = countMatches(raw, INVISIBLE_CHAR_REGEX);
  const newlineCount = countMatches(raw, NEWLINE_REGEX);
  const pipeCount = countMatches(raw, PIPE_REGEX);

  const hasInvisibleChars = invisibleCount > 0;
  const hasNewline = newlineCount > 0;
  const hasEdgeWhitespace = raw.length > 0 && raw !== raw.trim();
  const hasPipeSeparator = pipeCount > 0;

  const effectiveSpeechSec =
    input.effectiveSpeechSec ?? input.audio?.effectiveSpeechSec ?? 0;
  const durationSec = input.durationSec ?? input.audio?.durationSec ?? 0;
  const abruptEnd = input.abruptEnd ?? input.audio?.abruptEnd ?? false;

  const denomSec = effectiveSpeechSec >= 0.2 ? effectiveSpeechSec : durationSec;
  const speechRate = denomSec > 0 ? unitCount / denomSec : 0;

  // Dirty characters checks
  if (hasInvisibleChars) {
    pushIssue({
      code: 'dirty_invisible_chars',
      severity: 'warn',
      value: invisibleCount,
    });
  }
  if (hasNewline) {
    pushIssue({
      code: 'dirty_newline',
      severity: 'warn',
      value: newlineCount,
    });
  }
  if (hasEdgeWhitespace) {
    pushIssue({
      code: 'dirty_whitespace',
      severity: 'warn',
    });
  }
  if (hasPipeSeparator) {
    pushIssue({
      code: 'dirty_pipe_separator',
      severity: 'error',
      value: pipeCount,
    });
  }

  // Empty transcript or speech-rate checks against audio
  const trimmed = raw.trim();
  const hasMeaningfulAudio = effectiveSpeechSec >= 0.5 || (durationSec >= 1.0 && (input.audio?.silenceRatio ?? 0) < 0.9);

  if (trimmed.length === 0) {
    if (hasMeaningfulAudio) {
      pushIssue({
        code: 'empty_transcript',
        severity: 'error',
        value: 0,
      });
    }
  } else if (denomSec >= 0.8) {
    if (unitCount === 0) {
      if (effectiveSpeechSec >= 1.2) {
        pushIssue({
          code: 'possible_omission',
          severity: 'error',
          value: 0,
          threshold: round(cfg.minCjkSpeechRate, 2),
        });
      }
    } else {
      // Weighted min/max rate smoothly interpolates CJK vs English
      const cjkRatio = cjkCount / unitCount;
      const enRatio = enWordCount / unitCount;
      const minRate = cjkRatio * cfg.minCjkSpeechRate + enRatio * cfg.minEnSpeechRate;
      const maxRate = cjkRatio * cfg.maxCjkSpeechRate + enRatio * cfg.maxEnSpeechRate;

      if (effectiveSpeechSec >= 1.2 && speechRate < minRate) {
        pushIssue({
          code: 'possible_omission',
          severity: speechRate < minRate * 0.5 ? 'error' : 'warn',
          value: round(speechRate, 2),
          threshold: round(minRate, 2),
        });
      } else if (speechRate > maxRate) {
        pushIssue({
          code: 'speech_rate_high',
          severity: 'warn',
          value: round(speechRate, 2),
          threshold: round(maxRate, 2),
        });
      }
    }
  }

  // Suspected truncation: audio cuts off abruptly at speech energy OR transcript ends with explicit cutoff marker
  const endsWithCutoffMark = /[-—…]$/.test(trimmed);
  if ((abruptEnd && trimmed.length > 0) || endsWithCutoffMark) {
    pushIssue({
      code: 'suspected_truncation',
      severity: 'warn',
    });
  }

  return {
    charLength: raw.length,
    cjkCount,
    enWordCount,
    unitCount,
    speechRate: round(speechRate, 2),
    hasInvisibleChars,
    hasNewline,
    hasEdgeWhitespace,
    hasPipeSeparator,
    dirtyCounts: {
      invisible: invisibleCount,
      newlines: newlineCount,
      pipes: pipeCount,
    },
    severity,
    issues,
  };
}
