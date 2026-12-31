'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { frame, duration } = require('../jjy.js');

test('NICT 通常時の例 2004年4月1日（木）通算92日 17時25分 JST', () => {
  // https://jjy.nict.go.jp/jjy/trans/timecode1.html
  const expected = [
    'M01000101M', '000100111M', '000001001M',
    '001000010M', '000000100M', '100000000M',
  ].join('');
  const time = Date.parse('2004-04-01T08:25:00Z');
  assert.equal(frame(time).join(''), expected);
  assert.equal(frame(time + 59_999).join(''), expected);
});

test('日本時間の年越しで通算日・年・曜日が切り替わる', () => {
  const newYear = Date.parse('2024-12-31T15:00:00Z');
  const last = frame(newYear - 1);
  const next = frame(newYear);
  assert.equal(last.slice(20, 34).join(''), '001100110M0110'); // 366日目
  assert.equal(last.slice(41, 53).join(''), '00100100M010');   // 24年・火曜
  assert.equal(next.slice(20, 34).join(''), '000000000M0001'); // 1日目
  assert.equal(next.slice(41, 53).join(''), '00100101M011');   // 25年・水曜
  assert.equal(next.slice(0, 20).join(''), 'M00000000M000000000M');
});

test('全1440分で時分・偶数パリティ・マーカーと予備ビットが正しい', () => {
  const midnight = Date.parse('2026-01-04T00:00:00+09:00'); // 日曜日
  for (let minute = 0; minute < 1440; minute++) {
    const bits = frame(midnight + 60_000 * minute);
    assert.equal(bits.length, 60);
    assert.deepEqual(bits.flatMap((b, i) => b === 'M' ? [i] : []), [0, 9, 19, 29, 39, 49, 59]);
    const value = (start, end) => parseInt(bits.slice(start, end).join(''), 2);
    assert.equal(10 * value(1, 4) + value(5, 9), minute % 60);
    assert.equal(10 * value(12, 14) + value(15, 19), Math.floor(minute / 60));
    const ones = (start, end) => bits.slice(start, end).filter(b => b === 1).length;
    assert.equal(bits[36], ones(12, 19) % 2);
    assert.equal(bits[37], ones(1, 9) % 2);
    // 15分・45分にも年を送る。
    assert.equal(bits.slice(38).join(''), '0M000100110M000000000M');
    for (const i of [4, 10, 11, 14, 20, 21, 24, 34, 35]) assert.equal(bits[i], 0);
  }
});

test('パルスの長さは秒単位', () => {
  assert.deepEqual(['M', 1, 0].map(duration), [0.2, 0.5, 0.8]);
  assert.throws(() => duration(undefined), RangeError);
  assert.throws(() => frame(NaN), RangeError);
});
