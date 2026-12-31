'use strict';

const $ = id => document.getElementById(id);
const pad = n => String(n).padStart(2, '0');
const station = () => Number(document.querySelector('[name=station]:checked').value);
const minutes = () => Number($('minutes').value);
const volume = () => Number($('volume').value);
const native = document.documentElement.hasAttribute('data-native');
const defaultHint = $('hint').textContent;
let state = { mode: 'idle' };
let connected = !native;
let pending = false;
let outputWarning = '';

const setScreenLock = createScreenLock(document, navigator, status => {
  const wake = $('wake');
  wake.hidden = status === 'off';
  wake.classList.toggle('held', status === 'held');
  wake.textContent = {
    off: '',
    held: '画面の自動ロックを防止中',
    unavailable: '自動ロックを防げません。画面が暗くなる前に余白をタップしてください。',
    unsupported: 'このブラウザでは自動ロックを防げません。画面を開いたままにしてください。'
  }[status];
});

// Draw the recessed seven-segment clock without external fonts.
const masks = [0x3f, 0x06, 0x5b, 0x4f, 0x66, 0x6d, 0x7d, 0x07, 0x7f, 0x6f];
function svg(tag, attrs) {
  const el = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const key in attrs) el.setAttribute(key, attrs[key]);
  $('digits').append(el);
  return el;
}
const groups = [0,67,161,228,322,389].map(x => [
  '3,1 54,1 45,10 12,10', '56,3 56,47 52,49 46,43 46,13',
  '52,51 56,53 56,97 46,87 46,57', '3,99 12,90 45,90 54,99',
  '1,53 5,51 11,57 11,87 1,97', '1,3 11,13 11,43 5,49 1,47',
  '7,50 12,45 45,45 50,50 45,55 12,55'
].map(points => svg('polygon', { points, transform: 'translate(' + x + ' 0)' })));
for (const cx of [142,303]) {
  for (const cy of [32,68]) svg('circle', { cx, cy, r: 5.5 });
}

const canvas = $('wave');
const ctx = canvas.getContext('2d');
const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
const scopeSeconds = 10;
const cursor = 0.65;
const historySize = Math.ceil(scopeSeconds * cursor) + 1;
let lastSecond, lastPaint, pulses;

// The scope previews ten seconds of timecode, even before playback.
// The point marks the current instant, not a measurement from the receiver.
function clock(second) {
  const date = new Date((second + 9 * 3600) * 1000);
  const time = [date.getUTCHours(), date.getUTCMinutes(), date.getUTCSeconds()].map(pad);
  const digits = time.join('');
  groups.forEach((group, i) => group.forEach((el, j) => {
    el.classList.toggle('lit', Boolean(masks[digits[i]] & (1 << j)));
  }));
  $('digital').dateTime = time.join(':');
  $('digital').setAttribute('aria-label', '日本時間 ' + time.join(':'));
  $('today').textContent = [date.getUTCFullYear(), pad(date.getUTCMonth() + 1), pad(date.getUTCDate())].join('.') +
    ' (' + '日月火水木金土'[date.getUTCDay()] + ')';
  let frame;
  pulses = [];
  const end = second + Math.ceil(scopeSeconds * (1 - cursor)) + 1;
  for (let s = second - historySize; s <= end; s++) {
    if (!frame || s % 60 === 0) frame = JJY.frame(s * 1000);
    const bit = frame[s % 60];
    const width = JJY.duration(bit);
    if (s === second) {
      const symbol = document.createElement('b');
      symbol.textContent = bit;
      $('code').replaceChildren(symbol, Math.round(width * 1000) + ' ms');
    }
    pulses.push({ offset: s - second, width });
  }
}

function scope(phase) {
  const w = canvas.clientWidth, h = canvas.clientHeight;
  const scale = window.devicePixelRatio || 1;
  if (canvas.width !== Math.round(w * scale) || canvas.height !== Math.round(h * scale)) {
    canvas.width = Math.round(w * scale);
    canvas.height = Math.round(h * scale);
    ctx.setTransform(scale, 0, 0, scale, 0, 0);
  }
  ctx.clearRect(0, 0, w, h);
  const high = Math.round(h * 0.2), low = Math.round(h * 0.8);
  const now = w * cursor;
  const pixelsPerSecond = w / scopeSeconds;
  ctx.beginPath();
  ctx.moveTo(-w, low);
  for (const { offset, width } of pulses) {
    const left = now + (offset - phase) * pixelsPerSecond;
    const right = left + width * pixelsPerSecond;
    ctx.lineTo(left, low);
    ctx.lineTo(left, high);
    ctx.lineTo(right, high);
    ctx.lineTo(right, low);
  }
  ctx.fillStyle = 'rgba(71,215,180,0.08)';
  ctx.fill();
  ctx.strokeStyle = '#62e4c2';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 2;
  ctx.shadowColor = '#57dfba65';
  ctx.shadowBlur = 4 * scale;
  ctx.stroke();
  ctx.shadowBlur = 0;
  ctx.fillStyle = '#62e4c24a';
  ctx.fillRect(now, 0, 1, h);
  ctx.beginPath();
  ctx.arc(now, phase < pulses[historySize].width ? high : low, 3.7, 0, Math.PI * 2);
  ctx.fillStyle = '#c0ffed';
  ctx.fill();
}

function tick(ts) {
  const now = Date.now();
  const second = Math.floor(now / 1000);
  const changed = second !== lastSecond;
  if (changed) {
    clock(second);
    lastSecond = second;
  }
  if (changed || ts - lastPaint > (reducedMotion.matches ? 1000 : 1000 / 30)) {
    scope(reducedMotion.matches ? 0.1 : now % 1000 / 1000);
    const total = minutes() * 60;
    const sending = state.mode === 'signal';
    const left = sending ? Math.max(0, Math.min(total, (state.endsAt - now) / 1000)) : total;
    const secs = Math.ceil(left);
    const text = pad(Math.floor(secs / 60)) + ':' + pad(secs % 60);
    if ($('remaining').textContent !== text) $('remaining').textContent = text;
    $('progress').style.transform = 'scaleX(' + (1 - left / total) + ')';
    lastPaint = ts;
  }
  requestAnimationFrame(tick);
}

function showError(message) {
  $('alert').textContent = message || outputWarning;
  $('alert').hidden = !$('alert').textContent;
}

function refresh() {
  const testing = state.mode === 'test', sending = state.mode === 'signal';
  const disabled = !connected || pending;
  $('minutes').disabled = $('stations').disabled = disabled || sending || testing;
  globalThis.updateStationMap?.(station(), $('stations').disabled);
  $('check').disabled = disabled || sending;
  $('play').disabled = disabled || testing;
  $('wav').disabled = disabled || sending || testing;
  $('volume').disabled = $('wav').checked && (pending || sending || testing);
  if (sending || testing) document.body.dataset.playing = state.mode;
  else delete document.body.dataset.playing;
  $('status').textContent = !connected ? '接続待ち' : sending ? '送信中' : testing ? 'テスト中' : pending ? '準備中' : '待機中';
  $('hz').textContent = testing ? '880' : station() === 40 ? '13,333' : '20,000';
  $('play').querySelector('span').textContent = sending ? '送信停止' : '送信開始';
  $('play').querySelector('use').setAttribute('href', sending ? '#i-stop' : '#i-play');
  $('check').querySelector('span').textContent = testing ? '停止' : 'テスト音';
  $('check').querySelector('use').setAttribute('href', testing ? '#i-stop' : '#i-audio');
  lastPaint = -Infinity;
}

function onState(next) {
  const previous = state;
  state = next;
  setScreenLock(state.mode === 'signal' || state.mode === 'test');
  if (next.station) {
    document.querySelector('[name=station][value="' + next.station + '"]').checked = true;
    $('minutes').value = next.minutes;
    if (previous.mode === 'idle') {
      $('volume').value = next.volume;
      renderVolume();
      setTimeout(outputInfo, 500);
    }
  }
  if (state.mode === 'signal') {
    $('hint').textContent = '時計を強制受信モードにし、この画面を開いたまま数分お待ちください。';
  } else if (state.mode === 'test') {
    $('hint').textContent = 'スピーカーから確認用の音を1秒間流しています。';
  } else if (!state.error && previous.mode === 'test') {
    $('hint').textContent = 'テスト音が聞こえたら送信を開始できます。時計用の高い音は聞こえないことがあります。';
  } else if (!state.error && previous.mode === 'signal') {
    $('hint').textContent = '送信を終了しました。時刻が合ったかどうかは時計の受信表示で確認してください。';
  } else {
    $('hint').textContent = defaultHint;
  }
  showError(state.error);
  refresh();
}

async function post(body) {
  const res = await fetch('/control', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body)
  });
  if (!res.ok) throw new Error('音声操作に失敗しました。画面を再読み込みしてください。');
}

async function outputInfo() {
  if (!native) return;
  try {
    const info = await (await fetch('/output')).json();
    outputWarning = info.muted || info.volume === 0 ? 'PCの出力がミュートか音量ゼロです。サウンド設定をご確認ください。'
      : info.appMuted ? '「おうち時刻局」がミュートか音量ゼロです。サウンド設定の再生タブをご確認ください。' : '';
    $('diagnostic').textContent = info.volume === null ? '' : 'PCの出力音量は' + info.volume + '%です。' + outputWarning;
    if (!state.error && connected) showError();
  } catch { /* The playback connection reports disconnection separately. */ }
}

const browser = native ? null : new BrowserAudio(onState);
const media = native ? null : new MediaAudio(onState);
const player = () => $('wav').checked ? media : browser;
let events;
if (native) {
  events = new EventSource('/events');
  events.onmessage = event => {
    connected = true;
    onState(JSON.parse(event.data));
  };
  events.onerror = () => {
    connected = false;
    onState({ mode: 'idle', error: '音声サービスとの接続が切れました。復帰しない場合は start.sh を開き直してください。' });
  };
  outputInfo();
  window.addEventListener('focus', outputInfo);
}
window.addEventListener('pagehide', () => {
  setScreenLock(false);
  events?.close();
  player()?.stop();
});
window.addEventListener('pageshow', e => {
  if (e.persisted && native) location.reload();
});

async function toggle(mode) {
  pending = true;
  showError();
  refresh();
  try {
    if (state.mode !== 'idle') {
      if (native) await post({ action: 'stop' });
      else player().stop();
    } else {
      const opts = { mode, station: station(), minutes: minutes(), volume: volume() };
      // 音声と画面ロックの両方をタップ直後に開始する。
      const starting = native ? post({ action: 'start', ...opts }) : player().start(opts);
      setScreenLock(true);
      await starting;
    }
  } catch (err) {
    setScreenLock(state.mode !== 'idle');
    showError(native ? '音声サービスに接続できません。start.sh を開き直してください。' : err.message);
  } finally {
    pending = false;
    refresh();
  }
}

function renderVolume() {
  $('volume').style.setProperty('--level', (volume() - 1) / 99 * 100 + '%');
  $('level').firstChild.nodeValue = volume();
  $('volume').setAttribute('aria-valuetext', volume() + '%');
}
let volumeTimer;
$('volume').oninput = () => {
  renderVolume();
  if (native && state.mode !== 'idle') {
    clearTimeout(volumeTimer);
    volumeTimer = setTimeout(() => post({ action: 'volume', volume: volume() })
      .catch(() => showError('音量を変更できませんでした。')), 40);
  }
  browser?.setVolume(volume());
};
$('check').onclick = () => toggle('test');
$('play').onclick = () => toggle('signal');
$('wav').onchange = () => {
  $('wav-note').textContent = $('wav').checked ? '音量は再生前に調整してください' : '音が出ないときにお試しください';
  $('hint').textContent = $('wav').checked ? '「テスト音」をもう一度押して、音が出るかお試しください。' : defaultHint;
  showError();
};
$('stations').onchange = refresh;
$('minutes').onchange = refresh;
$('howto').onclick = () => {
  $('route').textContent = native ? 'Linuxの標準出力先に直接再生します（PipeWire / PulseAudio）。'
    : $('wav').checked ? 'ブラウザのメディアプレーヤーでWAVを再生します。'
    : 'ブラウザのWeb Audioで再生します。';
  outputInfo();
  $('help').showModal();
};
$('close').onclick = () => $('help').close();
$('help').onclick = event => {
  if (event.target === $('help')) $('help').close();
};
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && !$('help').open && state.mode !== 'idle' && !pending) toggle(state.mode);
});

renderVolume();
refresh();
requestAnimationFrame(tick);
