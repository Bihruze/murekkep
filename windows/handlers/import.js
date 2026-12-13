// İçe aktarma — main.swift'teki importBook / convertText / decodeText ve ext/Repair.swift (reextract) karşılığı.
// Kanca: ctx.hooks.importBook(dosyaYolu, ctx) → kitap kaydı. Komut: reextract {id} → true/false.
// Dosya düzeni Swift'tekiyle aynı: books/<id>/content/ (EPUB içeriği ya da TXT/MD → cNNNN.html + book.json),
// PDF → books/<id>/book.pdf (+ boş content/). Kimlik: dosya içeriğinin SHA-256'sının ilk 8 baytı (16 küçük hex).
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');
const { pipeline } = require('stream/promises');
const yauzl = require('yauzl');

const isWin = process.platform === 'win32';

// ---------- Metin çözme (Swift: decodeText) ----------
// Sıra: UTF-8 (BOM atılır) → BOM'lu UTF-16 → Windows-1254 → kayıplı UTF-8.
const CP1254_UNDEFINED = new Set([0x81, 0x8d, 0x8e, 0x8f, 0x90, 0x9d, 0x9e]);   // Foundation bunlarda nil döndürür

function decodeText(buf) {
  try { return new TextDecoder('utf-8', { fatal: true }).decode(buf); } catch {}
  const le = buf[0] === 0xff && buf[1] === 0xfe, be = buf[0] === 0xfe && buf[1] === 0xff;
  if (buf.length >= 2 && (le || be)) {
    const even = buf.subarray(0, buf.length & ~1);   // Foundation: tek kalan son bayt yok sayılır
    try { return new TextDecoder(le ? 'utf-16le' : 'utf-16be', { fatal: true }).decode(even); } catch {}
  }
  if (!buf.some(b => CP1254_UNDEFINED.has(b))) {
    try { return new TextDecoder('windows-1254').decode(buf); } catch {}
  }
  return new TextDecoder('utf-8', { ignoreBOM: true }).decode(buf);
}

// ---------- Swift dize yardımcıları ----------
// CharacterSet.whitespaces: Zs + sekme (+ Foundation'da U+200B).
const WS = '\\t \\u00a0\\u1680\\u2000-\\u200b\\u202f\\u205f\\u3000';
const trimRe = new RegExp(`^[${WS}]+|[${WS}]+$`, 'gu');
const trimWS = s => s.replace(trimRe, '');

// Swift String.count: grafem kümesi sayısı.
const seg = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
function gcount(s) {
  if (/^[\x00-\x7f]*$/.test(s)) return s.length;
  let n = 0;
  for (const _ of seg.segment(s)) n++;   // eslint-disable-line no-unused-vars
  return n;
}

const htmlEscape = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

// Tek başına duran bölüm başlığı satırı mı? (NSRegularExpression .caseInsensitive; ICU \s, \d ve $ davranışıyla)
const chapterRe = new RegExp(
  '^(chapter|book|part|bölüm|BÖLÜM|kısım|KISIM|kitap|KİTAP)[\\t\\n\\v\\f\\r\\x85\\p{Z}]+' +
  '([ivxlcdm]+|\\p{Nd}{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)' +
  '[.:]?\\]?(?:\\r\\n|[\\n\\v\\f\\r\\x85\\u2028\\u2029])?$', 'iu');
const isChapterHeading = s => (s.length <= 40 || gcount(s) <= 40) && chapterRe.test(s);

// `_italik_` → <i>italik</i> (metin önceden kaçırılmış olmalı).
const italicRe = /(?<![\p{L}\p{N}_])_([^_\n]+?)_(?![\p{L}\p{N}_])/gu;
const italicize = s => (s.includes('_') ? s.replace(italicRe, '<i>$1</i>') : s);

class TextImportError extends Error {}

// ---------- TXT / MD → HTML bölümleri (Swift: convertText) ----------
/** buf: dosya baytları; content: hedef klasör. Döner: {title?, author?}. Boş dosyada TextImportError. */
async function convertText(buf, content, markdown) {
  const text = decodeText(buf).replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  let lines = text.split('\n');
  const meta = { title: null, author: null };
  for (const l of lines.slice(0, 80)) {
    const t = trimWS(l);
    if (meta.title == null && t.startsWith('Title:')) meta.title = trimWS(t.slice(6));
    if (meta.author == null && t.startsWith('Author:')) meta.author = trimWS(t.slice(7));
  }
  if (meta.title === '') meta.title = null;
  if (meta.author === '') meta.author = null;

  // Project Gutenberg: "*** START OF ..." öncesi ve "*** END OF ..." sonrası lisans metni; kitabın sonuna ayrı bölüm olur.
  let license = [];
  const gut = (l, w) => { const u = l.toUpperCase(); return u.startsWith(`*** ${w} OF`) && u.includes('PROJECT GUTENBERG'); };
  const s = lines.findIndex(l => gut(l, 'START'));
  if (s >= 0) {
    let e = lines.findIndex((l, i) => i > s && gut(l, 'END'));
    if (e < 0) e = lines.length;
    license = [...lines.slice(0, s), '', ...lines.slice(e)];
    lines = lines.slice(s + 1, e);
  }

  // Paragraflar: [metin, bölüm başlığı mı]
  function paragraphs(lines, headings) {
    const paras = [];
    const trimmed = lines.map(trimWS);
    const blank = trimmed.filter(t => t === '').length;
    const standalone = i => (i === 0 || trimmed[i - 1] === '') && (i + 1 >= trimmed.length || trimmed[i + 1] === '');
    if (blank * 12 >= trimmed.length) {
      let cur = [];
      const push = () => { if (cur.length) { paras.push([cur.join(' '), false]); cur = []; } };
      trimmed.forEach((t, i) => {
        if (t === '') push();
        else if (headings && standalone(i) && isChapterHeading(t)) { push(); paras.push([t, true]); }
        else if (markdown && t.startsWith('#')) { push(); paras.push([t, false]); }
        else cur.push(t);
      });
      push();
    } else {
      for (const t of trimmed) if (t !== '') paras.push([t, headings && isChapterHeading(t)]);
    }
    return paras;
  }
  const paras = paragraphs(lines, !markdown);
  if (!paras.length) throw new TextImportError('Dosya boş görünüyor.');
  const chapters = paras.some(p => p[1]);

  const spine = [];
  let toc = [];
  let chunk = '';
  let count = 0;
  let hasBody = false;   // parçada başlık dışında metin var mı
  async function flush() {
    if (!chunk) return;
    const name = `c${String(spine.length).padStart(4, '0')}.html`;
    const html = `<!DOCTYPE html><html><head><meta charset="utf-8"><title></title></head><body>\n${chunk}</body></html>`;
    await fsp.writeFile(path.join(content, name), html, 'utf8');
    spine.push(name);
    chunk = '';
    count = 0;
    hasBody = false;
  }
  const body = p => `<p>${italicize(htmlEscape(p))}</p>\n`;
  for (const [p, isHead] of paras) {
    if (isHead) {
      // Her bölüm ayrı dosya; art arda gelen başlıklar ("BOOK II" + "CHAPTER I") aynı dosyada kalır.
      if (!spine.length && !toc.length && hasBody) toc.push({ label: 'Başlangıç', idx: 0 });   // ilk bölümden önceki metin
      if (hasBody) await flush();
      const label = p.endsWith(']') ? p.slice(0, -1) : p;
      toc.push({ label, idx: spine.length });
      chunk += `<h2>${htmlEscape(label)}</h2>\n`;
      continue;
    }
    let level = 0;
    if (markdown) level = Math.min(6, /^#*/.exec(p)[0].length);
    if (level > 0) {
      if (count > 4000) await flush();
      const t = trimWS(p.replace(/^#+/, ''));
      if (level <= 2) toc.push({ label: t, idx: spine.length });
      chunk += `<h${level}>${htmlEscape(t)}</h${level}>\n`;
    } else {
      if (!chapters && !markdown && !chunk) toc.push({ label: `Kısım ${spine.length + 1}`, idx: spine.length });
      chunk += body(p);
      hasBody = true;
    }
    count += gcount(p);
    if (count > (chapters ? 60000 : 24000)) await flush();   // çok uzun bölüm: devamı ayrı dosya (içindekilerde yok)
  }
  await flush();
  if (markdown && !toc.length) toc = spine.map((_, i) => ({ label: `Kısım ${i + 1}`, idx: i }));
  const lic = paragraphs(license, false);
  if (lic.length) {
    toc.push({ label: 'Lisans', idx: spine.length });
    chunk = '<h2>Lisans</h2>\n' + lic.map(p => body(p[0])).join('');
    await flush();
  }
  const info = { spine, toc };
  if (meta.title != null) info.title = meta.title;
  if (meta.author != null) info.author = meta.author;
  await fsp.writeFile(path.join(content, 'book.json'), JSON.stringify(info));
  return meta;
}

// ---------- ZIP açma (Swift: /usr/bin/ditto -x -k) ----------
// ditto gibi: geçerli UTF-8 ad → UTF-8, değilse MacRoman; "..", "." ve baştaki "/" atılır; __MACOSX/ ve
// AppleDouble "._" girdileri dosya olarak çıkarılmaz; dizin girdileri (boş olanlar da) oluşturulur; aynı ad
// tekrar gelirse sonuncusu kalır. Oluşturulamayan adlar (Windows'ta \ : * ? " < > | vb.) atlanır, gerisi çıkar.
const MAC_ROMAN =
  '\u00c4\u00c5\u00c7\u00c9\u00d1\u00d6\u00dc\u00e1\u00e0\u00e2\u00e4\u00e3\u00e5\u00e7\u00e9\u00e8\u00ea\u00eb\u00ed\u00ec\u00ee\u00ef\u00f1\u00f3\u00f2\u00f4\u00f6\u00f5\u00fa\u00f9\u00fb\u00fc\u2020\u00b0\u00a2\u00a3\u00a7\u2022\u00b6\u00df\u00ae\u00a9\u2122\u00b4\u00a8\u2260\u00c6\u00d8\u221e\u00b1\u2264\u2265\u00a5\u00b5\u2202\u2211\u220f\u03c0\u222b\u00aa\u00ba\u03a9\u00e6\u00f8' +
  '\u00bf\u00a1\u00ac\u221a\u0192\u2248\u2206\u00ab\u00bb\u2026\u00a0\u00c0\u00c3\u00d5\u0152\u0153\u2013\u2014\u201c\u201d\u2018\u2019\u00f7\u25ca\u00ff\u0178\u2044\u20ac\u2039\u203a\ufb01\ufb02\u2021\u00b7\u201a\u201e\u2030\u00c2\u00ca\u00c1\u00cb\u00c8\u00cd\u00ce\u00cf\u00cc\u00d3\u00d4\uf8ff\u00d2\u00da\u00db\u00d9\u0131\u02c6\u02dc\u00af\u02d8\u02d9\u02da\u00b8\u02dd\u02db\u02c7';
function decodeName(raw) {
  try { return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(raw); } catch {}
  let s = '';
  for (const b of raw) s += b < 0x80 ? String.fromCharCode(b) : MAC_ROMAN[b - 0x80];
  return s;
}

const WIN_BAD = /[<>:"\\|?*\x00-\x1f]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;
const nameOK = c => !c.includes('\0') && (!isWin || !WIN_BAD.test(c));

function realOr(p) { try { return fs.realpathSync(p); } catch { return null; } }
const inside = (root, p) => p === root || p.startsWith(root + path.sep);

/** Arşivdeki ad → güvenli yol bileşenleri ya da null (atla). "..", "." ve baştaki "/" atılır. */
function safeComps(name) {
  const comps = [];
  for (const c of name.split('/')) {
    if (c === '' || c === '.') continue;
    if (c === '..') { comps.pop(); continue; }
    comps.push(c);
  }
  if (!comps.length || comps[0] === '__MACOSX') return null;
  if (!comps.every(nameOK)) return null;                  // bu sistemde oluşturulamayan ad: atla
  return comps;
}

/** zipPath → dest içine çıkarır. Döner: {opened, failed} (failed: bozuk/okunamayan girdi sayısı). Asla throw etmez. */
function extractZip(zipPath, dest) {
  return new Promise(resolve => {
    yauzl.open(zipPath, { lazyEntries: true, decodeStrings: false, autoClose: true, strictFileNames: false }, (err, zip) => {
      if (err) { resolve({ opened: false, failed: 1 }); return; }
      let failed = 0, done = false;
      const finish = () => { if (!done) { done = true; try { zip.close(); } catch {} resolve({ opened: true, failed }); } };
      zip.on('error', () => { failed++; finish(); });   // merkez dizini bozuk: o ana kadar çıkanlar kalır
      zip.on('end', finish);
      let root = null;
      zip.on('entry', entry => {
        handle(entry).catch(() => { failed++; }).then(() => { if (!done) zip.readEntry(); });
      });

      const openStream = entry => new Promise((ok, no) => zip.openReadStream(entry, (e, st) => (e ? no(e) : ok(st))));
      async function readAll(entry) {
        const st = await openStream(entry);
        const parts = [];
        for await (const c of st) parts.push(c);
        return Buffer.concat(parts);
      }

      async function handle(entry) {
        // Bazı Windows araçları (PowerShell 5 Compress-Archive, eski .NET ZipFile) ayırıcı olarak ters bölü yazar:
        // "OEBPS\content.opf". ZIP standardında ayırıcı "/"; ters bölü Windows'ta ad karakteri de olamaz → ayırıcı say.
        // (ditto bunları ters bölülü tek dosya adı olarak çıkarır ve kitap açılmaz; burada açılır.)
        const name = decodeName(entry.fileName).replace(/\\/g, '/');
        const comps = safeComps(name);
        if (!comps) return;
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        const isDir = name.endsWith('/') || mode === 0o040000;
        const isLink = !isDir && mode === 0o120000;

        if (!root) { await fsp.mkdir(dest, { recursive: true }); root = realOr(dest); if (!root) throw new Error('dest'); }
        const target = path.join(dest, ...comps);
        if (isDir) { await fsp.mkdir(target, { recursive: true }); return; }
        const parent = path.dirname(target);
        await fsp.mkdir(parent, { recursive: true });
        const rp = realOr(parent);
        if (!rp || !inside(root, rp)) return;                   // sembolik bağ üzerinden dışarı yazma
        // Var olan bir bağın içinden yazma: önce kaldır.
        try { if ((await fsp.lstat(target)).isSymbolicLink()) await fsp.unlink(target); } catch {}

        if (path.basename(target).startsWith('._')) {
          const data = await readAll(entry);
          if (data.length >= 4 && data.readUInt32BE(0) === 0x00051607) return;   // AppleDouble üst verisi
          await fsp.writeFile(target, data);
          return;
        }
        if (isLink) {
          const to = (await readAll(entry)).toString('utf8');
          if (isWin) return;                                    // Windows'ta bağ oluşturma yetkisi yok: atla
          await fsp.symlink(to, target);
          return;
        }
        const st = await openStream(entry);
        try {
          await pipeline(st, fs.createWriteStream(target));
        } catch (e) {
          try { await fsp.unlink(target); } catch {}
          throw e;
        }
      }

      zip.readEntry();
    });
  });
}

// ---------- Yerel başlıklardan çıkarma (merkez dizini yok/bozuk) ----------
// Yarım inmiş ya da sonu bozuk EPUB'larda ZIP'in sonundaki merkez dizini yoktur; yauzl hiç açamaz. ditto ise
// dosyayı baştan, yerel başlıklardan okuyup sağlam girdileri çıkarır (Mac'te böyle kitaplar açılır). Aynısı:
// "PK\3\4" başlıklarını sırayla izle; saklanmış (0) ve deflate (8) girdileri yaz, gerisini (şifreli, yarım) atla.
const LOCAL_MAX = 1024 * 1024 * 1024;   // bellekte okunacak en büyük dosya
async function extractLocal(zipPath, dest) {
  let buf;
  try {
    if ((await fsp.stat(zipPath)).size > LOCAL_MAX) return { opened: false, failed: 1 };
    buf = await fsp.readFile(zipPath);
  } catch { return { opened: false, failed: 1 }; }
  const zlib = require('zlib');
  const LOC = 0x04034b50, DESC = 0x08074b50;
  let pos = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
  if (pos < 0) return { opened: false, failed: 1 };
  let failed = 0, count = 0, root = null;
  const nextLocal = from => buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]), from);
  while (pos >= 0 && pos + 30 <= buf.length && buf.readUInt32LE(pos) === LOC) {
    const flags = buf.readUInt16LE(pos + 6), method = buf.readUInt16LE(pos + 8);
    let csize = buf.readUInt32LE(pos + 18);
    const nlen = buf.readUInt16LE(pos + 26), xlen = buf.readUInt16LE(pos + 28);
    const start = pos + 30 + nlen + xlen;
    if (start > buf.length) { failed++; break; }
    const raw = buf.subarray(pos + 30, pos + 30 + nlen);
    if (csize === 0xffffffff) {                       // ZIP64: boyut ek alanda
      for (let x = pos + 30 + nlen; x + 4 <= start;) {
        const id = buf.readUInt16LE(x), sz = buf.readUInt16LE(x + 2);
        if (id === 1 && sz >= 16 && x + 20 <= start) { csize = Number(buf.readBigUInt64LE(x + 12)); break; }
        x += 4 + sz;
      }
    }
    const sizeKnown = !(flags & 8) || csize > 0;
    let data = null, end;
    try {
      if (flags & 1) throw new Error('encrypted');
      if (sizeKnown) {
        end = start + csize;
        if (end > buf.length) throw new Error('truncated');
        const body = buf.subarray(start, end);
        data = method === 0 ? body : method === 8 ? zlib.inflateRawSync(body) : null;
      } else if (method === 8) {                      // boyut veri tanımlayıcısında: akışın sonuna kadar aç
        const r = zlib.inflateRawSync(buf.subarray(start), { info: true });
        data = r.buffer;
        end = start + r.engine.bytesWritten;
      } else {
        const d = buf.indexOf(Buffer.from([0x50, 0x4b, 0x07, 0x08]), start);
        if (d < 0) throw new Error('truncated');
        end = d;
        data = method === 0 ? buf.subarray(start, d) : null;
      }
    } catch {
      failed++;
      data = null;
      if (end === undefined || end > buf.length) { pos = nextLocal(start); continue; }
    }
    if (flags & 8 && end + 4 <= buf.length && buf.readUInt32LE(end) === DESC) end += 4;
    pos = buf.length >= end + 4 && buf.readUInt32LE(end) === LOC ? end : nextLocal(end);

    if (data == null) { if (method !== 0 && method !== 8) failed++; continue; }
    const name = decodeName(raw).replace(/\\/g, '/');
    const comps = safeComps(name);
    if (!comps) continue;
    try {
      if (!root) { await fsp.mkdir(dest, { recursive: true }); root = realOr(dest); if (!root) throw new Error('dest'); }
      const target = path.join(dest, ...comps);
      if (name.endsWith('/')) { await fsp.mkdir(target, { recursive: true }); continue; }
      await fsp.mkdir(path.dirname(target), { recursive: true });
      const rp = realOr(path.dirname(target));
      if (!rp || !inside(root, rp)) continue;
      try { if ((await fsp.lstat(target)).isSymbolicLink()) await fsp.unlink(target); } catch {}
      if (path.basename(target).startsWith('._') && data.length >= 4 && data.readUInt32BE(0) === 0x00051607) continue;
      await fsp.writeFile(target, data);
      count++;
    } catch { failed++; }
  }
  return { opened: count > 0, failed };
}

/** Önce merkez dizini (yauzl); açılamaz ya da yarıda kalırsa yerel başlıklardan tamamla. */
async function extractBook(zipPath, dest) {
  const r = await extractZip(zipPath, dest);
  if (r.opened && r.failed === 0) return r;
  const l = await extractLocal(zipPath, dest);
  return l.opened ? l : r;
}

// ---------- Kimlik ----------
async function sha256Id(file) {
  const h = crypto.createHash('sha256');
  await pipeline(fs.createReadStream(file), h);
  return h.digest().subarray(0, 8).toString('hex');
}

const nowSec = () => (performance.timeOrigin + performance.now()) / 1000;   // Swift: Date().timeIntervalSince1970
const exists = p => { try { fs.accessSync(p); return true; } catch { return false; } };

// ---------- importBook ----------
async function importBook(file, ctx) {
  const { store, booksDir, ImportError } = ctx;
  file = path.resolve(file);
  const base = path.basename(file);
  const ext = path.extname(file).slice(1).toLowerCase();
  const conv = require('./_convert');
  let format = { epub: 'epub', pdf: 'pdf', txt: 'txt', text: 'txt', md: 'md', markdown: 'md' }[ext];
  if (!format && conv.handles(file)) format = 'convert';   // MOBI, FB2, DOCX…: EPUB ağacına çevrilir, rafa EPUB olarak girer
  if (!format) throw new ImportError(`Bu dosya türü desteklenmiyor: .${ext} (EPUB, PDF, TXT, MD, MOBI/AZW3, FB2, DOCX, ODT, RTF, HTML, CBZ açılır)`);
  if (format === 'convert') {
    let size = 0;
    try { size = (await fsp.stat(file)).size; } catch {}
    if (size > conv.MAX_INPUT) throw new ImportError(`Dosya dönüştürmek için çok büyük (en çok ${conv.MAX_INPUT >> 20} MB): ${base}`);
  }

  let id, textBuf = null;
  try {
    if (format === 'txt' || format === 'md') {
      textBuf = await fsp.readFile(file);
      id = crypto.createHash('sha256').update(textBuf).digest().subarray(0, 8).toString('hex');
    } else {
      id = await sha256Id(file);
    }
  } catch {
    throw new ImportError(`Dosya okunamadı: ${base}`);
  }
  const now = nowSec();
  const dir = path.join(booksDir, id);

  const i0 = store.index(id);
  if (i0 >= 0 && exists(dir)) {
    store.books[i0].opened = now;
    store.save();
    return store.books[i0];
  }

  await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  const content = path.join(dir, 'content');
  let meta = { title: null, author: null }, source = null;
  try {
    await fsp.mkdir(content, { recursive: true });
    if (format === 'convert') {
      let r;
      try { r = await conv.convertFile(file, content, { log: ctx.testing ? m => console.log('convert:', m) : null }); } catch (e) {
        throw new ImportError(String((e && e.message) || e));
      }
      meta = { title: r.title || null, author: r.author || null };
      source = r.source;
    } else if (format === 'epub') {
      await extractBook(file, content);
      if (!exists(path.join(content, 'META-INF', 'container.xml'))) {
        throw new ImportError(`Geçerli bir EPUB değil (ya da DRM korumalı): ${base}`);
      }
    } else if (format === 'pdf') {
      const pdf = path.join(dir, 'book.pdf');
      await fsp.copyFile(file, pdf);
      // Swift: PDFDocument(url:) != nil. Kayıt başlığı Swift'teki gibi dosya adı (PDF başlığını pdfInfo verir).
      let okPdf, locked = false;
      try { okPdf = !!(await require('./_pdfutil').pdfMeta(pdf)); } catch (e) {
        okPdf = false;
        locked = /password/i.test(String((e && e.message) || e));   // pdf.js PasswordException: "No password given"
      }
      // Parolalı PDF (açılış parolası): parola sorulamıyor; "açılamadı" yerine nedenini söyle.
      if (!okPdf) throw new ImportError(locked ? `Parola korumalı PDF açılamıyor: ${base}` : `PDF açılamadı: ${base}`);
    } else {
      try {
        meta = await convertText(textBuf, content, format === 'md');
      } catch (e) {
        throw e instanceof TextImportError ? new ImportError(e.message) : e;
      }
    }
  } catch (e) {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
    throw e;
  }

  const entry = {
    id, format: format === 'convert' ? 'epub' : format,
    title: meta.title != null ? meta.title : path.basename(file, path.extname(file)),
    author: meta.author != null ? meta.author : '',
    path: file,
    added: now, opened: now, progress: 0,
  };
  if (source) entry.source = source;   // özgün biçim ("MOBI", "DOCX"…): kitaplık kartında gösterilir
  const i = store.index(id);
  if (i >= 0) store.books[i] = entry; else store.books.push(entry);
  store.save();
  return entry;
}

// Swift'te içe aktarma ana iş parçacığında, sırayla çalışır: burada da aynı anda tek içe aktarma.
let chain = Promise.resolve();
function serial(fn) {
  const p = chain.then(fn, fn);
  chain = p.catch(() => {});
  return p;
}

module.exports = (reg, ctx) => {
  ctx.hooks.importBook = (file, c) => serial(() => importBook(file, c || ctx));

  // Eksik açılmış bir EPUB'ı özgün dosyasından yeniden çıkarır (ext/Repair.swift). Hata yok: true/false.
  reg('reextract', async args => {
    const id = args.id;
    if (typeof id !== 'string' || !ctx.isValidId(id)) return false;
    const i = ctx.store.index(id);
    if (i < 0) return false;
    if (ctx.store.books[i].source) return false;   // dönüştürülmüş kitap: özgün dosya bir EPUB arşivi değil
    const p = ctx.store.books[i].path;
    if (typeof p !== 'string' || !exists(p)) return false;
    return serial(async () => {
      const r = await extractBook(p, path.join(ctx.booksDir, id, 'content'));
      return r.opened && r.failed === 0;
    });
  });
};

// Testler için (Electron'suz node ile çağrılabilir).
Object.assign(module.exports, { decodeText, convertText, extractZip, extractLocal, extractBook, decodeName, isChapterHeading, gcount, importBook });
