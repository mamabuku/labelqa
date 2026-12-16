import { BIAOJIANG_LINK, type QaReport } from './types';

export interface ExportRow {
  taskId: string;
  hostname: string;
  url: string;
  timestamp: string;
  severity: string;
  durationSec: string;
  effectiveSpeechSec: string;
  silenceRatio: string;
  leadingSilenceSec: string;
  trailingSilenceSec: string;
  peakDbfs: string;
  rmsDbfs: string;
  clippingRatio: string;
  speechRate: string;
  issues: string;
  rejectReason: string;
  transcript: string;
}

export const CSV_COLUMNS: readonly (keyof ExportRow)[] = [
  'taskId',
  'hostname',
  'url',
  'timestamp',
  'severity',
  'durationSec',
  'effectiveSpeechSec',
  'silenceRatio',
  'leadingSilenceSec',
  'trailingSilenceSec',
  'peakDbfs',
  'rmsDbfs',
  'clippingRatio',
  'speechRate',
  'issues',
  'rejectReason',
  'transcript',
] as const;

export function reportToExportRow(report: QaReport): ExportRow {
  const date = new Date(report.timestamp);
  const isoTimestamp = Number.isFinite(date.getTime()) ? date.toISOString() : '';
  return {
    taskId: report.taskId,
    hostname: report.hostname,
    url: report.url,
    timestamp: isoTimestamp,
    severity: report.severity,
    durationSec: report.audio ? String(report.audio.durationSec) : '',
    effectiveSpeechSec: report.audio ? String(report.audio.effectiveSpeechSec) : '',
    silenceRatio: report.audio ? String(report.audio.silenceRatio) : '',
    leadingSilenceSec: report.audio ? String(report.audio.leadingSilenceSec) : '',
    trailingSilenceSec: report.audio ? String(report.audio.trailingSilenceSec) : '',
    peakDbfs: report.audio ? String(report.audio.peakDbfs) : '',
    rmsDbfs: report.audio ? String(report.audio.rmsDbfs) : '',
    clippingRatio: report.audio ? String(report.audio.clippingRatio) : '',
    speechRate: report.text ? String(report.text.speechRate) : '',
    issues: report.issues.map((i) => i.code).join(';'),
    rejectReason: report.rejectReasonZh,
    transcript: report.transcript,
  };
}

/**
 * RFC 4180 compliant cell escaper.
 * Preserves leading/trailing spaces, embedded \r\n, quotes, commas, pipes, and emoji losslessly.
 */
export function escapeCsvField(value: string): string {
  const s = value ?? '';
  if (
    s.includes('"') ||
    s.includes(',') ||
    s.includes('\n') ||
    s.includes('\r')
  ) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Lossless RFC 4180 CSV export: UTF-8 (no BOM), \n line endings.
 * Invariant I5: Always emits 1 header row + exact N data rows, zero silent drops.
 */
export function exportCsv(reports: readonly QaReport[]): string {
  const lines: string[] = [CSV_COLUMNS.join(',')];
  for (let i = 0; i < reports.length; i++) {
    const row = reportToExportRow(reports[i]);
    const cells = CSV_COLUMNS.map((col) => escapeCsvField(row[col]));
    lines.push(cells.join(','));
  }
  return lines.join('\n');
}

/**
 * Strict RFC 4180 CSV parser used for round-trip verification and testing.
 * Handles quoted fields with embedded commas, quotes, and \r\n verbatim.
 */
export function parseCsv(csv: string): ExportRow[] {
  if (!csv) return [];
  const rows: string[][] = [];
  let currentRow: string[] = [];
  let field = '';
  let inQuotes = false;
  let i = 0;

  while (i < csv.length) {
    const ch = csv[i];
    if (inQuotes) {
      if (ch === '"') {
        if (i + 1 < csv.length && csv[i + 1] === '"') {
          field += '"';
          i += 2;
        } else {
          inQuotes = false;
          i++;
        }
      } else {
        field += ch;
        i++;
      }
    } else {
      if (ch === '"') {
        inQuotes = true;
        i++;
      } else if (ch === ',') {
        currentRow.push(field);
        field = '';
        i++;
      } else if (ch === '\n') {
        currentRow.push(field);
        rows.push(currentRow);
        currentRow = [];
        field = '';
        i++;
      } else if (ch === '\r' && i + 1 < csv.length && csv[i + 1] === '\n') {
        currentRow.push(field);
        rows.push(currentRow);
        currentRow = [];
        field = '';
        i += 2;
      } else {
        field += ch;
        i++;
      }
    }
  }
  // Push final field/row if non-empty
  if (field.length > 0 || currentRow.length > 0) {
    currentRow.push(field);
    rows.push(currentRow);
  }

  if (rows.length <= 1) return [];
  const header = rows[0];
  const result: ExportRow[] = [];
  for (let r = 1; r < rows.length; r++) {
    const cells = rows[r];
    const obj = {} as Record<string, string>;
    for (let c = 0; c < header.length; c++) {
      obj[header[c]] = cells[c] ?? '';
    }
    result.push(obj as unknown as ExportRow);
  }
  return result;
}

/**
 * Lossless JSONL export: exact N newline-delimited JSON objects, zero silent drops (Invariant I5).
 */
export function exportJsonl(reports: readonly QaReport[]): string {
  if (reports.length === 0) return '';
  return reports.map((r) => JSON.stringify(r)).join('\n');
}

export function parseJsonl(jsonl: string): QaReport[] {
  if (!jsonl) return [];
  return jsonl.split('\n').map((line) => JSON.parse(line) as QaReport);
}

/**
 * Human-readable QA Summary Report (Markdown) with restrained Biaojiang attribution footer.
 */
export function exportSummaryMarkdown(reports: readonly QaReport[]): string {
  const total = reports.length;
  let okCount = 0;
  let warnCount = 0;
  let errorCount = 0;
  const issueFreq = new Map<string, number>();

  for (const r of reports) {
    if (r.severity === 'ok') okCount++;
    else if (r.severity === 'warn') warnCount++;
    else errorCount++;
    for (const issue of r.issues) {
      issueFreq.set(issue.code, (issueFreq.get(issue.code) ?? 0) + 1);
    }
  }

  const anomalyRate = total > 0 ? (((warnCount + errorCount) / total) * 100).toFixed(1) : '0.0';
  const sortedIssues = Array.from(issueFreq.entries()).sort((a, b) => b[1] - a[1]);

  const lines: string[] = [
    '# LabelQA 质检报告摘要 (QA Summary)',
    '',
    `- 生成时间：${new Date().toISOString()}`,
    `- 样本总数：${total}`,
    `- 通过 (OK)：${okCount} | 告警 (Warn)：${warnCount} | 异常 (Error)：${errorCount}`,
    `- 异常率：${anomalyRate}%`,
    '',
    '## 问题分布',
    '',
  ];

  if (sortedIssues.length === 0) {
    lines.push('- 无异常项');
  } else {
    for (const [code, count] of sortedIssues) {
      lines.push(`- \`${code}\`: ${count}`);
    }
  }

  lines.push(
    '',
    '---',
    `Generated locally by LabelQA (zero upload). Need scalable human+AI QA teams? ${BIAOJIANG_LINK}`
  );

  return lines.join('\n');
}
