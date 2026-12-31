'use strict';

const { spawn } = require('node:child_process');
const { frame, duration } = require('./jjy.js');

const RATE = 48000;
const BLOCK_MS = 20;
const SAMPLES = RATE * BLOCK_MS / 1000;
const PREROLL = 400;
const LOOKAHEAD = 180;

// One continuous oscillator across seconds and minutes. Only its amplitude
// carries data. The 55% points of each 2 ms ramp lie on the JJY edges.
function makeRenderer({ mode, station, volume }) {
  const test = mode === 'test';
  const step = 2 * Math.PI * (test ? 880 : station * 1000 / 3) / RATE;
  let gain = volume / 100;
  let minute, bits, second, width;
  function pulse(at) {
    const s = Math.floor(at / 1000);
    if (second !== s) {
      second = s;
      if (minute !== Math.floor(s / 60)) {
        minute = Math.floor(s / 60);
        bits = frame(s * 1000);
      }
      width = duration(bits[s % 60]) * 1000;
    }
    const t = at - s * 1000;
    // Signed distance (ms) to the nearest edge, positive while high.
    const distance = Math.max(Math.min(t, width - t), t - 1000);
    return 0.55 + 0.45 * Math.max(-1, Math.min(1, distance));
  }

  return function render(epochMs, block, totalBlocks, targetVolume) {
    const pcm = Buffer.alloc(SAMPLES * 2);
    const adjustment = (targetVolume / 100 - gain) / SAMPLES;
    const firstSample = block * SAMPLES;
    for (let i = 0; i < SAMPLES; ++i) {
      const sample = firstSample + i;
      const level = test ? 0.4 : pulse(epochMs + i * 1000 / RATE);
      const fade = Math.min(1, sample / 480, (totalBlocks * SAMPLES - sample - 1) / 480);
      gain += adjustment;
      pcm.writeInt16LE(Math.round(32767 * gain * fade * level * Math.sin(step * sample)), 2 * i);
    }
    return pcm;
  };
}

const idle = (error = '') => ({ mode: 'idle', startedAt: 0, endsAt: 0, rate: RATE, error });

class NativeAudio {
  constructor(onState) {
    this.onState = onState;
    this.state = idle();
  }

  start(options) {
    if (this.child) throw new Error('再生中です。');
    const { mode, volume, minutes } = options;
    this.volume = volume;
    const length = mode === 'test' ? 1000 : Math.round(minutes * 60000);
    const render = makeRenderer(options);
    // Keep English timing messages for the parser and accept the UTF-8 client name.
    const child = spawn('pacat', [
      '--playback', '--raw', '--format=s16le', '--rate=48000', '--channels=1',
      '--latency-msec=140', '--process-time-msec=20', '--verbose',
      '--client-name=おうち時刻局', '--stream-name=JJY',
    ], { env: { ...process.env, LC_ALL: 'C.UTF-8' }, stdio: ['pipe', 'ignore', 'pipe'] });
    this.child = child;

    let start = Date.now() + PREROLL;
    let block = 0;
    let finished = false;
    const fail = () => {
      if (this.child === child) this.stop('音声を出力できません。サウンド設定と pacat の接続を確認してください。');
    };
    child.on('error', fail);
    child.stdin.on('error', fail);
    child.on('close', code => {
      if (this.child !== child) return;
      if (code !== 0 || !finished) return fail();
      this.stop();
    });

    // pacat reports the playback cursor, including the device's buffering.
    // Refine the wall-clock mapping without changing the pitch or queuing
    // seconds of stale audio in the pipe. No cursor => use the initial clock.
    let lastCursor;
    child.stderr.setEncoding('utf8');
    child.stderr.on('data', line => {
      const match = [...line.matchAll(/Time: (\d+\.\d+) sec/g)].at(-1);
      if (!match || this.child !== child) return;
      const cursor = Number(match[1]) * 1000;
      if (lastCursor !== undefined && cursor <= lastCursor) return;
      lastCursor = cursor;
      const delta = Date.now() - cursor + PREROLL - start;
      if (block === 0) start += delta;
      else if (Math.abs(delta) > 3) start += Math.sign(delta) * 0.05;
    });

    child.stdin.write(Buffer.alloc(PREROLL * RATE / 1000 * 2));
    this.state = { mode, station: options.station, minutes, volume, startedAt: start, endsAt: start + length, rate: RATE };
    this.onState(this.state);
    const pump = () => {
      const now = Date.now();
      if (this.child !== child) return;
      if (Math.abs(start + block * BLOCK_MS - now) > 1000) {
        this.stop('PCの時刻が変化したか、音声が中断しました。もう一度開始してください。');
        return;
      }
      // Render in sample order. The timer only keeps a short queue filled.
      if (child.stdin.writableLength > RATE * 2 * 0.5) return fail();
      while (start + block * BLOCK_MS < now + LOOKAHEAD && block < length / BLOCK_MS) {
        if (block === 0 && start !== this.state.startedAt) {
          this.state = { ...this.state, startedAt: start, endsAt: start + length };
          this.onState(this.state);
        }
        child.stdin.write(render(start + block * BLOCK_MS, block, length / BLOCK_MS, this.volume));
        block++;
      }
      if (block === length / BLOCK_MS) {
        finished = true;
        child.stdin.end();
        this.timer = setTimeout(fail, 2000);
      } else {
        this.timer = setTimeout(pump, 10);
      }
    };
    pump();
  }

  setVolume(volume) {
    this.volume = volume;
    this.state.volume = volume;
  }

  stop(error = '') {
    clearTimeout(this.timer);
    this.child?.kill();
    this.child = null;
    this.state = idle(error);
    this.onState(this.state);
  }
}

module.exports = { NativeAudio, makeRenderer };
