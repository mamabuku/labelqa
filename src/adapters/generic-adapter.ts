import { generateRobustSelector } from '../core/selector-gen';
import type { BindableAction, DomainBindings } from '../core/types';

export interface AdapterCallbacks {
  onTaskChange: (taskId: string, reason: string) => void;
  onTranscriptChange: (text: string, el: HTMLElement | null) => void;
  onAudioPcm: (pcm: Float32Array, sampleRate: number, sourceUrl: string) => void;
  onMediaStatus?: (info: { src: string; durationSec: number }) => void;
}

export interface AbLoopState {
  a: number | null;
  b: number | null;
  enabled: boolean;
}

const OVERLAY_HOST_ID = 'labelqa-overlay-root';
const PICKER_BOX_ID = 'labelqa-picker-highlight';
const PICKER_TIMEOUT_MS = 10_000;
const MUTATION_THROTTLE_MS = 120;
const INPUT_DEBOUNCE_MS = 150;
const MAX_TARGET_SAMPLE_RATE = 16000;
const MAX_TRANSFER_SAMPLES = 960_000;

const TEXT_INPUT_TYPES = new Set(['', 'text', 'search', 'url', 'tel', 'email']);

function isInsideOverlay(node: Node | null): boolean {
  if (!node) return false;
  let cur: Node | null = node;
  while (cur) {
    if (cur instanceof Element && (cur.id === OVERLAY_HOST_ID || cur.id === PICKER_BOX_ID)) {
      return true;
    }
    cur = cur.parentNode;
  }
  return false;
}

export function isEditableTranscriptElement(el: EventTarget | null): el is HTMLElement {
  if (!(el instanceof HTMLElement)) return false;
  if (isInsideOverlay(el)) return false;
  const tag = el.tagName.toLowerCase();
  if (tag === 'textarea') return true;
  if (tag === 'input') {
    const type = (el.getAttribute('type') || '').toLowerCase();
    return TEXT_INPUT_TYPES.has(type);
  }
  if (el.isContentEditable || el.getAttribute('contenteditable') === 'true') {
    return true;
  }
  return false;
}

/**
 * Strictly read-only text extraction (Invariant I1: never modifies DOM or input values).
 */
export function readTranscriptText(el: HTMLElement | null): string {
  if (!el || !el.isConnected) return '';
  if (el instanceof HTMLTextAreaElement || el instanceof HTMLInputElement) {
    return el.value;
  }
  return el.innerText ?? el.textContent ?? '';
}

function isSafeLocalAudioUrl(url: string, mediaEl: HTMLMediaElement): boolean {
  if (!url) return false;
  if (url.startsWith('blob:') || url.startsWith('data:')) return true;
  try {
    const parsed = new URL(url, location.href);
    if (parsed.origin === location.origin) return true;
    // Allow CORS-enabled page media resources (read-only playback audio, zero upload)
    if (mediaEl.crossOrigin) return true;
  } catch {
    return false;
  }
  return false;
}

function downmixAndDecimate(buffer: AudioBuffer): { samples: Float32Array; sampleRate: number } {
  const rawLen = buffer.length;
  const rawRate = buffer.sampleRate;
  const numChannels = Math.max(1, buffer.numberOfChannels);

  let step = rawRate > MAX_TARGET_SAMPLE_RATE ? Math.ceil(rawRate / MAX_TARGET_SAMPLE_RATE) : 1;
  if (rawLen / step > MAX_TRANSFER_SAMPLES) {
    step = Math.max(step, Math.ceil(rawLen / MAX_TRANSFER_SAMPLES));
  }

  const outLen = Math.ceil(rawLen / step);
  const out = new Float32Array(outLen);
  const effectiveRate = rawRate / step;

  if (numChannels === 1) {
    const ch0 = buffer.getChannelData(0);
    if (step === 1) {
      out.set(ch0);
    } else {
      for (let i = 0, o = 0; o < outLen && i < rawLen; i += step, o++) {
        out[o] = ch0[i];
      }
    }
  } else {
    const chs: Float32Array[] = [];
    for (let c = 0; c < numChannels; c++) {
      chs.push(buffer.getChannelData(c));
    }
    const inv = 1 / numChannels;
    for (let i = 0, o = 0; o < outLen && i < rawLen; i += step, o++) {
      let sum = 0;
      for (let c = 0; c < numChannels; c++) {
        sum += chs[c][i];
      }
      out[o] = sum * inv;
    }
  }

  return { samples: out, sampleRate: effectiveRate };
}

/**
 * Layer 1 Generic Platform Adapter.
 * Works on any web annotation platform with zero platform-specific code:
 * - Auto-discovers <audio>/<video> & tracks <textarea>/<input>/[contenteditable] via focusin (read-only I1)
 * - Throttled MutationObserver detects SPA task transitions (feeds SessionGuard I3)
 * - Decodes same-origin native <audio src> in background without blocking playback (I2)
 * - 10-second click-to-bind button picker persisting selectors per hostname
 */
export class GenericAdapter {
  readonly name: string = 'generic';
  protected callbacks: AdapterCallbacks;
  protected activeMedia: HTMLMediaElement | null = null;
  protected activeTranscriptEl: HTMLElement | null = null;
  protected lastTaskId = '';
  protected lastMediaSrc = '';
  protected lastTranscript = '';
  protected playbackRate = 1;
  protected abLoop: AbLoopState = { a: null, b: null, enabled: false };

  private observer: MutationObserver | null = null;
  private mutationTimer: number | null = null;
  private inputTimer: number | null = null;
  private abTimer: number | null = null;
  private decodeToken = 0;
  private decodedSrc = '';
  private destroyed = false;

  // Picker state
  private pickerCleanup: (() => void) | null = null;

  constructor(callbacks: AdapterCallbacks) {
    this.callbacks = callbacks;
  }

  start(): void {
    if (this.destroyed) return;

    document.addEventListener('focusin', this.handleFocusIn, true);
    document.addEventListener('input', this.handleInput, true);
    document.addEventListener('change', this.handleInput, true);
    document.addEventListener('play', this.handleMediaPlay, true);
    document.addEventListener('loadedmetadata', this.handleMediaMeta, true);
    window.addEventListener('popstate', this.handleRouteChange);
    window.addEventListener('hashchange', this.handleRouteChange);

    try {
      this.observer = new MutationObserver(this.handleMutations);
      const target = document.body || document.documentElement;
      if (target) {
        this.observer.observe(target, {
          childList: true,
          subtree: true,
          characterData: true,
          attributes: true,
          attributeFilter: ['src', 'data-task-id', 'aria-label'],
        });
      }
    } catch {
      // ignore if DOM unavailable
    }

    // Initial discovery
    this.scanState('init');
  }

  destroy(): void {
    this.destroyed = true;
    this.cancelBindingPicker();
    this.stopAbLoopTimer();

    if (this.mutationTimer !== null) {
      window.clearTimeout(this.mutationTimer);
      this.mutationTimer = null;
    }
    if (this.inputTimer !== null) {
      window.clearTimeout(this.inputTimer);
      this.inputTimer = null;
    }
    if (this.observer) {
      this.observer.disconnect();
      this.observer = null;
    }

    document.removeEventListener('focusin', this.handleFocusIn, true);
    document.removeEventListener('input', this.handleInput, true);
    document.removeEventListener('change', this.handleInput, true);
    document.removeEventListener('play', this.handleMediaPlay, true);
    document.removeEventListener('loadedmetadata', this.handleMediaMeta, true);
    window.removeEventListener('popstate', this.handleRouteChange);
    window.removeEventListener('hashchange', this.handleRouteChange);
  }

  /**
   * Marks that PCM was already received from MAIN-world page-hook for the current source,
   * preventing redundant native <audio> fetch-decode.
   */
  markExternalPcmReceived(sourceUrl: string): void {
    if (sourceUrl) {
      this.decodedSrc = sourceUrl;
    }
  }

  /**
   * Override in Layer 2 adapters for platform-specific task ID extraction.
   */
  detectTaskId(): string {
    const attrEl = document.querySelector<HTMLElement>(
      '[data-task-id], [data-testid="task-id"], [data-item-id]'
    );
    if (attrEl && !isInsideOverlay(attrEl)) {
      const fromAttr =
        attrEl.getAttribute('data-task-id') || attrEl.getAttribute('data-item-id');
      if (fromAttr && fromAttr.trim()) return fromAttr.trim();
      const fromText = (attrEl.textContent || '').trim();
      if (fromText) return fromText.slice(0, 64);
    }

    const media = this.findActiveMedia();
    const src = media ? media.currentSrc || media.getAttribute('src') || '' : '';
    if (src) {
      try {
        const u = new URL(src, location.href);
        const file = u.pathname.split('/').filter(Boolean).pop();
        if (file) return file;
      } catch {
        // ignore
      }
    }

    const params = new URLSearchParams(location.search);
    const paramTask = params.get('task') || params.get('taskId') || params.get('id');
    if (paramTask) return paramTask;

    return `${location.pathname}${location.hash || ''}` || 'task-1';
  }

  findActiveMedia(): HTMLMediaElement | null {
    if (this.activeMedia && this.activeMedia.isConnected) {
      const src = this.activeMedia.currentSrc || this.activeMedia.getAttribute('src') || '';
      if (src || !this.activeMedia.paused) {
        return this.activeMedia;
      }
    }

    const mediaList = Array.from(document.querySelectorAll<HTMLMediaElement>('audio, video')).filter(
      (m) => !isInsideOverlay(m)
    );
    if (mediaList.length === 0) return null;

    const playing = mediaList.find((m) => !m.paused && !m.ended);
    if (playing) {
      this.activeMedia = playing;
      return playing;
    }

    const withSrc = mediaList.find((m) => Boolean(m.currentSrc || m.getAttribute('src')));
    this.activeMedia = withSrc || mediaList[0];
    return this.activeMedia;
  }

  /**
   * Override in Layer 2 adapters to prioritize platform transcript editors.
   */
  findTranscriptElement(): HTMLElement | null {
    if (this.activeTranscriptEl && this.activeTranscriptEl.isConnected) {
      return this.activeTranscriptEl;
    }
    const candidates = document.querySelectorAll<HTMLElement>(
      'textarea, [contenteditable="true"], input[type="text"], input:not([type])'
    );
    for (const el of candidates) {
      if (isInsideOverlay(el)) continue;
      if (el instanceof HTMLInputElement && el.readOnly) continue;
      return el;
    }
    return null;
  }

  getCurrentTranscript(): string {
    const el = this.findTranscriptElement();
    if (el) this.activeTranscriptEl = el;
    return readTranscriptText(el);
  }

  getCurrentTaskId(): string {
    return this.lastTaskId || this.detectTaskId();
  }

  // --- Playback controls (safe on both <audio>/<video> and WebAudio-only pages) ---

  getPlaybackRate(): number {
    const media = this.findActiveMedia();
    if (media && Number.isFinite(media.playbackRate)) {
      this.playbackRate = media.playbackRate;
    }
    return this.playbackRate;
  }

  setPlaybackRate(rate: number): number {
    const clamped = Math.round(Math.max(0.5, Math.min(2.0, rate)) * 100) / 100;
    this.playbackRate = clamped;
    const media = this.findActiveMedia();
    if (media) {
      try {
        media.playbackRate = clamped;
      } catch {
        // I2: ignore
      }
    }
    // Forward to MAIN-world page-hook for WebAudio AudioBufferSourceNode players
    try {
      window.postMessage({ __labelqa: true, type: 'SET_PLAYBACK_RATE', rate: clamped }, '*');
    } catch {
      // ignore
    }
    return clamped;
  }

  seekBy(deltaSec: number): number | null {
    const media = this.findActiveMedia();
    if (!media) return null;
    try {
      const dur = Number.isFinite(media.duration) ? media.duration : Number.POSITIVE_INFINITY;
      const next = Math.max(0, Math.min(dur, (media.currentTime || 0) + deltaSec));
      media.currentTime = next;
      return next;
    } catch {
      return null;
    }
  }

  getCurrentTime(): number {
    const media = this.findActiveMedia();
    return media && Number.isFinite(media.currentTime) ? media.currentTime : 0;
  }

  getAbLoop(): AbLoopState {
    return { ...this.abLoop };
  }

  setPointA(timeSec?: number): AbLoopState {
    const t = timeSec ?? this.getCurrentTime();
    this.abLoop.a = Math.max(0, t);
    if (this.abLoop.b !== null && this.abLoop.b <= this.abLoop.a) {
      this.abLoop.b = null;
      this.abLoop.enabled = false;
      this.stopAbLoopTimer();
    }
    return this.getAbLoop();
  }

  setPointB(timeSec?: number): AbLoopState {
    const t = timeSec ?? this.getCurrentTime();
    if (this.abLoop.a === null) {
      this.abLoop.a = 0;
    }
    this.abLoop.b = Math.max(this.abLoop.a + 0.1, t);
    this.abLoop.enabled = true;
    this.startAbLoopTimer();
    return this.getAbLoop();
  }

  toggleAbLoop(): AbLoopState {
    if (this.abLoop.enabled) {
      this.abLoop.enabled = false;
      this.stopAbLoopTimer();
      return this.getAbLoop();
    }
    if (this.abLoop.a !== null && this.abLoop.b !== null && this.abLoop.b > this.abLoop.a) {
      this.abLoop.enabled = true;
      this.startAbLoopTimer();
      return this.getAbLoop();
    }
    // Convenience: if A not set yet, set A at currentTime; if A set, set B at currentTime + 2s (or currentTime if > A)
    const now = this.getCurrentTime();
    if (this.abLoop.a === null) {
      return this.setPointA(now);
    }
    const targetB = now > this.abLoop.a + 0.2 ? now : this.abLoop.a + 2;
    return this.setPointB(targetB);
  }

  clearAbLoop(): AbLoopState {
    this.abLoop = { a: null, b: null, enabled: false };
    this.stopAbLoopTimer();
    return this.getAbLoop();
  }

  // --- Action Button Resolution & 10s Click-to-Bind Picker ---

  findActionButton(action: BindableAction): HTMLElement | null {
    const selectors: Record<BindableAction, string[]> = {
      submit: [
        '[data-action="submit"]',
        '[data-testid="submit-btn"]',
        'button[type="submit"]',
        'button[aria-label*="Submit" i]',
      ],
      next: [
        '[data-action="next"]',
        '[data-testid="next-btn"]',
        'button[aria-label*="Next" i]',
      ],
      skip: [
        '[data-action="skip"]',
        '[data-testid="skip-btn"]',
        'button[aria-label*="Skip" i]',
      ],
      reject: [
        '[data-action="reject"]',
        '[data-testid="reject-btn"]',
        'button[aria-label*="Reject" i]',
      ],
    };

    for (const sel of selectors[action]) {
      try {
        const el = document.querySelector<HTMLElement>(sel);
        if (el && !isInsideOverlay(el)) return el;
      } catch {
        // ignore invalid selector
      }
    }
    return null;
  }

  triggerAction(action: BindableAction, bindings?: DomainBindings): boolean {
    const customSelector = bindings?.[action];
    if (customSelector) {
      try {
        const el = document.querySelector<HTMLElement>(customSelector);
        if (el && !isInsideOverlay(el)) {
          el.click();
          return true;
        }
      } catch {
        // fallback below
      }
    }
    const fallback = this.findActionButton(action);
    if (fallback) {
      fallback.click();
      return true;
    }
    return false;
  }

  /**
   * 10-second click-to-bind picker:
   * Highlights hovered page elements via a pointer-events:none overlay box (zero host DOM mutation),
   * generates a resilient selector on click via selector-gen.ts, and persists it by hostname.
   */
  startBindingPicker(
    action: BindableAction,
    onDone: (result: { action: BindableAction; selector: string | null; cancelled: boolean }) => void
  ): void {
    this.cancelBindingPicker();

    const box = document.createElement('div');
    box.id = PICKER_BOX_ID;
    box.style.cssText =
      'position:fixed;pointer-events:none;z-index:2147483646;border:2px solid #38bdf8;' +
      'background:rgba(56,189,248,0.16);border-radius:6px;transition:all 60ms ease;display:none;' +
      'box-shadow:0 0 0 2px rgba(15,23,42,0.5);';
    (document.documentElement || document.body).appendChild(box);

    let finished = false;
    let timeoutId: number | null = null;

    const cleanup = () => {
      if (timeoutId !== null) {
        window.clearTimeout(timeoutId);
        timeoutId = null;
      }
      document.removeEventListener('mousemove', onMove, true);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('keydown', onKeyDown, true);
      box.remove();
      this.pickerCleanup = null;
    };

    const finish = (selector: string | null, cancelled: boolean) => {
      if (finished) return;
      finished = true;
      cleanup();
      onDone({ action, selector, cancelled });
    };

    const resolveInteractive = (target: EventTarget | null): Element | null => {
      if (!(target instanceof Element) || isInsideOverlay(target)) return null;
      return (
        target.closest('button, a, [role="button"], input[type="submit"], input[type="button"]') ||
        target
      );
    };

    const onMove = (e: MouseEvent) => {
      const el = resolveInteractive(e.target);
      if (!el) {
        box.style.display = 'none';
        return;
      }
      const rect = el.getBoundingClientRect();
      box.style.display = 'block';
      box.style.left = `${rect.left}px`;
      box.style.top = `${rect.top}px`;
      box.style.width = `${rect.width}px`;
      box.style.height = `${rect.height}px`;
    };

    const onClick = (e: MouseEvent) => {
      if (isInsideOverlay(e.target as Node | null)) return;
      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const el = resolveInteractive(e.target);
      if (!el) {
        finish(null, true);
        return;
      }
      const selector = generateRobustSelector(el, document);
      void this.persistBinding(action, selector);
      finish(selector, false);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        finish(null, true);
      }
    };

    document.addEventListener('mousemove', onMove, true);
    document.addEventListener('click', onClick, true);
    document.addEventListener('keydown', onKeyDown, true);

    timeoutId = window.setTimeout(() => {
      finish(null, true);
    }, PICKER_TIMEOUT_MS);

    this.pickerCleanup = () => finish(null, true);
  }

  cancelBindingPicker(): void {
    if (this.pickerCleanup) {
      const fn = this.pickerCleanup;
      this.pickerCleanup = null;
      fn();
    }
    const stray = document.getElementById(PICKER_BOX_ID);
    if (stray) stray.remove();
  }

  private async persistBinding(action: BindableAction, selector: string): Promise<void> {
    try {
      if (typeof chrome !== 'undefined' && chrome.storage?.local) {
        const key = 'labelqa_domain_bindings';
        const stored = await chrome.storage.local.get(key);
        const all = (stored[key] as Record<string, DomainBindings> | undefined) ?? {};
        const host = location.hostname || 'localhost';
        all[host] = { ...(all[host] ?? {}), [action]: selector };
        await chrome.storage.local.set({ [key]: all });
      }
    } catch {
      // ignore storage errors in restricted contexts
    }
  }

  // --- Internal scanning & native audio decode ---

  public scanState(reason: string, skipNativeDecode = false): void {
    if (this.destroyed) return;

    const nextTaskId = this.detectTaskId();
    const media = this.findActiveMedia();
    const mediaSrc = media ? media.currentSrc || media.getAttribute('src') || '' : '';

    const taskChanged = nextTaskId !== this.lastTaskId;
    const srcChanged = Boolean(mediaSrc && mediaSrc !== this.lastMediaSrc);

    if (taskChanged || srcChanged) {
      this.lastTaskId = nextTaskId;
      if (mediaSrc) this.lastMediaSrc = mediaSrc;
      this.clearAbLoop();
      this.callbacks.onTaskChange(nextTaskId, taskChanged ? reason : 'media_src');
    }

    const transcriptEl = this.findTranscriptElement();
    if (transcriptEl) {
      this.activeTranscriptEl = transcriptEl;
    }
    const text = readTranscriptText(this.activeTranscriptEl);
    if (text !== this.lastTranscript || taskChanged) {
      this.lastTranscript = text;
      this.callbacks.onTranscriptChange(text, this.activeTranscriptEl);
    }

    if (!skipNativeDecode && media && mediaSrc && mediaSrc !== this.decodedSrc) {
      void this.decodeNativeMedia(media, mediaSrc);
    }
  }

  private async decodeNativeMedia(media: HTMLMediaElement, src: string): Promise<void> {
    if (!isSafeLocalAudioUrl(src, media)) return;
    const token = ++this.decodeToken;
    this.decodedSrc = src;

    try {
      const resp = await fetch(src, {
        credentials: 'same-origin',
        cache: 'force-cache',
      });
      if (!resp.ok || this.destroyed || token !== this.decodeToken) return;
      const arrayBuf = await resp.arrayBuffer();
      if (this.destroyed || token !== this.decodeToken || arrayBuf.byteLength === 0) return;

      let audioBuffer: AudioBuffer;
      if (typeof OfflineAudioContext !== 'undefined') {
        const offline = new OfflineAudioContext(1, 1, 16000);
        audioBuffer = await offline.decodeAudioData(arrayBuf.slice(0));
      } else if (typeof AudioContext !== 'undefined') {
        const ctx = new AudioContext();
        try {
          audioBuffer = await ctx.decodeAudioData(arrayBuf.slice(0));
        } finally {
          ctx.close().catch(() => {});
        }
      } else {
        return;
      }

      if (this.destroyed || token !== this.decodeToken) return;
      const { samples, sampleRate } = downmixAndDecimate(audioBuffer);
      this.callbacks.onAudioPcm(samples, sampleRate, src);
    } catch {
      // I2: Silently degrade on CORS/codec/network errors; never disrupt playback
      if (this.decodedSrc === src) {
        this.decodedSrc = '';
      }
    }
  }

  private startAbLoopTimer(): void {
    this.stopAbLoopTimer();
    this.abTimer = window.setInterval(() => {
      if (!this.abLoop.enabled || this.abLoop.a === null || this.abLoop.b === null) {
        return;
      }
      const media = this.findActiveMedia();
      if (!media || media.paused) return;
      if (media.currentTime >= this.abLoop.b || media.currentTime < this.abLoop.a - 0.05) {
        try {
          media.currentTime = this.abLoop.a;
        } catch {
          // ignore
        }
      }
    }, 60);
  }

  private stopAbLoopTimer(): void {
    if (this.abTimer !== null) {
      window.clearInterval(this.abTimer);
      this.abTimer = null;
    }
  }

  private handleFocusIn = (e: FocusEvent): void => {
    if (!isEditableTranscriptElement(e.target)) return;
    this.activeTranscriptEl = e.target;
    const text = readTranscriptText(e.target);
    if (text !== this.lastTranscript) {
      this.lastTranscript = text;
      this.callbacks.onTranscriptChange(text, e.target);
    }
  };

  private handleInput = (e: Event): void => {
    if (!isEditableTranscriptElement(e.target)) return;
    this.activeTranscriptEl = e.target;
    if (this.inputTimer !== null) {
      window.clearTimeout(this.inputTimer);
    }
    this.inputTimer = window.setTimeout(() => {
      this.inputTimer = null;
      if (this.destroyed) return;
      const text = readTranscriptText(this.activeTranscriptEl);
      if (text !== this.lastTranscript) {
        this.lastTranscript = text;
        this.callbacks.onTranscriptChange(text, this.activeTranscriptEl);
      }
    }, INPUT_DEBOUNCE_MS);
  };

  private handleMediaPlay = (e: Event): void => {
    if (e.target instanceof HTMLMediaElement && !isInsideOverlay(e.target)) {
      this.activeMedia = e.target;
      if (this.playbackRate !== 1) {
        try {
          e.target.playbackRate = this.playbackRate;
        } catch {
          // ignore
        }
      }
      const src = e.target.currentSrc || e.target.getAttribute('src') || '';
      this.callbacks.onMediaStatus?.({ src, durationSec: e.target.duration || 0 });
      if (src && src !== this.decodedSrc) {
        void this.decodeNativeMedia(e.target, src);
      }
    }
  };

  private handleMediaMeta = (e: Event): void => {
    if (e.target instanceof HTMLMediaElement && !isInsideOverlay(e.target)) {
      this.activeMedia = e.target;
      this.scanState('loadedmetadata');
    }
  };

  private handleRouteChange = (): void => {
    this.scanState('route');
  };

  private handleMutations = (mutations: MutationRecord[]): void => {
    // Ignore mutations originating solely from our own overlay or picker
    const hasRelevant = mutations.some((m) => !isInsideOverlay(m.target));
    if (!hasRelevant) return;
    if (this.mutationTimer !== null) return;
    this.mutationTimer = window.setTimeout(() => {
      this.mutationTimer = null;
      this.scanState('mutation');
    }, MUTATION_THROTTLE_MS);
  };
}
