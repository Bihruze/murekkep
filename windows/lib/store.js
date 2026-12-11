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

/** Atomik yazma: aynı klasörde geçici dosyaya yaz, sonra üstüne taşı. */
function writeAtomic(file, data) {
  const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
  try {
    fs.writeFileSync(tmp, data);
    fs.renameSync(tmp, file);
  } catch (e) {
    try { fs.unlinkSync(tmp); } catch {}
    throw e;
  }
}

class Store {
  constructor() {
    this.settings = {};
    this.books = [];
    this.kv = {};   // eklentilerin serbest anahtar-değer deposu
    let raw;
    try { raw = fs.readFileSync(stateFile); } catch { return; }
    let o;
    try { o = JSON.parse(raw.toString('utf8')); } catch { o = null; }
    if (!o || typeof o !== 'object' || Array.isArray(o)) {
      // Bozuk dosyayı ilk kayıtta ezmeden önce kenara al (kitaplık elle kurtarılabilsin).
      try { fs.copyFileSync(stateFile, path.join(supportDir, `state.bad-${Math.floor(Date.now() / 1000)}.json`)); } catch {}
      return;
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
