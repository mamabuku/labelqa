import type { AudioMetrics, ExtensionSettings, QaReport, QaThresholds } from './types';

// ---------------------------------------------------------------------------
// MAIN-world PageHook <-> ISOLATED-world Content Script messages (postMessage)
// ---------------------------------------------------------------------------

export interface PageHookPcmDecodedMessage {
  __labelqa: true;
  type: 'PCM_DECODED';
  sourceUrl: string;
  sampleRate: number;
  durationSec: number;
  samples: Float32Array;
  timestamp: number;
}

export type PageHookMediaEventType = 'play' | 'src_change' | 'ended';

export interface PageHookMediaEventMessage {
  __labelqa: true;
  type: 'MEDIA_EVENT';
  event: PageHookMediaEventType;
  src: string;
  durationSec: number;
  timestamp: number;
}

export type PageHookMessage = PageHookPcmDecodedMessage | PageHookMediaEventMessage;

export function isPageHookMessage(data: unknown): data is PageHookMessage {
  if (!data || typeof data !== 'object') return false;
  const candidate = data as Record<string, unknown>;
  if (candidate.__labelqa !== true) return false;
  return candidate.type === 'PCM_DECODED' || candidate.type === 'MEDIA_EVENT';
}

// ---------------------------------------------------------------------------
// Chrome Extension Runtime messages (Content <-> Background <-> Side Panel)
// ---------------------------------------------------------------------------

export interface QaReportMessage {
  type: 'QA_REPORT';
  report: QaReport;
}

export interface OpenSidepanelMessage {
  type: 'OPEN_SIDEPANEL';
}

export interface GetStateMessage {
  type: 'GET_STATE';
}

export interface ClearHistoryMessage {
  type: 'CLEAR_HISTORY';
}

export interface UpdateSettingsMessage {
  type: 'UPDATE_SETTINGS';
  settings: Partial<ExtensionSettings>;
}

export interface SettingsUpdatedMessage {
  type: 'SETTINGS_UPDATED';
  settings: ExtensionSettings;
}

export interface PingMessage {
  type: 'PING';
}

export type RuntimeMessage =
  | QaReportMessage
  | OpenSidepanelMessage
  | GetStateMessage
  | ClearHistoryMessage
  | UpdateSettingsMessage
  | SettingsUpdatedMessage
  | PingMessage;

export interface RuntimeStateResponse {
  latestReport: QaReport | null;
  history: QaReport[];
  settings: ExtensionSettings;
}

export interface PingResponse {
  alive: true;
  hostname: string;
}

export interface OkResponse {
  ok: boolean;
}

// ---------------------------------------------------------------------------
// DSP Web Worker messages (Content Script <-> Blob Worker)
// ---------------------------------------------------------------------------

export interface DspWorkerRequest {
  taskId: number;
  sessionId: number;
  samples: Float32Array;
  sampleRate: number;
  thresholds?: Partial<QaThresholds>;
}

export interface DspWorkerSuccessResponse {
  taskId: number;
  sessionId: number;
  metrics: AudioMetrics;
}

export interface DspWorkerErrorResponse {
  taskId: number;
  sessionId: number;
  error: string;
}

export type DspWorkerResponse = DspWorkerSuccessResponse | DspWorkerErrorResponse;
