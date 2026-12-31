#!/usr/bin/env node
'use strict';

const http = require('node:http');
const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { spawn, execFile } = require('node:child_process');
const run = require('node:util').promisify(execFile);
const { NativeAudio } = require('./native-audio.js');

const assets = new Map();
for (const name of [
  'index.html', 'style.css', 'app.js', 'browser-audio.js', 'media-audio.js', 'screen-lock.js', 'jjy.js', 'radio.svg',
  'station-map.js', 'data/japan.js', 'data/map.css', 'vendor/d3.v7.min.js', 'vendor/topojson-client.min.js'
]) {
  const type = { html: 'text/html', css: 'text/css', js: 'text/javascript', svg: 'image/svg+xml' }[name.split('.').pop()];
  let body = readFileSync(join(__dirname, name), 'utf8');
  if (name === 'index.html') body = body.replace('<html lang="ja">', '<html lang="ja" data-native>');
  assets.set('/' + name, { body, type });
}
assets.set('/', assets.get('/index.html'));

let origin;
let exitTimer;
const clients = new Set();
const player = new NativeAudio(state => {
  for (const client of clients) client.write('data: ' + JSON.stringify(state) + '\n\n');
});

function scheduleExit(ms) {
  clearTimeout(exitTimer);
  exitTimer = setTimeout(shutdown, ms);
}

function shutdown() {
  clearTimeout(exitTimer);
  player.stop();
  for (const client of clients) client.end();
  server.close();
  server.closeAllConnections();
}

function control({ action, mode, volume, minutes, station }) {
  if (action === 'stop') return player.stop();
  if (!Number.isInteger(volume) || volume < 1 || volume > 100) throw new Error();
  if (action === 'volume') return player.setVolume(volume);
  if (action !== 'start' || !clients.size || !['test', 'signal'].includes(mode) ||
      ![40, 60].includes(station) || ![3, 5, 10, 15].includes(minutes)) throw new Error();
  player.start({ mode, station, volume, minutes });
}

// Read the system output without changing the user's volume or mute settings.
async function outputInfo(res) {
  const device = process.env.PULSE_SINK || '@DEFAULT_SINK@';
  const options = { env: { ...process.env, LC_ALL: 'C' }, timeout: 1500 };
  const pactl = (...args) => run('pactl', args, options).then(r => r.stdout).catch(() => '');
  const pid = player.child?.pid;
  const [mute, info, streams] = await Promise.all([
    pactl('get-sink-mute', device), pactl('get-sink-volume', device),
    pid ? pactl('list', 'sink-inputs') : ''
  ]);
  const levels = Array.from(info.matchAll(/(\d+)%/g), m => Number(m[1]));
  const stream = streams.split('Sink Input #').find(s => s.includes('application.process.id = "' + pid + '"'));
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({
    muted: mute.includes('yes'),
    volume: levels.length ? Math.max(...levels) : null,
    appMuted: Boolean(stream && /Mute: yes|Volume: mono: 0\s/.test(stream))
  }));
}

const server = http.createServer(async (req, res) => {
  const reject = status => res.writeHead(status).end();
  if ('http://' + req.headers.host !== origin) return reject(403);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Security-Policy', "default-src 'self'; style-src 'self' 'unsafe-inline'; frame-ancestors 'none'; base-uri 'none'");
  res.setHeader('X-Content-Type-Options', 'nosniff');
  if (req.method === 'GET') {
    if (req.url === '/events') {
      if (req.headers.accept !== 'text/event-stream' || (req.headers.origin && req.headers.origin !== origin)) return reject(403);
      clearTimeout(exitTimer);
      clients.add(res);
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write('data: ' + JSON.stringify(player.state) + '\n\n');
      res.on('close', () => {
        clients.delete(res);
        if (!clients.size && server.listening) {
          player.stop();
          scheduleExit(15000);
        }
      });
      return;
    }
    if (req.url === '/output') return outputInfo(res);
    const asset = assets.get(req.url);
    if (!asset) return reject(404);
    res.writeHead(200, { 'Content-Type': asset.type + '; charset=utf-8' });
    return res.end(asset.body);
  }
  if (req.method !== 'POST' || req.url !== '/control' || req.headers.origin !== origin ||
      req.headers['content-type'] !== 'application/json') return reject(403);
  try {
    let data = '';
    for await (const chunk of req) {
      data += chunk;
      if (data.length > 512) return reject(413);
    }
    control(JSON.parse(data));
    res.writeHead(204).end();
  } catch {
    reject(400);
  }
});

server.listen(Number(process.env.JJY_PORT || 0), '127.0.0.1', () => {
  origin = 'http://127.0.0.1:' + server.address().port;
  console.log('おうち時刻局   ' + origin);
  console.log('ブラウザを閉じるか Ctrl+C を押すと終了します。');
  scheduleExit(120000);
  if (!process.argv.includes('--no-open')) {
    const open = spawn('xdg-open', [origin], { stdio: 'ignore' });
    open.on('error', () => console.log('上のアドレスをブラウザで開いてください。'));
    open.unref();
  }
});
process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);
