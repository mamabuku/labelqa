// @vitest-environment happy-dom
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QaReport } from '../../src/core/types';
import {
  OVERLAY_HOST_ID,
  OverlayController,
  type OverlayActions,
} from '../../src/ui/overlay';

function createStubActions(): OverlayActions {
  return {
    onCycleSpeed: vi.fn(),
    onToggleAbLoop: vi.fn(),
    onCopyRejectReason: vi.fn(),
    onStartBind: vi.fn(),
    onCancelBind: vi.fn(),
    onOpenSidePanel: vi.fn(),
  };
}

function makeReport(severity: QaReport['severity'], taskId: string): QaReport {
  return {
    sessionId: 1,
    taskId,
    hostname: 'localhost',
    url: 'http://localhost/task',
    timestamp: Date.now(),
    audio: {
      sampleRate: 16000,
      sampleCount: 16000,
      durationSec: 1,
      effectiveSpeechSec: 0.8,
      silenceRatio: 0.2,
      leadingSilenceSec: 0.1,
      trailingSilenceSec: 0.1,
      peakAmp: 0.5,
      peakDbfs: -6,
      rmsAmp: 0.2,
      rmsDbfs: -14,
      clippedSamples: 0,
      clippingRatio: 0,
      nonFiniteSamples: 0,
      abruptEnd: false,
      severity,
      issues:
        severity === 'ok'
          ? []
          : [{ code: severity === 'error' ? 'clipping' : 'low_volume', severity }],
      analysisMs: 0.5,
    },
    text: null,
    transcript: '测试文本',
    severity,
    issues:
      severity === 'ok'
        ? []
        : [{ code: severity === 'error' ? 'clipping' : 'low_volume', severity }],
    rejectReasonZh: '[测试]',
    rejectReasonEn: '[Test]',
  };
}

describe('OverlayController idempotency & Closed Shadow DOM (Invariant I6)', () => {
  afterEach(() => {
    document.querySelectorAll(`#${OVERLAY_HOST_ID}`).forEach((el) => el.remove());
    vi.restoreAllMocks();
  });

  it('maintains strictly 1 Closed Shadow DOM host across 10 mount/unmount cycles with zero listener leaks', () => {
    const winAdds: Array<[string, EventListenerOrEventListenerObject]> = [];
    const winRemoves: Array<[string, EventListenerOrEventListenerObject]> = [];
    const docAdds: Array<[string, EventListenerOrEventListenerObject]> = [];
    const docRemoves: Array<[string, EventListenerOrEventListenerObject]> = [];

    const origWinAdd = window.addEventListener.bind(window);
    const origWinRem = window.removeEventListener.bind(window);
    const origDocAdd = document.addEventListener.bind(document);
    const origDocRem = document.removeEventListener.bind(document);

    vi.spyOn(window, 'addEventListener').mockImplementation((type, listener, options) => {
      winAdds.push([type, listener]);
      return origWinAdd(type, listener, options);
    });
    vi.spyOn(window, 'removeEventListener').mockImplementation((type, listener, options) => {
      winRemoves.push([type, listener]);
      return origWinRem(type, listener, options);
    });
    vi.spyOn(document, 'addEventListener').mockImplementation((type, listener, options) => {
      docAdds.push([type, listener]);
      return origDocAdd(type, listener, options);
    });
    vi.spyOn(document, 'removeEventListener').mockImplementation((type, listener, options) => {
      docRemoves.push([type, listener]);
      return origDocRem(type, listener, options);
    });

    const controller = new OverlayController(createStubActions(), 'zh');

    for (let i = 0; i < 10; i++) {
      const host = controller.mount();
      const hosts = document.querySelectorAll(`#${OVERLAY_HOST_ID}`);
      expect(hosts.length).toBe(1);
      expect(hosts[0]).toBe(host);
      // Closed Shadow DOM must not expose shadowRoot externally
      expect(host.shadowRoot).toBeNull();
      expect(controller.isMounted).toBe(true);

      controller.unmount();
      expect(document.querySelectorAll(`#${OVERLAY_HOST_ID}`).length).toBe(0);
      expect(controller.isMounted).toBe(false);
    }

    // Verify every added window/document listener was removed
    for (const [type, fn] of winAdds) {
      const addCount = winAdds.filter(([t, f]) => t === type && f === fn).length;
      const remCount = winRemoves.filter(([t, f]) => t === type && f === fn).length;
      expect(remCount).toBeGreaterThanOrEqual(addCount);
    }
    for (const [type, fn] of docAdds) {
      const addCount = docAdds.filter(([t, f]) => t === type && f === fn).length;
      const remCount = docRemoves.filter(([t, f]) => t === type && f === fn).length;
      expect(remCount).toBeGreaterThanOrEqual(addCount);
    }
  });

  it('cleans up previous host when mount() is called 10 times repeatedly without unmount()', () => {
    const controller = new OverlayController(createStubActions(), 'zh');

    for (let i = 0; i < 10; i++) {
      const host = controller.mount();
      expect(host.shadowRoot).toBeNull();
      expect(document.querySelectorAll(`#${OVERLAY_HOST_ID}`).length).toBe(1);
    }

    controller.unmount();
    expect(document.querySelectorAll(`#${OVERLAY_HOST_ID}`).length).toBe(0);
  });

  it('enforces singleton host across 10 independent OverlayController instances', () => {
    let last: OverlayController | null = null;
    for (let i = 0; i < 10; i++) {
      const instance = new OverlayController(createStubActions(), 'zh');
      instance.mount();
      expect(document.querySelectorAll(`#${OVERLAY_HOST_ID}`).length).toBe(1);
      last = instance;
    }
    last?.unmount();
    expect(document.querySelectorAll(`#${OVERLAY_HOST_ID}`).length).toBe(0);
  });

  it('updates host severity/task metadata and routes custom commands without leaking nodes', () => {
    const actions = createStubActions();
    const controller = new OverlayController(actions, 'zh');
    const host = controller.mount();

    controller.updateReport(makeReport('ok', 'TASK-1'));
    expect(host.dataset.severity).toBe('ok');
    expect(host.dataset.taskId).toBe('TASK-1');

    controller.updateReport(makeReport('warn', 'TASK-2'));
    expect(host.dataset.severity).toBe('warn');
    expect(host.dataset.taskId).toBe('TASK-2');

    controller.updateReport(makeReport('error', 'TASK-3'));
    expect(host.dataset.severity).toBe('error');
    expect(host.dataset.taskId).toBe('TASK-3');

    host.dispatchEvent(new CustomEvent('labelqa:command', { detail: { action: 'copy-reject' } }));
    expect(actions.onCopyRejectReason).toHaveBeenCalledTimes(1);

    expect(document.querySelectorAll(`#${OVERLAY_HOST_ID}`).length).toBe(1);
    controller.unmount();
  });
});
