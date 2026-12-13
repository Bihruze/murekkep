// Notlar — ext/Notes.swift: Markdown dışa aktarma (kaydetme penceresi) ve panoya kopyalama.
// Ayrıca hiçbir modülün üstlenmediği yerel komutlar (yer tutucu olarak; gerçek bir reg() gelirse o kullanılır):
//   - ext/Repair.swift:   reextract
//   - ext/FreeDict.swift: freeLookup, freeTranslate, dictSources, openDictSettings, openTranslateSettings
// Sözleşme: WINDOWS.md
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { promisify } = require('util');
const { dialog, clipboard, app, net } = require('electron');

const inflateRaw = promisify(zlib.inflateRaw);

module.exports = (reg, ctx) => {
  // ---------- notesExport / notesCopy (ext/Notes.swift) ----------

  let lastDir = null;   // NSSavePanel gibi: oturum içinde son kullanılan klasörü hatırla

  function writeError(e) {
    switch (e && e.code) {
      case 'ENOENT': return 'Klasör bulunamadı.';
      case 'EACCES': case 'EPERM': return 'Bu konuma yazma izni yok.';
      case 'EROFS': return 'Bu konum salt okunur.';
      case 'ENOSPC': return 'Diskte yer kalmadı.';
      case 'EISDIR': return 'Bu ad bir klasöre ait.';
      case 'ENAMETOOLONG': return 'Dosya adı ya da yol çok uzun.';
      case 'EBUSY': return 'Dosya başka bir uygulamada açık.';
      default: return (e && e.message) || 'Dosya kaydedilemedi.';
    }
  }

  // JS: App.api('notesExport', {name, text, path?}) → {ok, path} | {ok:false, cancelled|error}
  // `path` verilirse pencere açılmadan doğrudan oraya yazar (başsız test için; Swift ile aynı).
  reg('notesExport', async args => {
    const text = typeof args.text === 'string' ? args.text : '';
    const write = file => {
      try {
        ctx.writeAtomic(file, Buffer.from(text, 'utf8'));   // Swift: text.write(atomically:true, encoding:.utf8) — BOM yok
        return { ok: true, path: file };
      } catch (e) {
        return { ok: false, error: writeError(e) };
      }
    };
    // Yalnızca test düzeneğinde: aksi halde arayüz (ya da arayüze sızan bir betik) pencere açmadan istediği yere
    // (ör. Windows Başlangıç klasörüne) dosya yazabilirdi.
    if (ctx.testing && typeof args.path === 'string' && args.path) {
      let p = args.path;
      if (p === '~' || p.startsWith('~/') || p.startsWith('~\\')) p = path.join(os.homedir(), p.slice(1));
      return write(path.resolve(p));
    }

    let name = (typeof args.name === 'string' ? args.name : '').trim();
    for (const bad of ['/', ':', '\n', '\r', '\0']) name = name.split(bad).join(' ');
    // Windows dosya adında kullanılamayan karakterler (Mac'te serbest)
    if (process.platform === 'win32') name = name.replace(/[\\*?"<>|\x00-\x1f]/g, ' ').replace(/[. ]+$/, '');
    if (!name) name = 'notlar.md';
    if (!name.toLowerCase().endsWith('.md')) name += '.md';
    // Çok uzun kitap adı: dosya adı 255 karakteri (Windows'ta tam yol MAX_PATH'i) aşmasın; ad kısaltılır, uzantı kalır.
    const chars = Array.from(name);
    if (chars.length > 120) name = chars.slice(0, 117).join('').replace(/[. ]+$/, '') + '.md';

    // Linux'ta XDG "Belgeler" klasörü hiç oluşturulmamış olabilir: o zaman ev klasörü.
    let docs = os.homedir();
    try { const d = app.getPath('documents'); if (fs.existsSync(d)) docs = d; } catch {}
    const dir = lastDir && fs.existsSync(lastDir) ? lastDir : docs;
    const opts = {
      title: 'Notları dışa aktar',
      buttonLabel: 'Kaydet',
      defaultPath: path.join(dir, name),
      filters: [{ name: 'Markdown', extensions: ['md'] }],
      properties: ['createDirectory', 'showOverwriteConfirmation'],   // Windows'ta ikisi de zaten varsayılan
    };
    const r = ctx.win ? await dialog.showSaveDialog(ctx.win, opts) : await dialog.showSaveDialog(opts);
    if (r.canceled || !r.filePath) return { ok: false, cancelled: true };
    lastDir = path.dirname(r.filePath);
    return write(r.filePath);
  });

  // JS: App.api('notesCopy', {text}) → {ok}
  reg('notesCopy', async args => {
    const text = typeof args.text === 'string' ? args.text : '';
    try {
      clipboard.clear();
      clipboard.writeText(text);
      return { ok: true };
    } catch {
      return { ok: false };
    }
  });

  // ---------- reextract (ext/Repair.swift) ----------

  /** EPUB (zip) dosyasını `dest` altına açar; var olan dosyaların üzerine yazar (ditto -x -k gibi). */
  async function unzipTo(file, dest) {
    const buf = await fs.promises.readFile(file);
    // Merkez dizin sonu kaydı (EOCD): sondan geriye doğru ara (yorum en çok 65535 bayt)
    let eocd = -1;
    for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65535); i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) { eocd = i; break; }
    }
    if (eocd < 0) throw new Error('zip değil');
    const count = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    if (count === 0xffff || p === 0xffffffff) throw new Error('zip64 desteklenmiyor');
    const root = path.resolve(dest);
    for (let n = 0; n < count; n++) {
      if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) throw new Error('bozuk merkez dizin');
      const flags = buf.readUInt16LE(p + 8);
      const method = buf.readUInt16LE(p + 10);
      const csize = buf.readUInt32LE(p + 20);
      const usize = buf.readUInt32LE(p + 24);
      const nlen = buf.readUInt16LE(p + 28), xlen = buf.readUInt16LE(p + 30), clen = buf.readUInt16LE(p + 32);
      const local = buf.readUInt32LE(p + 42);
      const raw = buf.subarray(p + 46, p + 46 + nlen);
      const name = (flags & 0x800) ? raw.toString('utf8') : decodeCp437(raw);
      p += 46 + nlen + xlen + clen;

      if (flags & 1) throw new Error('şifreli');
      const rel = name.replace(/\\/g, '/');
      if (!rel || rel.startsWith('__MACOSX/')) continue;
      const out = path.resolve(root, rel);
      if (out !== root && !out.startsWith(root + path.sep)) continue;   // ../ ile dışarı çıkma
      if (rel.endsWith('/')) { await fs.promises.mkdir(out, { recursive: true }); continue; }

      if (buf.readUInt32LE(local) !== 0x04034b50) throw new Error('bozuk yerel başlık');
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + csize);
      let body;
      if (method === 0) body = data;
      else if (method === 8) body = await inflateRaw(data);
      else throw new Error('desteklenmeyen sıkıştırma');
      if (body.length !== usize) throw new Error('boyut uyuşmuyor');
      await fs.promises.mkdir(path.dirname(out), { recursive: true });
      await fs.promises.writeFile(out, body);
    }
  }
  const CP437 = 'ÇüéâäàåçêëèïîìÄÅÉæÆôöòûùÿÖÜ¢£¥₧ƒáíóúñÑªº¿⌐¬½¼¡«»░▒▓│┤╡╢╖╕╣║╗╝╜╛┐└┴┬├─┼╞╟╚╔╩╦╠═╬╧╨╤╥╙╘╒╓╫╪┘┌█▄▌▐▀αßΓπΣσµτΦΘΩδ∞φε∩≡±≥≤⌠⌡÷≈°∙·√ⁿ²■ ';
  function decodeCp437(b) {
    let s = '';
    for (const c of b) s += c < 128 ? String.fromCharCode(c) : CP437[c - 128];
    return s;
  }

  // JS: App.api('reextract', {id}) → true | false. Eksik açılmış EPUB'ı özgün dosyasından yeniden çıkarır.
  reg.fallback('reextract', async args => {
    const id = args.id;
    if (!ctx.isValidId(id)) return false;
    const i = ctx.store.index(id);
    if (i < 0) return false;
    const src = ctx.store.books[i].path;
    if (typeof src !== 'string' || !fs.existsSync(src)) return false;
    try {
      await unzipTo(src, path.join(ctx.booksDir, id, 'content'));
      return true;
    } catch (e) {
      return false;
    }
  });

  // ---------- Ücretsiz sözlük/çeviri (ext/FreeDict.swift) ----------

  const UA = 'Murekkep/1.0 (ebook reader)';
  const cache = new Map();
  const glen = s => Array.from(s).length;

  function baseLang(lang) {
    const b = String(lang || '').toLowerCase().split(/[-_]/)[0] || '';
    return b || 'en';
  }

  class NetError extends Error {}
  async function get(url) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const res = await net.fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ac.signal, cache: 'no-store',
      });
      const body = await res.text();
      return { code: res.status, body };
    } catch (e) {
      const m = String((e && e.message) || e);
      let msg = 'Bağlantı kurulamadı.';
      if (ac.signal.aborted || /TIMED_OUT/.test(m)) msg = 'Sözlük servisi 8 saniyede yanıt vermedi.';
      else if (/INTERNET_DISCONNECTED|NETWORK_CHANGED|CONNECTION_RESET|NETWORK_IO_SUSPENDED/.test(m)) msg = 'İnternet bağlantısı yok.';
      throw new NetError(msg);
    } finally {
      clearTimeout(timer);
    }
  }
  const parseJSON = s => { try { const o = JSON.parse(s); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };

  function clean(html) {
    let s = String(html).replace(/<[^>]*>/g, '');
    const ents = [['&lt;', '<'], ['&gt;', '>'], ['&quot;', '"'], ['&#39;', "'"], ['&#039;', "'"], ['&nbsp;', ' '], ['&#160;', ' '], ['&amp;', '&']];
    for (const [k, v] of ents) s = s.split(k).join(v);
    s = s.replace(/&#(\d+);/g, '');
    return s.replace(/\s+/g, ' ').replace(/^[ \t]+|[ \t]+$/g, '');
  }

  const POS = {
    noun: 'ad', 'proper noun': 'özel ad', verb: 'fiil', adjective: 'sıfat', adverb: 'zarf',
    pronoun: 'zamir', preposition: 'edat', postposition: 'edat', conjunction: 'bağlaç',
    interjection: 'ünlem', article: 'tanımlık', determiner: 'belirleyici', numeral: 'sayı',
    particle: 'edat', phrase: 'deyim', idiom: 'deyim', prefix: 'önek', suffix: 'sonek',
    contraction: 'kısaltma', abbreviation: 'kısaltma', participle: 'ortaç',
  };
  const trPos = p => POS[String(p).toLowerCase()] || String(p).toLowerCase();

  /** İstenen dilin bölümü: kelime türü + en fazla 4 kısa tanım (toplamda). */
  function pickDefs(json, lang) {
    const sections = json[lang];
    if (!Array.isArray(sections)) return [];
    const out = [];
    for (const s of sections) {
      if (!s || typeof s !== 'object') continue;
      const pos = trPos(typeof s.partOfSpeech === 'string' ? s.partOfSpeech : '');
      for (const d of Array.isArray(s.definitions) ? s.definitions : []) {
        let t = clean(d && typeof d.definition === 'string' ? d.definition : '');
        if (!t) continue;
        if (glen(t) > 220) t = Array.from(t).slice(0, 220).join('').replace(/\s+\S*$/, '') + '…';
        out.push({ pos, text: t });
        if (out.length === 4) return out;
      }
    }
    return out;
  }

  // Swift: CharacterSet.urlPathAllowed − "/?#", boşluk → "_"
  const encTerm = term => encodeURIComponent(term.replace(/ /g, '_'))
    .replace(/%(24|26|2B|2C|3A|3B|3D|40)/g, (m, h) => String.fromCharCode(parseInt(h, 16)));
  const lowerIn = (s, lang) => { try { return s.toLocaleLowerCase(lang); } catch { return s.toLowerCase(); } };
  const upperIn = (s, lang) => { try { return s.toLocaleUpperCase(lang); } catch { return s.toUpperCase(); } };

  async function lookup(word, lang) {
    const lower = lowerIn(word, lang);
    const chars = Array.from(lower);
    const cap = upperIn(chars.slice(0, 1).join(''), lang) + chars.slice(1).join('');
    const cands = [];
    for (const c of [word, lower, cap]) if (!cands.includes(c)) cands.push(c);
    let fallback = null;   // yalnızca özel ad bulunduysa diğer yazılışları da dene
    for (let i = 0; i < cands.length; i++) {
      const term = cands[i];
      const enc = encTerm(term);
      let r;
      try { r = await get(`https://en.wiktionary.org/api/rest_v1/page/definition/${enc}`); }
      catch (e) { return { error: e.message }; }
      if (r.code === 429) return { error: 'Vikisözlük şu an çok fazla istek alıyor; biraz sonra yeniden dene.' };
      const json = r.code === 200 ? parseJSON(r.body) : null;
      if (!json) continue;
      const defs = pickDefs(json, lang);
      if (!defs.length) continue;
      const res = { source: 'Vikisözlük', word: term, lang, defs, url: `https://en.wiktionary.org/wiki/${enc}` };
      if (defs.every(d => d.pos === 'özel ad') && i + 1 < cands.length) {
        if (!fallback) fallback = res;
        continue;
      }
      return res;
    }
    return fallback || { error: 'Vikisözlükte bulunamadı.', notFound: true, source: 'Vikisözlük' };
  }

  async function translate(text, from, to) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(text)}&langpair=${encodeURIComponent(`${from}|${to}`)}`;
    let r;
    try { r = await get(url); } catch (e) { return { error: e.message }; }
    const json = parseJSON(r.body) || {};
    const rd = json.responseData && typeof json.responseData === 'object' ? json.responseData : null;
    const out = (rd && typeof rd.translatedText === 'string' ? rd.translatedText : '').trim();
    const st = parseInt(String(json.responseStatus ?? ''), 10);
    const status = Number.isFinite(st) ? st : r.code;
    const details = typeof json.responseDetails === 'string' ? json.responseDetails : '';
    if (r.code === 429 || status === 429 || json.quotaFinished === true || out.toUpperCase().includes('MYMEMORY WARNING'))
      return { error: "MyMemory'nin bugünkü ücretsiz çeviri sınırı doldu; yarın yeniden açılır. Bu arada Mac sözlüğü ve Vikisözlük çalışır." };
    if (status !== 200 || !out)
      return { error: details.toUpperCase().includes('INVALID') ? `Bu dil çifti desteklenmiyor (${from}→${to}).` : 'Çeviri alınamadı.' };
    return { text: clean(out), source: 'MyMemory', match: typeof (rd && rd.match) === 'number' ? rd.match : 0 };
  }

  // {word, lang} → {source:'Vikisözlük', word, lang, defs:[{pos, text}], url} | {error[, notFound]}
  reg.fallback('freeLookup', async args => {
    const word = (typeof args.word === 'string' ? args.word : '').trim();
    const lang = baseLang(typeof args.lang === 'string' ? args.lang : 'en');
    if (!word || glen(word) > 80) return { error: 'Kelime boş ya da çok uzun.' };
    const key = `L|${lang}|${word}`;
    if (cache.has(key)) return cache.get(key);
    const r = await lookup(word, lang);
    if (r.error === undefined || r.notFound === true) cache.set(key, r);
    return r;
  });

  // {text, from, to} → {text, source:'MyMemory', match} | {error}
  reg.fallback('freeTranslate', async args => {
    const text = (typeof args.text === 'string' ? args.text : '').trim();
    const from = baseLang(typeof args.from === 'string' ? args.from : 'en');
    const to = baseLang(typeof args.to === 'string' ? args.to : 'tr');
    if (!text) return { error: 'Metin boş.' };
    if (glen(text) > 500) return { error: 'Ücretsiz çeviri en fazla 500 karakter alır.' };
    if (from === to) return { text, source: 'MyMemory', same: true };
    const key = `T|${from}|${to}|${text}`;
    if (cache.has(key)) return cache.get(key);
    const r = await translate(text, from, to);
    if (r.error === undefined) cache.set(key, r);
    return r;
  });

  // Mac sözlükleri ve Apple çeviri dil paketleri Windows'ta yok: boş liste, Apple çevirisi kullanılamaz.
  reg.fallback('dictSources', async () => ({ dicts: [], apple: { available: false, target: 'tr', langs: [] } }));
  reg.fallback('openDictSettings', async () => ({ ok: false }));
  reg.fallback('openTranslateSettings', async () => ({ ok: false }));
};
