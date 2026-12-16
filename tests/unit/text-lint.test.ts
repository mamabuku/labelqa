import { describe, expect, it } from 'vitest';
import { lintTranscript } from '../../src/core/text-lint';

describe('text-lint unit tests (Invariant I1: strictly read-only)', () => {
  it('accepts normal Chinese, English, and CJK+EN mixed transcripts with healthy speech rates', () => {
    const zh = lintTranscript({
      text: '今天天气不错，我们下午一起去公园散步吧。',
      effectiveSpeechSec: 4.0,
      durationSec: 4.5,
    });
    expect(zh.severity).toBe('ok');
    expect(zh.cjkCount).toBe(18);
    expect(zh.issues).toHaveLength(0);

    const en = lintTranscript({
      text: "Hello world, today we're testing speech-to-text quality assurance.",
      effectiveSpeechSec: 3.0,
      durationSec: 3.4,
    });
    expect(en.severity).toBe('ok');
    expect(en.enWordCount).toBe(8);
    expect(en.issues).toHaveLength(0);

    const mixed = lintTranscript({
      text: '我在用 Label Studio 做 ASR 语音标注质检。',
      effectiveSpeechSec: 3.0,
      durationSec: 3.2,
    });
    expect(mixed.severity).toBe('ok');
    expect(mixed.cjkCount).toBe(10);
    expect(mixed.enWordCount).toBe(3);
    expect(mixed.issues).toHaveLength(0);
  });

  it('flags empty transcript and low speech rate as omission (Chinese, English, mixed, punctuation-only)', () => {
    const empty = lintTranscript({
      text: '   ',
      effectiveSpeechSec: 2.5,
      durationSec: 3.0,
    });
    expect(empty.severity).toBe('error');
    expect(empty.issues.some((i) => i.code === 'empty_transcript')).toBe(true);

    const zhOmit = lintTranscript({
      text: '好的',
      effectiveSpeechSec: 5.0,
      durationSec: 5.2,
    });
    expect(zhOmit.severity).toBe('error');
    expect(zhOmit.issues.some((i) => i.code === 'possible_omission')).toBe(true);

    const enOmit = lintTranscript({
      text: 'okay',
      effectiveSpeechSec: 4.0,
      durationSec: 4.2,
    });
    expect(enOmit.severity).toBe('error');
    expect(enOmit.issues.some((i) => i.code === 'possible_omission')).toBe(true);

    const mixedOmit = lintTranscript({
      text: '对 OK',
      effectiveSpeechSec: 4.0,
      durationSec: 4.2,
    });
    expect(mixedOmit.issues.some((i) => i.code === 'possible_omission')).toBe(true);

    const punctOnly = lintTranscript({
      text: '。。。',
      effectiveSpeechSec: 3.0,
      durationSec: 3.2,
    });
    expect(punctOnly.severity).toBe('error');
    expect(punctOnly.issues.some((i) => i.code === 'possible_omission')).toBe(true);
  });

  it('flags abnormally high speech rate', () => {
    const fast = lintTranscript({
      text: '一二三四五六七八九十一二三四五六七八九十',
      effectiveSpeechSec: 1.5,
      durationSec: 1.6,
    });
    expect(fast.severity).toBe('warn');
    expect(fast.issues.some((i) => i.code === 'speech_rate_high')).toBe(true);
  });

  it('flags suspected truncation on abrupt audio end or explicit cutoff mark', () => {
    const abrupt = lintTranscript({
      text: '我们今天要讨论的重点是',
      effectiveSpeechSec: 2.5,
      durationSec: 2.5,
      abruptEnd: true,
    });
    expect(abrupt.issues.some((i) => i.code === 'suspected_truncation')).toBe(true);

    const cutoffDash = lintTranscript({
      text: '今天会议主要围绕产品—',
      effectiveSpeechSec: 2.5,
      durationSec: 3.0,
      abruptEnd: false,
    });
    expect(cutoffDash.issues.some((i) => i.code === 'suspected_truncation')).toBe(true);
  });

  it('detects SubFix classic dirty characters: pipe separator, zero-width/BOM chars, newlines, edge whitespace', () => {
    const dirtyText = '  你好\u200B世界 | spk_01\r\n第二行\uFEFF ';
    const res = lintTranscript({
      text: dirtyText,
      effectiveSpeechSec: 2.5,
      durationSec: 3.0,
    });

    expect(res.severity).toBe('error');
    expect(res.hasPipeSeparator).toBe(true);
    expect(res.hasInvisibleChars).toBe(true);
    expect(res.hasNewline).toBe(true);
    expect(res.hasEdgeWhitespace).toBe(true);
    expect(res.dirtyCounts).toEqual({
      invisible: 2,
      newlines: 2,
      pipes: 1,
    });

    const codes = res.issues.map((i) => i.code);
    expect(codes).toContain('dirty_pipe_separator');
    expect(codes).toContain('dirty_invisible_chars');
    expect(codes).toContain('dirty_newline');
    expect(codes).toContain('dirty_whitespace');
  });

  it('strictly preserves original text and never mutates frozen input (Invariant I1)', () => {
    const original = ' \u200B测试文本 | 不要改我\n ';
    const frozenInput = Object.freeze({
      text: original,
      effectiveSpeechSec: 2.0,
      durationSec: 2.5,
    });

    const res = lintTranscript(frozenInput);
    expect(frozenInput.text).toBe(original);
    expect(res.charLength).toBe(original.length);
  });
});
