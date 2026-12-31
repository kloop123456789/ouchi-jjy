// Web Audio で音が出ない端末用。音声ファイルを端末内で生成し、通常のメディアとして再生する。
(() => {
  'use strict';

  const jjy = typeof module === 'object' && module.exports ? require('./jjy.js') : globalThis.JJY;
  const rate = 48000;

  function header(samples) {
    const view = new DataView(new ArrayBuffer(44));
    const tag = (offset, text) => {
      for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i));
    };
    tag(0, 'RIFF');
    view.setUint32(4, samples * 2 + 36, true);
    tag(8, 'WAVEfmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, rate, true);
    view.setUint32(28, rate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    tag(36, 'data');
    view.setUint32(40, samples * 2, true);
    return view;
  }

  function makeWav({ mode, station, minutes, volume }, start) {
    const test = mode === 'test';
    const total = Math.round((test ? 1 : minutes * 60) * rate);
    const step = 2 * Math.PI * (test ? 880 : station * 1000 / 3) / rate;
    const chunks = [header(total)];
    const cache = new Map();
    // 毎秒の符号と搬送波の位相（3秒周期）が同じ部分は同一の Blob を再利用する。
    // 最初と最後の断片のみ開始位置とフェードに合わせて別に作る。
    const first = Math.floor(start / 1000);
    let pos = 0, bits;
    for (let s = 0; pos < total; s++) {
      const second = (first + s) % 60;
      if (!test && (!bits || second === 0)) bits = jjy.frame((first + s) * 1000);
      const offset = s === 0 && !test ? (start % 1000) * (rate / 1000) : 0;
      const count = Math.min(rate - offset, total - pos);
      const width = test ? 0 : Math.round(jjy.duration(bits[second]) * rate);
      const key = (s % 3) + '/' + width;
      const reusable = pos >= 480 && pos + count <= total - 480;
      let chunk = reusable && cache.get(key);
      if (!chunk) {
        const pcm = new DataView(new ArrayBuffer(count * 2));
        for (let i = 0; i < count; i++) {
          const t = offset + i;
          const distance = Math.max(Math.min(t, width - t), t - rate);
          const amplitude = test ? 0.4 : 0.55 + 0.45 * Math.max(-1, Math.min(1, distance / 48));
          const fade = Math.min(1, (pos + i) / 480, (total - pos - i - 1) / 480);
          const wave = Math.sin(step * ((s % 3) * rate + t));
          pcm.setInt16(i * 2, Math.round(32767 * volume / 100 * wave * amplitude * fade), true);
        }
        chunk = new Blob([pcm]);
        if (reusable) cache.set(key, chunk);
      }
      chunks.push(chunk);
      pos += count;
    }
    return new Blob(chunks, { type: 'audio/wav' });
  }

  class MediaAudio {
    constructor(onState) {
      this.onState = onState;
    }

    async start(options) {
      this.stop();
      const test = options.mode === 'test';
      const audio = new Audio();
      const start = Date.now();
      this.url = URL.createObjectURL(makeWav(options, start));
      this.audio = audio;
      let timeout;
      try {
        audio.src = this.url;
        // ユーザーのタップから直接 play を呼ぶ。iOS では音量を WAV 自体に反映する。
        await Promise.race([
          audio.play(),
          new Promise((_, reject) => { timeout = setTimeout(reject, 5000); })
        ]);
        if (this.audio !== audio) return;
        const startedAt = test ? Date.now() - audio.currentTime * 1000 : start;
        const endsAt = startedAt + (test ? 1000 : options.minutes * 60000);
        const elapsed = () => (Date.now() - startedAt) / 1000;
        // ファイルの生成・読み込みに要した時間を飛ばして実時刻に合わせる。
        if (!test && elapsed() - audio.currentTime > 0.05) audio.currentTime = elapsed();
        const interrupted = 'WAVの再生が中断されました。もう一度開始してください。';
        audio.onended = () => this.stop();
        audio.onerror = () => this.stop(interrupted);
        audio.onpause = () => this.stop(audio.ended ? '' : interrupted);
        this.clockCheck = setInterval(() => {
          if (Math.abs(elapsed() - audio.currentTime) > 1 || Date.now() > endsAt + 1000) {
            this.stop(interrupted);
          }
        }, 1000);
        this.onState({ mode: options.mode, startedAt, endsAt, rate });
      } catch {
        if (this.audio !== audio) return;
        this.stop();
        throw new Error('WAVを再生できません。ブラウザの音声設定を確認してください。');
      } finally {
        clearTimeout(timeout);
      }
    }

    stop(error = '') {
      const audio = this.audio;
      if (!audio) return;
      this.audio = null;
      clearInterval(this.clockCheck);
      audio.onended = audio.onerror = audio.onpause = null;
      audio.pause();
      audio.removeAttribute('src');
      audio.load();
      URL.revokeObjectURL(this.url);
      this.onState({ mode: 'idle', error });
    }
  }

  if (typeof module === 'object' && module.exports) module.exports = { makeWav, MediaAudio };
  else globalThis.MediaAudio = MediaAudio;
})();
