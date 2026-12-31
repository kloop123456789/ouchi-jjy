'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeWav } = require('../media-audio.js');
const { frame, duration } = require('../jjy.js');

// Blob を直接読み取り、音声デバイスを使わずに検査する。
async function readWav(options, start, seconds) {
  const blob = makeWav(options, start);
  assert.equal(blob.type, 'audio/wav');
  const wav = Buffer.from(await blob.arrayBuffer());
  assert.equal(wav.length, 44 + seconds * 96000);
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF');
  assert.equal(wav.readUInt32LE(4), wav.length - 8);
  assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
  assert.equal(wav.readUInt16LE(20), 1); // PCM
  assert.equal(wav.readUInt16LE(22), 1); // mono
  assert.equal(wav.readUInt32LE(24), 48000);
  assert.equal(wav.readUInt16LE(34), 16);
  assert.equal(wav.toString('ascii', 36, 40), 'data');
  assert.equal(wav.readUInt32LE(40), wav.length - 44);
  const pcm = wav.subarray(44);
  assert.equal(pcm.readInt16LE(0), 0);
  assert.equal(pcm.readInt16LE(pcm.length - 2), 0);
  return pcm;
}

function measure(pcm, ms, length = 1) {
  let energy = 0, cycles = 0;
  for (let i = ms * 96; i < (ms + length) * 96; i += 2) {
    const sample = pcm.readInt16LE(i);
    energy += (sample / 32768) ** 2;
    if (sample > 0 && pcm.readInt16LE(i - 2) <= 0) cycles++;
  }
  return { rms: Math.sqrt(energy / (length * 48)), cycles };
}

test('確認用WAVは1秒間の880 Hzで、設定音量の40%で鳴る', async () => {
  for (const volume of [15, 50]) {
    const pcm = await readWav({ mode: 'test', volume }, 873, 1);
    const { rms, cycles } = measure(pcm, 50, 900);
    assert(Math.abs(cycles - 792) <= 1);
    assert(Math.abs(rms - 0.4 * volume / 100 / Math.SQRT2) < 0.001);
  }
});

for (const station of [40, 60]) {
  test(station + ' kHz 用の2分間のWAVは秒の途中から始まり、年越し後も各秒の符号が一致する', async () => {
    const start = Date.parse('2026-12-31T23:59:54.873+09:00');
    const pcm = await readWav({ mode: 'signal', station, volume: 35, minutes: 2 }, start, 120);
    // 最初の正秒は再生開始から127 ms後。各パルスの両端と中央の強度を調べる。
    for (let ms = 127; ms + 1000 <= 120000; ms += 1000) {
      const time = start + ms;
      const width = duration(frame(time)[time / 1000 % 60]) * 1000;
      const { rms, cycles } = measure(pcm, ms + 10, 150);
      assert(Math.abs(cycles - station * 50) <= 1);
      assert(Math.abs(rms - 0.35 / Math.SQRT2) < 0.001);
      assert(Math.abs(measure(pcm, ms + 850, 100).rms / rms - 0.1) < 0.001);
      assert(measure(pcm, ms - 1).rms < rms * 0.55);
      assert(measure(pcm, ms).rms > rms * 0.55);
      assert(measure(pcm, ms + width - 1).rms > rms * 0.55);
      assert(measure(pcm, ms + width).rms < rms * 0.55);
    }
  });
}
