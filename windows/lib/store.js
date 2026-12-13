// Kalıcı durum ve ortak yardımcılar — main.swift'teki supportDir / booksDir / Store / isValidId'in karşılığı.
// state.json biçimi Swift'tekiyle AYNIDIR: { "settings": {...}, "books": [...], "kv": {...} }
'use strict';
const fs = require('fs');
const path = require('path');
const { app } = require('electron');

const supportDir = process.env.MUREKKEP_HOME
  ? path.resolve(process.env.MUREKKEP_HOME)
  : path.join(app.getPath('appData'), 'Murekkep');
const booksDir = path.join(supportDir, 'books');
const stateFile = path.join(supportDir, 'state.json');
fs.mkdirSync(booksDir, { recursive: true });

/** Kitap kimliği: boş olmayan onaltılık dizi (Swift: isValidId). */
const isValidId = id => typeof id === 'string' && id.length > 0 && /^[0-9a-fA-F]+$/.test(id);

/** NaN / sonsuz sayıları null yapar (Swift: jsonSafe). JSON.stringify bunu zaten yapar; derin kopya da üretir. */
const jsonSafe = v => (v === undefined ? null : JSON.parse(JSON.stringify(v)));

const sleepSync = ms => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch {} };

/** Atomik yazma: aynı klasörde geçici dosyaya yaz (diske boşalt), sonra üstüne taşı.
 *  Windows'ta virüs tarayıcı / arama dizinleyici hedefi kısa süre açık tutarsa rename EPERM/EBUSY/EACCES verir:
 *  birkaç kez yeniden denenir (graceful-fs gibi). */
function writeAtomic(file, data) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    const fd = fs.openSync(tmp, 'w');
    try { fs.writeFileSync(fd, data); try { fs.fsyncSync(fd); } catch {} } finally { fs.closeSync(fd); }
    for (let i = 0; ; i++) {
      try { fs.renameSync(tmp, file); break; } catch (e) {
        if (i >= 8 || !['EPERM', 'EBUSY', 'EACCES'].includes(e.code) || process.platform !== 'win32') throw e;
        sleepSync(20 * (i + 1));
      }
    }
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

const prevFile = path.join(supportDir, 'state.prev.json');   // son başarılı açılıştaki kopya

/** Dosyayı okuyup nesne olarak ayrıştırır; yoksa undefined, bozuksa (boş, yarım, NUL dolu) null. */
function readState(file) {
  let raw;
  try { raw = fs.readFileSync(file); } catch { return undefined; }
  let o;
  try { o = JSON.parse(raw.toString('utf8').replace(/^\uFEFF/, '')); } catch { o = null; }
  return o && typeof o === 'object' && !Array.isArray(o) ? o : null;
}

class Store {
  constructor() {
    this.settings = {};
    this.books = [];
    this.kv = {};   // eklentilerin serbest anahtar-değer deposu
    let o = readState(stateFile);
    if (o === null) {
      // Bozuk dosyayı ilk kayıtta ezmeden önce kenara al (kitaplık elle kurtarılabilsin),
      // sonra son başarılı açılıştaki kopyadan dön (elektrik kesintisinde Windows'ta boş/NUL dolu dosya kalabilir).
      try { fs.copyFileSync(stateFile, path.join(supportDir, `state.bad-${Math.floor(Date.now() / 1000)}.json`)); } catch {}
      o = readState(prevFile);
      if (o) console.error('state.json bozuk; state.prev.json kopyasından geri yüklendi.');
      else return;
    } else if (o === undefined) {
      o = readState(prevFile);   // state.json yok ama yedek var (ör. yarıda kalmış taşıma)
      if (!o) return;
    } else {
      try { fs.copyFileSync(stateFile, prevFile); } catch {}
    }
    const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
    this.settings = isObj(o.settings) ? o.settings : {};
    this.books = Array.isArray(o.books) ? o.books.filter(isObj) : [];
    this.kv = isObj(o.kv) ? o.kv : {};
  }

  save() {
    const o = { settings: this.settings, books: this.books, kv: this.kv };
    try {
      writeAtomic(stateFile, JSON.stringify(o, null, 2));
    } catch (e) {
      console.error('state.json yazılamadı:', e.message);
    }
  }

  /** Kitabın books dizisindeki sırası ya da -1. */
  index(id) { return this.books.findIndex(b => b.id === id); }

  /** Son açılana göre sıralı kitap listesi (Swift: store.sorted). */
  get sorted() { return [...this.books].sort((a, b) => (Number(b.opened) || 0) - (Number(a.opened) || 0)); }
}

module.exports = { supportDir, booksDir, stateFile, isValidId, jsonSafe, writeAtomic, Store };
