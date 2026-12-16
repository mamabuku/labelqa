export type Severity = 'ok' | 'warn' | 'error';

export type Locale = 'zh' | 'en';

export type IssueCode =
  | 'empty_audio'
  | 'invalid_sample_rate'
  | 'non_finite_samples'
  | 'all_silent'
  | 'too_short'
  | 'excessive_silence'
  | 'long_leading_silence'
  | 'long_trailing_silence'
  | 'clipping'
  | 'low_volume'
  | 'empty_transcript'
  | 'possible_omission'
  | 'speech_rate_high'
  | 'suspected_truncation'
  | 'dirty_invisible_chars'
  | 'dirty_newline'
  | 'dirty_whitespace'
  | 'dirty_pipe_separator';

export interface QaIssue {
  code: IssueCode;
  severity: Exclude<Severity, 'ok'>;
  value?: number;
  threshold?: number;
  detail?: string;
}

export interface QaThresholds {
  /** Frame RMS threshold in dBFS to treat as active speech (default -40 dBFS) */
  vadThresholdDbfs: number;
  /** Silence ratio warning threshold (default 0.45 = 45%) */
  silenceWarnRatio: number;
  /** Silence ratio error threshold (default 0.60 = 60%) */
  silenceErrorRatio: number;
  /** Max allowed leading silence in seconds before warning (default 1.5s) */
  maxLeadingSilenceSec: number;
  /** Max allowed trailing silence in seconds before warning (default 1.5s) */
  maxTrailingSilenceSec: number;
  /** Minimum audio duration in seconds (default 0.3s) */
  minDurationSec: number;
  /** Clipping ratio warning threshold (default 0.001 = 0.1%) */
  clippingWarnRatio: number;
  /** Clipping ratio error threshold (default 0.01 = 1%) */
  clippingErrorRatio: number;
  /** Low volume warning threshold for peak dBFS (default -24 dBFS) */
  lowPeakWarnDbfs: number;
  /** Min Chinese speech rate (chars/sec) before flagging possible omission (default 1.5) */
  minCjkSpeechRate: number;
  /** Max Chinese speech rate (chars/sec) before flagging high rate (default 8.5) */
  maxCjkSpeechRate: number;
  /** Min English speech rate (words/sec) before flagging possible omission (default 0.8) */
  minEnSpeechRate: number;
  /** Max English speech rate (words/sec) before flagging high rate (default 5.5) */
  maxEnSpeechRate: number;
}

export const DEFAULT_THRESHOLDS: QaThresholds = {
  vadThresholdDbfs: -40,
  silenceWarnRatio: 0.45,
  silenceErrorRatio: 0.60,
  maxLeadingSilenceSec: 1.5,
  maxTrailingSilenceSec: 1.5,
  minDurationSec: 0.3,
  clippingWarnRatio: 0.001,
  clippingErrorRatio: 0.01,
  lowPeakWarnDbfs: -24,
  minCjkSpeechRate: 1.5,
  maxCjkSpeechRate: 8.5,
  minEnSpeechRate: 0.8,
  maxEnSpeechRate: 5.5,
};

export interface AudioMetrics {
  sampleRate: number;
  sampleCount: number;
  durationSec: number;
  effectiveSpeechSec: number;
  silenceRatio: number;
  leadingSilenceSec: number;
  trailingSilenceSec: number;
  peakAmp: number;
  peakDbfs: number;
  rmsAmp: number;
  rmsDbfs: number;
  clippedSamples: number;
  clippingRatio: number;
  nonFiniteSamples: number;
  abruptEnd: boolean;
  severity: Severity;
  issues: QaIssue[];
  analysisMs: number;
}

export interface TextLintResult {
  charLength: number;
  cjkCount: number;
  enWordCount: number;
  unitCount: number;
  speechRate: number;
  hasInvisibleChars: boolean;
  hasNewline: boolean;
  hasEdgeWhitespace: boolean;
  hasPipeSeparator: boolean;
  dirtyCounts: {
    invisible: number;
    newlines: number;
    pipes: number;
  };
  severity: Severity;
  issues: QaIssue[];
}

export interface QaReport {
  sessionId: number;
  taskId: string;
  hostname: string;
  url: string;
  timestamp: number;
  audio: AudioMetrics | null;
  text: TextLintResult | null;
  transcript: string;
  severity: Severity;
  issues: QaIssue[];
  rejectReasonZh: string;
  rejectReasonEn: string;
}

export type BindableAction = 'submit' | 'next' | 'skip' | 'reject';

export type DomainBindings = Partial<Record<BindableAction, string>>;

export interface ExtensionSettings {
  thresholds: QaThresholds;
  locale: Locale;
  enabledDomains: Record<string, boolean>;
  domainBindings: Record<string, DomainBindings>;
}

export const DEFAULT_SETTINGS: ExtensionSettings = {
  thresholds: { ...DEFAULT_THRESHOLDS },
  locale: 'zh',
  enabledDomains: {},
  domainBindings: {},
};

export const BIAOJIANG_LINK =
  'https://biaojiangdata.com/for-clients.html?utm_source=labelqa&utm_medium=ext';

export function mergeSeverity(a: Severity, b: Severity): Severity {
  if (a === 'error' || b === 'error') return 'error';
  if (a === 'warn' || b === 'warn') return 'warn';
  return 'ok';
}
