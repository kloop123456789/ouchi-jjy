'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { makeRenderer } = require('../native-audio.js');
const { frame, duration } = require('../jjy.js');

// Read back 48 kHz / 16-bit PCM without playing it.
function render(start, seconds, options) {
  const next = makeRenderer(options);
  const blocks = seconds * 50;
  return Buffer.concat(Array.from({ length: blocks }, (_, i) =>
    next(start + i * 20, i, blocks, options.volume)));
}

function rms(data, ms, length) {
  let energy = 0;
  for (let i = 0; i < length * 48; i++) {
    const sample = data.readInt16LE(2 * (ms * 48 + i)) / 32768;
    energy += sample * sample;
  }
  return Math.sqrt(energy / (length * 48));
}

function cycles(data, ms, length) {
  let edges = 0;
  for (let i = 48 * ms; i < (ms + length) * 48; i++) {
    if (data.readInt16LE(2 * i - 2) <= 0 && data.readInt16LE(2 * i) > 0) edges++;
  }
  return edges;
}

for (const station of [40, 60]) {
  test(station + ' kHz 用の音声から年越しを含む全60秒の符号を読み取れる', () => {
    const base = Date.parse('2026-12-31T23:59:54+09:00');
    // 20 ms のバッファの途中に正秒を配置する。
    const pcm = render(base - 127, 61, { station, volume: 50, mode: 'signal' });
    for (let s = 0; s < 60; ++s) {
      const start = 127 + s * 1000;
      const when = base + s * 1000;
      const symbol = frame(when)[(when / 1000) % 60];
      const hi = rms(pcm, start + 10, 150);
      const lo = rms(pcm, start + 850, 120);
      assert(Math.abs(hi - 0.5 / Math.sqrt(2)) < 0.001);
      assert(Math.abs(lo / hi - 0.1) < 0.001);
      assert(Math.abs(cycles(pcm, start + 10, 150) - station * 50) <= 1);
      const mid = (hi + lo) / 2;
      assert(rms(pcm, start - 1, 1) < mid);
      assert(rms(pcm, start, 1) > mid);
      let width = 0;
      for (let ms = start; ms < start + 1000; ms++) {
        if (rms(pcm, ms, 1) > mid) width++;
      }
      assert.equal(width, 1000 * duration(symbol));
    }
  });
}

test('テスト音は880 Hzで、音量設定の40%に抑えてフェードする', () => {
  const pcm = render(0, 1, { mode: 'test', volume: 25 });
  assert.equal(pcm.length, 96000);
  assert(Math.abs(cycles(pcm, 50, 900) - 792) <= 1);
  assert(Math.abs(rms(pcm, 50, 900) - 0.1 / Math.sqrt(2)) < 0.001);
  assert.equal(pcm.readInt16LE(0), 0);
  assert.equal(pcm.readInt16LE(pcm.length - 2), 0);
});
