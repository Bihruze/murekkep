'use strict';
// Kindle MOBI / PRC / AZW (MOBI6) ve AZW3 / KF8 (birleşik .mobi dosyalarının KF8 kısmı dahil) → EPUB ağacı.
// Yalnızca DRM'siz dosyalar. Saf JavaScript: DOM, TextDecoder, zlib kullanılmaz.
// Kaynak bilgi: MobileRead wiki (MOBI, PalmDOC, EXTH, KF8) ve KindleUnpack'in belgelediği yapı.
(function (root) {
  const E = root.MurekkepEpub || (typeof require === 'function' ? require('./_epub.js') : null);
  const C = root.MurekkepConvert || (typeof require === 'function' ? require('./index.js') : null);
  const NONE = 0xFFFFFFFF;
  const ERR_DRM = 'Bu kitap DRM ile korunuyor; Mürekkep DRM\'li Kindle kitaplarını açamaz.';
  const ERR_BAD = 'Bu Kindle dosyası okunamadı (bozuk ya da desteklenmeyen bir biçim).';

  const u16 = (b, o) => o + 2 <= b.length ? (b[o] << 8) | b[o + 1] : 0;
  const u32 = (b, o) => o + 4 <= b.length ? ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3] : NONE;
  const ascii = (b, o, n) => { let s = ''; for (let i = o; i < o + n && i < b.length; i++) s += String.fromCharCode(b[i]); return s; };

  // ------------------------------------------------------------------ PalmDB
  function palmRecords(bytes) {
    if (bytes.length < 86) throw new Error(ERR_BAD);
    const n = u16(bytes, 76);
    if (78 + n * 8 > bytes.length) throw new Error(ERR_BAD);
    const offs = [];
    for (let i = 0; i < n; i++) offs.push(u32(bytes, 78 + i * 8));
    const recs = [];
    for (let i = 0; i < n; i++) {
      const s = offs[i], e = i + 1 < n ? offs[i + 1] : bytes.length;
      recs.push(s <= e && e <= bytes.length ? bytes.subarray(s, e) : new Uint8Array(0));
    }
    return recs;
  }

  // ------------------------------------------------------------------ başlıklar
  function parseHeader(r) {
    const h = {
      compression: u16(r, 0), textLength: u32(r, 4), textRecords: u16(r, 8), recordSize: u16(r, 10), encryption: u16(r, 12),
      isMobi: ascii(r, 16, 4) === 'MOBI', exth: {},
    };
    if (!h.isMobi) { h.encoding = 1252; h.extraFlags = 0; h.version = 0; return h; }
    const hlen = u32(r, 20), end = 16 + hlen;
    const f32 = o => (o + 4 <= end ? u32(r, o) : NONE);
    h.hlen = hlen; h.type = u32(r, 24); h.encoding = u32(r, 28); h.version = f32(0x24);
    h.fullNameOffset = f32(0x54); h.fullNameLength = f32(0x58); h.locale = f32(0x5C);
    h.firstResource = f32(0x6C); h.huffOffset = f32(0x70); h.huffCount = f32(0x74); h.exthFlags = f32(0x80);
    h.fdst = f32(0xC0); h.fdstCount = f32(0xC4);
    h.extraFlags = hlen >= 0xE4 && 0xF4 <= r.length ? u16(r, 0xF2) : 0;
    h.ncx = f32(0xF4); h.frag = f32(0xF8); h.skel = f32(0xFC); h.guide = f32(0x104);
    h.exth = {};
    if (h.exthFlags !== NONE && (h.exthFlags & 0x40) && ascii(r, end, 4) === 'EXTH') {
      const cnt = u32(r, end + 8);
      let p = end + 12;
      for (let i = 0; i < cnt && p + 8 <= r.length; i++) {
        const t = u32(r, p), l = u32(r, p + 4);
        if (l < 8 || p + l > r.length) break;
        (h.exth[t] = h.exth[t] || []).push(r.subarray(p + 8, p + l));
        p += l;
      }
    }
    if (h.fullNameOffset !== NONE && h.fullNameLength !== NONE && h.fullNameOffset + h.fullNameLength <= r.length)
      h.fullName = r.subarray(h.fullNameOffset, h.fullNameOffset + h.fullNameLength);
    return h;
  }
  const encName = h => (h.encoding === 65001 ? 'utf-8' : 'windows-1252');
  const exthStr = (h, t) => (h.exth[t] || []).map(b => E.decode(b, encName(h)).replace(/\0+$/, '').trim()).filter(Boolean);
  const exthNum = (h, t) => (h.exth[t] && h.exth[t][0].length >= 4 ? u32(h.exth[t][0], 0) : NONE);

  // ------------------------------------------------------------------ sıkıştırma
  function palmdoc(src) {
    const out = new Uint8Array(src.length * 5 + 16);
    let o = 0;
    for (let i = 0; i < src.length;) {
      const c = src[i++];
      if (c === 0 || (c >= 9 && c <= 0x7F)) out[o++] = c;
      else if (c <= 8) { for (let k = 0; k < c && i < src.length; k++) out[o++] = src[i++]; }
      else if (c >= 0xC0) { out[o++] = 0x20; out[o++] = c ^ 0x80; }
      else {
        if (i >= src.length) break;
        const v = (c << 8) | src[i++], dist = (v >> 3) & 0x7FF, n = (v & 7) + 3;
        if (dist === 0 || dist > o) { o += 0; continue; }
        for (let k = 0; k < n; k++) { out[o] = out[o - dist]; o++; }
      }
    }
    return out.subarray(0, o);
  }
  function Huff(recs, first, count) {
    const huff = recs[first];
    if (!huff || ascii(huff, 0, 4) !== 'HUFF') throw new Error(ERR_BAD);
    const off1 = u32(huff, 8), off2 = u32(huff, 12);
    const P = n => Math.pow(2, n);
    const d1 = [];
    for (let i = 0; i < 256; i++) {
      const v = u32(huff, off1 + i * 4), len = v & 0x1F, term = v & 0x80, max = v >>> 8;
      d1.push([len, term, (max + 1) * P(32 - len) - 1]);
    }
    const minc = [0], maxc = [P(32) - 1];
    for (let l = 1; l <= 32; l++) {
      const mn = u32(huff, off2 + (l - 1) * 8), mx = u32(huff, off2 + (l - 1) * 8 + 4);
      minc.push(mn * P(32 - l)); maxc.push((mx + 1) * P(32 - l) - 1);
    }
    const dict = [];
    for (let k = 1; k < count; k++) {
      const c = recs[first + k];
      if (!c || ascii(c, 0, 4) !== 'CDIC') break;
      const phrases = u32(c, 8), bits = u32(c, 12);
      const n = Math.min(1 << bits, phrases - dict.length);
      for (let j = 0; j < n; j++) {
        const off = u16(c, 16 + j * 2), bl = u16(c, 16 + off);
        dict.push([c.subarray(18 + off, 18 + off + (bl & 0x7FFF)), bl & 0x8000]);
      }
    }
    const unpack = (data, depth) => {
      if (depth > 32) throw new Error(ERR_BAD);
      const parts = [];
      let total = 0;
      const bitsTotal = data.length * 8;
      let bo = 0;
      const byte = i => (i < data.length ? data[i] : 0);
      for (;;) {
        const bi = bo >> 3, sh = bo & 7;
        const w = ((byte(bi) << 24) | (byte(bi + 1) << 16) | (byte(bi + 2) << 8) | byte(bi + 3)) >>> 0;
        const code = sh ? ((w << sh) | (byte(bi + 4) >>> (8 - sh))) >>> 0 : w;
        let [len, term, max] = d1[code >>> 24];
        if (!term) { while (len < 32 && code < minc[len]) len++; max = maxc[len]; }
        if (!len) throw new Error(ERR_BAD);
        bo += len;
        if (bo > bitsTotal) break;
        const r = Math.floor((max - code) / P(32 - len));
        const ent = dict[r];
        if (!ent) throw new Error(ERR_BAD);
        if (!ent[1]) { ent[1] = 1; ent[0] = unpack(ent[0], depth + 1); }
        parts.push(ent[0]); total += ent[0].length;
      }
      const out = new Uint8Array(total);
      let o = 0;
      for (const p of parts) { out.set(p, o); o += p.length; }
      return out;
    };
    return d => unpack(d, 0);
  }
  function trailingSize(d, size) {   // sondaki değişken genişlikli boyut (geriye doğru okunur)
    let num = 0;
    for (let i = Math.max(0, size - 4); i < size; i++) { const v = d[i]; if (v & 0x80) num = 0; num = (num << 7) | (v & 0x7F); }
    return num;
  }
  function trimTrailing(d, flags) {
    let size = d.length;
    let f = flags >> 1;
    while (f) { if (f & 1) { const n = trailingSize(d, size); if (n > size) return d.subarray(0, 0); size -= n; } f >>= 1; }
    if (flags & 1 && size > 0) size -= (d[size - 1] & 3) + 1;
    return d.subarray(0, Math.max(0, size));
  }
  function readText(recs, base, h) {
    let dec;
    if (h.compression === 1) dec = d => d;
    else if (h.compression === 2) dec = palmdoc;
    else if (h.compression === 17480) dec = Huff(recs, base + h.huffOffset, h.huffCount);
    else throw new Error('Bu Kindle dosyası bilinmeyen bir sıkıştırma kullanıyor (' + h.compression + ').');
    const parts = [];
    let total = 0;
    for (let i = 1; i <= h.textRecords && base + i < recs.length; i++) {
      const p = dec(trimTrailing(recs[base + i], h.extraFlags));
      parts.push(p); total += p.length;
    }
    const out = new Uint8Array(total);
    let o = 0;
    for (const p of parts) { out.set(p, o); o += p.length; }
    return h.textLength && h.textLength < out.length ? out.subarray(0, h.textLength) : out;
  }

  // ------------------------------------------------------------------ INDX dizinleri
  function vwi(d, o) {   // ileri değişken genişlikli tamsayı → [değer, tüketilen]
    let v = 0, n = 0;
    for (;;) { const b = d[o + n++]; if (b === undefined) break; v = v * 128 + (b & 0x7F); if (b & 0x80) break; }
    return [v, n];
  }
  function readIndex(recs, idx, enc) {
    const out = { entries: [], cncx: {} };
    if (idx === NONE || idx === undefined || !recs[idx] || ascii(recs[idx], 0, 4) !== 'INDX') return out;
    const d = recs[idx];
    const hdr = k => u32(d, 4 + k * 4);
    const hlen = hdr(0), count = hdr(5), nctoc = hdr(12);
    // TAGX
    let ctrlCount = 0;
    const tags = [];
    if (ascii(d, hlen, 4) === 'TAGX') {
      const first = u32(d, hlen + 4);
      ctrlCount = u32(d, hlen + 8);
      for (let i = 12; i < first; i += 4) tags.push([d[hlen + i], d[hlen + i + 1], d[hlen + i + 2], d[hlen + i + 3]]);
    }
    for (let j = 0, recOff = 0; j < nctoc; j++, recOff += 0x10000) {
      const c = recs[idx + count + 1 + j];
      if (!c) break;
      for (let o = 0; o < c.length && c[o] !== 0;) {
        const start = o, [l, n] = vwi(c, o);
        o += n;
        out.cncx[start + recOff] = E.decode(c.subarray(o, o + l), enc);
        o += l;
      }
    }
    for (let i = idx + 1; i <= idx + count && i < recs.length; i++) {
      const r = recs[i];
      if (ascii(r, 0, 4) !== 'INDX') continue;
      const idxt = u32(r, 20), n = u32(r, 24);
      let ordt2 = null;
      const ocnt = u32(r, 0xA4), oent = u32(r, 0xA8), op2 = u32(r, 0xB0);
      if ((u32(r, 28) === 0xFDEA || (ocnt !== NONE && ocnt)) && oent && oent !== NONE && ascii(r, op2, 4) === 'ORDT') {
        ordt2 = []; for (let k = 0; k < oent; k++) ordt2.push(u16(r, op2 + 4 + k * 2));
      }
      const pos = [];
      for (let k = 0; k < n; k++) pos.push(u16(r, idxt + 4 + k * 2));
      pos.push(idxt);
      for (let k = 0; k < n; k++) {
        const s = pos[k], e = pos[k + 1], tl = r[s];
        let name = '';
        for (let q = s + 1; q < s + 1 + tl; q++) name += String.fromCharCode(ordt2 && r[q] < ordt2.length ? ordt2[r[q]] : r[q]);
        out.entries.push({ name, tags: tagMap(r, s + 1 + tl, e, ctrlCount, tags) });
      }
    }
    return out;
  }
  function bitCount(v) { let c = 0; for (; v; v >>= 1) c += v & 1; return c; }
  function tagMap(d, start, end, ctrlCount, table) {
    const found = [];
    let ci = 0, p = start + ctrlCount;
    for (const [tag, per, mask0, endFlag] of table) {
      if (endFlag === 1) { ci++; continue; }
      let mask = mask0, v = d[start + ci] & mask;
      if (!v) continue;
      if (v === mask) {
        if (bitCount(mask) > 1) { const [len, n] = vwi(d, p); p += n; found.push([tag, null, len, per]); }
        else found.push([tag, 1, null, per]);
      } else {
        while (!(mask & 1)) { mask >>= 1; v >>= 1; }
        found.push([tag, v, null, per]);
      }
    }
    const map = {};
    for (const [tag, cnt, bytes, per] of found) {
      const vals = [];
      if (cnt !== null) { for (let k = 0; k < cnt * per && p < end; k++) { const [x, n] = vwi(d, p); p += n; vals.push(x); } }
      else { let used = 0; while (used < bytes && p < end) { const [x, n] = vwi(d, p); p += n; used += n; vals.push(x); } }
      map[tag] = vals;
    }
    return map;
  }
  const b32 = s => parseInt(s, 32) || 0;

  // ------------------------------------------------------------------ kaynaklar (resimler)
  function collectImages(recs, first, last) {
    const imgs = {};   // 0 tabanlı kaynak sırası → { href, data, mime }
    if (first === NONE || first === undefined) return imgs;
    for (let i = first; i < last && i < recs.length; i++) {
      const d = recs[i], t = E.imageType(d);
      if (!t) {
        const tag = ascii(d, 0, 4);
        if (tag === 'BOUN' || tag === 'EOF\0') { if (tag === 'EOF\0') break; }
        continue;
      }
      if (t.ext === 'bmp' || t.ext === 'webp') continue;   // Kindle'da nadir; BMP dönüştürülmez
      const k = i - first;
      imgs[k] = { href: 'img/image' + String(k + 1).padStart(5, '0') + '.' + t.ext, data: d, mime: t.mime };
    }
    return imgs;
  }

  // ------------------------------------------------------------------ ortak XHTML yardımcıları
  const FONT_SIZE = { 1: 'x-small', 2: 'small', 3: 'medium', 4: 'large', 5: 'x-large', 6: 'xx-large', 7: 'xx-large', '+1': 'larger', '+2': 'x-large', '+3': 'xx-large', '-1': 'smaller', '-2': 'small', '-3': 'x-small' };
  function addStyle(el, css) { el.a.style = (el.a.style ? el.a.style.replace(/;?\s*$/, '; ') : '') + css; }
  function legacyAttrs(el) {   // MOBI6'nın eski HTML öznitelikleri → CSS
    const a = el.a;
    if (el.n === 'font') {
      el.n = 'span';
      if (a.size && FONT_SIZE[a.size.trim()]) addStyle(el, 'font-size: ' + FONT_SIZE[a.size.trim()]);
      if (a.color && /^#?[\w]+$/.test(a.color)) addStyle(el, 'color: ' + a.color);
      if (a.face && /^[\w ,'"-]+$/.test(a.face)) addStyle(el, 'font-family: ' + a.face.replace(/"/g, "'"));
      delete a.size; delete a.color; delete a.face;
    }
    if (el.n === 'a' && a.name !== undefined && a.id === undefined) a.id = a.name;
    if (a.align && /^(left|right|center|justify)$/i.test(a.align) && el.n !== 'img' && el.n !== 'table') { addStyle(el, 'text-align: ' + a.align.toLowerCase()); delete a.align; }
    if (/^(p|div|blockquote|h[1-6])$/.test(el.n)) {
      const len = v => /^-?\d+(\.\d+)?(em|pt|px|%)?$/.test(v.trim()) ? (/\d$/.test(v.trim()) ? v.trim() + 'px' : v.trim()) : null;
      if (a.width !== undefined) { const v = len(a.width); if (v) addStyle(el, 'text-indent: ' + v); delete a.width; }
      if (a.height !== undefined) { const v = len(a.height); if (v) addStyle(el, 'margin-top: ' + v); delete a.height; }
    }
  }
  function firstHeading(nodes) {
    const h = E.find(nodes, x => /^h[1-4]$/.test(x.n));
    if (h) { const t = E.text(h.c).replace(/\s+/g, ' ').trim(); if (t) return t.slice(0, 120); }
    return '';
  }
  function hasContent(nodes) {
    return /\S/.test(E.text(nodes)) || !!E.find(nodes, x => x.n === 'img' || x.n === 'svg' || x.n === 'image' || x.n === 'hr');
  }
  /** Çok büyük bölümleri üst düzey öğe sınırlarından böl. */
  function splitBig(nodes, max) {
    const size = ns => E.text(ns).length;
    if (size(nodes) <= max) return [nodes];
    let list = nodes;
    while (list.filter(x => typeof x !== 'string').length === 1) {   // tek sarmalayıcı → içine in
      const w = list.find(x => typeof x !== 'string');
      if (!/^(div|section|body|blockquote|article|span)$/.test(w.n)) break;
      list = w.c;
    }
    const out = [];
    let curr = [], n = 0;
    for (const x of list) {
      const s = typeof x === 'string' ? x.length : size([x]);
      if (n + s > max && curr.length && typeof x !== 'string' && !/^(a|span|b|i|em|strong)$/.test(x.n)) { out.push(curr); curr = []; n = 0; }
      curr.push(x); n += s;
    }
    if (curr.length) out.push(curr);
    return out;
  }
  function buildToc(entries, resolve) {   // entries: [{ text, level, parent, target }]
    const nodes = entries.map(e => { const href = resolve(e); return href ? { title: (e.text || '').replace(/\s+/g, ' ').trim() || '…', href, children: [] } : null; });
    const top = [];
    entries.forEach((e, i) => {
      if (!nodes[i]) return;
      let p = e.parent;
      while (p !== undefined && p >= 0 && p < nodes.length && !nodes[p]) p = entries[p].parent;
      if (p !== undefined && p >= 0 && p < i && nodes[p]) nodes[p].children.push(nodes[i]); else top.push(nodes[i]);
    });
    return top;
  }
  function ncxEntries(recs, idx, enc) {
    const ix = readIndex(recs, idx, enc);
    return ix.entries.map(en => {
      const t = en.tags;
      return {
        pos: t[1] ? t[1][0] : undefined, fid: t[6] ? t[6][0] : undefined, off: t[6] ? t[6][1] : undefined,
        text: t[3] !== undefined ? ix.cncx[t[3][0]] || '' : '', level: t[4] ? t[4][0] : 0, parent: t[21] ? t[21][0] : undefined,
      };
    });
  }

  // ------------------------------------------------------------------ MOBI6
  function convertMobi6(recs, h, meta, imgs, log) {
    const enc = encName(h);
    const raw = readText(recs, 0, h);
    let bs = E.binString(raw);
    // Bağlantı hedefleri: filepos= öznitelikleri + NCX konumları
    const targets = new Set();
    bs.replace(/filepos\s*=\s*["']?0*(\d+)/gi, (m, n) => { targets.add(+n); return m; });
    const ncx = h.ncx !== NONE ? ncxEntries(recs, h.ncx, enc) : [];
    for (const e of ncx) if (e.pos !== undefined) targets.add(e.pos);
    const sorted = [...targets].filter(p => p >= 0 && p <= bs.length).sort((a, b) => a - b);
    const pieces = [];
    let last = 0;
    for (let p0 of sorted) {
      let p = p0;
      const lt = bs.lastIndexOf('<', p - 1), gt = bs.lastIndexOf('>', p - 1);
      if (lt > gt && lt >= last) p = lt;                                       // etiketin ortası → etiketin başı
      if (enc === 'utf-8') while (p > last && (bs.charCodeAt(p) & 0xC0) === 0x80) p--;  // çok baytlı karakterin ortası
      const pb = /^<mbp:pagebreak[^>]*>/i.exec(bs.slice(p, p + 64));
      if (pb) p += pb[0].length;                                               // sayfa sonundan sonraki bölüme ait
      if (p < last) p = last;
      pieces.push(bs.slice(last, p), '<a id="fp' + p0 + '"></a>');
      last = p;
    }
    pieces.push(bs.slice(last));
    bs = pieces.join('');
    let html = E.decode(E.binBytes(bs), enc);
    const bm = /<body[^>]*>/i.exec(html);
    if (bm) html = html.slice(bm.index + bm[0].length);
    const be = html.search(/<\/body\s*>(?![\s\S]*<\/body)/i);
    if (be >= 0) html = html.slice(0, be);
    const segs = html.split(/<mbp:pagebreak[^>]*>/i);
    // Bölümler
    const chapters = [], anchorFile = {}, pending = [];
    for (const seg of segs) {
      const nodes = E.parse(seg, { html: true });
      const ids = E.findAll(nodes, x => x.a.id !== undefined).map(x => x.a.id);
      if (!hasContent(nodes)) { pending.push(...ids); continue; }
      for (const part of splitBig(nodes, 120000)) {
        const href = 'text/ch' + String(chapters.length + 1).padStart(4, '0') + '.xhtml';
        for (const id of pending) anchorFile[id] = href;
        pending.length = 0;
        for (const x of E.findAll(part, x => x.a.id !== undefined)) anchorFile[x.a.id] = anchorFile[x.a.id] || href;
        chapters.push({ href, nodes: part });
      }
    }
    if (pending.length && chapters.length) for (const id of pending) anchorFile[id] = chapters[chapters.length - 1].href;
    const usedImgs = new Set();
    const out = chapters.map((ch, i) => {
      const body = E.serialize(ch.nodes, {
        onElement(el) {
          legacyAttrs(el);
          const a = el.a;
          if (a.filepos !== undefined) {
            const id = 'fp' + parseInt(a.filepos, 10), f = anchorFile[id];
            if (f) a.href = (f === ch.href ? '' : E.relPath(ch.href, f)) + '#' + id;
            delete a.filepos;
          }
          if (el.n === 'img') {
            const n = parseInt(a.recindex || a.hirecindex || a.lorecindex, 10);
            const im = imgs[n - 1];
            if (!im) return 'drop';
            usedImgs.add(im.href);
            a.src = E.relPath(ch.href, im.href);
            if (a.alt === undefined) a.alt = '';
            delete a.recindex; delete a.hirecindex; delete a.lorecindex;
            for (const k of ['width', 'height']) if (a[k] !== undefined && !/^\d+$/.test(a[k])) delete a[k];
          }
          if (el.n === 'a' && a.name !== undefined && a.id === undefined) { a.id = a.name; }
          delete a.name;
        },
      });
      const title = firstHeading(ch.nodes);
      return { href: ch.href, title, xhtml: E.xhtml({ title: title || meta.title, lang: meta.language, css: ['../css/mobi.css'], body }) };
    });
    // İçindekiler: NCX, yoksa başlıklar
    let toc = buildToc(ncx, e => { const id = 'fp' + e.pos, f = anchorFile[id]; return f ? f + '#' + id : null; });
    if (!toc.length) toc = out.map((c, i) => ({ title: c.title || 'Bölüm ' + (i + 1), href: c.href })).filter((c, i) => out[i].title || out.length < 60);
    const css = 'body { margin: 0; } img { max-width: 100%; height: auto; } p { margin: 0; text-indent: 1.5em; } blockquote { margin: 0.5em 1.5em; }';
    return { chapters: out, toc, css: [{ href: 'css/mobi.css', data: css }], usedImgs };
  }

  // ------------------------------------------------------------------ KF8 / AZW3
  function convertKF8(recs, base, h, meta, imgs, log) {
    const enc = encName(h);
    const raw = readText(recs, base, h);
    const bsAll = E.binString(raw);
    // Akışlar (FDST): 0 = metin, diğerleri CSS/SVG
    let starts = [0];
    const fd = h.fdst !== NONE ? recs[base + h.fdst] : null;
    if (fd && ascii(fd, 0, 4) === 'FDST') {
      const n = u32(fd, 8);
      starts = [];
      for (let i = 0; i < n; i++) starts.push(u32(fd, 12 + i * 8));
    }
    const flows = starts.map((s, i) => bsAll.slice(s, i + 1 < starts.length ? starts[i + 1] : bsAll.length));
    const text = flows[0] || '';
    // İskelet + parçalar
    const skel = readIndex(recs, h.skel !== NONE ? base + h.skel : NONE, enc).entries
      .map(e => ({ count: e.tags[1] ? e.tags[1][0] : 0, pos: e.tags[6] ? e.tags[6][0] : 0, len: e.tags[6] ? e.tags[6][1] : 0 }));
    const fragIx = readIndex(recs, h.frag !== NONE ? base + h.frag : NONE, enc);
    const frags = fragIx.entries.map(e => ({ insert: parseInt(e.name, 10), file: e.tags[3] ? e.tags[3][0] : 0, pos: e.tags[6] ? e.tags[6][0] : 0, len: e.tags[6] ? e.tags[6][1] : 0 }));
    const parts = [];
    if (skel.length) {
      let fp = 0;
      skel.forEach((s, fi) => {
        let skeleton = text.slice(s.pos, s.pos + s.len), basePtr = s.pos + s.len;
        for (let k = 0; k < s.count && fp < frags.length; k++, fp++) {
          const f = frags[fp];
          const slice = text.slice(basePtr, basePtr + f.len);
          let ins = f.insert - s.pos;
          if (!(ins >= 0 && ins <= skeleton.length)) ins = skeleton.length;
          skeleton = skeleton.slice(0, ins) + slice + skeleton.slice(ins);
          basePtr += f.len;
        }
        parts.push({ bs: skeleton, start: s.pos, end: basePtr, href: 'text/part' + String(fi).padStart(4, '0') + '.xhtml' });
      });
    } else parts.push({ bs: text, start: 0, end: text.length, href: 'text/part0000.xhtml' });
    // kindle:pos:fid:XXXX:off:YYYYYYYYYY → dosya#kimlik
    const posCache = {};
    const resolvePos = (fid, off) => {
      const key = fid + ':' + off;
      if (key in posCache) return posCache[key];
      let r = null;
      const f = frags[fid];
      let pos = f ? f.insert + off : off;
      let part = parts.find(p => pos >= p.start && pos < p.end);
      if (!part && f) { pos = f.pos + off; part = parts.find(p => pos >= p.start && pos < p.end); }
      if (part) {
        const tb = part.bs;
        let np = pos - part.start;
        const gt = tb.indexOf('>', np), lt = tb.indexOf('<', np);
        if (lt === np || (gt >= 0 && (lt < 0 || gt < lt))) np = gt + 1;
        // np'den önceki son id/name taşıyan etiket
        let id = '';
        let k = np;
        for (let guard = 0; guard < 4000; guard++) {
          const e = tb.lastIndexOf('<', k - 1);
          if (e < 0) break;
          const tag = tb.slice(e, tb.indexOf('>', e) + 1 || k);
          if (/^<(body|head)[\s>]/i.test(tag)) break;
          const m = /^<[^>]*\s(?:id|name)\s*=\s*['"]([^'"]*)['"]/i.exec(tag);
          if (m && tag[1] !== '/' && !/^<(meta|link|param|input)[\s/>]/i.test(tag) && (!/\sname\s*=/i.test(m[0]) || /^<a[\s>]/i.test(tag) || /\sid\s*=/i.test(m[0]))) { id = m[1]; break; }
          k = e;
        }
        r = part.href + (id ? '#' + E.decode(E.binBytes(id), enc) : '');
      }
      return (posCache[key] = r);
    };
    const resolveKindle = (u, from) => {
      let m = /^kindle:pos:fid:([0-9A-Va-v]{1,4}):off:([0-9A-Va-v]{1,10})/.exec(u);
      if (m) { const t = resolvePos(b32(m[1]), b32(m[2])); if (!t) return null; const [f, frag] = t.split('#'); return (f === from ? '' : E.relPath(from, f)) + (frag ? '#' + frag : ''); }
      m = /^kindle:embed:([0-9A-Va-v]{1,4})/.exec(u);
      if (m) { const im = imgs[b32(m[1]) - 1]; return im ? E.relPath(from, im.href) : null; }
      m = /^kindle:flow:([0-9A-Va-v]{1,4})/.exec(u);
      if (m) { const ff = flowFiles[b32(m[1])]; return ff ? E.relPath(from, ff) : null; }
      return u;
    };
    // CSS / SVG akışları
    const flowFiles = {}, flowSvg = {}, resources = [];
    flows.forEach((f, i) => {
      if (i === 0) return;
      const s = E.decode(E.binBytes(f), enc);
      if (/^\s*(<\?xml[^>]*>\s*)?(<!--[\s\S]*?-->\s*)*(<!DOCTYPE[^>]*>\s*)?<svg[\s>]/i.test(s)) {
        const href = 'img/flow' + String(i).padStart(5, '0') + '.svg';
        flowFiles[i] = href;
        flowSvg[i] = s;
        resources.push({ href, data: '<?xml version="1.0" encoding="utf-8"?>\n' + E.serialize(E.parse(s, { html: false }), { onElement: el => { for (const k of ['href', 'xlink:href']) if (el.a[k] && /^kindle:/.test(el.a[k])) { const r = resolveKindle(el.a[k], href); if (r) el.a[k] = r; else delete el.a[k]; } } }) });
      } else {
        const href = 'css/flow' + String(i).padStart(5, '0') + '.css';
        flowFiles[i] = href;
        resources.push({ href, data: E.cleanCss(s, u => (/^kindle:/.test(u) ? resolveKindle(u, href) : u)) });
      }
    });
    // Bölümler
    const usedImgs = new Set();
    const chapters = parts.map((p, pi) => {
      const src = E.decode(E.binBytes(p.bs), enc);
      const nodes = E.parse(src, { html: true });
      const head = E.find(nodes, x => x.n === 'head');
      const body = E.find(nodes, x => x.n === 'body');
      const css = [];
      let style = '';
      if (head) {
        for (const l of E.findAll(head.c, x => x.n === 'link')) {
          if (!/stylesheet/i.test(l.a.rel || '') && !/css/.test(l.a.type || '') && !/mime=text\/css/.test(l.a.href || '')) continue;
          const r = l.a.href && /^kindle:/.test(l.a.href) ? resolveKindle(l.a.href, p.href) : null;
          if (r && /\.css$/.test(r)) css.push(r);
        }
        for (const st of E.findAll(head.c, x => x.n === 'style')) style += E.cleanCss(E.text(st.c), u => (/^kindle:/.test(u) ? resolveKindle(u, p.href) : null)) + '\n';
      }
      const titleEl = head && E.find(head.c, x => x.n === 'title');
      const bodyNodes = body ? body.c : nodes.filter(x => typeof x === 'string' || x.n !== 'head');
      const html = E.serialize(bodyNodes, {
        onElement(el) {
          let a = el.a;
          delete a.aid;
          // <img src="kindle:flow:…?mime=image/svg+xml"> → satır içi SVG (resim olarak yüklenen SVG kendi resimlerini gösteremez)
          const fm = el.n === 'img' && /^kindle:flow:([0-9A-Va-v]{1,4})/.exec(a.src || '');
          if (fm && flowSvg[b32(fm[1])]) {
            const svg = E.find(E.parse(flowSvg[b32(fm[1])], { html: false }), x => x.n === 'svg');
            if (svg) { el.n = 'svg'; el.a = a = Object.assign({}, svg.a, a.class ? { class: a.class } : {}); el.c = svg.c; return; }
          }
          for (const k of ['src', 'href', 'xlink:href', 'poster']) {
            if (a[k] && /^kindle:/i.test(a[k])) {
              const r = resolveKindle(a[k], p.href);
              if (r === null) { if (el.n === 'img' || el.n === 'image') return 'drop'; delete a[k]; } else a[k] = r;
              if (r && /^\.\.\/img\//.test(r)) usedImgs.add(r.slice(3));
            }
          }
          if (a.style && /kindle:/.test(a.style)) a.style = E.cleanCss(a.style, u => (/^kindle:/.test(u) ? resolveKindle(u, p.href) : null));
          if (el.n === 'img' && a.alt === undefined) a.alt = '';
          legacyAttrs(el);
        },
      });
      const title = firstHeading(bodyNodes) || (titleEl ? E.text(titleEl.c).trim() : '');
      return { href: p.href, title, empty: !hasContent(bodyNodes), xhtml: E.xhtml({ title: title || meta.title, lang: meta.language, css, style: style.trim(), body: html, bodyAttrs: body ? body.a : {} }) };
    });
    // İçindekiler: NCX dizini
    const ncx = h.ncx !== NONE ? ncxEntries(recs, base + h.ncx, enc) : [];
    let toc = buildToc(ncx, e => {
      if (e.fid === undefined) return null;
      return resolvePos(e.fid, e.off);
    });
    if (!toc.length) toc = chapters.filter(c => c.title).map(c => ({ title: c.title, href: c.href }));
    return { chapters, toc, css: resources, usedImgs };
  }

  // ------------------------------------------------------------------ düz PalmDOC (TEXtREAd)
  function convertPalmText(recs, h, meta) {
    const s = E.decode(readText(recs, 0, h), 'windows-1252').replace(/\r\n?/g, '\n');
    const paras = s.split(/\n\s*\n|\n(?=\s)/).map(p => p.trim()).filter(Boolean);
    const chapters = [];
    for (let i = 0, n = 0; i < paras.length; i += 300, n++) {
      const body = paras.slice(i, i + 300).map(p => '<p>' + E.esc(p.replace(/\n/g, ' ')) + '</p>').join('\n');
      chapters.push({ href: 'text/ch' + String(n + 1).padStart(4, '0') + '.xhtml', title: 'Bölüm ' + (n + 1), xhtml: E.xhtml({ title: meta.title, lang: meta.language, body }) });
    }
    return { chapters, toc: [], css: [], usedImgs: new Set() };
  }

  // ------------------------------------------------------------------ giriş
  const LOCALE = { 9: 'en', 0x1F: 'tr', 7: 'de', 0x0C: 'fr', 0x0A: 'es', 0x10: 'it', 0x19: 'ru', 0x13: 'nl', 0x16: 'pt', 0x15: 'pl', 0x11: 'ja', 0x04: 'zh', 0x01: 'ar', 0x0D: 'he', 0x1D: 'sv', 0x06: 'da', 0x14: 'no', 0x0B: 'fi', 0x0E: 'hu', 0x05: 'cs', 0x08: 'el' };
  function sniff(b) {
    const t = ascii(b, 60, 8);
    return t === 'BOOKMOBI' || t === 'TEXtREAd';
  }
  async function convert(input) {
    try { return await convertInner(input); } catch (e) {
      const m = String(e && e.message || e);
      if (/[çğıöşüÇĞİÖŞÜ]/.test(m)) throw e;   // kendi (Türkçe) iletilerimiz
      if (input.log) input.log('mobi: ' + m);
      throw new Error(ERR_BAD);
    }
  }
  async function convertInner(input) {
    const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
    const log = input.log || (() => {});
    const kind = ascii(bytes, 60, 8);
    if (ascii(bytes, 0, 8).indexOf('DRMION') >= 0 || ascii(bytes, 0, 4) === '\xeaDRM') throw new Error(ERR_DRM);
    if (ascii(bytes, 0, 4) === 'CONT' || ascii(bytes, 0, 2) === 'PK') throw new Error('Bu bir KFX (yeni Kindle) dosyası; Mürekkep yalnızca MOBI ve AZW3 Kindle dosyalarını açabilir.');
    if (kind !== 'BOOKMOBI' && kind !== 'TEXtREAd') throw new Error(ERR_BAD);
    const recs = palmRecords(bytes);
    const h0 = parseHeader(recs[0]);
    if (h0.encryption !== 0) throw new Error(ERR_DRM);
    // Birleşik dosya: EXTH 121 KF8 sınırını verir.
    let kf8 = null, kbase = 0;
    if (h0.isMobi && h0.version >= 8) { kf8 = h0; kbase = 0; }
    else if (h0.isMobi) {
      const bnd = exthNum(h0, 121);
      if (bnd !== NONE && bnd > 0 && bnd < recs.length && ascii(recs[bnd - 1], 0, 8) === 'BOUNDARY') {
        try { const hk = parseHeader(recs[bnd]); if (hk.isMobi && hk.version >= 8) { kf8 = hk; kbase = bnd; } } catch (_) {}
      }
    }
    if (kf8 && kf8.encryption !== 0) throw new Error(ERR_DRM);
    if (kf8 && kbase && input.options && input.options.mobi6) kf8 = null;   // test: birleşik dosyada MOBI6 kısmını zorla
    const hm = kf8 || h0;   // üst veri için tercih edilen başlık
    const pick = t => exthStr(hm, t).concat(hm === h0 ? [] : exthStr(h0, t));
    let title = pick(503)[0] || (hm.fullName ? E.decode(hm.fullName, encName(hm)).trim() : '') || ascii(bytes, 0, 32).replace(/\0.*$/, '').replace(/_/g, ' ').trim();
    const authors = [...new Set(exthStr(hm, 100).length ? exthStr(hm, 100) : exthStr(h0, 100))];
    let language = (pick(524)[0] || '').replace(/_/g, '-').trim();
    if (!language && hm.locale !== undefined && hm.locale !== NONE) language = LOCALE[hm.locale & 0xFF] || '';
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(language)) language = '';
    const description = (pick(103)[0] || '').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
    const meta = { title, language: language || 'en' };

    let res = null, imgs = {}, coverHdr = null;
    if (kf8) {
      try {
        const first = kf8.firstResource !== NONE ? kf8.firstResource + kbase : NONE;
        imgs = collectImages(recs, first, recs.length);
        res = convertKF8(recs, kbase, kf8, meta, imgs, log);
        if (!res.chapters.some(c => !c.empty)) res = null;
      } catch (e) {
        if (!kbase) throw e;
        log('KF8 kısmı okunamadı, MOBI6 deneniyor: ' + e.message);
        res = null;
      }
      if (res) { coverHdr = kf8; log('KF8 (AZW3) bölümü dönüştürüldü'); }
    }
    if (!res) {
      if (!h0.isMobi) res = convertPalmText(recs, h0, meta);
      else {
        imgs = collectImages(recs, h0.firstResource, kbase ? kbase - 1 : recs.length);
        res = convertMobi6(recs, h0, meta, imgs, log);
        coverHdr = h0; log('MOBI6 bölümü dönüştürüldü');
      }
    }
    // Kapak
    let cover = '', coverPage = false;
    if (coverHdr && coverHdr.isMobi) {
      let off = exthNum(coverHdr, 201);
      if (off === NONE) off = exthNum(h0, 201);
      if (off === NONE) off = exthNum(coverHdr, 202);
      if (off !== NONE && imgs[off]) {
        cover = imgs[off].href;
        const firstCh = res.chapters.find(c => !c.empty) || res.chapters[0];
        coverPage = !(firstCh && firstCh.xhtml.indexOf(cover) >= 0);
      }
    }
    // Yalnızca kullanılan resimler + kapak
    const resources = res.css.slice();
    for (const k in imgs) { const im = imgs[k]; if (res.usedImgs.has(im.href) || im.href === cover) resources.push(im); }
    const chapters = res.chapters.filter(c => !c.empty || res.chapters.length === 1);
    const files = E.build({ title, author: authors, language: meta.language, description, chapters, resources, cover, coverPage, toc: res.toc });
    return { title, author: authors.join(', '), language: language, files };
  }

  const def = { id: 'mobi', name: 'Kindle (MOBI/AZW3)', exts: ['.mobi', '.azw3', '.azw', '.prc', '.pdb'], sniff, convert,
    _test: { palmRecords, parseHeader, palmdoc, trimTrailing } };
  if (C && C.register) C.register(def);
  root.MurekkepMobi = def;
  if (typeof module === 'object' && module.exports) module.exports = def;
})(typeof globalThis !== 'undefined' ? globalThis : this);
