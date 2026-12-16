import { mkdirSync, writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const outDir = resolve(import.meta.dirname, '..', 'fixtures', 'audio');
mkdirSync(outDir, { recursive: true });

function encodeWav16(samples, sampleRate = 16000) {
  const numChannels = 1;
  const bitsPerSample = 16;
  const dataSize = samples.length * 2;
  const buf = Buffer.alloc(44 + dataSize);

  buf.write('RIFF', 0);
  buf.writeUInt32LE(36 + dataSize, 4);
  buf.write('WAVE', 8);
  buf.write('fmt ', 12);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20); // PCM
  buf.writeUInt16LE(numChannels, 22);
  buf.writeUInt32LE(sampleRate, 24);
  buf.writeUInt32LE(sampleRate * numChannels * (bitsPerSample / 8), 28);
  buf.writeUInt16LE(numChannels * (bitsPerSample / 8), 32);
  buf.writeUInt16LE(bitsPerSample, 34);
  buf.write('data', 36);
  buf.writeUInt32LE(dataSize, 40);

  for (let i = 0; i < samples.length; i++) {
    const clamped = Math.max(-1, Math.min(1, samples[i]));
    const int16 = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
    buf.writeInt16LE(int16, 44 + i * 2);
  }
  return buf;
}

const sr = 16000;

// 1. normal.wav: 3.5s clean speech-like harmonic envelope, ~0.25s lead/trail silence, peak around -6 dBFS (~0.5)
{
  const len = Math.round(sr * 3.5);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    if (t >= 0.25 && t <= 3.25) {
      // Syllabic modulation (~4 Hz) + speech-like formants (180Hz, 520Hz, 1200Hz)
      const syll = 0.55 + 0.45 * Math.sin(2 * Math.PI * 3.8 * t);
      const env = Math.min(1, (t - 0.25) / 0.05) * Math.min(1, (3.25 - t) / 0.05);
      const wave =
        0.55 * Math.sin(2 * Math.PI * 185 * t) +
        0.3 * Math.sin(2 * Math.PI * 540 * t) +
        0.15 * Math.sin(2 * Math.PI * 1180 * t);
      pcm[i] = 0.45 * syll * env * wave;
    } else {
      pcm[i] = 0;
    }
  }
  writeFileSync(resolve(outDir, 'normal.wav'), encodeWav16(pcm, sr));
}

// 2. silent.wav: 4.0s with 82% silence (only 0.7s speech burst in the middle)
{
  const len = Math.round(sr * 4.0);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    if (t >= 1.6 && t <= 2.3) {
      pcm[i] = 0.35 * Math.sin(2 * Math.PI * 220 * t);
    } else {
      pcm[i] = 0;
    }
  }
  writeFileSync(resolve(outDir, 'silent.wav'), encodeWav16(pcm, sr));
}

// 3. clipped.wav: 3.0s heavily overdriven / clipped audio (many samples pinned at ±1.0)
{
  const len = Math.round(sr * 3.0);
  const pcm = new Float32Array(len);
  for (let i = 0; i < len; i++) {
    const t = i / sr;
    if (t >= 0.2 && t <= 2.8) {
      const raw = 2.6 * Math.sin(2 * Math.PI * 240 * t) + 1.1 * Math.sin(2 * Math.PI * 610 * t);
      pcm[i] = Math.max(-1, Math.min(1, raw));
    } else {
      pcm[i] = 0;
    }
  }
  writeFileSync(resolve(outDir, 'clipped.wav'), encodeWav16(pcm, sr));
}

console.log('Generated deterministic WAV fixtures in fixtures/audio/ (normal.wav, silent.wav, clipped.wav)');
