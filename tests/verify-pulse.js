'use strict';

// Run explicitly with node tests/verify-pulse.js on a PulseAudio/PipeWire host.
const assert = require('node:assert/strict');
const { execFileSync, spawn } = require('node:child_process');
const { once } = require('node:events');
const { setTimeout: wait } = require('node:timers/promises');
const { NativeAudio } = require('../native-audio.js');

const sink = 'jjy_virtual_test_' + process.pid;
const pactl = (...args) => execFileSync('pactl', args, { encoding: 'utf8' }).trim();
const controller = new AbortController();
const { signal } = controller;
const sleep = ms => wait(ms, undefined, { signal });

async function capture(station) {
  const player = new NativeAudio(() => {});
  const chunks = [];
  const monitor = spawn('parec', ['--device=' + sink + '.monitor', '--raw',
    '--rate=48000', '--channels=1', '--format=s16le', '--latency-msec=140'],
    { stdio: ['ignore', 'pipe', 'inherit'] });
  monitor.stdout.on('data', data => chunks.push(data));
  monitor.once('error', error => controller.abort(error));
  const closed = new Promise(resolve => monitor.once('close', resolve));
  try {
    await sleep(300);
    assert(chunks.length, 'No samples from virtual monitor');
    // Scope PULSE_SINK exclusively to the synchronous pacat spawn.
    const previous = process.env.PULSE_SINK;
    try {
      process.env.PULSE_SINK = sink;
      player.start({ mode: station ? 'signal' : 'test', station, minutes: 3.5 / 60, volume: 25 });
    } finally {
      if (previous === undefined) delete process.env.PULSE_SINK;
      else process.env.PULSE_SINK = previous;
    }
    await sleep(station ? 4400 : 1900);
    assert.equal(player.state.error, '');
    assert.equal(player.state.mode, 'idle');
    return Buffer.concat(chunks);
  } finally {
    const stopped = player.child && once(player.child, 'close');
    player.stop();
    monitor.kill();
    await Promise.all([closed, stopped]);
  }
}

function verify(pcm, expected) {
  // 48 samples per ms. Detect edges relative to the measured high level.
  const levels = [];
  for (let pos = 0; pos + 96 <= pcm.length; pos += 96) {
    let sum = 0;
    for (let i = pos; i < pos + 96; i += 2) sum += pcm.readInt16LE(i) ** 2;
    levels.push(Math.sqrt(sum / 48));
  }
  const peak = Math.max(...levels);
  assert(peak > 10, 'Silent monitor');
  const pulses = [];
  let start;
  for (let ms = 0; ms < levels.length; ms++) {
    if (levels[ms] > peak * 0.55) {
      start ??= ms;
    } else if (start !== undefined) {
      pulses.push({ start, width: ms - start });
      start = undefined;
    }
  }

  // Ignore the first and last JJY bursts, which can straddle playback boundaries.
  const widths = pulses.map(p => p.width);
  if (expected === 880) {
    assert(widths.length === 1 && Math.abs(widths[0] - 990) <= 5, 'Test tone: ' + widths);
  } else {
    assert(pulses.length >= 3, 'Missing JJY pulses: ' + widths);
    for (let i = 1; i < pulses.length - 1; i++) {
      const period = pulses[i + 1].start - pulses[i].start;
      assert(Math.abs(period - 1000) <= 5, 'JJY period (ms): ' + period + ' widths: ' + widths);
      assert([200, 500, 800].some(w => Math.abs(w - widths[i]) <= 5), 'JJY widths: ' + widths);
    }
  }
  // All three frequencies yield an integer cycle count in 150 ms.
  const offset = ((expected === 880 ? pulses[0] : pulses[1]).start + 20) * 96;
  let count = 0;
  for (let i = offset; i < offset + 150 * 96; i += 2) {
    if (pcm.readInt16LE(i - 2) <= 0 && pcm.readInt16LE(i) > 0) count++;
  }
  const measured = count / 0.15;
  assert(Math.abs(measured - expected) <= 7, 'Frequency (Hz): ' + measured);
  const full = expected === 880 ? widths : widths.slice(1, -1);
  console.log(`${measured.toFixed(1)} Hz, full pulse widths (ms): ${full.join(', ')}`);
}

async function main() {
  process.once('SIGINT', () => controller.abort());
  process.once('SIGTERM', () => controller.abort());
  const current = pactl('get-default-sink');
  const id = pactl('load-module', 'module-null-sink', 'sink_name=' + sink, 'rate=48000',
    'channels=2', 'sink_properties=device.description=JJY_virtual_test priority.session=1');
  try {
    await sleep(250);
    assert.equal(pactl('get-default-sink'), current);
    assert(pactl('list', 'short', 'sinks').includes('\t' + sink + '\t'));
    verify(await capture(null), 880);
    verify(await capture(40), 40000 / 3);
    verify(await capture(60), 20000);
  } finally {
    pactl('unload-module', id);
  }
}

main().catch(error => {
  console.error(error);
  process.exitCode = 1;
});
