// node webapp-handlers/test-keepawake.js — navigator.wakeLock ve document taklit edilerek web işleyicisi denenir.
'use strict';
const assert = require('assert');
const fs = require('fs'), path = require('path'), vm = require('vm');
const src = fs.readFileSync(path.join(__dirname, 'keepawake.js'), 'utf8');

function load(withWakeLock) {
  const docListeners = {};
  const document = { hidden: false, addEventListener: (t, f) => (docListeners[t] = docListeners[t] || []).push(f) };
  const log = { requests: 0, releases: 0, active: 0 };
  let failNext = false;
  const live = new Set();
  const wakeLock = {
    async request(type) {
      assert.strictEqual(type, 'screen');
      if (failNext) { failNext = false; throw Object.assign(new Error('denied'), { name: 'NotAllowedError' }); }
      if (document.hidden) throw Object.assign(new Error('hidden'), { name: 'NotAllowedError' });
      log.requests++;
      const ls = [];
      const s = { released: false, type, addEventListener: (t, f) => t === 'release' && ls.push(f),
        async release() { if (s.released) return; s.released = true; live.delete(s); log.releases++; ls.forEach(f => f()); } };
      live.add(s);
      return s;
    },
  };
  const handlers = {};
  const sandbox = { document, navigator: withWakeLock ? { wakeLock } : {},
    MurekkepWeb: { module(name, fn) { assert.strictEqual(name, 'keepawake'); fn((cmd, h) => (handlers[cmd] = h), {}); } } };
  vm.runInNewContext(src, sandbox);
  const setHidden = v => { document.hidden = v; (docListeners.visibilitychange || []).forEach(f => f()); };
  const browserDrops = () => [...live].forEach(s => s.release());   // tarayıcı gizlenince kendisi bırakır
  return { call: a => handlers.keepAwake(a), log, live, setHidden, browserDrops, fail: () => (failNext = true) };
}
const same = (a, b) => assert.deepStrictEqual(JSON.parse(JSON.stringify(a)), b);
const tick = () => new Promise(r => setTimeout(r, 5));

(async () => {
  // destek yok
  let t = load(false);
  same(await t.call({ on: true }), { supported: false, held: false });

  t = load(true);
  same(await t.call({ on: true }), { supported: true, held: true });
  assert.strictEqual(t.log.requests, 1);
  // idempotent
  await t.call({ on: true });
  assert.strictEqual(t.log.requests, 1);
  assert.strictEqual(t.live.size, 1);
  // gizlenince tarayıcı bırakır, görünür olunca yeniden istenir
  t.setHidden(true); t.browserDrops(); await tick();
  assert.strictEqual(t.live.size, 0);
  t.setHidden(false); await tick();
  assert.strictEqual(t.live.size, 1); assert.strictEqual(t.log.requests, 2);
  // kapat
  same(await t.call({ on: false }), { supported: true, held: false });
  assert.strictEqual(t.live.size, 0);
  await t.call({ on: false });
  // kapalıyken görünür olmak istemez
  t.setHidden(true); t.setHidden(false); await tick();
  assert.strictEqual(t.live.size, 0);
  // gizliyken açma: istek yapılmaz, görünür olunca alınır
  t.setHidden(true);
  same(await t.call({ on: true }), { supported: true, held: false });
  t.setHidden(false); await tick();
  assert.strictEqual(t.live.size, 1);
  await t.call({ on: false });
  // reddedilen istek sessiz
  t.fail();
  same(await t.call({ on: true }), { supported: true, held: false });
  same(await t.call({ on: true }), { supported: true, held: true });
  // hızlı aç/kapa: sonuçta kilit kalmaz
  await t.call({ on: false });
  await Promise.all([t.call({ on: true }), t.call({ on: false }), t.call({ on: true }), t.call({ on: false })]);
  assert.strictEqual(t.live.size, 0);
  console.log('keepawake web handler: OK');
})().catch(e => { console.error(e); process.exit(1); });
