import { GenericAdapter } from './adapters/generic-adapter';
import { LabelStudioAdapter } from './adapters/label-studio-adapter';
import { analyzeAudio } from './core/audio-metrics';
import {
  isPageHookMessage,
  type DspWorkerRequest,
  type DspWorkerResponse,
  type PingResponse,
  type RuntimeMessage,
  type RuntimeStateResponse,
} from './core/messages';
import { buildRejectReason } from './core/reject-template';
import { computeAudioFingerprint, SessionGuard } from './core/session-guard';
import { lintTranscript } from './core/text-lint';
import {
  DEFAULT_SETTINGS,
  mergeSeverity,
  type AudioMetrics,
  type BindableAction,
  type DomainBindings,
  type ExtensionSettings,
  type QaReport,
} from './core/types';
import { OverlayController } from './ui/overlay';
import { ShortcutManager, SPEED_STEPS } from './ui/shortcuts';

// Injected at build time by scripts/build.mjs (zero-fetch Blob Worker source)
declare const __DSP_WORKER_CODE__: string;

interface ContentHandle {
  destroy: () => void;
}

declare global {
  interface Window {
    __LABELQA_CONTENT__?: ContentHandle;
  }
}

interface PendingJob {
  sessionId: number;
  fingerprint: string;
  samples: Float32Array;
  sampleRate: number;
}

const BINDINGS_STORAGE_KEY = 'labelqa_domain_bindings';

function cloneSettings(s?: Partial<ExtensionSettings>): ExtensionSettings {
  return {
    thresholds: { ...DEFAULT_SETTINGS.thresholds, ...(s?.thresholds ?? {}) },
    locale: s?.locale === 'en' ? 'en' : 'zh',
    enabledDomains: { ...(s?.enabledDomains ?? {}) },
    domainBindings: { ...(s?.domainBindings ?? {}) },
  };
}

async function copyTextReliable(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // Fallback below for non-focused or HTTP contexts
  }

  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.setAttribute('readonly', '');
    ta.style.cssText = 'position:fixed;left:-9999px;top:-9999px;opacity:0;';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    ta.remove();
    return ok;
  } catch {
    return false;
  }
}

function bootstrap(): void {
  if (typeof window === 'undefined' || typeof document === 'undefined') return;

  // I6: Cleanly tear down any previous injected controller before mounting fresh
  if (window.__LABELQA_CONTENT__) {
    try {
      window.__LABELQA_CONTENT__.destroy();
    } catch {
      // ignore
    }
    delete window.__LABELQA_CONTENT__;
  }

  const hostname = location.hostname || 'localhost';
  let settings: ExtensionSettings = cloneSettings();
  const sessionGuard = new SessionGuard(64);

  let currentTaskId = '';
  let currentAudio: AudioMetrics | null = null;
  let currentTranscript = '';
  let currentReport: QaReport | null = null;
  let reportTimer: number | null = null;
  let destroyed = false;

  // --- DSP Blob Worker with seamless CSP fallback ---
  let worker: Worker | null = null;
  let workerFailed = false;
  let dspJobSeq = 0;
  const pendingJobs = new Map<number, PendingJob>();

  function initDspWorker(): void {
    if (workerFailed || typeof Worker === 'undefined') return;
    if (typeof __DSP_WORKER_CODE__ !== 'string' || __DSP_WORKER_CODE__.length === 0) {
      workerFailed = true;
      return;
    }
    try {
      const blob = new Blob([__DSP_WORKER_CODE__], { type: 'application/javascript' });
      const blobUrl = URL.createObjectURL(blob);
      const w = new Worker(blobUrl);
      URL.revokeObjectURL(blobUrl);

      w.onmessage = (e: MessageEvent<DspWorkerResponse>) => {
        if (destroyed) return;
        const msg = e.data;
        if (!msg) return;
        const job = pendingJobs.get(msg.taskId);
        pendingJobs.delete(msg.taskId);
        if (!job) return;

        if ('metrics' in msg && msg.metrics) {
          handleAudioMetricsReady(msg.sessionId, job.fingerprint, msg.metrics);
        } else {
          // Fallback to main thread on worker error
          runMainThreadAnalyze(job.sessionId, job.fingerprint, job.samples, job.sampleRate);
        }
      };

      w.onerror = () => {
        // CSP or runtime worker error -> switch to main-thread async fallback
        workerFailed = true;
        try {
          w.terminate();
        } catch {
          // ignore
        }
        worker = null;
        for (const [id, job] of pendingJobs.entries()) {
          pendingJobs.delete(id);
          runMainThreadAnalyze(job.sessionId, job.fingerprint, job.samples, job.sampleRate);
        }
      };

      worker = w;
    } catch {
      workerFailed = true;
      worker = null;
    }
  }

  function runMainThreadAnalyze(
    sessionId: number,
    fingerprint: string,
    samples: Float32Array,
    sampleRate: number
  ): void {
    window.setTimeout(() => {
      if (destroyed || !sessionGuard.isCurrent(sessionId)) return;
      const metrics = analyzeAudio(samples, sampleRate, {
        thresholds: settings.thresholds,
      });
      handleAudioMetricsReady(sessionId, fingerprint, metrics);
    }, 0);
  }

  function dispatchAudioAnalysis(samples: Float32Array, sampleRate: number): void {
    if (destroyed) return;
    const sessionId =
      sessionGuard.currentSessionId > 0
        ? sessionGuard.currentSessionId
        : sessionGuard.nextSession(currentTaskId || 'task-1');

    const fp = computeAudioFingerprint(samples, sampleRate);
    const cached = sessionGuard.getCachedMetrics(fp);
    if (cached) {
      handleAudioMetricsReady(sessionId, fp, cached);
      return;
    }

    if (worker && !workerFailed) {
      const taskId = ++dspJobSeq;
      // Keep a lightweight reference for fallback only if small; transfer copy to worker
      const transferBuf = new Float32Array(samples);
      pendingJobs.set(taskId, {
        sessionId,
        fingerprint: fp,
        samples,
        sampleRate,
      });
      try {
        const req: DspWorkerRequest = {
          taskId,
          sessionId,
          samples: transferBuf,
          sampleRate,
          thresholds: settings.thresholds,
        };
        worker.postMessage(req, [transferBuf.buffer]);
        return;
      } catch {
        pendingJobs.delete(taskId);
        workerFailed = true;
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        worker = null;
      }
    }

    runMainThreadAnalyze(sessionId, fp, samples, sampleRate);
  }

  function handleAudioMetricsReady(
    sessionId: number,
    fingerprint: string,
    metrics: AudioMetrics
  ): void {
    // I3: Drop stale worker results from previous SPA tasks
    const accepted = sessionGuard.acceptResult(sessionId, metrics);
    if (!accepted) return;

    sessionGuard.setCachedMetrics(fingerprint, accepted);
    currentAudio = accepted;
    evaluateAndPublish(true);
  }

  // --- Report assembly & publishing ---

  function buildCurrentReport(): QaReport {
    const audio = currentAudio;
    const text =
      currentTranscript.length > 0 || audio !== null
        ? lintTranscript({
            text: currentTranscript,
            audio,
            thresholds: settings.thresholds,
          })
        : null;

    const severity = mergeSeverity(audio?.severity ?? 'ok', text?.severity ?? 'ok');
    const issues = [...(audio?.issues ?? []), ...(text?.issues ?? [])];

    return {
      sessionId: sessionGuard.currentSessionId,
      taskId: currentTaskId || adapter.getCurrentTaskId(),
      hostname,
      url: location.href,
      timestamp: Date.now(),
      audio,
      text,
      transcript: currentTranscript,
      severity,
      issues,
      rejectReasonZh: buildRejectReason(audio, text, 'zh'),
      rejectReasonEn: buildRejectReason(audio, text, 'en'),
    };
  }

  function sendRuntimeMessage(payload: RuntimeMessage): void {
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        const res = chrome.runtime.sendMessage(payload);
        if (res && typeof (res as Promise<unknown>).catch === 'function') {
          (res as Promise<unknown>).catch(() => {});
        }
      }
    } catch {
      // ignore when extension context is invalidated
    }
  }

  function evaluateAndPublish(immediate = false): void {
    if (destroyed) return;
    const report = buildCurrentReport();
    currentReport = report;
    overlay.updateReport(report);

    const hasSignal = Boolean(report.audio || report.transcript.trim().length > 0);
    if (!hasSignal) return;

    const emit = () => {
      if (destroyed || !currentReport) return;
      sendRuntimeMessage({ type: 'QA_REPORT', report: currentReport });
    };

    if (reportTimer !== null) {
      window.clearTimeout(reportTimer);
      reportTimer = null;
    }

    if (immediate) {
      emit();
    } else {
      reportTimer = window.setTimeout(() => {
        reportTimer = null;
        emit();
      }, 280);
    }
  }

  function getHostBindings(): DomainBindings {
    return settings.domainBindings[hostname] ?? {};
  }

  function saveHostBinding(action: BindableAction, selector: string): void {
    const nextDomainBindings = {
      ...settings.domainBindings,
      [hostname]: {
        ...getHostBindings(),
        [action]: selector,
      },
    };
    settings = {
      ...settings,
      domainBindings: nextDomainBindings,
    };
    overlay.updateBindings(getHostBindings());
    sendRuntimeMessage({
      type: 'UPDATE_SETTINGS',
      settings: { domainBindings: nextDomainBindings },
    });
  }

  // --- Adapter (Layer 2 Label Studio -> Layer 1 Generic fallback) ---

  const adapterCallbacks = {
    onTaskChange: (taskId: string, _reason: string) => {
      currentTaskId = taskId;
      sessionGuard.nextSession(taskId);
      currentAudio = null;
      overlay.updateAbLoop(adapter.getAbLoop());
      evaluateAndPublish(false);
    },
    onTranscriptChange: (text: string) => {
      currentTranscript = text;
      evaluateAndPublish(false);
    },
    onAudioPcm: (pcm: Float32Array, sampleRate: number) => {
      dispatchAudioAnalysis(pcm, sampleRate);
    },
  };

  const adapter: GenericAdapter = LabelStudioAdapter.isMatch(document)
    ? new LabelStudioAdapter(adapterCallbacks)
    : new GenericAdapter(adapterCallbacks);

  // --- Actions shared by Overlay UI & Shortcuts ---

  function applySpeed(rate: number): void {
    const applied = adapter.setPlaybackRate(rate);
    overlay.updateSpeed(applied);
    overlay.showToast(
      settings.locale === 'zh' ? `播放倍速 ${applied}x` : `Speed ${applied}x`,
      1500
    );
  }

  function cycleSpeed(): void {
    const cur = adapter.getPlaybackRate();
    const idx = SPEED_STEPS.findIndex((s) => s > cur + 0.01);
    const next = idx >= 0 ? SPEED_STEPS[idx] : SPEED_STEPS[0];
    applySpeed(next);
  }

  function stepSpeed(delta: 1 | -1): void {
    const cur = adapter.getPlaybackRate();
    let nearest = 0;
    let minDiff = Infinity;
    SPEED_STEPS.forEach((s, i) => {
      const d = Math.abs(s - cur);
      if (d < minDiff) {
        minDiff = d;
        nearest = i;
      }
    });
    const nextIdx = Math.max(0, Math.min(SPEED_STEPS.length - 1, nearest + delta));
    applySpeed(SPEED_STEPS[nextIdx]);
  }

  function copyRejectReason(): void {
    const report = currentReport ?? buildCurrentReport();
    const text = settings.locale === 'en' ? report.rejectReasonEn : report.rejectReasonZh;
    void copyTextReliable(text).then((ok) => {
      overlay.setLastCopied(text);
      overlay.showToast(
        ok
          ? settings.locale === 'zh'
            ? `已复制: ${text}`
            : `Copied: ${text}`
          : settings.locale === 'zh'
            ? '复制失败，请重试'
            : 'Copy failed'
      );
    });
  }

  function startBind(action: BindableAction): void {
    const labelMap: Record<BindableAction, [string, string]> = {
      submit: ['提交', 'Submit'],
      next: ['下一题', 'Next'],
      skip: ['跳过', 'Skip'],
      reject: ['打回', 'Reject'],
    };
    const [zhLbl, enLbl] = labelMap[action];
    overlay.showToast(
      settings.locale === 'zh'
        ? `10s 内点击页面上的【${zhLbl}】按钮 (Esc 取消)`
        : `Click [${enLbl}] button within 10s (Esc cancel)`,
      5000
    );

    adapter.startBindingPicker(action, ({ selector, cancelled }) => {
      overlay.setBindingState(null);
      if (cancelled || !selector) {
        overlay.showToast(settings.locale === 'zh' ? '已取消绑定' : 'Binding cancelled', 1600);
        return;
      }
      saveHostBinding(action, selector);
      overlay.showToast(
        settings.locale === 'zh' ? `已绑定【${zhLbl}】按钮` : `Bound [${enLbl}] button`,
        2400
      );
    });
  }

  function triggerPlatformAction(action: BindableAction): void {
    const ok = adapter.triggerAction(action, getHostBindings());
    if (!ok) {
      overlay.showToast(
        settings.locale === 'zh'
          ? `未找到「${action}」按钮，请点选绑定`
          : `Button "${action}" not bound yet`
      );
    }
  }

  // --- Overlay & Shortcuts ---

  const overlay = new OverlayController(
    {
      onCycleSpeed: cycleSpeed,
      onToggleAbLoop: () => {
        const ab = adapter.toggleAbLoop();
        overlay.updateAbLoop(ab);
        overlay.showToast(
          ab.enabled
            ? `A-B ${ab.a?.toFixed(1)}s → ${ab.b?.toFixed(1)}s`
            : ab.a !== null
              ? `A = ${ab.a.toFixed(1)}s`
              : settings.locale === 'zh'
                ? '已关闭 A-B 循环'
                : 'A-B loop off',
          1800
        );
      },
      onCopyRejectReason: copyRejectReason,
      onStartBind: startBind,
      onCancelBind: () => adapter.cancelBindingPicker(),
      onOpenSidePanel: () => sendRuntimeMessage({ type: 'OPEN_SIDEPANEL' }),
    },
    settings.locale
  );

  const shortcuts = new ShortcutManager({
    onStepSpeed: stepSpeed,
    onSetSpeed: applySpeed,
    onSeek: (deltaSec) => {
      const next = adapter.seekBy(deltaSec);
      if (next !== null) {
        overlay.showToast(`${deltaSec > 0 ? '+' : ''}${deltaSec}s (${next.toFixed(1)}s)`, 1200);
      }
    },
    onSetPointA: () => {
      const ab = adapter.setPointA();
      overlay.updateAbLoop(ab);
      overlay.showToast(`A = ${ab.a?.toFixed(1) ?? '0.0'}s`, 1500);
    },
    onSetPointB: () => {
      const ab = adapter.setPointB();
      overlay.updateAbLoop(ab);
      overlay.showToast(`A-B ${ab.a?.toFixed(1)}s → ${ab.b?.toFixed(1)}s`, 1800);
    },
    onToggleAbLoop: () => {
      const ab = adapter.toggleAbLoop();
      overlay.updateAbLoop(ab);
      overlay.showToast(
        ab.enabled ? `A-B ON` : settings.locale === 'zh' ? 'A-B 已关闭' : 'A-B OFF',
        1500
      );
    },
    onCopyRejectReason: copyRejectReason,
    onTriggerAction: triggerPlatformAction,
    onStartBind: () => startBind('reject'),
  });

  // --- MAIN-world PageHook postMessage listener ---

  const handleWindowMessage = (event: MessageEvent): void => {
    if (destroyed || event.source !== window) return;
    if (!isPageHookMessage(event.data)) return;
    const data = event.data;

    if (data.type === 'PCM_DECODED' && data.samples instanceof Float32Array) {
      if (typeof data.sourceUrl === 'string') {
        adapter.markExternalPcmReceived(data.sourceUrl);
      }
      // Synchronously flush adapter task/transcript detection BEFORE dispatching DSP
      // so a trailing throttled MutationObserver tick cannot reset currentAudio (I3).
      adapter.scanState('pcm_decoded', true);
      currentTranscript = adapter.getCurrentTranscript();
      dispatchAudioAnalysis(data.samples, Number(data.sampleRate) || 16000);
    } else if (data.type === 'MEDIA_EVENT') {
      if (data.event === 'src_change') {
        adapter.scanState('page_hook_src');
      }
    }
  };

  // --- Chrome Runtime Messaging ---

  const handleRuntimeMessage = (
    message: RuntimeMessage | undefined,
    _sender: chrome.runtime.MessageSender,
    sendResponse: (response?: unknown) => void
  ): boolean | void => {
    if (!message || typeof message !== 'object') return;
    if (message.type === 'PING') {
      const pong: PingResponse = { alive: true, hostname };
      sendResponse(pong);
      return;
    }
    if (message.type === 'SETTINGS_UPDATED' && message.settings) {
      settings = cloneSettings(message.settings);
      sessionGuard.clearCache();
      overlay.setLocale(settings.locale);
      overlay.updateBindings(getHostBindings());
      evaluateAndPublish(false);
    }
  };

  async function hydrateSettings(): Promise<void> {
    // 1. Pull settings from background service worker if available
    try {
      if (typeof chrome !== 'undefined' && chrome.runtime?.sendMessage) {
        const state = (await chrome.runtime.sendMessage({
          type: 'GET_STATE',
        } satisfies RuntimeMessage)) as Partial<RuntimeStateResponse> | undefined;
        if (state?.settings && !destroyed) {
          settings = cloneSettings(state.settings);
          overlay.setLocale(settings.locale);
          overlay.updateBindings(getHostBindings());
        }
      }
    } catch {
      // ignore
    }

    // 2. Merge local domainBindings fallback from chrome.storage.local
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const stored = await chrome.storage.local.get(BINDINGS_STORAGE_KEY);
        const storedMap = stored[BINDINGS_STORAGE_KEY] as Record<string, DomainBindings> | undefined;
        if (storedMap?.[hostname] && !destroyed) {
          settings = {
            ...settings,
            domainBindings: {
              ...settings.domainBindings,
              [hostname]: {
                ...storedMap[hostname],
                ...(settings.domainBindings[hostname] ?? {}),
              },
            },
          };
          overlay.updateBindings(getHostBindings());
        }
      }
    } catch {
      // ignore
    }
  }

  // --- Boot ---
  initDspWorker();
  overlay.mount();
  shortcuts.attach();
  window.addEventListener('message', handleWindowMessage);

  try {
    if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
      chrome.runtime.onMessage.addListener(handleRuntimeMessage);
    }
  } catch {
    // ignore
  }

  adapter.start();
  void hydrateSettings();

  // Ask page-hook.js to replay any PCM decoded just before content.js attached
  try {
    window.postMessage({ __labelqa: true, type: 'REQUEST_LAST_PCM' }, '*');
  } catch {
    // ignore
  }

  window.__LABELQA_CONTENT__ = {
    destroy: () => {
      if (destroyed) return;
      destroyed = true;
      if (reportTimer !== null) {
        window.clearTimeout(reportTimer);
        reportTimer = null;
      }
      window.removeEventListener('message', handleWindowMessage);
      try {
        if (typeof chrome !== 'undefined' && chrome.runtime?.onMessage) {
          chrome.runtime.onMessage.removeListener(handleRuntimeMessage);
        }
      } catch {
        // ignore
      }
      shortcuts.detach();
      adapter.destroy();
      overlay.unmount();
      pendingJobs.clear();
      if (worker) {
        try {
          worker.terminate();
        } catch {
          // ignore
        }
        worker = null;
      }
    },
  };
}

bootstrap();
