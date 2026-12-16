/**
 * LabelQA MAIN-world page hook.
 * Zero external dependencies. Idempotent via window.__LABELQA_PAGE_HOOK__.
 *
 * Invariant I2 (Zero playback blocking):
 * Every hook wraps its side-channel inspection in try/catch and ALWAYS returns
 * or invokes the native WebAudio / HTMLMediaElement behavior untouched.
 */

interface PcmDecodedMessage {
  __labelqa: true;
  type: 'PCM_DECODED';
  sourceUrl: string;
  sampleRate: number;
  durationSec: number;
  samples: Float32Array;
  timestamp: number;
}

interface MediaEventMessage {
  __labelqa: true;
  type: 'MEDIA_EVENT';
  event: 'play' | 'src_change' | 'ended';
  src: string;
  durationSec: number;
  timestamp: number;
}

interface PageHookState {
  installed: boolean;
  lastDecoded: PcmDecodedMessage | null;
  lastRate: number;
}

export {};

declare global {
  interface Window {
    __LABELQA_PAGE_HOOK__?: PageHookState;
    webkitAudioContext?: typeof AudioContext;
  }
}

(() => {
  if (typeof window === 'undefined') return;
  if (window.__LABELQA_PAGE_HOOK__?.installed) return;

  const MAX_TARGET_SAMPLE_RATE = 16000;
  const MAX_TRANSFER_SAMPLES = 960_000; // 60s @ 16kHz (~3.8MB)

  const state: PageHookState = {
    installed: true,
    lastDecoded: null,
    lastRate: 1,
  };
  window.__LABELQA_PAGE_HOOK__ = state;

  const emittedBuffers = new WeakSet<AudioBuffer>();
  const activeSources = new Set<WeakRef<AudioBufferSourceNode>>();

  function getActiveMediaSrc(): string {
    try {
      const media = document.querySelector<HTMLMediaElement>('audio, video');
      if (media) {
        return media.currentSrc || media.getAttribute('src') || location.href;
      }
    } catch {
      // ignore
    }
    return location.href;
  }

  function extractMonoSamples(buffer: AudioBuffer): {
    samples: Float32Array;
    sampleRate: number;
    durationSec: number;
  } {
    const rawLen = buffer.length;
    const rawRate = buffer.sampleRate;
    const durationSec = buffer.duration || (rawRate > 0 ? rawLen / rawRate : 0);
    const numChannels = Math.max(1, buffer.numberOfChannels);

    // Compute decimation step so output sampleRate <= 16kHz and sample count <= MAX_TRANSFER_SAMPLES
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
      const channels: Float32Array[] = [];
      for (let c = 0; c < numChannels; c++) {
        channels.push(buffer.getChannelData(c));
      }
      const invCh = 1 / numChannels;
      for (let i = 0, o = 0; o < outLen && i < rawLen; i += step, o++) {
        let sum = 0;
        for (let c = 0; c < numChannels; c++) {
          sum += channels[c][i];
        }
        out[o] = sum * invCh;
      }
    }

    return {
      samples: out,
      sampleRate: effectiveRate,
      durationSec,
    };
  }

  function safeEmitBuffer(buffer: AudioBuffer | null | undefined, forceEmit = false): void {
    try {
      if (!buffer || typeof buffer.getChannelData !== 'function' || buffer.length <= 0) {
        return;
      }
      if (!forceEmit && emittedBuffers.has(buffer)) {
        return;
      }
      emittedBuffers.add(buffer);

      const { samples, sampleRate, durationSec } = extractMonoSamples(buffer);
      const msg: PcmDecodedMessage = {
        __labelqa: true,
        type: 'PCM_DECODED',
        sourceUrl: getActiveMediaSrc(),
        sampleRate,
        durationSec,
        samples,
        timestamp: Date.now(),
      };
      state.lastDecoded = msg;
      window.postMessage(msg, '*');
    } catch {
      // I2: Never throw into host page
    }
  }

  function safeEmitMediaEvent(
    event: MediaEventMessage['event'],
    src: string,
    durationSec: number
  ): void {
    try {
      const msg: MediaEventMessage = {
        __labelqa: true,
        type: 'MEDIA_EVENT',
        event,
        src,
        durationSec: Number.isFinite(durationSec) ? durationSec : 0,
        timestamp: Date.now(),
      };
      window.postMessage(msg, '*');
    } catch {
      // I2: Never throw into host page
    }
  }

  // 1. Hook BaseAudioContext / AudioContext decodeAudioData (Promise & callback signatures)
  function patchDecodeAudioData(proto: { decodeAudioData?: AudioContext['decodeAudioData'] } | undefined): void {
    if (!proto || typeof proto.decodeAudioData !== 'function') return;
    const origDecode = proto.decodeAudioData;
    if ((origDecode as unknown as { __labelqaWrapped?: boolean }).__labelqaWrapped) return;

    const wrapped = function (
      this: BaseAudioContext,
      audioData: ArrayBuffer,
      successCallback?: DecodeSuccessCallback | null,
      errorCallback?: DecodeErrorCallback | null
    ): Promise<AudioBuffer> {
      let handled = false;
      const emitOnce = (buf: AudioBuffer) => {
        if (handled) return;
        handled = true;
        safeEmitBuffer(buf);
      };

      const wrappedSuccess: DecodeSuccessCallback | undefined =
        typeof successCallback === 'function'
          ? (decodedBuffer: AudioBuffer) => {
              emitOnce(decodedBuffer);
              successCallback.call(this, decodedBuffer);
            }
          : undefined;

      // Call native decodeAudioData preserving exact arguments signature
      const result =
        arguments.length >= 3
          ? origDecode.call(this, audioData, wrappedSuccess, errorCallback)
          : arguments.length === 2
            ? origDecode.call(this, audioData, wrappedSuccess)
            : origDecode.call(this, audioData);

      try {
        if (result && typeof result.then === 'function') {
          // Side-channel observe promise without replacing returned promise
          result.then(
            (decodedBuffer: AudioBuffer) => {
              emitOnce(decodedBuffer);
            },
            () => {
              // Swallow in side-channel; host still observes original rejection
            }
          );
        }
      } catch {
        // I2: Never disrupt native promise
      }

      return result;
    };

    (wrapped as unknown as { __labelqaWrapped?: boolean }).__labelqaWrapped = true;
    try {
      proto.decodeAudioData = wrapped as AudioContext['decodeAudioData'];
    } catch {
      // Ignore if non-writable
    }
  }

  try {
    if (typeof BaseAudioContext !== 'undefined') {
      patchDecodeAudioData(BaseAudioContext.prototype);
    }
    if (
      typeof AudioContext !== 'undefined' &&
      Object.prototype.hasOwnProperty.call(AudioContext.prototype, 'decodeAudioData')
    ) {
      patchDecodeAudioData(AudioContext.prototype);
    }
    if (
      typeof window.webkitAudioContext !== 'undefined' &&
      window.webkitAudioContext !== AudioContext
    ) {
      patchDecodeAudioData(window.webkitAudioContext.prototype);
    }
  } catch {
    // I2: Ignore environment limitations
  }

  // 2. Passively observe AudioBufferSourceNode.start for late-injected hooks & playback rate sync
  try {
    if (typeof AudioBufferSourceNode !== 'undefined' && AudioBufferSourceNode.prototype) {
      const origStart = AudioBufferSourceNode.prototype.start;
      if (
        typeof origStart === 'function' &&
        !(origStart as unknown as { __labelqaWrapped?: boolean }).__labelqaWrapped
      ) {
        const wrappedStart = function (
          this: AudioBufferSourceNode,
          when?: number,
          offset?: number,
          duration?: number
        ): void {
          try {
            if (this.buffer) {
              if (!emittedBuffers.has(this.buffer)) {
                safeEmitBuffer(this.buffer);
              }
              safeEmitMediaEvent('play', getActiveMediaSrc(), this.buffer.duration);
            }
            if (typeof WeakRef !== 'undefined') {
              const ref = new WeakRef(this);
              activeSources.add(ref);
              this.addEventListener(
                'ended',
                () => {
                  activeSources.delete(ref);
                },
                { once: true }
              );
            }
            if (state.lastRate !== 1 && this.playbackRate) {
              this.playbackRate.value = state.lastRate;
            }
          } catch {
            // I2: Never block start()
          }
          if (arguments.length >= 3) {
            origStart.call(this, when, offset, duration);
          } else if (arguments.length === 2) {
            origStart.call(this, when, offset);
          } else if (arguments.length === 1) {
            origStart.call(this, when);
          } else {
            origStart.call(this);
          }
        };
        (wrappedStart as unknown as { __labelqaWrapped?: boolean }).__labelqaWrapped = true;
        AudioBufferSourceNode.prototype.start = wrappedStart;
      }
    }
  } catch {
    // ignore
  }

  // 3. Observe native <audio> / <video> events & src changes
  const lastSrcMap = new WeakMap<HTMLMediaElement, string>();

  function inspectMediaElement(target: EventTarget | null, eventType: MediaEventMessage['event']): void {
    try {
      if (!(target instanceof HTMLMediaElement)) return;
      const src = target.currentSrc || target.getAttribute('src') || target.src || '';
      const prev = lastSrcMap.get(target) ?? '';
      if (src && src !== prev) {
        lastSrcMap.set(target, src);
        if (eventType !== 'src_change') {
          safeEmitMediaEvent('src_change', src, target.duration);
        }
      }
      safeEmitMediaEvent(eventType, src, target.duration);
    } catch {
      // ignore
    }
  }

  document.addEventListener(
    'play',
    (e) => inspectMediaElement(e.target, 'play'),
    true
  );
  document.addEventListener(
    'loadedmetadata',
    (e) => inspectMediaElement(e.target, 'src_change'),
    true
  );
  document.addEventListener(
    'ended',
    (e) => inspectMediaElement(e.target, 'ended'),
    true
  );

  // Observe src attribute mutations on <audio> / <video>
  try {
    const mo = new MutationObserver((mutations) => {
      for (const m of mutations) {
        if (m.type === 'attributes' && m.target instanceof HTMLMediaElement) {
          inspectMediaElement(m.target, 'src_change');
        }
      }
    });
    const root = document.documentElement || document;
    mo.observe(root, {
      subtree: true,
      attributes: true,
      attributeFilter: ['src'],
    });
  } catch {
    // ignore
  }

  // 4. Listen for replay / WebAudio speed requests from ISOLATED-world content.js
  window.addEventListener('message', (event: MessageEvent) => {
    try {
      if (event.source !== window) return;
      const data = event.data;
      if (!data || data.__labelqa !== true) return;

      if (data.type === 'REQUEST_LAST_PCM' && state.lastDecoded) {
        window.postMessage(state.lastDecoded, '*');
      } else if (data.type === 'SET_PLAYBACK_RATE' && typeof data.rate === 'number') {
        const clamped = Math.max(0.5, Math.min(2.0, data.rate));
        state.lastRate = clamped;
        for (const ref of Array.from(activeSources)) {
          const node = ref.deref();
          if (!node) {
            activeSources.delete(ref);
            continue;
          }
          try {
            node.playbackRate.value = clamped;
          } catch {
            activeSources.delete(ref);
          }
        }
      }
    } catch {
      // ignore
    }
  });
})();
