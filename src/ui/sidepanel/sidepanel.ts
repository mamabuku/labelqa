import {
  BIAOJIANG_LINK,
  DEFAULT_SETTINGS,
  DEFAULT_THRESHOLDS,
  type BindableAction,
  type ExtensionSettings,
  type IssueCode,
  type Locale,
  type QaReport,
  type QaThresholds,
  type Severity,
} from '../../core/types';
import {
  exportCsv,
  exportJsonl,
  exportSummaryMarkdown,
} from '../../core/exporter';

import type { RuntimeStateResponse } from '../../core/messages';

type TabId = 'current' | 'history' | 'settings';

const I18N: Record<Locale, Record<string, string>> = {
  zh: {
    localOnly: '本地运行',
    tabCurrent: '当前质检',
    tabHistory: '历史流水',
    tabSettings: '阈值与域名',
    emptyCurrentTitle: '暂无质检样本',
    emptyCurrentDesc:
      '在标注平台点击扩展图标激活浮层，加载或切换音频后将自动呈现本地实时声学与转写体检。',
    taskLabel: '任务',
    hostLabel: '平台',
    audioMetricsTitle: '声学指标',
    metricSilence: '静音占比',
    metricSpeech: '有效语音 / 总时长',
    metricEdges: '首 / 尾静音',
    metricPeak: '峰值 / 均方根',
    metricClipping: '削波率',
    metricLatency: 'DSP 耗时',
    textLintTitle: '转写语速与脏字符',
    rejectReasonTitle: '标准化打回理由',
    copyReject: '一键复制',
    copied: '已复制打回理由',
    copyFailed: '复制失败，请手动选中复制',
    statTotal: '总审数',
    statAnomalyRate: '异常率',
    filterAllStatus: '全部状态',
    filterAllDomains: '全部域名',
    exportCsv: '导出 CSV',
    exportJsonl: '导出 JSONL',
    exportMd: '导出摘要',
    clearHistory: '清空',
    emptyHistoryTitle: '暂无历史流水',
    emptyHistoryDesc: '每次质检结果均保存在本机 IndexedDB，不上传任何服务器。',
    settingsLangTitle: '界面语言 / Language',
    settingsThresholdTitle: '声学与语速阈值',
    resetDefaults: '恢复默认',
    lblVad: 'VAD 阈值 (dBFS)',
    lblLowPeak: '低音量告警 (dBFS)',
    lblSilenceWarn: '静音告警 (%)',
    lblSilenceError: '静音打回 (%)',
    lblLeadSilence: '首部静音上限 (s)',
    lblTrailSilence: '尾部静音上限 (s)',
    lblMinDur: '最短时长 (s)',
    lblClipWarn: '削波告警 (%)',
    lblClipError: '削波打回 (%)',
    lblCjkMin: '中文漏标语速 (字/s)',
    lblCjkMax: '中文过快语速 (字/s)',
    lblEnMin: '英文漏标语速 (词/s)',
    lblEnMax: '英文过快语速 (词/s)',
    saveSettings: '保存阈值设置',
    settingsDomainsTitle: '域名自动激活',
    settingsDomainsHint:
      '默认仅在点击扩展图标时注入（activeTab）。开启以下域名并授予主机权限后，打开页面自动激活。',
    addDomain: '添加',
    settingsBindingsTitle: '已绑定平台按钮',
    settingsBindingsHint:
      '通过悬浮胶囊「点选绑定」记录的提交 / 下一题 / 跳过 / 打回按钮选择器，按域名隔离存储。',
    aboutZeroUpload: '零上传 · 纯本地 DSP',
    aboutAttribution: '由标匠开源维护。需要规模化中文/方言人工精标与双盲质检团队？',
    aboutLinkText: '访问标匠官网 ↗',
    statusOk: '质检通过',
    statusWarn: '告警复核',
    statusError: '建议打回',
    noIssues: '未检出声学或转写异常',
    noDirtyChars: '无脏字符',
    noTranscript: '（文本为空）',
    noDomains: '暂无已记录域名，可手动输入域名添加',
    noBindings: '尚未绑定任何平台按钮，可在网页悬浮胶囊中使用「点选绑定」',
    remove: '移除',
    savedSettings: '设置已保存并同步',
    resetDone: '已恢复默认阈值',
    historyCleared: '历史流水已清空',
    noExportData: '当前筛选下无记录可导出',
    exportedCsv: '已导出 CSV',
    exportedJsonl: '已导出 JSONL',
    exportedMd: '已导出摘要 Markdown',
    domainAdded: '已添加域名',
    invalidDomain: '请输入有效域名（如 app.heartex.com）',
    permDenied: '未授予主机权限，已保持关闭',
    domainEnabled: '已开启自动激活',
    domainDisabled: '已关闭自动激活',
    bindingRemoved: '已移除按钮绑定',
    dirtyInvisible: '不可见字符',
    dirtyNewline: '孤立换行',
    dirtyWhitespace: '首尾空白',
    dirtyPipe: '非法 | 分隔符',
    abruptEnd: '尾音疑似截断',
    normalEdges: '首尾平滑',
  },
  en: {
    localOnly: 'LOCAL ONLY',
    tabCurrent: 'Current QA',
    tabHistory: 'History',
    tabSettings: 'Settings',
    emptyCurrentTitle: 'No QA Report Yet',
    emptyCurrentDesc:
      'Click the LabelQA toolbar icon on an annotation tab. Audio & transcript diagnostics appear automatically.',
    taskLabel: 'Task',
    hostLabel: 'Host',
    audioMetricsTitle: 'Audio Metrics',
    metricSilence: 'Silence Ratio',
    metricSpeech: 'Speech / Total',
    metricEdges: 'Lead / Trail Sil.',
    metricPeak: 'Peak / RMS',
    metricClipping: 'Clipping Ratio',
    metricLatency: 'DSP Latency',
    textLintTitle: 'Transcript Rate & Lint',
    rejectReasonTitle: 'Standard Reject Reason',
    copyReject: 'Copy Reason',
    copied: 'Reject reason copied',
    copyFailed: 'Copy failed — please select manually',
    statTotal: 'Total',
    statAnomalyRate: 'Anomaly',
    filterAllStatus: 'All Status',
    filterAllDomains: 'All Domains',
    exportCsv: 'Export CSV',
    exportJsonl: 'Export JSONL',
    exportMd: 'Summary MD',
    clearHistory: 'Clear',
    emptyHistoryTitle: 'No History Recorded',
    emptyHistoryDesc: 'All QA reports stay in local IndexedDB — zero network upload.',
    settingsLangTitle: 'Language / 界面语言',
    settingsThresholdTitle: 'Audio & Speech Thresholds',
    resetDefaults: 'Reset Defaults',
    lblVad: 'VAD Threshold (dBFS)',
    lblLowPeak: 'Low Peak Warn (dBFS)',
    lblSilenceWarn: 'Silence Warn (%)',
    lblSilenceError: 'Silence Error (%)',
    lblLeadSilence: 'Max Lead Silence (s)',
    lblTrailSilence: 'Max Trail Silence (s)',
    lblMinDur: 'Min Duration (s)',
    lblClipWarn: 'Clipping Warn (%)',
    lblClipError: 'Clipping Error (%)',
    lblCjkMin: 'Min CJK Rate (ch/s)',
    lblCjkMax: 'Max CJK Rate (ch/s)',
    lblEnMin: 'Min EN Rate (w/s)',
    lblEnMax: 'Max EN Rate (w/s)',
    saveSettings: 'Save Thresholds',
    settingsDomainsTitle: 'Auto-Activate Domains',
    settingsDomainsHint:
      'By default LabelQA only injects on icon click (activeTab). Enable a domain and grant host permission to auto-activate.',
    addDomain: 'Add',
    settingsBindingsTitle: 'Bound Platform Buttons',
    settingsBindingsHint:
      'Submit / Next / Skip / Reject selectors captured via Pick-to-Bind in the overlay, isolated per hostname.',
    aboutZeroUpload: 'Zero-Upload · Local DSP',
    aboutAttribution: 'Open-sourced by Biaojiang. Need scalable human ASR annotation & double-blind QA?',
    aboutLinkText: 'Biaojiang Data ↗',
    statusOk: 'QA Passed',
    statusWarn: 'Review Needed',
    statusError: 'Reject Suggested',
    noIssues: 'No audio or transcript issues detected',
    noDirtyChars: 'Clean text',
    noTranscript: '(Empty transcript)',
    noDomains: 'No domains tracked yet. Add a hostname above.',
    noBindings: 'No bound buttons yet. Use Pick-to-Bind from the page overlay.',
    remove: 'Remove',
    savedSettings: 'Settings saved & synced',
    resetDone: 'Thresholds reset to defaults',
    historyCleared: 'History cleared',
    noExportData: 'No matching reports to export',
    exportedCsv: 'Exported CSV',
    exportedJsonl: 'Exported JSONL',
    exportedMd: 'Exported Summary Markdown',
    domainAdded: 'Domain added',
    invalidDomain: 'Enter a valid hostname (e.g. app.heartex.com)',
    permDenied: 'Host permission denied — kept disabled',
    domainEnabled: 'Auto-activate enabled',
    domainDisabled: 'Auto-activate disabled',
    bindingRemoved: 'Button binding removed',
    dirtyInvisible: 'Invisible chars',
    dirtyNewline: 'Stray newline',
    dirtyWhitespace: 'Edge whitespace',
    dirtyPipe: "Illegal '|' pipe",
    abruptEnd: 'Abrupt ending',
    normalEdges: 'Clean edges',
  },
};

const ISSUE_LABELS: Record<Locale, Record<IssueCode, string>> = {
  zh: {
    empty_audio: '空音频',
    invalid_sample_rate: '采样率异常',
    non_finite_samples: '非法采样点',
    all_silent: '全静音',
    too_short: '时长过短',
    excessive_silence: '静音过长',
    long_leading_silence: '首部静音过长',
    long_trailing_silence: '尾部静音过长',
    clipping: '爆音削波',
    low_volume: '音量过低',
    empty_transcript: '漏标(空文本)',
    possible_omission: '疑似漏标',
    speech_rate_high: '语速偏高',
    suspected_truncation: '疑似截断',
    dirty_invisible_chars: '不可见字符',
    dirty_newline: '孤立换行',
    dirty_whitespace: '首尾空白',
    dirty_pipe_separator: '非法管道符 |',
  },
  en: {
    empty_audio: 'Empty audio',
    invalid_sample_rate: 'Invalid sample rate',
    non_finite_samples: 'Non-finite samples',
    all_silent: 'All silent',
    too_short: 'Too short',
    excessive_silence: 'Excessive silence',
    long_leading_silence: 'Long lead silence',
    long_trailing_silence: 'Long trail silence',
    clipping: 'Clipping',
    low_volume: 'Low volume',
    empty_transcript: 'Empty transcript',
    possible_omission: 'Possible omission',
    speech_rate_high: 'High speech rate',
    suspected_truncation: 'Suspected truncation',
    dirty_invisible_chars: 'Invisible chars',
    dirty_newline: 'Stray newline',
    dirty_whitespace: 'Edge whitespace',
    dirty_pipe_separator: "Illegal '|' pipe",
  },
};

const ACTION_LABELS: Record<Locale, Record<BindableAction, string>> = {
  zh: {
    submit: '提交 (submit)',
    next: '下一题 (next)',
    skip: '跳过 (skip)',
    reject: '打回 (reject)',
  },
  en: {
    submit: 'Submit',
    next: 'Next',
    skip: 'Skip',
    reject: 'Reject',
  },
};

const state: {
  activeTab: TabId;
  selectedReport: QaReport | null;
  history: QaReport[];
  settings: ExtensionSettings;
  filterSeverity: 'all' | Severity;
  filterHostname: string;
} = {
  activeTab: 'current',
  selectedReport: null,
  history: [],
  settings: {
    thresholds: { ...DEFAULT_THRESHOLDS },
    locale: DEFAULT_SETTINGS.locale,
    enabledDomains: {},
    domainBindings: {},
  },
  filterSeverity: 'all',
  filterHostname: 'all',
};

let toastTimer: number | null = null;

function $(id: string): HTMLElement {
  const el = document.getElementById(id);
  if (!el) throw new Error(`Missing element #${id}`);
  return el;
}

function t(key: string): string {
  const loc = state.settings.locale;
  return I18N[loc][key] ?? I18N.zh[key] ?? key;
}

function showToast(msg: string): void {
  const el = $('toast');
  el.textContent = msg;
  el.classList.add('is-visible');
  if (toastTimer !== null) {
    window.clearTimeout(toastTimer);
  }
  toastTimer = window.setTimeout(() => {
    el.classList.remove('is-visible');
    toastTimer = null;
  }, 2200);
}

function formatTime(ts: number): string {
  try {
    const d = new Date(ts);
    return d.toTimeString().slice(0, 8);
  } catch {
    return '--:--:--';
  }
}

function formatStampFilename(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

function triggerDownload(content: string, filename: string, mimeType: string): void {
  const blob = new Blob([content], { type: `${mimeType};charset=utf-8` });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function sendRuntimeMessage<T = unknown>(payload: Record<string, unknown>): Promise<T | null> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(payload, (response) => {
        if (chrome.runtime.lastError) {
          resolve(null);
          return;
        }
        resolve(response as T);
      });
    } catch {
      resolve(null);
    }
  });
}

function applyI18n(): void {
  document.documentElement.lang = state.settings.locale === 'en' ? 'en' : 'zh-CN';
  const nodes = document.querySelectorAll<HTMLElement>('[data-i18n]');
  for (const node of nodes) {
    const key = node.dataset.i18n;
    if (key) {
      node.textContent = t(key);
    }
  }
  $('btn-locale-toggle').textContent = state.settings.locale === 'zh' ? 'EN' : '中文';
  const link = $('biaojiang-link') as HTMLAnchorElement;
  link.href = BIAOJIANG_LINK;
}

function switchTab(tab: TabId): void {
  state.activeTab = tab;
  const tabs: TabId[] = ['current', 'history', 'settings'];
  for (const id of tabs) {
    const btn = $(`tab-${id}`);
    const panel = $(`panel-${id}`);
    const active = id === tab;
    btn.classList.toggle('is-active', active);
    btn.setAttribute('aria-selected', String(active));
    panel.classList.toggle('is-active', active);
  }
}

function getFilteredHistory(): QaReport[] {
  return state.history.filter((r) => {
    if (state.filterSeverity !== 'all' && r.severity !== state.filterSeverity) {
      return false;
    }
    if (state.filterHostname !== 'all' && r.hostname !== state.filterHostname) {
      return false;
    }
    return true;
  });
}

function renderCurrentReport(): void {
  const report = state.selectedReport;
  const emptyEl = $('current-empty');
  const contentEl = $('current-content');
  const liveDot = $('live-dot');

  liveDot.className = 'brand-dot';
  if (!report) {
    emptyEl.classList.remove('is-hidden');
    contentEl.classList.add('is-hidden');
    return;
  }

  emptyEl.classList.add('is-hidden');
  contentEl.classList.remove('is-hidden');
  liveDot.classList.add(`dot-${report.severity}`);

  // Status banner
  const banner = $('status-banner');
  banner.className = `card status-banner status-${report.severity}`;
  const badge = $('status-badge');
  const subtitle = $('status-subtitle');
  if (report.severity === 'ok') {
    badge.textContent = 'PASS';
    subtitle.textContent = t('statusOk');
  } else if (report.severity === 'warn') {
    badge.textContent = 'WARN';
    subtitle.textContent = t('statusWarn');
  } else {
    badge.textContent = 'ERROR';
    subtitle.textContent = t('statusError');
  }

  $('current-task-id').textContent = report.taskId || '--';
  $('current-hostname').textContent = report.hostname || '--';
  $('current-timestamp').textContent = formatTime(report.timestamp);

  // Issue tags
  const issuesList = $('current-issues-list');
  issuesList.textContent = '';
  if (report.issues.length === 0) {
    const tag = document.createElement('span');
    tag.className = 'tag tag-ok';
    tag.textContent = t('noIssues');
    issuesList.appendChild(tag);
  } else {
    const seen = new Set<string>();
    for (const issue of report.issues) {
      if (seen.has(issue.code)) continue;
      seen.add(issue.code);
      const tag = document.createElement('span');
      tag.className = `tag tag-${issue.severity}`;
      tag.textContent = ISSUE_LABELS[state.settings.locale][issue.code] ?? issue.code;
      issuesList.appendChild(tag);
    }
  }

  // Audio metrics
  const a = report.audio;
  const cfg = state.settings.thresholds;
  if (a) {
    const silPct = a.silenceRatio * 100;
    const clipPct = a.clippingRatio * 100;
    $('audio-sample-rate').textContent = `${a.sampleRate} Hz`;

    const silEl = $('metric-silence');
    silEl.textContent = `${silPct.toFixed(1)}%`;
    silEl.className = 'kpi-value mono';
    const barEl = $('metric-silence-bar');
    barEl.style.width = `${Math.min(100, Math.max(0, silPct)).toFixed(1)}%`;
    barEl.className = 'progress-fill';
    if (a.silenceRatio >= cfg.silenceErrorRatio) {
      silEl.classList.add('val-error');
      barEl.classList.add('val-error');
    } else if (a.silenceRatio >= cfg.silenceWarnRatio) {
      silEl.classList.add('val-warn');
      barEl.classList.add('val-warn');
    }

    $('metric-speech').textContent = `${a.effectiveSpeechSec.toFixed(2)}s / ${a.durationSec.toFixed(2)}s`;
    $('metric-speech-sub').textContent = `${((1 - a.silenceRatio) * 100).toFixed(0)}% active`;

    $('metric-edges').textContent = `${a.leadingSilenceSec.toFixed(2)}s / ${a.trailingSilenceSec.toFixed(2)}s`;
    $('metric-edges-sub').textContent = a.abruptEnd ? t('abruptEnd') : t('normalEdges');

    const peakEl = $('metric-peak');
    peakEl.textContent = `${a.peakDbfs.toFixed(1)} dBFS`;
    peakEl.className = 'kpi-value mono';
    if (a.peakDbfs < cfg.lowPeakWarnDbfs) peakEl.classList.add('val-warn');
    $('metric-rms').textContent = `RMS ${a.rmsDbfs.toFixed(1)} dBFS`;

    const clipEl = $('metric-clipping');
    clipEl.textContent = `${clipPct.toFixed(3)}%`;
    clipEl.className = 'kpi-value mono';
    if (a.clippingRatio >= cfg.clippingErrorRatio) clipEl.classList.add('val-error');
    else if (a.clippingRatio >= cfg.clippingWarnRatio) clipEl.classList.add('val-warn');
    $('metric-clipped-samples').textContent = `${a.clippedSamples} clipped`;

    $('metric-latency').textContent = `${a.analysisMs.toFixed(1)} ms`;
    $('metric-samples').textContent = `${a.sampleCount.toLocaleString()} pts`;
  } else {
    $('audio-sample-rate').textContent = '-- Hz';
    $('metric-silence').textContent = '--%';
    $('metric-silence-bar').style.width = '0%';
    $('metric-speech').textContent = '-- / --s';
    $('metric-speech-sub').textContent = '--';
    $('metric-edges').textContent = '-- / --s';
    $('metric-edges-sub').textContent = '--';
    $('metric-peak').textContent = '-- dBFS';
    $('metric-rms').textContent = 'RMS -- dBFS';
    $('metric-clipping').textContent = '--%';
    $('metric-clipped-samples').textContent = '0 clipped';
    $('metric-latency').textContent = '-- ms';
    $('metric-samples').textContent = '0 pts';
  }

  // Text lint
  const tx = report.text;
  const dirtyList = $('dirty-chars-list');
  dirtyList.textContent = '';

  if (tx) {
    const unitLabel = state.settings.locale === 'zh' ? '字·词/s' : 'units/s';
    $('metric-speech-rate').textContent = `${tx.speechRate.toFixed(1)} ${unitLabel}`;
    $('metric-text-counts').textContent =
      state.settings.locale === 'zh'
        ? `总字长 ${tx.charLength} · 中文 ${tx.cjkCount} · 英文词 ${tx.enWordCount}`
        : `Chars ${tx.charLength} · CJK ${tx.cjkCount} · EN Words ${tx.enWordCount}`;

    const dirtyBadges: Array<{ label: string; severity: 'warn' | 'error' }> = [];
    if (tx.hasPipeSeparator) {
      dirtyBadges.push({ label: `${t('dirtyPipe')} (${tx.dirtyCounts.pipes})`, severity: 'error' });
    }
    if (tx.hasInvisibleChars) {
      dirtyBadges.push({
        label: `${t('dirtyInvisible')} (${tx.dirtyCounts.invisible})`,
        severity: 'warn',
      });
    }
    if (tx.hasNewline) {
      dirtyBadges.push({
        label: `${t('dirtyNewline')} (${tx.dirtyCounts.newlines})`,
        severity: 'warn',
      });
    }
    if (tx.hasEdgeWhitespace) {
      dirtyBadges.push({ label: t('dirtyWhitespace'), severity: 'warn' });
    }

    if (dirtyBadges.length === 0) {
      const okTag = document.createElement('span');
      okTag.className = 'tag tag-ok';
      okTag.textContent = t('noDirtyChars');
      dirtyList.appendChild(okTag);
    } else {
      for (const b of dirtyBadges) {
        const el = document.createElement('span');
        el.className = `tag tag-${b.severity}`;
        el.textContent = b.label;
        dirtyList.appendChild(el);
      }
    }
  } else {
    $('metric-speech-rate').textContent = '--';
    $('metric-text-counts').textContent = '--';
  }

  $('current-transcript').textContent = report.transcript || t('noTranscript');
  $('current-reject-reason').textContent =
    state.settings.locale === 'en' ? report.rejectReasonEn : report.rejectReasonZh;
}

function renderHistory(): void {
  const total = state.history.length;
  $('history-count-badge').textContent = String(total);

  let errorCount = 0;
  let warnCount = 0;
  const hostSet = new Set<string>();
  for (const r of state.history) {
    if (r.severity === 'error') errorCount++;
    else if (r.severity === 'warn') warnCount++;
    if (r.hostname) hostSet.add(r.hostname);
  }
  const anomalyRate = total > 0 ? (((errorCount + warnCount) / total) * 100).toFixed(1) : '0.0';

  $('stat-total').textContent = String(total);
  $('stat-anomaly-rate').textContent = `${anomalyRate}%`;
  $('stat-error-count').textContent = String(errorCount);
  $('stat-warn-count').textContent = String(warnCount);

  // Sync hostname dropdown while preserving selection
  const hostSelect = $('filter-hostname') as HTMLSelectElement;
  const prevHost = state.filterHostname;
  hostSelect.textContent = '';
  const allOpt = document.createElement('option');
  allOpt.value = 'all';
  allOpt.textContent = t('filterAllDomains');
  hostSelect.appendChild(allOpt);
  for (const host of [...hostSet].sort()) {
    const opt = document.createElement('option');
    opt.value = host;
    opt.textContent = host;
    hostSelect.appendChild(opt);
  }
  if (prevHost === 'all' || hostSet.has(prevHost)) {
    hostSelect.value = prevHost;
  } else {
    state.filterHostname = 'all';
    hostSelect.value = 'all';
  }

  const filtered = getFilteredHistory();
  const listEl = $('history-list');
  const emptyEl = $('history-empty');
  listEl.textContent = '';

  if (filtered.length === 0) {
    emptyEl.classList.remove('is-hidden');
    return;
  }
  emptyEl.classList.add('is-hidden');

  for (const report of filtered) {
    const row = document.createElement('div');
    row.className = `history-item sev-${report.severity}`;
    row.setAttribute('role', 'listitem');
    row.dataset.taskId = report.taskId;
    row.dataset.severity = report.severity;

    const top = document.createElement('div');
    top.className = 'history-top';

    const taskEl = document.createElement('span');
    taskEl.className = 'history-task mono';
    taskEl.textContent = `${report.taskId || '--'} · ${report.hostname || '--'}`;

    const badge = document.createElement('span');
    badge.className = `tag tag-${report.severity}`;
    badge.textContent = report.severity.toUpperCase();

    top.appendChild(taskEl);
    top.appendChild(badge);

    const metrics = document.createElement('div');
    metrics.className = 'history-metrics mono';
    const dur = report.audio ? `${report.audio.durationSec.toFixed(1)}s` : '--';
    const sil = report.audio ? `Sil ${(report.audio.silenceRatio * 100).toFixed(0)}%` : 'Sil --';
    const peak = report.audio ? `${report.audio.peakDbfs.toFixed(1)}dB` : '--dB';
    const timeStr = formatTime(report.timestamp);
    metrics.textContent = `${dur} · ${sil} · ${peak} · ${timeStr}`;

    row.appendChild(top);
    row.appendChild(metrics);

    if (report.issues.length > 0) {
      const issuesEl = document.createElement('div');
      issuesEl.className = 'history-issues';
      issuesEl.textContent =
        state.settings.locale === 'en' ? report.rejectReasonEn : report.rejectReasonZh;
      row.appendChild(issuesEl);
    }

    row.addEventListener('click', () => {
      state.selectedReport = report;
      renderCurrentReport();
      switchTab('current');
    });

    listEl.appendChild(row);
  }
}

function populateThresholdInputs(): void {
  const th = state.settings.thresholds;
  const setNum = (id: string, val: number) => {
    const input = $(`threshold-${id}`) as HTMLInputElement;
    input.value = String(val);
  };

  setNum('vadThresholdDbfs', th.vadThresholdDbfs);
  setNum('lowPeakWarnDbfs', th.lowPeakWarnDbfs);
  setNum('silenceWarnRatio', Number((th.silenceWarnRatio * 100).toFixed(2)));
  setNum('silenceErrorRatio', Number((th.silenceErrorRatio * 100).toFixed(2)));
  setNum('maxLeadingSilenceSec', th.maxLeadingSilenceSec);
  setNum('maxTrailingSilenceSec', th.maxTrailingSilenceSec);
  setNum('minDurationSec', th.minDurationSec);
  setNum('clippingWarnRatio', Number((th.clippingWarnRatio * 100).toFixed(3)));
  setNum('clippingErrorRatio', Number((th.clippingErrorRatio * 100).toFixed(3)));
  setNum('minCjkSpeechRate', th.minCjkSpeechRate);
  setNum('maxCjkSpeechRate', th.maxCjkSpeechRate);
  setNum('minEnSpeechRate', th.minEnSpeechRate);
  setNum('maxEnSpeechRate', th.maxEnSpeechRate);
}

function readThresholdInputs(): QaThresholds {
  const num = (id: string, fallback: number): number => {
    const v = Number(($(`threshold-${id}`) as HTMLInputElement).value);
    return Number.isFinite(v) ? v : fallback;
  };
  const pct = (id: string, fallbackRatio: number): number => {
    const v = num(id, fallbackRatio * 100);
    return Math.max(0, Math.min(1, v / 100));
  };

  return {
    vadThresholdDbfs: num('vadThresholdDbfs', DEFAULT_THRESHOLDS.vadThresholdDbfs),
    lowPeakWarnDbfs: num('lowPeakWarnDbfs', DEFAULT_THRESHOLDS.lowPeakWarnDbfs),
    silenceWarnRatio: pct('silenceWarnRatio', DEFAULT_THRESHOLDS.silenceWarnRatio),
    silenceErrorRatio: pct('silenceErrorRatio', DEFAULT_THRESHOLDS.silenceErrorRatio),
    maxLeadingSilenceSec: Math.max(0, num('maxLeadingSilenceSec', DEFAULT_THRESHOLDS.maxLeadingSilenceSec)),
    maxTrailingSilenceSec: Math.max(0, num('maxTrailingSilenceSec', DEFAULT_THRESHOLDS.maxTrailingSilenceSec)),
    minDurationSec: Math.max(0, num('minDurationSec', DEFAULT_THRESHOLDS.minDurationSec)),
    clippingWarnRatio: pct('clippingWarnRatio', DEFAULT_THRESHOLDS.clippingWarnRatio),
    clippingErrorRatio: pct('clippingErrorRatio', DEFAULT_THRESHOLDS.clippingErrorRatio),
    minCjkSpeechRate: Math.max(0, num('minCjkSpeechRate', DEFAULT_THRESHOLDS.minCjkSpeechRate)),
    maxCjkSpeechRate: Math.max(0.5, num('maxCjkSpeechRate', DEFAULT_THRESHOLDS.maxCjkSpeechRate)),
    minEnSpeechRate: Math.max(0, num('minEnSpeechRate', DEFAULT_THRESHOLDS.minEnSpeechRate)),
    maxEnSpeechRate: Math.max(0.5, num('maxEnSpeechRate', DEFAULT_THRESHOLDS.maxEnSpeechRate)),
  };
}

function renderDomainList(): void {
  const container = $('domain-list');
  container.textContent = '';

  const domainSet = new Set<string>([
    ...Object.keys(state.settings.enabledDomains),
    ...Object.keys(state.settings.domainBindings),
    ...state.history.map((r) => r.hostname).filter(Boolean),
  ]);

  const domains = [...domainSet].sort();
  if (domains.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'text-xs muted';
    empty.textContent = t('noDomains');
    container.appendChild(empty);
    return;
  }

  for (const host of domains) {
    const row = document.createElement('div');
    row.className = 'row-item';

    const label = document.createElement('label');
    label.className = 'toggle';

    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.checked = state.settings.enabledDomains[host] === true;
    checkbox.dataset.domain = host;

    const span = document.createElement('span');
    span.className = 'mono text-xs';
    span.textContent = host;

    checkbox.addEventListener('change', () => {
      void toggleDomain(host, checkbox.checked, checkbox);
    });

    label.appendChild(checkbox);
    label.appendChild(span);
    row.appendChild(label);
    container.appendChild(row);
  }
}

async function toggleDomain(
  host: string,
  enable: boolean,
  checkbox: HTMLInputElement
): Promise<void> {
  if (enable && chrome.permissions?.request) {
    try {
      const granted = await chrome.permissions.request({
        origins: [`https://${host}/*`, `http://${host}/*`],
      });
      if (!granted) {
        checkbox.checked = false;
        showToast(t('permDenied'));
        return;
      }
    } catch {
      // Allow persisting setting even if optional permission API rejects for localhost/custom schemes
    }
  }
  const resp = await sendRuntimeMessage<{ ok: boolean; settings?: ExtensionSettings }>({
    type: 'UPDATE_SETTINGS',
    settings: {
      enabledDomains: {
        ...state.settings.enabledDomains,
        [host]: enable,
      },
    },
  });
  if (resp?.settings) {
    state.settings = resp.settings;
  } else {
    state.settings.enabledDomains[host] = enable;
  }
  showToast(enable ? `${t('domainEnabled')}: ${host}` : `${t('domainDisabled')}: ${host}`);
}

function renderBindingsList(): void {
  const container = $('bindings-list');
  container.textContent = '';

  const entries = Object.entries(state.settings.domainBindings).filter(
    ([, bindings]) => Object.keys(bindings).length > 0
  );

  if (entries.length === 0) {
    const empty = document.createElement('div');
    empty.className = 'text-xs muted';
    empty.textContent = t('noBindings');
    container.appendChild(empty);
    return;
  }

  const actions: BindableAction[] = ['submit', 'next', 'skip', 'reject'];
  for (const [host, bindings] of entries.sort((a, b) => a[0].localeCompare(b[0]))) {
    const card = document.createElement('div');
    card.className = 'row-item-col';

    const head = document.createElement('div');
    head.className = 'binding-entry';
    const hostEl = document.createElement('strong');
    hostEl.className = 'mono text-xs';
    hostEl.textContent = host;
    head.appendChild(hostEl);
    card.appendChild(head);

    for (const action of actions) {
      const selector = bindings[action];
      if (!selector) continue;

      const line = document.createElement('div');
      line.className = 'binding-entry';

      const actLabel = document.createElement('span');
      actLabel.textContent = ACTION_LABELS[state.settings.locale][action];

      const selEl = document.createElement('span');
      selEl.className = 'binding-selector mono';
      selEl.title = selector;
      selEl.textContent = selector;

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'btn-ghost btn-xs';
      delBtn.textContent = t('remove');
      delBtn.addEventListener('click', () => {
        void removeBinding(host, action);
      });

      line.appendChild(actLabel);
      line.appendChild(selEl);
      line.appendChild(delBtn);
      card.appendChild(line);
    }

    container.appendChild(card);
  }
}

async function removeBinding(host: string, action: BindableAction): Promise<void> {
  const resp = await sendRuntimeMessage<{ ok: boolean; settings?: ExtensionSettings }>({
    type: 'UPDATE_SETTINGS',
    settings: {
      domainBindings: {
        [host]: { [action]: '' },
      },
    },
  });
  if (resp?.settings) {
    state.settings = resp.settings;
  } else if (state.settings.domainBindings[host]) {
    delete state.settings.domainBindings[host][action];
  }
  renderBindingsList();
  showToast(t('bindingRemoved'));
}

function renderSettings(): void {
  ($('setting-locale') as HTMLSelectElement).value = state.settings.locale;
  populateThresholdInputs();
  renderDomainList();
  renderBindingsList();
}

function renderAll(): void {
  applyI18n();
  renderCurrentReport();
  renderHistory();
  renderSettings();
}

async function copyRejectReason(): Promise<void> {
  const report = state.selectedReport;
  if (!report) return;
  const text = state.settings.locale === 'en' ? report.rejectReasonEn : report.rejectReasonZh;
  try {
    await navigator.clipboard.writeText(text);
    showToast(t('copied'));
  } catch {
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      ta.style.position = 'fixed';
      ta.style.opacity = '0';
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      showToast(t('copied'));
    } catch {
      showToast(t('copyFailed'));
    }
  }
}

async function updateLocale(locale: Locale): Promise<void> {
  state.settings.locale = locale;
  const resp = await sendRuntimeMessage<{ ok: boolean; settings?: ExtensionSettings }>({
    type: 'UPDATE_SETTINGS',
    settings: { locale },
  });
  if (resp?.settings) {
    state.settings = resp.settings;
  }
  renderAll();
}

function bindEvents(): void {
  // Tab switching
  const tabButtons = document.querySelectorAll<HTMLButtonElement>('.tab[data-tab]');
  for (const btn of tabButtons) {
    btn.addEventListener('click', () => {
      const tab = btn.dataset.tab as TabId | undefined;
      if (tab) switchTab(tab);
    });
  }

  // Header quick locale toggle
  $('btn-locale-toggle').addEventListener('click', () => {
    const next: Locale = state.settings.locale === 'zh' ? 'en' : 'zh';
    void updateLocale(next);
  });

  // Settings locale dropdown
  $('setting-locale').addEventListener('change', (e) => {
    const val = (e.target as HTMLSelectElement).value === 'en' ? 'en' : 'zh';
    void updateLocale(val);
  });

  // Copy reject reason
  $('btn-copy-reject').addEventListener('click', () => {
    void copyRejectReason();
  });

  // History filters
  $('filter-severity').addEventListener('change', (e) => {
    state.filterSeverity = (e.target as HTMLSelectElement).value as 'all' | Severity;
    renderHistory();
  });

  $('filter-hostname').addEventListener('change', (e) => {
    state.filterHostname = (e.target as HTMLSelectElement).value;
    renderHistory();
  });

  // Exports (pure local Blob download via src/core/exporter.ts)
  $('btn-export-csv').addEventListener('click', () => {
    const rows = getFilteredHistory();
    if (rows.length === 0) {
      showToast(t('noExportData'));
      return;
    }
    const csv = exportCsv(rows);
    triggerDownload(csv, `labelqa-report-${formatStampFilename()}.csv`, 'text/csv');
    showToast(`${t('exportedCsv')} (${rows.length})`);
  });

  $('btn-export-jsonl').addEventListener('click', () => {
    const rows = getFilteredHistory();
    if (rows.length === 0) {
      showToast(t('noExportData'));
      return;
    }
    const jsonl = exportJsonl(rows);
    triggerDownload(jsonl, `labelqa-report-${formatStampFilename()}.jsonl`, 'application/x-ndjson');
    showToast(`${t('exportedJsonl')} (${rows.length})`);
  });

  $('btn-export-md').addEventListener('click', () => {
    const rows = getFilteredHistory();
    if (rows.length === 0) {
      showToast(t('noExportData'));
      return;
    }
    const md = exportSummaryMarkdown(rows);
    triggerDownload(md, `labelqa-summary-${formatStampFilename()}.md`, 'text/markdown');
    showToast(`${t('exportedMd')} (${rows.length})`);
  });

  // Clear history
  $('btn-clear-history').addEventListener('click', () => {
    void (async () => {
      await sendRuntimeMessage({ type: 'CLEAR_HISTORY' });
      state.history = [];
      state.selectedReport = null;
      renderAll();
      showToast(t('historyCleared'));
    })();
  });

  // Save thresholds
  $('btn-save-settings').addEventListener('click', () => {
    void (async () => {
      const thresholds = readThresholdInputs();
      const resp = await sendRuntimeMessage<{ ok: boolean; settings?: ExtensionSettings }>({
        type: 'UPDATE_SETTINGS',
        settings: { thresholds },
      });
      if (resp?.settings) {
        state.settings = resp.settings;
      } else {
        state.settings.thresholds = thresholds;
      }
      renderCurrentReport();
      showToast(t('savedSettings'));
    })();
  });

  // Reset thresholds
  $('btn-reset-thresholds').addEventListener('click', () => {
    void (async () => {
      const defaults = { ...DEFAULT_THRESHOLDS };
      const resp = await sendRuntimeMessage<{ ok: boolean; settings?: ExtensionSettings }>({
        type: 'UPDATE_SETTINGS',
        settings: { thresholds: defaults },
      });
      if (resp?.settings) {
        state.settings = resp.settings;
      } else {
        state.settings.thresholds = defaults;
      }
      populateThresholdInputs();
      renderCurrentReport();
      showToast(t('resetDone'));
    })();
  });

  // Add domain manually
  const addDomainAction = () => {
    const input = $('input-add-domain') as HTMLInputElement;
    const raw = input.value.trim().toLowerCase();
    if (!raw) return;
    let host = raw;
    try {
      if (raw.includes('://')) {
        host = new URL(raw).hostname;
      } else {
        host = raw.split('/')[0].split(':')[0];
      }
    } catch {
      showToast(t('invalidDomain'));
      return;
    }
    if (!host || !/^[a-z0-9.-]+$/.test(host)) {
      showToast(t('invalidDomain'));
      return;
    }
    input.value = '';
    void (async () => {
      const resp = await sendRuntimeMessage<{ ok: boolean; settings?: ExtensionSettings }>({
        type: 'UPDATE_SETTINGS',
        settings: {
          enabledDomains: {
            ...state.settings.enabledDomains,
            [host]: state.settings.enabledDomains[host] ?? false,
          },
        },
      });
      if (resp?.settings) {
        state.settings = resp.settings;
      } else {
        state.settings.enabledDomains[host] = false;
      }
      renderDomainList();
      showToast(`${t('domainAdded')}: ${host}`);
    })();
  };

  $('btn-add-domain').addEventListener('click', addDomainAction);
  $('input-add-domain').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      addDomainAction();
    }
  });
}

function subscribeLiveUpdates(): void {
  chrome.runtime.onMessage.addListener((message) => {
    if (!message || typeof message !== 'object') return;
    const msg = message as { type?: string; report?: QaReport; settings?: ExtensionSettings };

    if ((msg.type === 'QA_REPORT_UPDATED' || msg.type === 'QA_REPORT') && msg.report) {
      const incoming = msg.report;
      state.selectedReport = incoming;
      // Avoid duplicate entry if same sessionId+timestamp already at head
      const idx = state.history.findIndex(
        (r) => r.timestamp === incoming.timestamp && r.taskId === incoming.taskId && r.sessionId === incoming.sessionId
      );
      if (idx >= 0) {
        state.history[idx] = incoming;
      } else {
        state.history.unshift(incoming);
        if (state.history.length > 500) {
          state.history.length = 500;
        }
      }
      renderCurrentReport();
      renderHistory();
      renderDomainList();
    } else if (msg.type === 'HISTORY_CLEARED') {
      state.history = [];
      state.selectedReport = null;
      renderCurrentReport();
      renderHistory();
    } else if (msg.type === 'SETTINGS_UPDATED' && msg.settings) {
      state.settings = msg.settings;
      renderAll();
    }
  });
}

async function init(): Promise<void> {
  bindEvents();
  subscribeLiveUpdates();

  const initial = await sendRuntimeMessage<RuntimeStateResponse>({ type: 'GET_STATE' });
  if (initial) {
    state.settings = initial.settings ?? state.settings;
    state.history = Array.isArray(initial.history) ? initial.history : [];
    state.selectedReport = initial.latestReport ?? state.history[0] ?? null;
  }

  renderAll();
}

void init();
