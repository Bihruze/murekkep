// PDF motoru — handlers/pdf.js ve içe aktarma modülünün ortak yardımcısı (WINDOWS.md: "_" ile başlayan
// dosyalar komut modülü olarak yüklenmez).
//
// Yaklaşım: pdf.js (pdfjs-dist, saf JS) görünmez bir BrowserWindow'da çalışır; çizim Chromium'un kendi
// <canvas>'ında yapılır. Yerel (native) modül yok → Windows'ta derleme gerekmez, electron-builder
// node_modules/pdfjs-dist'i asar'a koyar. Pencere kendi bellek-içi oturumunu (partition) kullanır ve
// sayfa/pdf.js/belge dosyaları o oturuma özel ink://pdf/ işleyicisiyle sunulur (ana pencerenin ink://app'i
// etkilenmez). Gri tonlu PNG ana süreçte zlib ile kodlanır (Swift: DeviceGray CGContext → PNG).
//
// Dışa açık işlevler (hepsi async, Electron hazır olduktan sonra çağrılmalı):
//   pdfMeta(dosyaYolu)            → {pages, title, author}   (açılamazsa throw)  — içe aktarma için
//   pdfTitle(dosyaYolu)           → başlık (üst veri ya da ilk sayfanın en büyük yazılı anlamlı satırı; '' olabilir)
//   bookInfo(id) / bookText(id, sayfalar) / bookSearch(id, q) / bookWords(id, n) / bookPage(id, n, h) → pdf.js komutları için
//   forgetBook(id)                → önbellekteki belgeyi bırak
'use strict';
const { app, BrowserWindow, session } = require('electron');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const crypto = require('crypto');
const { booksDir, isValidId } = require('../lib/store');

const PAGE_DIR = path.join(__dirname, '_pdf');
const PDFJS_DIR = path.dirname(require.resolve('pdfjs-dist/package.json'));
const PARTITION = 'murekkep-pdf';   // "persist:" yok → diske bir şey yazılmaz
const CALL_TIMEOUT = 120 * 1000;

const MIME = {
  html: 'text/html; charset=utf-8', js: 'text/javascript; charset=utf-8', mjs: 'text/javascript; charset=utf-8',
  wasm: 'application/wasm', pdf: 'application/pdf', icc: 'application/vnd.iccprofile',
};

const temps = new Map();   // geçici anahtar → dosya yolu (içe aktarılan, henüz kitaplıkta olmayan PDF'ler)

function keyPath(key) {
  if (key.startsWith('b-')) {
    const id = key.slice(2);
    return isValidId(id) ? path.join(booksDir, id, 'book.pdf') : null;
  }
  if (key.startsWith('t-')) return temps.get(key) || null;
  return null;
}

function within(root, file) {
  try {
    const r = fs.realpathSync(root), f = fs.realpathSync(file);
    return f.startsWith(r + path.sep) ? f : null;
  } catch { return null; }
}

function reply(status, body, mime) {
  const b = body || Buffer.alloc(0);
  return new Response(status === 200 ? b : null, {
    status, headers: { 'Content-Type': mime || 'application/octet-stream', 'Content-Length': String(b.length), 'Cache-Control': 'no-store' },
  });
}

async function serve(req) {
  let u, comps;
  try { u = new URL(req.url); comps = decodeURIComponent(u.pathname).split('/').filter(Boolean); } catch { return reply(400); }
  if (u.host !== 'pdf' || comps.some(c => c.includes('\0'))) return reply(404);
  let file = null;
  if (comps[0] === 'doc' && comps.length === 2) file = keyPath(comps[1]);
  else if (comps[0] === 'pdfjs' && comps.length > 1) file = within(PDFJS_DIR, path.join(PDFJS_DIR, ...comps.slice(1)));
  else if (comps.length === 1) file = within(PAGE_DIR, path.join(PAGE_DIR, comps[0]));
  if (!file) return reply(404);
  try {
    const data = await fs.promises.readFile(file);
    return reply(200, data, MIME[path.extname(file).slice(1).toLowerCase()]);
  } catch { return reply(404); }
}

// ---------- Görünmez pdf.js penceresi ----------
let engine = null;      // BrowserWindow
let ready = null;       // Promise<void>
let sess = null;

function setupSession() {
  if (sess) return sess;
  sess = session.fromPartition(PARTITION);
  sess.protocol.handle('ink', serve);
  sess.setPermissionRequestHandler((_wc, _p, cb) => cb(false));
  sess.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !d.url.startsWith('ink://pdf/') && !d.url.startsWith('blob:') && !d.url.startsWith('data:') }));
  // Uygulamanın son (görünür) penceresi kapanınca motoru da kapat; yoksa 'window-all-closed' hiç gelmez.
  const check = () => {
    if (!engine || engine.isDestroyed()) return;
    if (BrowserWindow.getAllWindows().every(w => w === engine || w.isDestroyed())) engine.destroy();
  };
  app.on('browser-window-created', (_e, w) => { if (w !== engine) w.on('closed', () => setImmediate(check)); });
  for (const w of BrowserWindow.getAllWindows()) w.on('closed', () => setImmediate(check));
  app.on('before-quit', () => { if (engine && !engine.isDestroyed()) engine.destroy(); });
  return sess;
}

function start() {
  if (engine && !engine.isDestroyed() && ready) return ready;
  setupSession();
  const w = new BrowserWindow({
    show: false, width: 400, height: 300, skipTaskbar: true, focusable: false,
    webPreferences: {
      session: sess, sandbox: true, contextIsolation: true, nodeIntegration: false,
      backgroundThrottling: false, spellcheck: false, webSecurity: true,
    },
  });
  engine = w;
  const wc = w.webContents;
  wc.on('will-navigate', e => e.preventDefault());
  wc.setWindowOpenHandler(() => ({ action: 'deny' }));
  const reset = () => { if (engine === w) { engine = null; ready = null; } };
  w.on('closed', reset);
  wc.on('render-process-gone', () => { reset(); if (!w.isDestroyed()) w.destroy(); });
  ready = wc.loadURL('ink://pdf/page.html').then(async () => {
    if (!(await wc.executeJavaScript('typeof PDFW === "object"'))) throw new Error('pdf.js yüklenemedi');
  });
  ready.catch(e => { console.error('PDF motoru:', e); reset(); if (!w.isDestroyed()) w.destroy(); });
  return ready;
}

async function call(fn, ...args) {
  await start();
  const w = engine;
  if (!w || w.isDestroyed()) throw new Error('PDF motoru kapalı');
  const js = `PDFW.${fn}(${args.map(a => JSON.stringify(a)).join(',')})`;
  let timer;
  try {
    return await Promise.race([
      w.webContents.executeJavaScript(js, true),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('PDF zaman aşımı')), CALL_TIMEOUT); }),
    ]);
  } finally { clearTimeout(timer); }
}

// Sayfa çizimleri sırayla (Swift: seri pdfQueue).
let renderChain = Promise.resolve();
function serial(fn) {
  const p = renderChain.then(fn, fn);
  renderChain = p.catch(() => {});
  return p;
}

// ---------- Gri tonlu PNG ----------
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1; t[n] = c; }
  return t;
})();
function crc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  let c = -1;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 255] ^ (c >>> 8);
  return (c ^ -1) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
const deflate = (b) => new Promise((res, rej) => zlib.deflate(b, { level: 6 }, (e, r) => (e ? rej(e) : res(r))));

/** 8 bit gri PNG (renk türü 0); satırlar "Up" süzgeciyle. */
async function grayPNG(w, h, gray) {
  const raw = Buffer.alloc((w + 1) * h);
  for (let y = 0; y < h; y++) {
    const o = y * (w + 1), s = y * w;
    raw[o] = 2;
    if (y === 0) { for (let x = 0; x < w; x++) raw[o + 1 + x] = gray[s + x]; }
    else { for (let x = 0; x < w; x++) raw[o + 1 + x] = (gray[s + x] - gray[s - w + x]) & 255; }
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; ihdr[9] = 0; ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', await deflate(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
}

// ---------- Dışa açık işlevler ----------
const bookKey = id => 'b-' + id;
const hasBook = id => isValidId(id) && fs.existsSync(path.join(booksDir, id, 'book.pdf'));

async function bookInfo(id) {
  if (!hasBook(id)) throw new Error('yok');
  return call('info', bookKey(id));
}
async function bookText(id, pages) {
  if (!hasBook(id)) return '';
  return call('text', bookKey(id), pages);
}
async function bookSearch(id, q) {
  if (!hasBook(id)) return [];
  return call('search', bookKey(id), q);
}
async function bookWords(id, n) {
  if (!hasBook(id) || !Number.isInteger(n) || n < 0) return { w: 0, h: 0, items: [] };
  return call('words', bookKey(id), n);
}
async function bookPage(id, n, height) {
  if (!hasBook(id) || !Number.isInteger(n) || n < 0) return null;
  return serial(async () => {
    const r = await call('render', bookKey(id), n, height);
    if (!r || !r.gray) return null;
    const gray = r.gray instanceof Uint8Array ? r.gray : Uint8Array.from(Object.values(r.gray));
    if (gray.length !== r.w * r.h) return null;
    return grayPNG(r.w, r.h, gray);
  });
}
async function forgetBook(id) {
  if (engine && !engine.isDestroyed() && ready) { try { await call('forget', bookKey(id)); } catch {} }
}

/** Herhangi bir PDF dosyası için {pages, title, author}. Açılamazsa hata fırlatır. */
async function pdfMeta(file) {
  const key = 't-' + crypto.randomBytes(8).toString('hex');
  temps.set(key, path.resolve(file));
  try {
    return await call('meta', key);
  } finally {
    try { await call('forget', key); } catch {}
    temps.delete(key);
  }
}
async function pdfTitle(file) { return (await pdfMeta(file)).title; }

module.exports = { pdfMeta, pdfTitle, bookInfo, bookText, bookSearch, bookWords, bookPage, forgetBook, grayPNG };
