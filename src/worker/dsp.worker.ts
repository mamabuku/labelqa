import { analyzeAudio } from '../core/audio-metrics';
import type { DspWorkerRequest, DspWorkerResponse } from '../core/messages';

/**
 * Pure request handler for the DSP Web Worker.
 * Exported so unit tests can exercise the exact worker dispatch contract directly.
 */
export function handleDspWorkerRequest(data: DspWorkerRequest): DspWorkerResponse {
  const taskId = typeof data?.taskId === 'number' ? data.taskId : 0;
  const sessionId = typeof data?.sessionId === 'number' ? data.sessionId : 0;

  try {
    if (!data || !(data.samples instanceof Float32Array || ArrayBuffer.isView(data.samples) || Array.isArray(data.samples))) {
      return {
        taskId,
        sessionId,
        error: 'Invalid PCM samples payload',
      };
    }

    const metrics = analyzeAudio(data.samples, data.sampleRate, {
      thresholds: data.thresholds,
    });

    return {
      taskId,
      sessionId,
      metrics,
    };
  } catch (err) {
    return {
      taskId,
      sessionId,
      error: err instanceof Error ? err.message : String(err),
    };
  }
}

interface WorkerSelfLike {
  onmessage: ((event: MessageEvent<DspWorkerRequest>) => void) | null;
  postMessage(message: DspWorkerResponse, transfer?: Transferable[]): void;
}

// Dedicated Worker bootstrap (guarded so importing this module in Node/Vitest is safe)
const workerScope = globalThis as unknown as Partial<WorkerSelfLike>;
if (
  typeof workerScope !== 'undefined' &&
  typeof workerScope.postMessage === 'function' &&
  typeof (globalThis as { window?: unknown }).window === 'undefined'
) {
  workerScope.onmessage = (event: MessageEvent<DspWorkerRequest>) => {
    const response = handleDspWorkerRequest(event.data);
    // Transfer list is empty since metrics is a plain structured-clone object;
    // incoming Float32Array buffer is transferred zero-copy from the caller.
    workerScope.postMessage!(response, []);
  };
}
