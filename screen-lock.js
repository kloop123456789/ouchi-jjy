// 画面が見えていて、かつ再生中のときだけ自動ロックを抑止する。
(() => {
  'use strict';

  function createScreenLock(doc, nav, report) {
    let playing = false;
    let current = null;

    async function release(lock) {
      try { await lock.release(); } catch { /* OS 側で解除済みの場合 */ }
    }

    async function sync() {
      if (!playing || doc.visibilityState !== 'visible') {
        const old = current;
        current = null;
        if (old?.lock) release(old.lock);
        report('off');
        return;
      }
      if (current) return;

      // 取得中に停止・再開したとき、古いリクエストで新しいロックを上書きしない。
      const request = {};
      current = request;
      try {
        if (!nav.wakeLock?.request) {
          report('unsupported');
          return;
        }
        const lock = await nav.wakeLock.request('screen');
        if (current !== request) return release(lock);
        request.lock = lock;
        lock.addEventListener('release', () => {
          if (current === request) report('unavailable');
        }, { once: true });
        report(lock.released ? 'unavailable' : 'held');
      } catch {
        // 低電力モードなどで拒否されても音の再生は継続する。
        if (current === request) report('unavailable');
      }
    }

    doc.addEventListener('visibilitychange', sync);
    return active => {
      playing = active;
      return sync();
    };
  }

  if (typeof module === 'object' && module.exports) module.exports = { createScreenLock };
  else globalThis.createScreenLock = createScreenLock;
})();
