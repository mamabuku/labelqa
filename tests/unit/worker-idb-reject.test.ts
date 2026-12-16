import { beforeEach, describe, expect, it } from 'vitest';
import { handleDspWorkerRequest } from '../../src/worker/dsp.worker';
import { isPageHookMessage } from '../../src/core/messages';
import { buildRejectReason } from '../../src/core/reject-template';
import { analyzeAudio } from '../../src/core/audio-metrics';
import { lintTranscript } from '../../src/core/text-lint';
import { clearReports, listReports, saveReport } from '../../src/storage/idb';
import type { QaReport } from '../../src/core/types';

function makeReport(id: string, timestamp: number): QaReport {
  return {
    sessionId: 1,
    taskId: id,
    hostname: 'localhost',
    url: `http://localhost/tasks/${id}`,
    timestamp,
    audio: null,
    text: null,
    transcript: `Transcript ${id}`,
    severity: 'ok',
    issues: [],
    rejectReasonZh: '[质检通过]',
    rejectReasonEn: '[QA Pass]',
  };
}

describe('DSP worker handler, messages guard, reject templates, and local storage', () => {
  beforeEach(async () => {
    await clearReports();
  });

  it('handles valid and invalid DSP worker payloads safely', () => {
    const pcm = new Float32Array(16000);
    for (let i = 0; i < pcm.length; i++) {
      pcm[i] = Math.sin((2 * Math.PI * 440 * i) / 16000) * 0.4;
    }

    const okRes = handleDspWorkerRequest({
      taskId: 7,
      sessionId: 3,
      samples: pcm,
      sampleRate: 16000,
    });
    expect('metrics' in okRes).toBe(true);
    if ('metrics' in okRes) {
      expect(okRes.taskId).toBe(7);
      expect(okRes.sessionId).toBe(3);
      expect(okRes.metrics.durationSec).toBe(1);
    }

    const badRes = handleDspWorkerRequest({
      taskId: 8,
      sessionId: 4,
      samples: null as unknown as Float32Array,
      sampleRate: 16000,
    });
    expect('error' in badRes).toBe(true);
    if ('error' in badRes) {
      expect(badRes.taskId).toBe(8);
      expect(badRes.sessionId).toBe(4);
      expect(badRes.error).toContain('Invalid');
    }
  });

  it('validates PageHook messages with isPageHookMessage', () => {
    expect(
      isPageHookMessage({
        __labelqa: true,
        type: 'MEDIA_EVENT',
        event: 'play',
        src: '/a.wav',
        durationSec: 3,
        timestamp: Date.now(),
      })
    ).toBe(true);
    expect(isPageHookMessage({ __labelqa: false, type: 'MEDIA_EVENT' })).toBe(false);
    expect(isPageHookMessage(null)).toBe(false);
  });

  it('formats bilingual reject reasons with errors prioritized before warnings', () => {
    const clipped = new Float32Array(16000).fill(1.0);
    const audio = analyzeAudio(clipped, 16000);
    const text = lintTranscript({
      text: ' hello | world\n',
      audio,
    });

    const zh = buildRejectReason(audio, text, 'zh');
    const en = buildRejectReason(audio, text, 'en');
    expect(zh).toContain('削波');
    expect(zh).toContain('非法分隔符 |');
    expect(en).toContain('clipping');
    expect(en).toContain("Illegal '|' separator");
  });

  it('saves, lists (newest-first with limit), and clears reports in local storage fallback', async () => {
    await saveReport(makeReport('T-1', 1000));
    await saveReport(makeReport('T-2', 3000));
    await saveReport(makeReport('T-3', 2000));

    const all = await listReports();
    expect(all.map((r) => r.taskId)).toEqual(['T-2', 'T-3', 'T-1']);

    const top2 = await listReports(2);
    expect(top2.map((r) => r.taskId)).toEqual(['T-2', 'T-3']);

    expect(await listReports(0)).toEqual([]);

    await clearReports();
    expect(await listReports()).toEqual([]);
  });
});
