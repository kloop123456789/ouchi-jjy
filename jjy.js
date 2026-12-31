// JJY 通常時のタイムコード https://jjy.nict.go.jp/jjy/trans/index.html
(() => {
  'use strict';

  const JST_OFFSET_MS = 9 * 60 * 60 * 1000;
  const DAY_MS = 24 * 60 * 60 * 1000;

  // 正分の時刻を符号化する。受信機の時刻合わせ用に、15分・45分にも
  // 呼出符号の代わりに通常の年月日情報を送り、うるう秒・停波の予告は行わない。
  function frame(epochMs) {
    const jst = new Date(epochMs + JST_OFFSET_MS);
    if (!Number.isFinite(epochMs) || Number.isNaN(jst.getTime())) {
      throw new RangeError('時刻を Unix ミリ秒で指定してください。');
    }
    const minute = jst.getUTCMinutes();
    const hour = jst.getUTCHours();
    const year = jst.getUTCFullYear();
    const day = Math.floor((jst.getTime() - Date.UTC(year, 0, 1)) / DAY_MS) + 1;
    const bits = Array(60).fill(0);
    for (const second of [0, 9, 19, 29, 39, 49, 59]) bits[second] = 'M';

    // BCD の各桁を上位ビットから配置する。戻り値はその桁の偶数パリティ。
    function digit(start, width, value) {
      let parity = 0;
      for (let i = 0; i < width; i++) {
        const bit = (value >> (width - 1 - i)) & 1;
        bits[start + i] = bit;
        parity ^= bit;
      }
      return parity;
    }

    bits[37] = digit(1, 3, Math.floor(minute / 10)) ^ digit(5, 4, minute % 10);
    bits[36] = digit(12, 2, Math.floor(hour / 10)) ^ digit(15, 4, hour % 10);
    digit(22, 2, Math.floor(day / 100));
    digit(25, 4, Math.floor(day / 10) % 10);
    digit(30, 4, day % 10);
    digit(41, 4, Math.floor(year / 10) % 10);
    digit(45, 4, year % 10);
    digit(50, 3, jst.getUTCDay());
    return bits;
  }

  function duration(symbol) {
    if (symbol === 'M') return 0.2;
    if (symbol === 1) return 0.5;
    if (symbol === 0) return 0.8;
    throw new RangeError('JJY の信号は M・1・0 のいずれかです。');
  }

  const api = Object.freeze({ frame, duration });
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  else globalThis.JJY = api;
})();
