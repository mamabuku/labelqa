import type { AudioMetrics, Locale, QaIssue, TextLintResult } from './types';

function formatIssueZh(issue: QaIssue, audio?: AudioMetrics | null, text?: TextLintResult | null): string {
  switch (issue.code) {
    case 'empty_audio':
      return '空音频';
    case 'invalid_sample_rate':
      return '采样率异常';
    case 'non_finite_samples':
      return `非法采样点 ${issue.value ?? 0}`;
    case 'all_silent':
      return '全静音无语音';
    case 'too_short':
      return `时长过短 ${(audio?.durationSec ?? issue.value ?? 0).toFixed(2)}s`;
    case 'excessive_silence':
      return `静音过长 ${(((audio?.silenceRatio ?? issue.value ?? 0) * 100)).toFixed(1)}%`;
    case 'long_leading_silence':
      return `首部静音 ${(audio?.leadingSilenceSec ?? issue.value ?? 0).toFixed(2)}s`;
    case 'long_trailing_silence':
      return `尾部静音 ${(audio?.trailingSilenceSec ?? issue.value ?? 0).toFixed(2)}s`;
    case 'clipping':
      return `峰值 ${(audio?.peakDbfs ?? 0).toFixed(1)}dB 削波 ${(((audio?.clippingRatio ?? issue.value ?? 0) * 100)).toFixed(2)}%`;
    case 'low_volume':
      return `音量过低 ${(audio?.peakDbfs ?? issue.value ?? -100).toFixed(1)}dB`;
    case 'empty_transcript':
      return '漏标(文本为空)';
    case 'possible_omission':
      return `疑似漏标 ${(text?.speechRate ?? issue.value ?? 0).toFixed(1)}字/秒`;
    case 'speech_rate_high':
      return `语速偏高 ${(text?.speechRate ?? issue.value ?? 0).toFixed(1)}字/秒`;
    case 'suspected_truncation':
      return '疑似截断';
    case 'dirty_invisible_chars':
      return `含不可见字符(${issue.value ?? 1})`;
    case 'dirty_newline':
      return '含孤立换行';
    case 'dirty_whitespace':
      return '首尾多余空白';
    case 'dirty_pipe_separator':
      return '含非法分隔符 |';
  }
}

function formatIssueEn(issue: QaIssue, audio?: AudioMetrics | null, text?: TextLintResult | null): string {
  switch (issue.code) {
    case 'empty_audio':
      return 'Empty audio';
    case 'invalid_sample_rate':
      return 'Invalid sample rate';
    case 'non_finite_samples':
      return `Corrupt samples (${issue.value ?? 0})`;
    case 'all_silent':
      return 'All silent';
    case 'too_short':
      return `Too short ${(audio?.durationSec ?? issue.value ?? 0).toFixed(2)}s`;
    case 'excessive_silence':
      return `Excessive silence ${(((audio?.silenceRatio ?? issue.value ?? 0) * 100)).toFixed(1)}%`;
    case 'long_leading_silence':
      return `Leading silence ${(audio?.leadingSilenceSec ?? issue.value ?? 0).toFixed(2)}s`;
    case 'long_trailing_silence':
      return `Trailing silence ${(audio?.trailingSilenceSec ?? issue.value ?? 0).toFixed(2)}s`;
    case 'clipping':
      return `Peak ${(audio?.peakDbfs ?? 0).toFixed(1)}dB clipping ${(((audio?.clippingRatio ?? issue.value ?? 0) * 100)).toFixed(2)}%`;
    case 'low_volume':
      return `Low volume ${(audio?.peakDbfs ?? issue.value ?? -100).toFixed(1)}dB`;
    case 'empty_transcript':
      return 'Missing transcript';
    case 'possible_omission':
      return `Possible omission ${(text?.speechRate ?? issue.value ?? 0).toFixed(1)}/s`;
    case 'speech_rate_high':
      return `High speech rate ${(text?.speechRate ?? issue.value ?? 0).toFixed(1)}/s`;
    case 'suspected_truncation':
      return 'Suspected truncation';
    case 'dirty_invisible_chars':
      return `Invisible chars (${issue.value ?? 1})`;
    case 'dirty_newline':
      return 'Stray newline';
    case 'dirty_whitespace':
      return 'Edge whitespace';
    case 'dirty_pipe_separator':
      return "Illegal '|' separator";
  }
}

export function buildRejectReason(
  audio: AudioMetrics | null | undefined,
  text: TextLintResult | null | undefined,
  locale: Locale = 'zh'
): string {
  const allIssues: QaIssue[] = [
    ...(audio?.issues ?? []),
    ...(text?.issues ?? []),
  ];

  if (allIssues.length === 0) {
    if (!audio && !text) {
      return locale === 'zh' ? '[等待音频与文本输入]' : '[Awaiting audio & transcript]';
    }
    const dur = audio ? `${audio.durationSec.toFixed(1)}s` : '--';
    const sil = audio ? `${(audio.silenceRatio * 100).toFixed(1)}%` : '--';
    const peak = audio ? `${audio.peakDbfs.toFixed(1)}dB` : '--';
    return locale === 'zh'
      ? `[质检通过 | 时长 ${dur} | 静音 ${sil} | 峰值 ${peak}]`
      : `[QA Pass | Dur ${dur} | Silence ${sil} | Peak ${peak}]`;
  }

  // Deduplicate by issue code while preserving order (errors first)
  const sorted = [...allIssues].sort((a, b) => {
    if (a.severity === b.severity) return 0;
    return a.severity === 'error' ? -1 : 1;
  });
  const seen = new Set<string>();
  const parts: string[] = [];
  for (const issue of sorted) {
    if (seen.has(issue.code)) continue;
    seen.add(issue.code);
    parts.push(
      locale === 'zh'
        ? formatIssueZh(issue, audio, text)
        : formatIssueEn(issue, audio, text)
    );
  }
  return `[${parts.join(' | ')}]`;
}
