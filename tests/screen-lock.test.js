'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const { createScreenLock } = require('../screen-lock.js');

class Lock extends EventTarget {
  released = false;
  async release() {
    this.released = true;
    this.dispatchEvent(new Event('release'));
  }
}

function setup(request) {
  const doc = new EventTarget();
  doc.visibilityState = 'visible';
  const status = [];
  const play = createScreenLock(doc, request ? { wakeLock: { request } } : {}, s => status.push(s));
  async function show(visible) {
    doc.visibilityState = visible ? 'visible' : 'hidden';
    doc.dispatchEvent(new Event('visibilitychange'));
  }
  return { play, show, status };
}

test('再生中だけ画面を保持し、表示復帰時に再取得、停止後は取得しない', async () => {
  const locks = [];
  const { play, show, status } = setup(async type => {
    assert.equal(type, 'screen');
    const lock = new Lock();
    locks.push(lock);
    return lock;
  });
  await play(true);
  await play(true);
  assert.equal(locks.length, 1);
  await show(false);
  assert(locks[0].released);
  await show(true);
  assert.equal(status.at(-1), 'held');
  await play(false);
  assert(locks[1].released);
  await show(false);
  await show(true);
  assert.equal(locks.length, 2);
  assert.equal(status.at(-1), 'off');
});

test('取得待ちの間に停止・再生した場合、古いロックだけを解放する', async () => {
  const requests = [];
  const { play, status } = setup(() => new Promise(resolve => requests.push(resolve)));
  const stale = play(true);
  await play(false);
  const fresh = play(true);
  const a = new Lock(), b = new Lock();
  requests[1](b);
  await fresh;
  requests[0](a);
  await stale;
  assert(a.released && !b.released);
  assert.equal(status.at(-1), 'held');
  await b.release(); // 省電力などで OS から解除された場合
  assert.equal(status.at(-1), 'unavailable');
  await play(false);
  assert.equal(status.at(-1), 'off');
});

test('非対応や取得拒否を表示し、例外を再生処理に伝播させない', async () => {
  const unsupported = setup();
  await unsupported.play(true);
  assert.equal(unsupported.status.at(-1), 'unsupported');
  const denied = setup(async () => { throw new Error('NotAllowedError'); });
  await denied.play(true);
  assert.equal(denied.status.at(-1), 'unavailable');
  await denied.play(false);
  assert.equal(denied.status.at(-1), 'off');
});
