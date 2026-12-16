import { describe, expect, it } from 'vitest';
import fc from 'fast-check';
import {
  CSV_COLUMNS,
  escapeCsvField,
  exportCsv,
  exportJsonl,
  exportSummaryMarkdown,
  parseCsv,
  parseJsonl,
  reportToExportRow,
} from '../../src/core/exporter';
import { BIAOJIANG_LINK, type QaReport, type Severity } from '../../src/core/types';

const trickyCharArb = fc.constantFrom(
  '|',
  ',',
  '"',
  '\r\n',
  '\n',
  '\r',
  ' ',
  '\t',
  '😀',
  '🎙️',
  '中文',
  '测试',
  'a',
  'Z',
  '0',
  ';',
  '\\'
);

const trickyStringArb = fc
  .array(trickyCharArb, { minLength: 0, maxLength: 24 })
  .map((parts) => parts.join(''));

const severityArb = fc.constantFrom<Severity>('ok', 'warn', 'error');

const normDouble = (min: number, max: number, factor: number) =>
  fc
    .double({ min, max, noNaN: true, noDefaultInfinity: true })
    .map((v) => {
      const r = Math.round(v * factor) / factor;
      return r === 0 ? 0 : r;
    });

const qaReportArb: fc.Arbitrary<QaReport> = fc.record({
  sessionId: fc.integer({ min: 1, max: 10000 }),
  taskId: trickyStringArb,
  hostname: fc.constantFrom('label.example.com', 'localhost', 'qa.biaojiangdata.com'),
  url: fc.webUrl(),
  timestamp: fc.integer({ min: 1_600_000_000_000, max: 1_900_000_000_000 }),
  audio: fc.option(
    fc.record({
      sampleRate: fc.constantFrom(8000, 16000, 44100, 48000),
      sampleCount: fc.integer({ min: 160, max: 480000 }),
      durationSec: normDouble(0.01, 30, 1000),
      effectiveSpeechSec: normDouble(0, 30, 1000),
      silenceRatio: normDouble(0, 1, 10000),
      leadingSilenceSec: normDouble(0, 5, 1000),
      trailingSilenceSec: normDouble(0, 5, 1000),
      peakAmp: normDouble(0, 1, 1e6),
      peakDbfs: normDouble(-100, 0, 10),
      rmsAmp: normDouble(0, 1, 1e6),
      rmsDbfs: normDouble(-100, 0, 10),
      clippedSamples: fc.integer({ min: 0, max: 5000 }),
      clippingRatio: normDouble(0, 1, 1e5),
      nonFiniteSamples: fc.integer({ min: 0, max: 10 }),
      abruptEnd: fc.boolean(),
      severity: severityArb,
      issues: fc.constant([]),
      analysisMs: normDouble(0, 50, 1000),
    }),
    { nil: null }
  ),
  text: fc.option(
    fc.record({
      charLength: fc.integer({ min: 0, max: 500 }),
      cjkCount: fc.integer({ min: 0, max: 200 }),
      enWordCount: fc.integer({ min: 0, max: 100 }),
      unitCount: fc.integer({ min: 0, max: 300 }),
      speechRate: normDouble(0, 20, 100),
      hasInvisibleChars: fc.boolean(),
      hasNewline: fc.boolean(),
      hasEdgeWhitespace: fc.boolean(),
      hasPipeSeparator: fc.boolean(),
      dirtyCounts: fc.record({
        invisible: fc.integer({ min: 0, max: 5 }),
        newlines: fc.integer({ min: 0, max: 5 }),
        pipes: fc.integer({ min: 0, max: 5 }),
      }),
      severity: severityArb,
      issues: fc.constant([]),
    }),
    { nil: null }
  ),
  transcript: trickyStringArb,
  severity: severityArb,
  issues: fc.array(
    fc.record({
      code: fc.constantFrom('clipping', 'excessive_silence', 'dirty_pipe_separator', 'possible_omission'),
      severity: fc.constantFrom<'warn' | 'error'>('warn', 'error'),
    }),
    { maxLength: 3 }
  ),
  rejectReasonZh: trickyStringArb,
  rejectReasonEn: trickyStringArb,
});

describe('exporter property tests (Invariant I5: lossless & row conservation)', () => {
  it('CSV round-trips arbitrary special chars (|, comma, quote, CRLF, emoji, edge spaces) without BOM and conserves exact row count', () => {
    fc.assert(
      fc.property(fc.array(qaReportArb, { minLength: 0, maxLength: 25 }), (reports) => {
        const csv = exportCsv(reports);

        // UTF-8 without BOM
        expect(csv.startsWith('\uFEFF')).toBe(false);
        expect(csv.startsWith(CSV_COLUMNS.join(','))).toBe(true);

        const parsed = parseCsv(csv);
        // Row count conservation (I5)
        expect(parsed).toHaveLength(reports.length);

        for (let i = 0; i < reports.length; i++) {
          const expected = reportToExportRow(reports[i]);
          const actual = parsed[i];
          for (const col of CSV_COLUMNS) {
            expect(actual[col]).toBe(expected[col]);
          }
        }
      }),
      { numRuns: 100 }
    );
  });

  it('JSONL round-trips arbitrary reports losslessly with exact N lines', () => {
    fc.assert(
      fc.property(fc.array(qaReportArb, { minLength: 0, maxLength: 20 }), (reports) => {
        const jsonl = exportJsonl(reports);
        if (reports.length === 0) {
          expect(jsonl).toBe('');
          expect(parseJsonl(jsonl)).toEqual([]);
          return;
        }
        const rawLines = jsonl.split('\n');
        expect(rawLines).toHaveLength(reports.length);

        const parsed = parseJsonl(jsonl);
        expect(parsed).toHaveLength(reports.length);
        expect(parsed).toEqual(reports);
      }),
      { numRuns: 80 }
    );
  });

  it('escapes RFC 4180 special fields accurately including leading/trailing whitespace and CRLF', () => {
    expect(escapeCsvField('  spaced  ')).toBe('  spaced  ');
    expect(escapeCsvField('a|b')).toBe('a|b');
    expect(escapeCsvField('a,b')).toBe('"a,b"');
    expect(escapeCsvField('say "hi"')).toBe('"say ""hi"""');
    expect(escapeCsvField('line1\r\nline2')).toBe('"line1\r\nline2"');
  });

  it('handles invalid timestamps without throwing and includes BIAOJIANG_LINK in summary markdown', () => {
    const sample: QaReport = {
      sessionId: 1,
      taskId: 'T-001',
      hostname: 'localhost',
      url: 'http://localhost/task/1',
      timestamp: Number.NaN,
      audio: null,
      text: null,
      transcript: '  hello | "world"\r\n🎙️  ',
      severity: 'error',
      issues: [{ code: 'dirty_pipe_separator', severity: 'error', value: 1 }],
      rejectReasonZh: '[含非法分隔符 |]',
      rejectReasonEn: "[Illegal '|' separator]",
    };

    const csv = exportCsv([sample]);
    const rows = parseCsv(csv);
    expect(rows).toHaveLength(1);
    expect(rows[0].timestamp).toBe('');
    expect(rows[0].transcript).toBe(sample.transcript);

    const md = exportSummaryMarkdown([sample]);
    expect(md).toContain(BIAOJIANG_LINK);
    expect(md).toContain('样本总数：1');
    expect(md).toContain('`dirty_pipe_separator`: 1');
  });
});
