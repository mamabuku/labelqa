import type { AbLoopState } from '../adapters/generic-adapter';
import type {
  BindableAction,
  DomainBindings,
  Locale,
  QaIssue,
  QaReport,
  Severity,
} from '../core/types';

export const OVERLAY_HOST_ID = 'labelqa-overlay-root';

export interface OverlayActions {
  onCycleSpeed: () => void;
  onToggleAbLoop: () => void;
  onCopyRejectReason: () => void;
  onStartBind: (action: BindableAction) => void;
  onCancelBind: () => void;
  onOpenSidePanel: () => void;
}

const ISSUE_LABELS_ZH: Record<QaIssue['code'], string> = {
  empty_audio: '空音频',
  invalid_sample_rate: '采样率异常',
  non_finite_samples: '非法采样',
  all_silent: '全静音',
  too_short: '时长过短',
  excessive_silence: '静音过长',
  long_leading_silence: '首部静音',
  long_trailing_silence: '尾部静音',
  clipping: '爆音削波',
  low_volume: '音量过低',
  empty_transcript: '漏标(空文本)',
  possible_omission: '疑似漏标',
  speech_rate_high: '语速偏高',
  suspected_truncation: '疑似截断',
  dirty_invisible_chars: '不可见字符',
  dirty_newline: '孤立换行',
  dirty_whitespace: '首尾空白',
  dirty_pipe_separator: '非法 | 分隔符',
};

const ISSUE_LABELS_EN: Record<QaIssue['code'], string> = {
  empty_audio: 'Empty audio',
  invalid_sample_rate: 'Bad sample rate',
  non_finite_samples: 'Corrupt PCM',
  all_silent: 'All silent',
  too_short: 'Too short',
  excessive_silence: 'High silence',
  long_leading_silence: 'Lead silence',
  long_trailing_silence: 'Trail silence',
  clipping: 'Clipping',
  low_volume: 'Low volume',
  empty_transcript: 'Missing text',
  possible_omission: 'Omission?',
  speech_rate_high: 'Fast rate',
  suspected_truncation: 'Truncated?',
  dirty_invisible_chars: 'Invisible char',
  dirty_newline: 'Stray newline',
  dirty_whitespace: 'Edge space',
  dirty_pipe_separator: "Illegal '|'",
};

const STYLES = `
:host {
  all: initial;
  position: fixed;
  top: 16px;
  right: 16px;
  z-index: 2147483647;
  font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, "PingFang SC", "Microsoft YaHei", sans-serif;
  color: #f8fafc;
  user-select: none;
  -webkit-font-smoothing: antialiased;
}
*, *::before, *::after { box-sizing: border-box; }
.card {
  width: 304px;
  background: rgba(15, 23, 42, 0.94);
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
  border: 1px solid rgba(148, 163, 184, 0.28);
  border-radius: 14px;
  box-shadow: 0 12px 32px rgba(2, 6, 23, 0.45), 0 0 0 1px rgba(15, 23, 42, 0.4);
  overflow: hidden;
  transition: border-color 150ms ease, width 150ms ease;
}
.card[data-severity="ok"] { border-color: rgba(34, 197, 94, 0.55); }
.card[data-severity="warn"] { border-color: rgba(245, 158, 11, 0.65); }
.card[data-severity="error"] { border-color: rgba(239, 68, 68, 0.72); }
.card.collapsed { width: 176px; }
.header {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 9px 11px;
  background: rgba(30, 41, 59, 0.78);
  border-bottom: 1px solid rgba(148, 163, 184, 0.16);
  cursor: grab;
}
.header:active { cursor: grabbing; }
.dot {
  width: 10px;
  height: 10px;
  border-radius: 999px;
  flex: none;
  background: #64748b;
  box-shadow: 0 0 0 2px rgba(100, 116, 139, 0.25);
}
.card[data-severity="ok"] .dot {
  background: #22c55e;
  box-shadow: 0 0 8px rgba(34, 197, 94, 0.8), 0 0 0 2px rgba(34, 197, 94, 0.25);
}
.card[data-severity="warn"] .dot {
  background: #f59e0b;
  box-shadow: 0 0 8px rgba(245, 158, 11, 0.85), 0 0 0 2px rgba(245, 158, 11, 0.25);
}
.card[data-severity="error"] .dot {
  background: #ef4444;
  box-shadow: 0 0 10px rgba(239, 68, 68, 0.9), 0 0 0 2px rgba(239, 68, 68, 0.28);
}
.brand {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.02em;
  color: #f8fafc;
}
.badge {
  font-size: 10px;
  font-weight: 700;
  padding: 2px 6px;
  border-radius: 999px;
  background: rgba(100, 116, 139, 0.28);
  color: #cbd5e1;
  text-transform: uppercase;
}
.card[data-severity="ok"] .badge { background: rgba(34, 197, 94, 0.2); color: #86efac; }
.card[data-severity="warn"] .badge { background: rgba(245, 158, 11, 0.22); color: #fcd34d; }
.card[data-severity="error"] .badge { background: rgba(239, 68, 68, 0.24); color: #fca5a5; }
.task-id {
  margin-left: auto;
  max-width: 82px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 10px;
  color: #94a3b8;
}
.collapse-btn {
  border: none;
  background: transparent;
  color: #94a3b8;
  cursor: pointer;
  padding: 0 2px;
  font-size: 13px;
  line-height: 1;
}
.collapse-btn:hover { color: #f8fafc; }
.body {
  padding: 10px 11px;
  display: flex;
  flex-direction: column;
  gap: 8px;
}
.card.collapsed .body { display: none; }
.metrics {
  display: grid;
  grid-template-columns: repeat(3, 1fr);
  gap: 6px;
}
.kpi {
  background: rgba(30, 41, 59, 0.65);
  border: 1px solid rgba(148, 163, 184, 0.14);
  border-radius: 8px;
  padding: 6px 7px;
  text-align: center;
}
.kpi-label {
  font-size: 10px;
  color: #94a3b8;
  margin-bottom: 2px;
}
.kpi-val {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  font-weight: 700;
  color: #f1f5f9;
}
.tags {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  min-height: 20px;
}
.tag {
  font-size: 10px;
  font-weight: 600;
  padding: 2px 7px;
  border-radius: 6px;
  line-height: 1.4;
}
.tag.ok { background: rgba(34, 197, 94, 0.16); color: #86efac; border: 1px solid rgba(34, 197, 94, 0.3); }
.tag.warn { background: rgba(245, 158, 11, 0.18); color: #fde68a; border: 1px solid rgba(245, 158, 11, 0.35); }
.tag.error { background: rgba(239, 68, 68, 0.2); color: #fecaca; border: 1px solid rgba(239, 68, 68, 0.4); }
.tag.idle { background: rgba(100, 116, 139, 0.18); color: #cbd5e1; border: 1px solid rgba(148, 163, 184, 0.2); }
.actions {
  display: grid;
  grid-template-columns: repeat(5, 1fr);
  gap: 5px;
}
.btn {
  appearance: none;
  border: 1px solid rgba(148, 163, 184, 0.22);
  background: rgba(30, 41, 59, 0.85);
  color: #e2e8f0;
  border-radius: 7px;
  padding: 5px 3px;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  transition: background 120ms ease, border-color 120ms ease, color 120ms ease;
}
.btn:hover { background: rgba(51, 65, 85, 0.95); border-color: rgba(148, 163, 184, 0.45); }
.btn.active { background: rgba(14, 165, 233, 0.25); border-color: #38bdf8; color: #7dd3fc; }
.btn.primary { background: rgba(37, 99, 235, 0.28); border-color: rgba(96, 165, 250, 0.5); color: #bfdbfe; }
.bind-row {
  display: none;
  grid-template-columns: repeat(4, 1fr);
  gap: 4px;
  padding-top: 2px;
}
.bind-row.open { display: grid; }
.bind-chip {
  border: 1px dashed rgba(56, 189, 248, 0.45);
  background: rgba(14, 165, 233, 0.12);
  color: #bae6fd;
  border-radius: 6px;
  padding: 4px 2px;
  font-size: 10px;
  font-weight: 600;
  cursor: pointer;
}
.bind-chip.bound {
  border-style: solid;
  border-color: rgba(34, 197, 94, 0.5);
  background: rgba(34, 197, 94, 0.14);
  color: #bbf7d0;
}
.bind-chip:hover { background: rgba(56, 189, 248, 0.24); }
.toast {
  display: none;
  font-size: 10px;
  color: #7dd3fc;
  background: rgba(14, 165, 233, 0.12);
  border: 1px solid rgba(56, 189, 248, 0.28);
  border-radius: 6px;
  padding: 4px 7px;
  text-align: center;
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
}
.toast.show { display: block; }
`;

/**
 * Singleton Closed Shadow DOM floating QA capsule.
 * Enforces Invariant I6: repeated mount() cleans any existing #labelqa-overlay-root
 * and never leaks global listeners.
 */
export class OverlayController {
  private actions: OverlayActions;
  private locale: Locale;
  private host: HTMLDivElement | null = null;
  private mounted = false;

  // Cached shadow DOM element refs
  private cardEl: HTMLDivElement | null = null;
  private badgeEl: HTMLSpanElement | null = null;
  private taskIdEl: HTMLSpanElement | null = null;
  private silenceValEl: HTMLDivElement | null = null;
  private peakValEl: HTMLDivElement | null = null;
  private rateValEl: HTMLDivElement | null = null;
  private tagsEl: HTMLDivElement | null = null;
  private speedBtnEl: HTMLButtonElement | null = null;
  private abBtnEl: HTMLButtonElement | null = null;
  private copyBtnEl: HTMLButtonElement | null = null;
  private bindBtnEl: HTMLButtonElement | null = null;
  private panelBtnEl: HTMLButtonElement | null = null;
  private bindRowEl: HTMLDivElement | null = null;
  private toastEl: HTMLDivElement | null = null;
  private silenceLabelEl: HTMLDivElement | null = null;
  private peakLabelEl: HTMLDivElement | null = null;
  private rateLabelEl: HTMLDivElement | null = null;

  private bindings: DomainBindings = {};
  private activeBindAction: BindableAction | null = null;
  private lastReport: QaReport | null = null;
  private currentSpeed = 1;
  private currentAb: AbLoopState = { a: null, b: null, enabled: false };
  private collapsed = false;
  private toastTimer: number | null = null;

  // Dragging state
  private dragging = false;
  private dragOffsetX = 0;
  private dragOffsetY = 0;

  constructor(actions: OverlayActions, locale: Locale = 'zh') {
    this.actions = actions;
    this.locale = locale;
  }

  get isMounted(): boolean {
    return this.mounted && Boolean(this.host?.isConnected);
  }

  mount(parent: Node = document.documentElement || document.body): HTMLDivElement {
    // I6: Idempotent cleanup of any prior instance or stray host node
    this.unmount();
    const existing = document.querySelectorAll(`#${OVERLAY_HOST_ID}`);
    existing.forEach((node) => node.remove());

    const host = document.createElement('div');
    host.id = OVERLAY_HOST_ID;
    host.setAttribute('role', 'region');
    host.setAttribute('aria-label', 'LabelQA Floating Inspector');
    host.dataset.mounted = 'true';
    host.dataset.severity = 'idle';
    host.dataset.rate = this.currentSpeed.toFixed(2);
    host.dataset.ab = 'off';
    host.dataset.binding = 'idle';

    // Strictly Closed Shadow DOM (host.shadowRoot === null to host page scripts)
    const shadow = host.attachShadow({ mode: 'closed' });
    this.host = host;

    const style = document.createElement('style');
    style.textContent = STYLES;
    shadow.appendChild(style);

    const card = document.createElement('div');
    card.className = 'card';
    card.dataset.severity = 'idle';
    card.innerHTML = `
      <div class="header" data-role="drag-handle">
        <span class="dot" aria-hidden="true"></span>
        <span class="brand">LabelQA</span>
        <span class="badge" data-role="badge">WAIT</span>
        <span class="task-id" data-role="task-id">--</span>
        <button class="collapse-btn" type="button" data-role="collapse" title="Collapse">−</button>
      </div>
      <div class="body">
        <div class="metrics">
          <div class="kpi">
            <div class="kpi-label" data-role="lbl-silence">静音%</div>
            <div class="kpi-val" data-role="val-silence">--</div>
          </div>
          <div class="kpi">
            <div class="kpi-label" data-role="lbl-peak">峰值dB</div>
            <div class="kpi-val" data-role="val-peak">--</div>
          </div>
          <div class="kpi">
            <div class="kpi-label" data-role="lbl-rate">语速</div>
            <div class="kpi-val" data-role="val-rate">--</div>
          </div>
        </div>
        <div class="tags" data-role="tags"></div>
        <div class="actions">
          <button class="btn" type="button" data-role="btn-speed" title="Alt+Up/Down">1.0x</button>
          <button class="btn" type="button" data-role="btn-ab" title="Alt+[ / Alt+] / Alt+\\">A-B</button>
          <button class="btn primary" type="button" data-role="btn-copy" title="Alt+R">复制打回</button>
          <button class="btn" type="button" data-role="btn-bind" title="Alt+B">点选绑定</button>
          <button class="btn" type="button" data-role="btn-panel">面板</button>
        </div>
        <div class="bind-row" data-role="bind-row">
          <button class="bind-chip" type="button" data-bind="submit">提交</button>
          <button class="bind-chip" type="button" data-bind="next">下一题</button>
          <button class="bind-chip" type="button" data-bind="skip">跳过</button>
          <button class="bind-chip" type="button" data-bind="reject">打回</button>
        </div>
        <div class="toast" data-role="toast"></div>
      </div>
    `;
    shadow.appendChild(card);

    this.cardEl = card;
    this.badgeEl = card.querySelector('[data-role="badge"]');
    this.taskIdEl = card.querySelector('[data-role="task-id"]');
    this.silenceLabelEl = card.querySelector('[data-role="lbl-silence"]');
    this.peakLabelEl = card.querySelector('[data-role="lbl-peak"]');
    this.rateLabelEl = card.querySelector('[data-role="lbl-rate"]');
    this.silenceValEl = card.querySelector('[data-role="val-silence"]');
    this.peakValEl = card.querySelector('[data-role="val-peak"]');
    this.rateValEl = card.querySelector('[data-role="val-rate"]');
    this.tagsEl = card.querySelector('[data-role="tags"]');
    this.speedBtnEl = card.querySelector('[data-role="btn-speed"]');
    this.abBtnEl = card.querySelector('[data-role="btn-ab"]');
    this.copyBtnEl = card.querySelector('[data-role="btn-copy"]');
    this.bindBtnEl = card.querySelector('[data-role="btn-bind"]');
    this.panelBtnEl = card.querySelector('[data-role="btn-panel"]');
    this.bindRowEl = card.querySelector('[data-role="bind-row"]');
    this.toastEl = card.querySelector('[data-role="toast"]');

    const dragHandle = card.querySelector<HTMLElement>('[data-role="drag-handle"]');
    const collapseBtn = card.querySelector<HTMLButtonElement>('[data-role="collapse"]');

    dragHandle?.addEventListener('mousedown', this.handleDragStart);
    collapseBtn?.addEventListener('click', (e) => {
      e.stopPropagation();
      this.collapsed = !this.collapsed;
      this.cardEl?.classList.toggle('collapsed', this.collapsed);
      if (collapseBtn) collapseBtn.textContent = this.collapsed ? '+' : '−';
    });

    this.speedBtnEl?.addEventListener('click', () => this.actions.onCycleSpeed());
    this.abBtnEl?.addEventListener('click', () => this.actions.onToggleAbLoop());
    this.copyBtnEl?.addEventListener('click', () => this.actions.onCopyRejectReason());
    this.panelBtnEl?.addEventListener('click', () => this.actions.onOpenSidePanel());
    this.bindBtnEl?.addEventListener('click', () => {
      if (this.activeBindAction) {
        this.actions.onCancelBind();
        this.setBindingState(null);
      } else {
        this.bindRowEl?.classList.toggle('open');
      }
    });

    this.bindRowEl?.querySelectorAll<HTMLButtonElement>('[data-bind]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const action = btn.dataset.bind as BindableAction;
        if (!action) return;
        this.setBindingState(action);
        this.actions.onStartBind(action);
      });
    });

    // External command bridge on host element (keeps Shadow DOM strictly closed)
    host.addEventListener('labelqa:command', this.handleHostCommand);
    window.addEventListener('resize', this.handleWindowResize);

    parent.appendChild(host);
    this.mounted = true;

    this.applyLocaleTexts();
    this.renderBindings();
    if (this.lastReport) {
      this.updateReport(this.lastReport);
    } else {
      this.renderIdleTags();
    }
    this.updateSpeed(this.currentSpeed);
    this.updateAbLoop(this.currentAb);

    return host;
  }

  unmount(): void {
    this.stopDragging();
    window.removeEventListener('resize', this.handleWindowResize);

    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
      this.toastTimer = null;
    }

    if (this.host) {
      this.host.removeEventListener('labelqa:command', this.handleHostCommand);
      this.host.remove();
    }

    this.host = null;
    this.cardEl = null;
    this.badgeEl = null;
    this.taskIdEl = null;
    this.silenceValEl = null;
    this.peakValEl = null;
    this.rateValEl = null;
    this.tagsEl = null;
    this.speedBtnEl = null;
    this.abBtnEl = null;
    this.copyBtnEl = null;
    this.bindBtnEl = null;
    this.panelBtnEl = null;
    this.bindRowEl = null;
    this.toastEl = null;
    this.silenceLabelEl = null;
    this.peakLabelEl = null;
    this.rateLabelEl = null;
    this.mounted = false;
  }

  setLocale(locale: Locale): void {
    this.locale = locale;
    this.applyLocaleTexts();
    if (this.lastReport) {
      this.updateReport(this.lastReport);
    } else {
      this.renderIdleTags();
    }
  }

  updateBindings(bindings: DomainBindings): void {
    this.bindings = { ...bindings };
    this.renderBindings();
  }

  setBindingState(action: BindableAction | null): void {
    this.activeBindAction = action;
    if (this.host) {
      this.host.dataset.binding = action ?? 'idle';
    }
    this.bindBtnEl?.classList.toggle('active', Boolean(action));
    if (!action) {
      this.bindRowEl?.classList.remove('open');
    }
  }

  updateSpeed(rate: number): void {
    this.currentSpeed = rate;
    const text = `${Number.isInteger(rate) ? rate.toFixed(1) : rate}x`;
    if (this.speedBtnEl) {
      this.speedBtnEl.textContent = text;
      this.speedBtnEl.classList.toggle('active', Math.abs(rate - 1) > 0.01);
    }
    if (this.host) {
      this.host.dataset.rate = rate.toFixed(2);
    }
  }

  updateAbLoop(ab: AbLoopState): void {
    this.currentAb = { ...ab };
    if (this.abBtnEl) {
      if (ab.enabled && ab.a !== null && ab.b !== null) {
        this.abBtnEl.textContent = 'A-B●';
        this.abBtnEl.classList.add('active');
      } else if (ab.a !== null) {
        this.abBtnEl.textContent = `A:${ab.a.toFixed(1)}`;
        this.abBtnEl.classList.add('active');
      } else {
        this.abBtnEl.textContent = 'A-B';
        this.abBtnEl.classList.remove('active');
      }
    }
    if (this.host) {
      this.host.dataset.ab = ab.enabled ? 'on' : ab.a !== null ? 'a' : 'off';
    }
  }

  updateReport(report: QaReport): void {
    this.lastReport = report;
    const hasData = Boolean(report.audio || report.text);
    const sev: Severity | 'idle' = hasData ? report.severity : 'idle';

    if (this.cardEl) this.cardEl.dataset.severity = sev;
    if (this.host) {
      this.host.dataset.severity = sev;
      this.host.dataset.taskId = report.taskId || '';
      this.host.dataset.issues = report.issues.map((i) => i.code).join(',');
    }

    if (this.badgeEl) {
      this.badgeEl.textContent = this.formatSeverityLabel(sev);
    }
    if (this.taskIdEl) {
      this.taskIdEl.textContent = report.taskId || '--';
      this.taskIdEl.title = report.taskId || '';
    }

    const silenceText = report.audio ? `${(report.audio.silenceRatio * 100).toFixed(0)}%` : '--';
    const peakText = report.audio ? `${report.audio.peakDbfs.toFixed(1)}` : '--';
    const speechRateText =
      report.text && report.text.speechRate > 0 ? `${report.text.speechRate.toFixed(1)}/s` : '--';

    if (this.silenceValEl) this.silenceValEl.textContent = silenceText;
    if (this.peakValEl) this.peakValEl.textContent = peakText;
    if (this.rateValEl) this.rateValEl.textContent = speechRateText;

    if (this.host) {
      this.host.dataset.silence = silenceText;
      this.host.dataset.peak = peakText;
      this.host.dataset.speechRate = speechRateText;
    }

    this.renderIssues(report.issues, hasData);
  }

  setLastCopied(text: string): void {
    if (this.host) {
      this.host.dataset.lastCopied = text;
    }
  }

  showToast(message: string, durationMs = 2400): void {
    if (this.host) {
      this.host.dataset.toast = message;
    }
    if (!this.toastEl) return;
    this.toastEl.textContent = message;
    this.toastEl.classList.add('show');
    if (this.toastTimer !== null) {
      window.clearTimeout(this.toastTimer);
    }
    this.toastTimer = window.setTimeout(() => {
      this.toastTimer = null;
      this.toastEl?.classList.remove('show');
    }, durationMs);
  }

  private formatSeverityLabel(sev: Severity | 'idle'): string {
    if (this.locale === 'en') {
      if (sev === 'ok') return 'PASS';
      if (sev === 'warn') return 'WARN';
      if (sev === 'error') return 'FAIL';
      return 'WAIT';
    }
    if (sev === 'ok') return '正常';
    if (sev === 'warn') return '警告';
    if (sev === 'error') return '异常';
    return '待检';
  }

  private renderIssues(issues: QaIssue[], hasData: boolean): void {
    if (!this.tagsEl) return;
    this.tagsEl.textContent = '';

    if (!hasData) {
      this.renderIdleTags();
      return;
    }

    if (issues.length === 0) {
      const span = document.createElement('span');
      span.className = 'tag ok';
      span.textContent = this.locale === 'zh' ? '音频与文本质检通过' : 'Audio & transcript OK';
      this.tagsEl.appendChild(span);
      return;
    }

    const labels = this.locale === 'zh' ? ISSUE_LABELS_ZH : ISSUE_LABELS_EN;
    const seen = new Set<string>();
    const sorted = [...issues].sort((a, b) =>
      a.severity === b.severity ? 0 : a.severity === 'error' ? -1 : 1
    );

    for (const issue of sorted) {
      if (seen.has(issue.code)) continue;
      seen.add(issue.code);
      const span = document.createElement('span');
      span.className = `tag ${issue.severity}`;
      span.textContent = labels[issue.code] || issue.code;
      this.tagsEl.appendChild(span);
    }
  }

  private renderIdleTags(): void {
    if (!this.tagsEl) return;
    this.tagsEl.textContent = '';
    const span = document.createElement('span');
    span.className = 'tag idle';
    span.textContent =
      this.locale === 'zh' ? '等待播放音频或聚焦转写框…' : 'Play audio or focus transcript…';
    this.tagsEl.appendChild(span);
  }

  private applyLocaleTexts(): void {
    const zh = this.locale === 'zh';
    if (this.silenceLabelEl) this.silenceLabelEl.textContent = zh ? '静音%' : 'Silence';
    if (this.peakLabelEl) this.peakLabelEl.textContent = zh ? '峰值dB' : 'Peak dB';
    if (this.rateLabelEl) this.rateLabelEl.textContent = zh ? '语速' : 'Rate';
    if (this.copyBtnEl) this.copyBtnEl.textContent = zh ? '复制打回' : 'Copy QA';
    if (this.bindBtnEl) this.bindBtnEl.textContent = zh ? '点选绑定' : 'Bind';
    if (this.panelBtnEl) this.panelBtnEl.textContent = zh ? '面板' : 'Panel';

    const bindTexts: Record<BindableAction, string> = zh
      ? { submit: '提交', next: '下一题', skip: '跳过', reject: '打回' }
      : { submit: 'Submit', next: 'Next', skip: 'Skip', reject: 'Reject' };
    this.bindRowEl?.querySelectorAll<HTMLButtonElement>('[data-bind]').forEach((btn) => {
      const action = btn.dataset.bind as BindableAction;
      if (action && bindTexts[action]) {
        btn.textContent = bindTexts[action];
      }
    });
  }

  private renderBindings(): void {
    this.bindRowEl?.querySelectorAll<HTMLButtonElement>('[data-bind]').forEach((btn) => {
      const action = btn.dataset.bind as BindableAction;
      const sel = action ? this.bindings[action] : undefined;
      btn.classList.toggle('bound', Boolean(sel));
      btn.title = sel ? `${action}: ${sel}` : action;
    });
  }

  // --- Dragging handlers (attached only during active drag; always cleaned in unmount) ---

  private handleDragStart = (e: MouseEvent): void => {
    if (e.button !== 0 || !this.host) return;
    const target = e.target as HTMLElement | null;
    if (target?.tagName === 'BUTTON') return;

    const rect = this.host.getBoundingClientRect();
    this.dragging = true;
    this.dragOffsetX = e.clientX - rect.left;
    this.dragOffsetY = e.clientY - rect.top;

    this.host.style.left = `${rect.left}px`;
    this.host.style.top = `${rect.top}px`;
    this.host.style.right = 'auto';

    window.addEventListener('mousemove', this.handleDragMove);
    window.addEventListener('mouseup', this.handleDragEnd);
  };

  private handleDragMove = (e: MouseEvent): void => {
    if (!this.dragging || !this.host) return;
    const width = this.host.offsetWidth || 304;
    const height = this.host.offsetHeight || 160;
    const maxX = Math.max(0, window.innerWidth - width - 8);
    const maxY = Math.max(0, window.innerHeight - height - 8);
    const nextX = Math.max(8, Math.min(maxX, e.clientX - this.dragOffsetX));
    const nextY = Math.max(8, Math.min(maxY, e.clientY - this.dragOffsetY));
    this.host.style.left = `${nextX}px`;
    this.host.style.top = `${nextY}px`;
  };

  private handleDragEnd = (): void => {
    this.stopDragging();
  };

  private stopDragging(): void {
    this.dragging = false;
    window.removeEventListener('mousemove', this.handleDragMove);
    window.removeEventListener('mouseup', this.handleDragEnd);
  }

  private handleWindowResize = (): void => {
    if (!this.host || !this.host.style.left) return;
    const rect = this.host.getBoundingClientRect();
    const maxX = Math.max(8, window.innerWidth - rect.width - 8);
    const maxY = Math.max(8, window.innerHeight - rect.height - 8);
    if (rect.left > maxX) this.host.style.left = `${maxX}px`;
    if (rect.top > maxY) this.host.style.top = `${maxY}px`;
  };

  private handleHostCommand = (e: Event): void => {
    const detail = (e as CustomEvent<{ action?: string; bindAction?: BindableAction }>).detail;
    if (!detail?.action) return;
    switch (detail.action) {
      case 'cycle-rate':
        this.actions.onCycleSpeed();
        break;
      case 'toggle-ab':
        this.actions.onToggleAbLoop();
        break;
      case 'copy-reject':
        this.actions.onCopyRejectReason();
        break;
      case 'open-sidepanel':
        this.actions.onOpenSidePanel();
        break;
      case 'start-bind': {
        const bindAction = detail.bindAction ?? 'reject';
        this.setBindingState(bindAction);
        this.actions.onStartBind(bindAction);
        break;
      }
      case 'cancel-bind':
        this.actions.onCancelBind();
        this.setBindingState(null);
        break;
    }
  };
}
