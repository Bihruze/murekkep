// Sözlük ve çeviri — ext/Dict.swift (dictLookup, dictTranslate, dictCopy) ve ext/FreeDict.swift
// (freeLookup, freeTranslate, dictSources, openDictSettings, openTranslateSettings) karşılıkları.
// JS tarafı: web/features/dict.js, translate.js, freedict.js, vocab.js
//
// Windows'ta macOS sözlükleri (DictionaryServices) ve Apple çevirisi yok. Yerine uygulamayla gelen,
// internetsiz açık sözlükler kullanılır (resources/dict/, lisanslar: resources/dict/KAYNAKLAR.txt):
//   - FreeDict İngilizce–Türkçe (GPL-2.0+) ve onun Türkçe → İngilizce ters dizini
//   - Türkçe Sözlük (Vikisözlük) — Türkçe Vikisözlük tanımları (CC BY-SA)
//   - Vikisözlük İngilizce–Türkçe / Türkçe–İngilizce — WikDict çeviri tabloları (CC BY-SA)
// Veri ilk sorguda belleğe alınır. Üretim betiği: windows/tools/build-dict.py
'use strict';
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');
const { clipboard, net } = require('electron');

module.exports = (reg, ctx) => {
  const dataDir = ctx.app.isPackaged
    ? path.join(process.resourcesPath, 'dict')
    : path.join(__dirname, '..', 'resources', 'dict');
  const FD_FILE = path.join(dataDir, 'freedict-eng-tur.json.gz');
  const WK_FILE = path.join(dataDir, 'vikisozluk.json.gz');
  const MAX_DEF = 1800;

  const chars = s => [...s].length;
  const lowerIn = (s, code) => { try { return s.toLocaleLowerCase(code); } catch { return s.toLowerCase(); } };
  const upperIn = (s, code) => { try { return s.toLocaleUpperCase(code); } catch { return s.toUpperCase(); } };
  const trLower = s => lowerIn(s, 'tr');
  const enLower = s => s.toLowerCase();
  const str = v => (typeof v === 'string' ? v : '');

  // ---------- Yerleşik sözlükler ----------

  async function readGz(file) {
    const buf = await fs.promises.readFile(file);
    const raw = await new Promise((res, rej) => zlib.gunzip(buf, (e, b) => (e ? rej(e) : res(b))));
    return JSON.parse(raw.toString('utf8'));
  }

  let dataP = null;
  /** {fd: {en, tr}, wk: {trdef, forms, tren, entr}} — dosya yoksa boş nesneler. */
  function data() {
    if (!dataP) {
      const load = f => readGz(f).catch(e => { console.error(`UYARI: sözlük verisi okunamadı (${path.basename(f)}):`, e.message || e); return {}; });
      dataP = Promise.all([load(FD_FILE), load(WK_FILE)]).then(([fd, wk]) => ({ fd, wk }));
    }
    return dataP;
  }

  // Her sözlük: ad, dil (sorgu dili), anahtar biçimi, tanım bulucu.
  function dictionaries(d) {
    const fdEn = d.fd.en || {}, fdTr = d.fd.tr || {};
    const { trdef = {}, tren = {}, entr = {} } = d.wk;
    const has = (o, k) => Object.prototype.hasOwnProperty.call(o, k);
    const get = (o, k) => (has(o, k) ? o[k] : null);
    return [
      { name: 'FreeDict İngilizce–Türkçe', lang: 'en', define(term) {
        const k = enLower(term);
        let t = get(fdEn, k);
        // "ran" → "(bak.) run." : gönderilen maddeyi de ekle
        const m = t && /^\(bak\.\)\s*([^.;,()]+?)\.?$/.exec(t);
        if (m) { const to = get(fdEn, enLower(m[1].trim())); if (to) t = `(bak.) ${m[1].trim()} — ${to}`; }
        // Kaynaktaki bozuk parantez: "(çoğ.) shelves) raf" → "(çoğ. shelves) raf" (461 madde)
        return t && t.replace(/\(çoğ\.\)\s*([^()]*?)\)/g, '(çoğ. $1)');
      } },
      { name: 'Vikisözlük İngilizce–Türkçe', lang: 'en', define: term => get(entr, enLower(term)) },
      { name: 'Türkçe Sözlük (Vikisözlük)', lang: 'tr', define: term => get(trdef, trLower(term)) },
      { name: 'Vikisözlük Türkçe–İngilizce', lang: 'tr', define: term => get(tren, trLower(term)) },
      { name: 'FreeDict İngilizce–Türkçe', lang: 'tr', rev: true, define: term => get(fdTr, trLower(term)) },   // ters dizin: zayıf
    ];
  }

  function tidy(s) {
    const t = String(s).split(/\s+/).filter(Boolean).join(' ');
    if (!t) return null;
    return chars(t) > MAX_DEF ? [...t].slice(0, MAX_DEF).join('') + '…' : t;
  }

  // Bazı EPUB'lar dili üç harfle ("eng", "tur") ya da adıyla ("English") yazar. Mac'te sözlük dilden bağımsız
  // aradığı için sorun olmaz; burada yerleşik sözlük dile göre seçildiğinden iki harfli koda indir.
  const LANG3 = { eng: 'en', tur: 'tr', english: 'en', turkish: 'tr', 'türkçe': 'tr', 'i̇ngilizce': 'en', 'ingilizce': 'en',
    fre: 'fr', fra: 'fr', ger: 'de', deu: 'de', spa: 'es', ita: 'it', por: 'pt', rus: 'ru', dut: 'nl', nld: 'nl', lat: 'la' };
  const norm = b => (Object.prototype.hasOwnProperty.call(LANG3, b) ? LANG3[b] : b);
  function baseLangTr(lang) {
    const b = norm(String(lang || '').trim().toLowerCase().split(/[-_]/)[0] || '');
    return b || 'tr';
  }

  /** İngilizce kök adayları (Mac: NLTagger lemma): -s/-es/-ies, -ed/-ied, -ing, -er/-est, çift ünsüz. */
  function englishLemmas(w) {
    const out = [];
    const add = s => { if (s && s.length >= 2 && !out.includes(s)) out.push(s); };
    let m;
    const ves = /^(.+)ves$/.exec(w);   // shelves → shelf, leaves → leaf (önce); knives → knife (en sonda)
    if (ves) add(ves[1] + 'f');
    if ((m = /^(.+)ies$/.exec(w))) add(m[1] + 'y');
    if ((m = /^(.+)ied$/.exec(w))) add(m[1] + 'y');
    if ((m = /^(.+)ier$/.exec(w))) add(m[1] + 'y');
    if ((m = /^(.+)iest$/.exec(w))) add(m[1] + 'y');
    if ((m = /^(.+?)([b-df-hj-np-tv-z])\2(ed|ing|er|est)$/.exec(w))) add(m[1] + m[2]);
    for (const suf of ['ing', 'ed', 'est', 'er', 'es', 's', 'ly']) {
      if (w.length > suf.length + 1 && w.endsWith(suf) && !(suf === 's' && w.endsWith('ss'))) {
        const stem = w.slice(0, -suf.length);
        add(stem);
        if (suf === 'ing' || suf === 'ed' || suf === 'er' || suf === 'est') add(stem + 'e');
      }
    }
    if (ves) add(ves[1] + 'fe');
    return out;
  }

  /** Swift DictExt.lookup: olduğu gibi, küçük harfle, kesme işaretinden önce, kök, en son ekleri kırparak. */
  async function lookup(text, lang) {
    const d = await data();
    const all = dictionaries(d);
    const code = baseLangTr(lang);
    // Kitabın dilindeki sözlükler önce. İngilizce/Türkçe dışındaki dillerde yerleşik sözlük yok
    // (rastlantısal İngilizce eşleşmeler yanıltır) → boş; web tarafı çevrimiçi sözlüğe düşer.
    if (code !== 'en' && code !== 'tr') return [];
    const ordered = [...all.filter(x => x.lang === code), ...all.filter(x => x.lang !== code)];
    const own = all.filter(x => x.lang === code);

    const tried = new Set(), weak = new WeakSet();
    const defineAll = (term, list) => {
      const out = [];
      let strong = false;
      for (const x of list) {
        const t = tidy(x.define(term) || '');
        if (t) { out.push({ dict: x.name, term, text: t }); if (!x.rev) strong = true; }
        if (out.length === 2) break;
      }
      if (out.length && !strong) weak.add(out);
      return out;
    };
    const attempt = (c, list = ordered) => {
      if (!c || chars(c) < 2 || tried.has(c)) return null;
      tried.add(c);
      const r = defineAll(c, list);
      return r.length ? r : null;
    };

    // Çekim dizini (Türkçe): "kitaplar" → ["kitap"]
    const forms = c => (code === 'tr' && d.wk.forms && Object.prototype.hasOwnProperty.call(d.wk.forms, c) && Array.isArray(d.wk.forms[c]) ? d.wk.forms[c] : []);
    const viaForms = c => { for (const l of forms(c)) { const x = attempt(lowerIn(String(l), code), own); if (x) return x; } return null; };
    // Yalnızca ters dizinde bulunan çekimli biçim ("kitaplar: endpapers") yerine kökü yeğle.
    const direct = x => (x && weak.has(x) ? viaForms(lowerIn(text, code)) || x : x);

    let r;
    if ((r = direct(attempt(text)))) return r;
    if (/\s/.test(text)) return [];

    const lower = lowerIn(text, code);
    if ((r = direct(attempt(lower)))) return r;
    // Kesme işaretinden önceki kısım: "Ankara'ya" → "Ankara"
    let word = lower;
    const APOS = /['’]/;
    if (APOS.test(lower)) {
      const head = text.split(APOS).filter(Boolean)[0];
      if (head && (r = attempt(head))) return r;
      word = lower.split(APOS).filter(Boolean)[0] || lower;
      if ((r = attempt(word))) return r;
    }
    // Kök: Türkçede Vikisözlük'ün çekimli biçim dizini, İngilizcede basit ek kuralları
    const lemmas = code === 'tr' ? forms(word) : englishLemmas(word);
    for (const l of lemmas) if ((r = attempt(lowerIn(String(l), code), own))) return r;
    // Dili bilinmeyen kitap (TXT/MD, dc:language'sız EPUB) 'tr' sayılır; Mac sözlükleri İngilizce çekimleri yine bulur.
    // Türkçe harfi olmayan sözcükte, Türkçe ekleri kırpmadan önce İngilizce kökleri İngilizce sözlüklerde dene
    // ("acknowledged" → "aç" değil "acknowledge").
    if (code === 'tr' && /^[a-z'’-]+$/.test(word)) {
      const en = all.filter(x => x.lang === 'en');
      for (const l of englishLemmas(word)) if ((r = attempt(l, en))) return r;
    }
    // Ekleri sondan kırp; ünsüz yumuşamasını geri al (kitab → kitap)
    const hard = { b: 'p', c: 'ç', d: 't', 'ğ': 'k', g: 'k' };
    const cs = [...word];
    let steps = 0;
    while (cs.length > 2 && steps < 12) {
      cs.pop(); steps++;
      const last = cs[cs.length - 1];
      // Kırpılmış biçim çekim dizinindeyse önce onun kökü ("kitaplarımızdan" → "kitaplar" → "kitap"; yoksa ters dizindeki "kitaplar: endpapers" çıkardı)
      if ((r = viaForms(cs.join('')))) return r;
      if (hard[last] && (r = attempt(cs.slice(0, -1).join('') + hard[last], own))) return r;
      if ((r = attempt(cs.join(''), own))) return r;
    }
    return [];
  }

  // {text, lang} → {defs: [{dict, term, text}]}
  reg('dictLookup', async args => {
    const text = str(args.text).trim();
    const lang = typeof args.lang === 'string' ? args.lang : 'tr';
    if (!text) return { defs: [] };
    return { defs: await lookup([...text].slice(0, 200).join(''), lang) };
  });

  // {text, lang} → {state, source}. Windows'ta aygıt içi çeviri yok: kaynak dil Türkçe değilse 'unsupported'
  // (web tarafı MyMemory / sözlüğe düşer). Mac'teki gibi kaynak Türkçeyse 'same'.
  reg('dictTranslate', async args => {
    const text = [...str(args.text).trim()].slice(0, 1000).join('');
    if (!text) return { state: 'error' };
    const source = baseLangTr(typeof args.lang === 'string' ? args.lang : 'tr');
    if (source === 'tr') return { state: 'same', source };
    return { state: 'unsupported', source };
  });

  // {text} → panoya düz metin
  reg('dictCopy', async args => {
    clipboard.writeText(str(args.text));
    return true;
  });

  // ---------- Ücretsiz çevrimiçi: Vikisözlük (en.wiktionary REST) + MyMemory ----------

  const UA = 'Murekkep/1.0 (ebook reader)';
  const cache = new Map();
  const CACHE_MAX = 3000;
  const remember = (k, v) => {
    if (cache.size >= CACHE_MAX) cache.delete(cache.keys().next().value);
    cache.set(k, v);
  };
  function baseLang(lang) {
    const b = norm(String(lang || '').trim().toLowerCase().split(/[-_]/)[0] || '');
    return b || 'en';
  }

  /** {code, body, err}: Swift session.dataTask; 8 sn (istek + gövde). */
  async function get(url) {
    const ac = new AbortController();
    const timer = setTimeout(() => ac.abort(), 8000);
    try {
      const res = await net.fetch(url, {
        headers: { 'User-Agent': UA, Accept: 'application/json' },
        signal: ac.signal, cache: 'no-store', redirect: 'follow',
      });
      const body = Buffer.from(await res.arrayBuffer());
      return { code: res.status, body };
    } catch (e) {
      return { code: 0, body: null, err: ac.signal.aborted ? 'timeout' : String((e && e.message) || e) };
    } finally {
      clearTimeout(timer);
    }
  }

  function netError(err) {
    if (err === 'timeout') return 'Sözlük servisi 8 saniyede yanıt vermedi.';
    if (/ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ERR_CONNECTION_RESET|ERR_NETWORK_IO_SUSPENDED/.test(err || ''))
      return 'İnternet bağlantısı yok.';
    return 'Bağlantı kurulamadı.';
  }

  const parseJSON = buf => { try { const o = JSON.parse(buf.toString('utf8')); return o && typeof o === 'object' && !Array.isArray(o) ? o : null; } catch { return null; } };

  // Swift: CharacterSet.urlPathAllowed ("/" hariç) dışındakileri yüzde-kodla
  const PATH_OK = /[A-Za-z0-9\-._~!$&'()*+,;=:@]/;
  function encPath(s) {
    let out = '';
    for (const ch of s) {
      if (PATH_OK.test(ch)) out += ch;
      else for (const b of Buffer.from(ch, 'utf8')) out += '%' + b.toString(16).toUpperCase().padStart(2, '0');
    }
    return out;
  }

  function clean(html) {
    let s = String(html).replace(/<(style|script)\b[^>]*>[\s\S]*?<\/\1>/gi, '').replace(/<[^>]*>/g, '');
    const ents = [['&lt;', '<'], ['&gt;', '>'], ['&quot;', '"'], ['&#39;', "'"], ['&#039;', "'"], ['&nbsp;', ' '], ['&#160;', ' '], ['&amp;', '&']];
    for (const [k, v] of ents) s = s.split(k).join(v);
    s = s.replace(/&#(\d+);/g, '');
    return s.replace(/\s+/g, ' ').trim();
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
  function pick(json, lang) {
    const sections = json[lang];
    if (!Array.isArray(sections)) return [];
    const out = [];
    for (const s of sections) {
      if (!s || typeof s !== 'object') continue;
      const pos = trPos(str(s.partOfSpeech));
      for (const d of Array.isArray(s.definitions) ? s.definitions : []) {
        let t = clean(str(d && d.definition));
        if (!t) continue;
        if (chars(t) > 220) t = [...t].slice(0, 220).join('').replace(/\s+\S*$/, '') + '…';
        out.push({ pos, text: t });
        if (out.length === 4) return out;
      }
    }
    return out;
  }

  async function wikiLookup(word, lang) {
    // Vikisözlük başlıkları büyük/küçük harfe duyarlı: olduğu gibi, küçük harfle, baş harfi büyük (Almanca adlar).
    const lower = lowerIn(word, lang);
    const first = [...lower];
    const cap = first.length ? upperIn(first[0], lang) + first.slice(1).join('') : lower;
    const cands = [];
    for (const c of [word, lower, cap]) if (!cands.includes(c)) cands.push(c);
    let fallback = null;   // yalnızca özel ad bulunduysa (cümle başındaki "Maison" gibi) diğer yazılışları da dene
    for (let i = 0; i < cands.length; i++) {
      const term = cands[i];
      const enc = encPath(term.replace(/ /g, '_'));
      const { code, body, err } = await get(`https://en.wiktionary.org/api/rest_v1/page/definition/${enc}`);
      if (err || code === 0) return { error: netError(err) };
      if (code === 429) return { error: 'Vikisözlük şu an çok fazla istek alıyor; biraz sonra yeniden dene.' };
      const json = code === 200 && body ? parseJSON(body) : null;
      if (!json) continue;
      const defs = pick(json, lang);
      if (!defs.length) continue;
      const r = { source: 'Vikisözlük', word: term, lang, defs, url: `https://en.wiktionary.org/wiki/${enc}` };
      if (defs.every(x => x.pos === 'özel ad') && i + 1 < cands.length) {
        if (!fallback) fallback = r;
        continue;
      }
      return r;
    }
    return fallback || { error: 'Vikisözlükte bulunamadı.', notFound: true, source: 'Vikisözlük' };
  }

  async function myMemory(text, from, to) {
    const url = 'https://api.mymemory.translated.net/get?q=' + encodeURIComponent(text) + '&langpair=' + encodeURIComponent(`${from}|${to}`);
    const { code, body, err } = await get(url);
    if (err || code === 0) return { error: netError(err) };
    const json = (body && parseJSON(body)) || {};
    const rd = json.responseData && typeof json.responseData === 'object' ? json.responseData : null;
    const out = str(rd && rd.translatedText).trim();
    const rs = json.responseStatus;
    const status = Number.isInteger(rs) ? rs : /^-?\d+$/.test(String(rs ?? '').trim()) ? parseInt(String(rs).trim(), 10) : code;
    const details = str(json.responseDetails);
    if (code === 429 || status === 429 || json.quotaFinished === true || out.toUpperCase().includes('MYMEMORY WARNING'))
      return { error: "MyMemory'nin bugünkü ücretsiz çeviri sınırı doldu; yarın yeniden açılır. Bu arada yerleşik sözlük ve Vikisözlük çalışır." };
    if (status !== 200 || !out) {
      return { error: details.toUpperCase().includes('INVALID') ? `Bu dil çifti desteklenmiyor (${from}→${to}).` : 'Çeviri alınamadı.' };
    }
    return { text: clean(out), source: 'MyMemory', match: typeof (rd && rd.match) === 'number' ? rd.match : 0 };
  }

  // {word, lang} → {source:'Vikisözlük', word, lang, defs:[{pos, text}], url} | {error}
  reg('freeLookup', async args => {
    const word = str(args.word).trim();
    const lang = baseLang(typeof args.lang === 'string' ? args.lang : 'en');
    if (!word || chars(word) > 80) return { error: 'Kelime boş ya da çok uzun.' };
    const key = `L|${lang}|${word}`;
    if (cache.has(key)) return cache.get(key);
    const r = await wikiLookup(word, lang);
    if (r.error == null || r.notFound === true) remember(key, r);
    return r;
  });

  // {text, from, to} → {text, source:'MyMemory'} | {error}
  reg('freeTranslate', async args => {
    const text = str(args.text).trim();
    const from = baseLang(typeof args.from === 'string' ? args.from : 'en');
    const to = baseLang(typeof args.to === 'string' ? args.to : 'tr');
    if (!text) return { error: 'Metin boş.' };
    if (chars(text) > 500) return { error: 'Ücretsiz çeviri en fazla 500 karakter alır.' };
    if (from === to) return { text, source: 'MyMemory', same: true };
    const key = `T|${from}|${to}|${text}`;
    if (cache.has(key)) return cache.get(key);
    const r = await myMemory(text, from, to);
    if (r.error == null) remember(key, r);
    return r;
  });

  // {} → {dicts:[{name, langs:[{index, desc}], pairs}], apple:{available:false, …}} — yerleşik sözlükler.
  reg('dictSources', async () => {
    const exists = f => { try { return fs.statSync(f).isFile(); } catch { return false; } };
    const dicts = [];
    if (exists(FD_FILE)) dicts.push({ name: 'FreeDict İngilizce–Türkçe', langs: [{ index: 'en', desc: 'tr' }, { index: 'tr', desc: 'en' }], pairs: ['İngilizce → Türkçe', 'Türkçe → İngilizce (ters dizin)'] });
    if (exists(WK_FILE)) {
      dicts.push({ name: 'Türkçe Sözlük (Vikisözlük)', langs: [{ index: 'tr', desc: 'tr' }], pairs: ['Türkçe tanımlar'] });
      dicts.push({ name: 'Vikisözlük İngilizce–Türkçe', langs: [{ index: 'en', desc: 'tr' }, { index: 'tr', desc: 'en' }], pairs: ['İngilizce → Türkçe', 'Türkçe → İngilizce'] });
    }
    return { dicts, apple: { available: false, target: 'tr', langs: [] } };
  });

  // Mac'te Sözlük uygulamasını / Sistem Ayarları'nı açar. Windows'ta karşılığı yok: kısa bilgi notu.
  reg('openDictSettings', async () => {
    ctx.toJS({ type: 'error', message: 'Windows sürümünde sözlükler uygulamayla birlikte gelir (FreeDict İngilizce–Türkçe, Vikisözlük); ayrıca etkinleştirilecek sözlük yok.' });
    return { ok: false };
  });
  reg('openTranslateSettings', async () => {
    ctx.toJS({ type: 'error', message: "Windows'ta cihaz içi çeviri yok; çeviri için çevrimiçi ücretsiz çeviri (MyMemory) ya da yapay zekâ çevirisi kullanılır." });
    return { ok: false };
  });
};
