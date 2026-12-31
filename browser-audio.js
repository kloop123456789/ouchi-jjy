// index.html を直接開いた場合も使える Web Audio 再生。
(() => {
  'use strict';

  // iOS の消音モードで Web Audio が消音されるのを防ぐ。設定は再生中だけ変更する。
  function usePlaybackSession() {
    try {
      const session = navigator.audioSession;
      if (!session || session.type === 'playback') return;
      const previous = session.type;
      session.type = 'playback';
      return () => {
        try {
          if (session.type === 'playback') session.type = previous;
        } catch { /* ブラウザがすでにセッションを終了している場合 */ }
      };
    } catch { /* 非対応の環境では通常の Web Audio を使用 */ }
  }

  // ブラウザの発振器は 20 kHz 付近で減衰する場合がある。正弦波を直接作り、
  // どちらの局でも周期数が整数になる 3 秒単位で位相を連続させる。
  function carrier(ctx, hz) {
    const buffer = ctx.createBuffer(1, 3 * ctx.sampleRate, ctx.sampleRate);
    const samples = buffer.getChannelData(0);
    const step = 2 * Math.PI * hz / ctx.sampleRate;
    for (let i = 0; i < samples.length; i++) samples[i] = Math.sin(step * i);
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.loop = true;
    return source;
  }

  // バックグラウンドのタイマー制限を避けるため、全秒の変調と停止を先に予約する。
  function scheduleCode(gain, begin, startedAt, endsAt) {
    function edge(at, from, to) {
      if (at + 0.001 <= begin) {
        gain.value = to; // 秒の途中から開始する場合の初期値
        return;
      }
      gain.setValueAtTime(from, Math.max(begin, at - 0.001));
      gain.linearRampToValueAtTime(to, at + 0.001);
    }

    let frame;
    for (let ms = Math.floor(startedAt / 1000) * 1000; ms < endsAt; ms += 1000) {
      const second = (ms / 1000) % 60;
      if (!frame || second === 0) frame = JJY.frame(ms);
      const t = begin + (ms - startedAt) / 1000;
      edge(t, 0.1, 1);
      edge(t + JJY.duration(frame[second]), 1, 0.1);
    }
  }

  globalThis.BrowserAudio = class BrowserAudio {
    constructor(onState) {
      this.onState = onState;
    }

    async start({ mode, station, volume, minutes }) {
      this.stop();
      const Context = globalThis.AudioContext || globalThis.webkitAudioContext;
      if (!Context) throw new Error('このブラウザは Web Audio に対応していません。');

      // タップの処理中にセッションの設定、AudioContext の作成と resume を行う。
      const restoreSession = usePlaybackSession();
      let ctx;
      try {
        ctx = new Context({ latencyHint: 'interactive' });
      } catch {
        restoreSession?.();
        throw new Error('音声出力を開けません。OS の出力先を確認してください。');
      }
      this.ctx = ctx;
      this.restoreSession = restoreSession;
      this.volume = volume;

      let timeout;
      let message = '音声再生を開始できません。サイトの音声再生を許可して、もう一度お試しください。';
      try {
        // クリック中に再生を許可する。再生禁止で応答がない場合も再試行できるようにする。
        await Promise.race([
          ctx.resume(),
          new Promise((_, reject) => { timeout = setTimeout(reject, 4000); }),
        ]);
        if (this.ctx !== ctx) return;
        if (ctx.state !== 'running') throw new Error(ctx.state);

        const test = mode === 'test';
        const hz = test ? 880 : station * 1000 / 3;
        if (hz >= ctx.sampleRate / 2) {
          message = '出力先のサンプルレートが低すぎます。44.1 kHz 以上に設定してください。';
          throw new Error(String(ctx.sampleRate));
        }
        message = '信号を再生できません。ブラウザの出力先を確認してください。';
        const source = carrier(ctx, hz);
        const envelope = ctx.createGain();
        const fade = ctx.createGain();
        const level = ctx.createGain();
        source.connect(envelope).connect(fade).connect(level).connect(ctx.destination);
        this.level = level.gain;
        this.level.value = this.volume / 100;

        const seconds = test ? 1 : minutes * 60;
        const latency = (ctx.baseLatency || 0) + (ctx.outputLatency || 0);
        const clockOrigin = Date.now() - ctx.currentTime * 1000;
        const begin = ctx.currentTime + 0.05;
        const startedAt = Math.round(clockOrigin + (begin + latency) * 1000);
        const endsAt = startedAt + seconds * 1000;
        if (test) envelope.gain.value = 0.4;
        else scheduleCode(envelope.gain, begin, startedAt, endsAt);
        fade.gain.setValueAtTime(0, begin);
        fade.gain.linearRampToValueAtTime(1, begin + 0.01);
        fade.gain.setValueAtTime(1, begin + seconds - 0.01);
        fade.gain.linearRampToValueAtTime(0, begin + seconds);

        ctx.onstatechange = () => {
          if (ctx.state !== 'running') this.stop('音声出力が中断されました。もう一度開始してください。');
        };
        source.onended = () => this.stop();
        this.source = source;
        source.start(begin);
        source.stop(begin + seconds);
        // Safari では running のまま音声の時計が止まり、onended が来ないことがある。
        // 古い時刻の送信を防ぎ、テスト音で停止した場合も再試行できるようにする。
        this.clockCheck = setInterval(() => {
          if (this.ctx !== ctx) return;
          const now = Date.now();
          if (Math.abs(now - clockOrigin - ctx.currentTime * 1000) > 1000 || now > endsAt + 1000) {
            this.stop('音声が止まったか、端末の時刻が変わりました。画面を開いたまま、もう一度お試しください。');
          }
        }, 1000);
        this.onState({ mode, startedAt, endsAt, rate: ctx.sampleRate });
      } catch (cause) {
        if (this.ctx !== ctx) return;
        this.stop();
        throw new Error(message, { cause });
      } finally {
        clearTimeout(timeout);
      }
    }

    setVolume(volume) {
      this.volume = volume;
      if (this.level) this.level.setTargetAtTime(volume / 100, this.ctx.currentTime, 0.01);
    }

    stop(error = '') {
      const ctx = this.ctx;
      if (!ctx) return;
      clearInterval(this.clockCheck);
      ctx.onstatechange = null;
      if (this.source) this.source.onended = null;
      if (this.level && ctx.state === 'running') {
        this.level.setTargetAtTime(0, ctx.currentTime, 0.002);
        setTimeout(() => ctx.close().catch(() => {}), 20);
      } else if (ctx.state !== 'closed') {
        ctx.close().catch(() => {});
      }
      this.ctx = this.level = this.source = null;
      this.restoreSession?.();
      this.restoreSession = null;
      this.onState({ mode: 'idle', startedAt: 0, endsAt: 0, rate: ctx.sampleRate, error });
    }
  };
})();
