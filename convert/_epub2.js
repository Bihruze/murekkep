'use strict';
// Belge/çizgi roman dönüştürücülerinin ortak yardımcıları (cbz, docx, odt, html, rtf).
// Saf JavaScript: DOM, TextDecoder, atob, Node API'si kullanılmaz (JavaScriptCore'da da çalışır).
//   metin çözme (UTF-8/16, cp1252, cp1254, cp1251, ISO-8859-1/9), base64, XHTML kaçışı,
//   hoşgörülü XML/HTML ayrıştırıcı, resim boyutu (PNG/JPEG/GIF/WebP/BMP),
//   bölümleme + iç bağlantı çözümü, EPUB 3 ağacı kurucu (OPF + nav + NCX).
(function (root) {
  // ---------------------------------------------------------------- metin çözme
  const C1252 = [0x20AC, -1, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, -1, 0x017D, -1,
    -1, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, -1, 0x017E, 0x0178];
  const T1252 = [], T1254 = [], T1251 = [], TL1 = [], TL9 = [];
  for (let i = 0; i < 128; i++) TL1[i] = 0x80 + i;
  for (let i = 0; i < 128; i++) T1252[i] = i < 32 ? (C1252[i] < 0 ? 0xFFFD : C1252[i]) : 0x80 + i;
  const TR = { 0x50: 0x011E, 0x5D: 0x0130, 0x5E: 0x015E, 0x70: 0x011F, 0x7D: 0x0131, 0x7E: 0x015F };
  for (let i = 0; i < 128; i++) { T1254[i] = TR[i] || T1252[i]; TL9[i] = TR[i] || TL1[i]; }
  T1254[0x0E] = T1254[0x1E] = 0xFFFD; T1254[0x0A] = 0x0160; T1254[0x1A] = 0x0161;   // 0x8A Š, 0x9A š; 0x8E/0x9E tanımsız
  const C1251 = [0x0402, 0x0403, 0x201A, 0x0453, 0x201E, 0x2026, 0x2020, 0x2021, 0x20AC, 0x2030, 0x0409, 0x2039, 0x040A, 0x040C, 0x040B, 0x040F,
    0x0452, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0xFFFD, 0x2122, 0x0459, 0x203A, 0x045A, 0x045C, 0x045B, 0x045F,
    0x00A0, 0x040E, 0x045E, 0x0408, 0x00A4, 0x0490, 0x00A6, 0x00A7, 0x0401, 0x00A9, 0x0404, 0x00AB, 0x00AC, 0x00AD, 0x00AE, 0x0407,
    0x00B0, 0x00B1, 0x0406, 0x0456, 0x0491, 0x00B5, 0x00B6, 0x00B7, 0x0451, 0x2116, 0x0454, 0x00BB, 0x0458, 0x0405, 0x0455, 0x0457];
  for (let i = 0; i < 128; i++) T1251[i] = i < 64 ? C1251[i] : 0x0410 + (i - 64);
  const TABLES = { 'windows-1252': T1252, 'windows-1254': T1254, 'windows-1251': T1251, 'iso-8859-1': TL1, 'iso-8859-9': TL9 };

  function normEnc(e) {
    e = String(e || '').trim().toLowerCase().replace(/^x-/, '');
    if (/^(utf-?8|unicode-1-1-utf-8)$/.test(e)) return 'utf-8';
    if (/^utf-?16(le)?$|^ucs-2$|^unicode$/.test(e)) return 'utf-16le';
    if (/^utf-?16be$/.test(e)) return 'utf-16be';
    if (/^(windows-|cp|win)?1254$|turkish/.test(e)) return 'windows-1254';
    if (/^(windows-|cp|win)?1251$|cyrillic/.test(e)) return 'windows-1251';
    if (/^(iso-?8859-?9|latin5|l5)$/.test(e)) return 'iso-8859-9';
    if (/^(iso-?8859-?1|latin1|l1|us-ascii|ascii)$/.test(e)) return 'windows-1252';   // WHATWG: latin1 = cp1252
    if (/^(windows-|cp|win)?1252$/.test(e)) return 'windows-1252';
    return '';
  }

  function utf8(b, start, end) {
    start = start || 0; end = end == null ? b.length : end;
    const out = []; let s = '';
    for (let i = start; i < end;) {
      const c = b[i++];
      let cp;
      if (c < 0x80) cp = c;
      else if (c >= 0xC2 && c < 0xE0 && i < end && (b[i] & 0xC0) === 0x80) cp = ((c & 0x1F) << 6) | (b[i++] & 0x3F);
      else if (c >= 0xE0 && c < 0xF0 && i + 1 < end && (b[i] & 0xC0) === 0x80 && (b[i + 1] & 0xC0) === 0x80) {
        cp = ((c & 0x0F) << 12) | ((b[i] & 0x3F) << 6) | (b[i + 1] & 0x3F); i += 2;
        if (cp < 0x800 || (cp >= 0xD800 && cp < 0xE000)) cp = 0xFFFD;
      } else if (c >= 0xF0 && c < 0xF5 && i + 2 < end && (b[i] & 0xC0) === 0x80 && (b[i + 1] & 0xC0) === 0x80 && (b[i + 2] & 0xC0) === 0x80) {
        cp = ((c & 0x07) << 18) | ((b[i] & 0x3F) << 12) | ((b[i + 1] & 0x3F) << 6) | (b[i + 2] & 0x3F); i += 3;
        if (cp < 0x10000 || cp > 0x10FFFF) cp = 0xFFFD;
      } else cp = 0xFFFD;
      if (cp > 0xFFFF) { cp -= 0x10000; out.push(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF)); } else out.push(cp);
      if (out.length > 8192) { s += String.fromCharCode.apply(null, out); out.length = 0; }
    }
    return s + String.fromCharCode.apply(null, out);
  }
  function validUtf8(b, limit) {
    const n = Math.min(b.length, limit || b.length);
    for (let i = 0; i < n;) {
      const c = b[i++];
      if (c < 0x80) continue;
      const k = c >= 0xF0 && c < 0xF5 ? 3 : c >= 0xE0 ? (c < 0xF0 ? 2 : -1) : c >= 0xC2 ? 1 : -1;
      if (k < 0) return false;
      for (let j = 0; j < k; j++, i++) { if (i >= n) return true; if ((b[i] & 0xC0) !== 0x80) return false; }
    }
    return true;
  }
  function single(b, table, start, end) {
    let s = ''; const out = [];
    for (let i = start || 0, e = end == null ? b.length : end; i < e; i++) {
      const c = b[i]; out.push(c < 0x80 ? c : table[c - 0x80]);
      if (out.length > 8192) { s += String.fromCharCode.apply(null, out); out.length = 0; }
    }
    return s + String.fromCharCode.apply(null, out);
  }
  function utf16(b, le, start) {
    let s = ''; const out = [];
    for (let i = start || 0; i + 1 < b.length; i += 2) {
      out.push(le ? b[i] | (b[i + 1] << 8) : (b[i] << 8) | b[i + 1]);
      if (out.length > 8192) { s += String.fromCharCode.apply(null, out); out.length = 0; }
    }
    return s + String.fromCharCode.apply(null, out);
  }
  /** Baytları metne çevir. enc verilmezse: BOM → geçerli UTF-8 → (Türkçe harf baytları varsa) cp1254 → cp1252. */
  function decode(b, enc) {
    if (typeof b === 'string') return b;
    if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) return utf8(b, 3);
    if (b[0] === 0xFF && b[1] === 0xFE) return utf16(b, true, 2);
    if (b[0] === 0xFE && b[1] === 0xFF) return utf16(b, false, 2);
    let e = normEnc(enc);
    if (!e) e = validUtf8(b) ? 'utf-8' : guess8bit(b);
    if (e === 'utf-8') return utf8(b);
    if (e === 'utf-16le') return utf16(b, true);
    if (e === 'utf-16be') return utf16(b, false);
    return single(b, TABLES[e] || T1252);
  }
  function guess8bit(b) {
    // cp1252 ile cp1254 yalnızca ğ ı ş Ğ İ Ş konumlarında ayrılır; bu baytlar Batı dillerinde çok seyrek (ð ý þ).
    let tr = 0, cyr = 0, hi = 0;
    for (let i = 0; i < b.length && i < 200000; i++) {
      const c = b[i]; if (c < 0x80) continue; hi++;
      if (c === 0xF0 || c === 0xFD || c === 0xFE || c === 0xD0 || c === 0xDD || c === 0xDE) tr++;
      if (c >= 0xC0) cyr++;
    }
    if (hi > 20 && cyr / hi > 0.9 && tr / hi < 0.2) return 'windows-1251';
    return tr ? 'windows-1254' : 'windows-1252';
  }
  /** Windows kod sayfası numarası (RTF \ansicpg, \fcharset) → çözücü. */
  function codepage(n) { return { 1252: 'windows-1252', 1254: 'windows-1254', 1251: 'windows-1251', 28599: 'iso-8859-9', 28591: 'iso-8859-1', 65001: 'utf-8' }[n] || ''; }
  /** Tek baytı kod sayfasına göre karaktere çevir. */
  function byteChar(c, enc) { if (c < 0x80) return String.fromCharCode(c); const t = TABLES[normEnc(enc)] || T1252; return String.fromCharCode(t[c - 0x80]); }

  function utf8Encode(s) {
    const out = [];
    for (let i = 0; i < s.length; i++) {
      let c = s.charCodeAt(i);
      if (c >= 0xD800 && c < 0xDC00 && i + 1 < s.length) { const d = s.charCodeAt(i + 1); if (d >= 0xDC00 && d < 0xE000) { c = 0x10000 + ((c - 0xD800) << 10) + (d - 0xDC00); i++; } }
      if (c < 0x80) out.push(c);
      else if (c < 0x800) out.push(0xC0 | (c >> 6), 0x80 | (c & 63));
      else if (c < 0x10000) out.push(0xE0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
      else out.push(0xF0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    }
    return new Uint8Array(out);
  }

  // ---------------------------------------------------------------- base64 / hex
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const B64R = new Int16Array(128).fill(-1);
  for (let i = 0; i < 64; i++) B64R[B64.charCodeAt(i)] = i;
  B64R[45] = 62; B64R[95] = 63;   // base64url
  function b64decode(s) {
    const out = new Uint8Array(Math.floor(s.length * 3 / 4) + 3);
    let n = 0, acc = 0, bits = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i); const v = c < 128 ? B64R[c] : -1;
      if (v < 0) { if (c === 61) break; continue; }
      acc = (acc << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xFF; }
    }
    return out.subarray(0, n);
  }
  function hexdecode(s) {
    const out = new Uint8Array(s.length >> 1); let n = 0, hi = -1;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i);
      const v = c >= 48 && c <= 57 ? c - 48 : c >= 97 && c <= 102 ? c - 87 : c >= 65 && c <= 70 ? c - 55 : -1;
      if (v < 0) continue;
      if (hi < 0) hi = v; else { out[n++] = (hi << 4) | v; hi = -1; }
    }
    return out.subarray(0, n);
  }

  // ---------------------------------------------------------------- XHTML kaçışı
  // XML 1.0'da geçersiz karakterler (denetim karakterleri, yalnız vekil çiftleri, U+FFFE/FFFF) atılır.
  const BAD = /[\u0000-\u0008\u000B\u000C\u000E-\u001F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(^|[^\uD800-\uDBFF])[\uDC00-\uDFFF]/g;
  function clean(s) { return String(s == null ? '' : s).replace(BAD, '$1'); }
  function esc(s) { return clean(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escAttr(s) { return esc(s).replace(/"/g, '&quot;').replace(/[\t\n\r]/g, ' '); }
  /** XML kimliği (NCName) olarak güvenli dize. */
  function xmlId(s, fallback) {
    let t = String(s || '').replace(/[^A-Za-z0-9_.\-À-￯]/g, '_');
    if (!/^[A-Za-z_À-￯]/.test(t)) t = (fallback || 'id') + '_' + t;
    return t;
  }

  // ---------------------------------------------------------------- XML / HTML ayrıştırıcı
  const ENT = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', shy: '­', copy: '©', reg: '®', trade: '™',
    hellip: '…', mdash: '—', ndash: '–', lsquo: '‘', rsquo: '’', sbquo: '‚', ldquo: '“', rdquo: '”', bdquo: '„', laquo: '«', raquo: '»',
    bull: '•', middot: '·', deg: '°', plusmn: '±', times: '×', divide: '÷', para: '¶', sect: '§', euro: '€', pound: '£', yen: '¥', cent: '¢',
    iexcl: '¡', iquest: '¿', dagger: '†', Dagger: '‡', permil: '‰', prime: '′', Prime: '″', larr: '←', rarr: '→', uarr: '↑', darr: '↓',
    harr: '↔', ensp: ' ', emsp: ' ', thinsp: ' ', zwnj: '‌', zwj: '‍', lrm: '‎', rlm: '‏',
    frac12: '½', frac14: '¼', frac34: '¾', sup1: '¹', sup2: '²', sup3: '³', ordf: 'ª', ordm: 'º', micro: 'µ', not: '¬', macr: '¯',
    acute: '´', cedil: '¸', uml: '¨', brvbar: '¦', curren: '¤', alpha: 'α', beta: 'β', gamma: 'γ', delta: 'δ', pi: 'π', mu: 'μ',
    Alpha: 'Α', Beta: 'Β', Omega: 'Ω', omega: 'ω', sigma: 'σ', lambda: 'λ', theta: 'θ', infin: '∞', ne: '≠', le: '≤', ge: '≥', minus: '−',
    hearts: '♥', spades: '♠', clubs: '♣', diams: '♦', loz: '◊', oline: '‾', frasl: '⁄', szlig: 'ß', OElig: 'Œ', oelig: 'œ', Scaron: 'Š',
    scaron: 'š', Yuml: 'Ÿ', fnof: 'ƒ', circ: 'ˆ', tilde: '˜', gbreve: 'ğ', Gbreve: 'Ğ', scedil: 'ş', Scedil: 'Ş', inodot: 'ı', imath: 'ı', Idot: 'İ' };
  const ACC = { grave: '̀', acute: '́', circ: '̂', tilde: '̃', uml: '̈', ring: '̊', cedil: '̧', slash: '' };
  function entity(name) {
    if (name[0] === '#') {
      const n = name[1] === 'x' || name[1] === 'X' ? parseInt(name.slice(2), 16) : parseInt(name.slice(1), 10);
      if (!(n > 0) || n > 0x10FFFF) return '�';
      if (n >= 0x80 && n < 0xA0) { const t = C1252[n - 0x80]; return String.fromCharCode(t > 0 ? t : 0xFFFD); }   // HTML: cp1252 düzeltmesi
      return String.fromCodePoint(n);
    }
    if (Object.prototype.hasOwnProperty.call(ENT, name)) return ENT[name];
    const m = /^([A-Za-z])(grave|acute|circ|tilde|uml|ring|cedil|slash)$/.exec(name);
    if (m) {
      if (m[2] === 'slash') return m[1] === 'O' ? 'Ø' : m[1] === 'o' ? 'ø' : null;
      if (m[1] === 'a' && m[2] === 'ring') return 'å';
      return (m[1] + ACC[m[2]]).normalize('NFC');
    }
    if (name === 'AElig') return 'Æ'; if (name === 'aelig') return 'æ'; if (name === 'ETH') return 'Ð'; if (name === 'eth') return 'ð';
    if (name === 'THORN') return 'Þ'; if (name === 'thorn') return 'þ';
    return null;
  }
  function unent(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#[0-9]{1,7}|#[xX][0-9a-fA-F]{1,6}|[A-Za-z][A-Za-z0-9]{1,31});?/g, (m, n) => { const r = entity(n); return r == null ? m : r; });
  }

  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'basefont', 'frame', 'keygen', 'isindex']);
  const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp', 'iframe', 'noembed', 'noframes', 'plaintext']);
  const PCLOSE = new Set(['address', 'article', 'aside', 'blockquote', 'div', 'dl', 'fieldset', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'header', 'hr', 'main', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul', 'figure', 'details', 'center', 'dir', 'menu', 'li', 'dd', 'dt']);
  const SCOPE = new Set(['table', 'ul', 'ol', 'dl', 'td', 'th', 'blockquote', 'div', 'body', 'html', 'section', 'article', 'li']);

  /**
   * Hoşgörülü ayrıştırıcı. Düğüm: { name, attrs: {}, children: [], parent } ya da metin: { text }.
   * opts.html: HTML kuralları (boş öğeler, ham metin öğeleri, örtük kapanışlar, adlar küçük harfe).
   */
  function parse(src, opts) {
    const html = !!(opts && opts.html);
    const top = { name: '#root', attrs: {}, children: [], parent: null };
    let cur = top; let i = 0; const n = src.length;
    const text = t => { if (!t) return; const last = cur.children[cur.children.length - 1]; if (last && last.text != null) last.text += t; else cur.children.push({ text: t }); };
    const open = name => { for (let c = cur; c; c = c.parent) if (c.name === name) return c; return null; };
    const closeTo = node => { cur = node.parent || top; };
    while (i < n) {
      const lt = src.indexOf('<', i);
      if (lt < 0) { text(unent(src.slice(i))); break; }
      if (lt > i) text(unent(src.slice(i, lt)));
      i = lt;
      if (src.startsWith('<!--', i)) { const e = src.indexOf('-->', i + 4); i = e < 0 ? n : e + 3; continue; }
      if (src.startsWith('<![CDATA[', i)) { const e = src.indexOf(']]>', i + 9); text(src.slice(i + 9, e < 0 ? n : e)); i = e < 0 ? n : e + 3; continue; }
      if (src[i + 1] === '?') { const e = src.indexOf('>', i + 2); i = e < 0 ? n : e + 1; continue; }
      if (src[i + 1] === '!') {   // DOCTYPE (iç alt küme dahil)
        let j = i + 2, depth = 0;
        for (; j < n; j++) { const c = src[j]; if (c === '[') depth++; else if (c === ']') depth--; else if (c === '>' && depth <= 0) break; }
        i = j + 1; continue;
      }
      if (src[i + 1] === '/') {
        const e = src.indexOf('>', i + 2); const raw = src.slice(i + 2, e < 0 ? n : e).trim();
        i = e < 0 ? n : e + 1;
        let name = raw.split(/\s/)[0]; if (html) name = name.toLowerCase();
        const node = open(name);
        if (node) {
          if (html && name !== cur.name) {   // kapsam dışına taşan kapanışı yok say (ör. </p> başka tabloda)
            let ok = true; for (let c = cur; c !== node; c = c.parent) if (SCOPE.has(c.name) && !SCOPE.has(name)) { ok = false; break; }
            if (!ok) continue;
          }
          closeTo(node);
        } else if (html && name === 'p') { cur.children.push({ name: 'p', attrs: {}, children: [], parent: cur }); }
        continue;
      }
      // Açılış etiketi
      const m = /^<([A-Za-z_][^\s/>]*)/.exec(src.slice(i, i + 200));
      if (!m) { text('<'); i++; continue; }
      let name = m[1]; if (html) name = name.toLowerCase();
      let j = i + m[0].length; const attrs = {}; let self = false;
      while (j < n) {
        while (j < n && /\s/.test(src[j])) j++;
        if (src[j] === '>') { j++; break; }
        if (src[j] === '/' && src[j + 1] === '>') { self = true; j += 2; break; }
        if (src[j] === '/') { j++; continue; }
        const am = /^[^\s=/>]+/.exec(src.slice(j, j + 300));
        if (!am) { j++; continue; }
        let an = am[0]; j += an.length; if (html) an = an.toLowerCase();
        while (j < n && /\s/.test(src[j])) j++;
        let val = '';
        if (src[j] === '=') {
          j++; while (j < n && /\s/.test(src[j])) j++;
          const q = src[j];
          if (q === '"' || q === "'") { const e = src.indexOf(q, j + 1); val = src.slice(j + 1, e < 0 ? n : e); j = e < 0 ? n : e + 1; }
          else { const vm = /^[^\s>]*/.exec(src.slice(j, j + 2000)); val = vm[0]; j += val.length; }
        }
        if (!(an in attrs)) attrs[an] = unent(val);
      }
      i = j;
      if (html) {
        if (name === 'p' || PCLOSE.has(name)) { const p = open('p'); if (p && !blockedBy(cur, p)) closeTo(p); }
        if (name === 'li') { const l = nearest(cur, 'li', ['ul', 'ol', 'menu']); if (l) closeTo(l); }
        if (name === 'dt' || name === 'dd') { const l = nearest(cur, 'dd', ['dl']) || nearest(cur, 'dt', ['dl']); if (l) closeTo(l); }
        if (name === 'tr') { const l = nearest(cur, 'tr', ['table']); if (l) closeTo(l); }
        if (name === 'td' || name === 'th') { const l = nearest(cur, 'td', ['tr', 'table']) || nearest(cur, 'th', ['tr', 'table']); if (l) closeTo(l); }
        if (name === 'option') { const l = nearest(cur, 'option', ['select']); if (l) closeTo(l); }
        if (/^h[1-6]$/.test(name) && /^h[1-6]$/.test(cur.name)) closeTo(cur);
      }
      const node = { name, attrs, children: [], parent: cur };
      cur.children.push(node);
      if (html && VOID.has(name)) continue;
      if (self) continue;
      if (html && RAW.has(name)) {
        const re = new RegExp('</' + name + '\\s*>', 'i'); const rest = src.slice(i); const mm = re.exec(rest);
        const body = rest.slice(0, mm ? mm.index : rest.length);
        if (body) node.children.push({ text: name === 'title' || name === 'textarea' ? unent(body) : body });
        i += mm ? mm.index + mm[0].length : rest.length;
        continue;
      }
      cur = node;
    }
    return top;
  }
  function nearest(cur, name, stops) { for (let c = cur; c && c.name !== '#root'; c = c.parent) { if (c.name === name) return c; if (stops.indexOf(c.name) >= 0) return null; } return null; }
  function blockedBy(cur, p) { for (let c = cur; c && c !== p; c = c.parent) if (c.name === 'button' || SCOPE.has(c.name)) return true; return false; }

  // Ağaç yardımcıları (adlar ön ekli: "w:p").
  const kids = (n, name) => (n && n.children ? n.children.filter(c => c.name && (name == null || c.name === name)) : []);
  const kid = (n, name) => { if (n && n.children) for (const c of n.children) if (c.name === name) return c; return null; };
  function find(n, name) { if (!n || !n.children) return null; for (const c of n.children) { if (c.name === name) return c; const r = find(c, name); if (r) return r; } return null; }
  function findAll(n, name, out) { out = out || []; if (n && n.children) for (const c of n.children) { if (c.name === name) out.push(c); findAll(c, name, out); } return out; }
  function textOf(n) { if (!n) return ''; if (n.text != null) return n.text; let s = ''; for (const c of n.children) s += textOf(c); return s; }
  /** Ön eki ne olursa olsun yerel ada göre (ör. "dc:title", "title"). */
  function findLocal(n, local) { if (!n || !n.children) return null; for (const c of n.children) { if (c.name && (c.name === local || c.name.endsWith(':' + local))) return c; const r = findLocal(c, local); if (r) return r; } return null; }

  // ---------------------------------------------------------------- resimler
  function imageInfo(b) {
    if (!b || b.length < 12) return null;
    const u32 = o => ((b[o] << 24) | (b[o + 1] << 16) | (b[o + 2] << 8) | b[o + 3]) >>> 0;
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return { type: 'image/png', ext: 'png', w: u32(16), h: u32(20) };
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46) return { type: 'image/gif', ext: 'gif', w: b[6] | (b[7] << 8), h: b[8] | (b[9] << 8) };
    if (b[0] === 0xFF && b[1] === 0xD8) {
      let w = 0, h = 0;
      for (let o = 2; o + 9 < b.length;) {
        if (b[o] !== 0xFF) { o++; continue; }
        const m = b[o + 1];
        if (m === 0xFF) { o++; continue; }
        if (m === 0xD8 || m === 0x01 || (m >= 0xD0 && m <= 0xD7)) { o += 2; continue; }
        const len = (b[o + 2] << 8) | b[o + 3];
        if ((m >= 0xC0 && m <= 0xCF) && m !== 0xC4 && m !== 0xC8 && m !== 0xCC) { h = (b[o + 5] << 8) | b[o + 6]; w = (b[o + 7] << 8) | b[o + 8]; break; }
        if (m === 0xDA) break;
        o += 2 + len;
      }
      return { type: 'image/jpeg', ext: 'jpg', w, h };
    }
    if (b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) {
      const t = String.fromCharCode(b[12], b[13], b[14], b[15]); let w = 0, h = 0;
      if (t === 'VP8 ' && b.length > 30) { w = (b[26] | (b[27] << 8)) & 0x3FFF; h = (b[28] | (b[29] << 8)) & 0x3FFF; }
      else if (t === 'VP8L' && b.length > 25) { const v = b[21] | (b[22] << 8) | (b[23] << 16) | (b[24] << 24); w = (v & 0x3FFF) + 1; h = ((v >> 14) & 0x3FFF) + 1; }
      else if (t === 'VP8X' && b.length > 30) { w = 1 + (b[24] | (b[25] << 8) | (b[26] << 16)); h = 1 + (b[27] | (b[28] << 8) | (b[29] << 16)); }
      return { type: 'image/webp', ext: 'webp', w, h };
    }
    if (b[0] === 0x42 && b[1] === 0x4D && b.length > 26) {
      const i32 = o => b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24);
      return { type: 'image/bmp', ext: 'bmp', w: Math.abs(i32(18)), h: Math.abs(i32(22)) };
    }
    if (b[4] === 0x66 && b[5] === 0x74 && b[6] === 0x79 && b[7] === 0x70 && /^avi[fs]$/.test(String.fromCharCode(b[8], b[9], b[10], b[11]))) return { type: 'image/avif', ext: 'avif', w: 0, h: 0 };
    if (b[0] === 0x3C) { const head = utf8(b, 0, Math.min(b.length, 600)); if (/<svg[\s>]/i.test(head)) return { type: 'image/svg+xml', ext: 'svg', w: 0, h: 0 }; }
    return null;
  }

  // ---------------------------------------------------------------- yardımcılar
  /** Doğal sıralama karşılaştırması: "sayfa2" < "sayfa10". */
  function naturalCompare(a, b) {
    const ra = String(a).toLowerCase().match(/\d+|\D+/g) || [], rb = String(b).toLowerCase().match(/\d+|\D+/g) || [];
    for (let i = 0; i < Math.min(ra.length, rb.length); i++) {
      const x = ra[i], y = rb[i];
      if (x === y) continue;
      const dx = /^\d/.test(x), dy = /^\d/.test(y);
      if (dx && dy) { const d = parseInt(x, 10) - parseInt(y, 10); if (d) return d; if (x.length !== y.length) return x.length - y.length; continue; }
      return x < y ? -1 : 1;
    }
    return ra.length - rb.length || (a < b ? -1 : a > b ? 1 : 0);
  }
  /** Zip içi göreli yol çözümü: resolvePath('word/document.xml', '../media/a.png'). */
  function resolvePath(base, rel) {
    rel = String(rel || '').replace(/\\/g, '/');
    if (rel[0] === '/') return rel.slice(1);
    const parts = base.split('/'); parts.pop();
    for (const p of rel.split('/')) { if (p === '..') parts.pop(); else if (p !== '.' && p !== '') parts.push(p); }
    return parts.join('/');
  }
  function safeDecodeURI(s) { try { return decodeURIComponent(s); } catch (_) { return s; } }
  /** Büyük/küçük harf duyarsız zip girdisi bulma. */
  function zipGet(files, path) {
    if (files.has(path)) return files.get(path);
    const n = s => s.normalize('NFC').toLowerCase();
    const p = n(safeDecodeURI(path)), q = n(path);
    for (const [k, v] of files) { const kk = n(k); if (kk === p || kk === q) return v; }
    return null;
  }
  function hash(b) {   // FNV-1a, kimlik üretimi için (kriptografik değil)
    let h1 = 0x811C9DC5, h2 = 0x01000193 ^ b.length;
    const step = b.length > 1e6 ? Math.ceil(b.length / 1e6) : 1;
    for (let i = 0; i < b.length; i += step) { h1 = Math.imul(h1 ^ b[i], 0x01000193) >>> 0; h2 = Math.imul(h2 ^ b[i] ^ (i & 0xFF), 0x5BD1E995) >>> 0; }
    return (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0'));
  }
  function uuidFrom(b) {
    const h = hash(b) + hash(b.subarray ? b.subarray(0, Math.min(b.length, 4096)) : b);
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-4' + h.slice(13, 16) + '-a' + h.slice(17, 20) + '-' + h.slice(20, 32);
  }
  function baseName(name) { return String(name || '').replace(/^.*[\\/]/, '').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim(); }
  /** Tümüyle kalın başlık içindeki gereksiz <b>'yi kaldır. */
  function unbold(h) { const m = /^<b>([\s\S]*)<\/b>$/.exec(h); return m && m[1].indexOf('<b>') < 0 ? m[1] : h; }
  function collapse(s) { return String(s || '').replace(/[\s ]+/g, ' ').trim(); }
  /** Dil bilinmiyorsa kaba tahmin: Türkçeye özgü harfler → "tr"; yoksa boş. */
  function guessLang(text) {
    const s = String(text || '').slice(0, 20000);
    const tr = (s.match(/[ğĞışŞİ]/g) || []).length;
    return tr >= 3 ? 'tr' : '';
  }
  const LCID = { 1055: 'tr', 1033: 'en', 2057: 'en', 3081: 'en', 4105: 'en', 1031: 'de', 3079: 'de', 2055: 'de', 1036: 'fr', 3084: 'fr', 1049: 'ru',
    1034: 'es', 3082: 'es', 1040: 'it', 1043: 'nl', 1045: 'pl', 2070: 'pt', 1046: 'pt', 1053: 'sv', 1030: 'da', 1044: 'nb', 1035: 'fi',
    1032: 'el', 1025: 'ar', 1037: 'he', 1041: 'ja', 1042: 'ko', 2052: 'zh', 1028: 'zh', 1058: 'uk', 1029: 'cs', 1038: 'hu', 1048: 'ro',
    1026: 'bg', 1050: 'hr', 1051: 'sk', 1060: 'sl', 1068: 'az', 1087: 'kk', 1065: 'fa', 1081: 'hi' };
  function normLang(l) { l = String(l || '').trim().replace(/_/g, '-'); if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(l) || /^(x|und|zxx|mul)$/i.test(l)) return ''; return l; }

  // ---------------------------------------------------------------- bölümleme
  /** Kimlik üreteci: aynı belgede benzersiz. */
  function ids(prefix) { let n = 0; const used = new Set(); return { next(hint) { let id = hint ? xmlId(hint, prefix) : prefix + (++n); while (used.has(id)) id = (hint ? xmlId(hint, prefix) : prefix) + '_' + (++n); used.add(id); return id; }, use(id) { used.add(id); } }; }

  /**
   * Blok listesini bölümlere ayır.
   * blocks: [{ html, level (başlık düzeyi 1–6, değilse 0), text (başlık metni), id (başlık kimliği) }]
   * opts.splitLevel: zorla bölme düzeyi; yoksa ≥2 kez görülen en üst düzey (1 ya da 2).
   * opts.maxBytes: bölüm bu boyutu aşınca sonraki blok sınırında yeni bölüm (varsayılan 150 000).
   * Dönüş: { chapters: [{ html, title }], toc: [{ label, ch, id, level }] }
   */
  function chapterize(blocks, opts) {
    opts = opts || {};
    const maxBytes = opts.maxBytes || 150000;
    let split = opts.splitLevel;
    if (split == null) {
      const count = [0, 0, 0, 0, 0, 0, 0]; for (const b of blocks) if (b.level) count[b.level]++;
      split = count[1] >= 2 ? 1 : count[2] >= 2 && count[1] <= 1 ? 2 : count[1] ? 1 : 0;
    }
    const chapters = []; const toc = [];
    let curr = null, hasBody = false;
    const start = title => { curr = { parts: [], size: 0, title: title || '' }; chapters.push(curr); hasBody = false; };
    for (const b of blocks) {
      const isSplit = split && b.level && b.level <= split;
      if (!curr || (isSplit && hasBody) || (!b.level && curr.size > maxBytes && hasBody)) start(isSplit ? b.text : '');
      if (b.level && !curr.title && isSplit) curr.title = b.text;
      if (!b.level) hasBody = true;
      if (b.level && b.id && b.text && b.level <= Math.max(split, 1) + 1) toc.push({ label: b.text, ch: chapters.length - 1, id: b.id, level: b.level });
      curr.parts.push(b.html); curr.size += b.html.length;
    }
    if (!chapters.length) start('');
    return { chapters: chapters.map(c => ({ html: c.parts.join('\n'), title: c.title })), toc };
  }

  /** Bölümler arası "#kimlik" bağlantılarını "bolumN.xhtml#kimlik" yap; olmayan hedefleri kaldır. */
  function resolveLinks(chapters) {
    const where = new Map();
    chapters.forEach(c => { const re = /\sid="([^"]+)"/g; let m; while ((m = re.exec(c.html))) if (!where.has(m[1])) where.set(m[1], c.file); });
    for (const c of chapters) {
      c.html = c.html.replace(/(<a\b[^>]*?)\shref="#([^"]*)"/g, (all, pre, id) => {
        const f = where.get(id);
        if (!f) return pre;
        return f === c.file ? all : pre + ' href="' + relPath(c.file, f) + '#' + id + '"';
      });
    }
    return where;
  }


  /**
   * Biçem bilgisi olmayan belgelerde (ör. textutil çıktısı) başlıkları yazı boyutundan tahmin et.
   * recs: [{ size (pt), text }] → her biri için düzey (0 = başlık değil, 1–3).
   */
  function guessHeadings(recs) {
    const w = new Map();
    for (const r of recs) if (r.size > 0 && r.text) w.set(r.size, (w.get(r.size) || 0) + r.text.length);
    let body = 0, best = -1; for (const [s, n] of w) if (n > best) { best = n; body = s; }
    const none = recs.map(() => 0);
    if (!body) return none;
    const isCand = r => r.size >= body * 1.15 && r.text && r.text.length <= 200 && !/[,;]$/.test(r.text);
    const sizes = [...new Set(recs.filter(isCand).map(r => r.size))].sort((a, b) => b - a);
    const cand = recs.filter(isCand), all = recs.filter(r => r.text);
    const chars = l => l.reduce((n, r) => n + r.text.length, 0);
    if (!sizes.length || cand.length > Math.max(3, all.length * 0.6) || chars(cand) > chars(all) * 0.35) return none;
    return recs.map(r => isCand(r) ? Math.min(3, sizes.indexOf(r.size) + 1) : 0);
  }


  /**
   * Düz paragraf dizisinden (DOCX, RTF) iç içe ul/ol kur.
   * item(düzey 0–8, sıralı mı, liste anahtarı, başlangıç, iç HTML) · close() → tamamlanan liste HTML'i ('' değilse blok olarak ekle).
   */
  function listBuilder() {
    const stack = []; let html = ''; const counters = {};
    return {
      get active() { return stack.length > 0; },
      item(level, ordered, key, start, inner) {
        const tag = ordered ? 'ol' : 'ul';
        const L = Math.max(0, Math.min(level | 0, stack.length));
        while (stack.length > L + 1) html += '</li></' + stack.pop().tag + '>';
        if (stack.length === L + 1) {
          const top = stack[L];
          if (top.tag !== tag || (L === 0 && top.key !== key)) html += '</li></' + stack.pop().tag + '>';
          else html += '</li>';
        }
        const ck = key + ':' + L;
        if (stack.length === L) {
          let st = start || 1;
          if (ordered && counters[ck]) st = counters[ck] + 1;
          html += '<' + tag + (ordered && st !== 1 ? ' start="' + st + '"' : '') + '>';
          stack.push({ tag, key });
        }
        if (ordered) { if (!counters[ck]) counters[ck] = (start || 1) - 1; counters[ck]++; }
        for (let d = L + 1; d < 10; d++) delete counters[key + ':' + d];
        html += '<li>' + inner;
      },
      close() { while (stack.length) html += '</li></' + stack.pop().tag + '>'; const h = html; html = ''; return h; },
    };
  }


  /** Satır içi parçaları ({ k: 'b'|'i'|'u'|'s'|'sup'|'sub' birleşimi, h: html }) aynı biçimde birleştirip etiketle sar. */
  function mergeSegs(segs) {
    let html = '', k = null, buf = '';
    const wrap = (key, h) => {
      if (!key || !h) return h;
      if (key.indexOf('sup') >= 0) { h = '<sup>' + h + '</sup>'; key = key.replace('sup', ''); }
      if (key.indexOf('sub') >= 0) { h = '<sub>' + h + '</sub>'; key = key.replace('sub', ''); }
      if (key.indexOf('s') >= 0) h = '<s>' + h + '</s>';
      if (key.indexOf('u') >= 0) h = '<u>' + h + '</u>';
      if (key.indexOf('i') >= 0) h = '<i>' + h + '</i>';
      if (key.indexOf('b') >= 0) h = '<b>' + h + '</b>';
      return h;
    };
    for (const s of segs) { if (s.k !== k) { html += wrap(k, buf); buf = ''; k = s.k; } buf += s.h; }
    return html + wrap(k, buf);
  }

  // ---------------------------------------------------------------- EPUB kurucu
  const MIME = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', bmp: 'image/bmp', avif: 'image/avif',
    css: 'text/css', xhtml: 'application/xhtml+xml', ncx: 'application/x-dtbncx+xml', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2' };
  const BASE_CSS = `body{margin:0 4%;}
p{margin:0.3em 0;}
p.empty{margin:0;min-height:1em;}
.c{text-align:center;} .r{text-align:right;} .j{text-align:justify;}
h1.title{text-align:center;} p.subtitle{text-align:center;font-style:italic;}
img{max-width:100%;height:auto;}
.figure{text-align:center;margin:0.6em 0;}
table{border-collapse:collapse;margin:0.8em 0;}
td,th{border:1px solid #888;padding:0.15em 0.4em;vertical-align:top;}
td p,th p{margin:0;}
div.pagebreak{page-break-after:always;break-after:page;height:0;margin:0;}
a.noteref{text-decoration:none;}
section.notes div.note{margin:0.5em 0;}
section.notes div.note p{margin:0.2em 0;}
pre{white-space:pre-wrap;}
`;
  function xhtmlDoc(o) {
    return '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"' +
      (o.lang ? ' xml:lang="' + escAttr(o.lang) + '" lang="' + escAttr(o.lang) + '"' : '') + (o.dir ? ' dir="' + o.dir + '"' : '') + '>\n<head>\n' +
      '<meta charset="utf-8"/>\n<title>' + esc(o.title || '') + '</title>\n' +
      (o.viewport ? '<meta name="viewport" content="width=' + o.viewport.w + ', height=' + o.viewport.h + '"/>\n' : '') +
      (o.css ? '<link rel="stylesheet" type="text/css" href="' + escAttr(o.css) + '"/>\n' : '') +
      '</head>\n<body' + (o.bodyClass ? ' class="' + escAttr(o.bodyClass) + '"' : '') + (o.bodyType ? ' epub:type="' + o.bodyType + '"' : '') + '>\n' + o.body + '\n</body>\n</html>\n';
  }

  /**
   * Tam EPUB 3 ağacı kur.
   * o = { title, author, language, identifier, description, publisher, date, subjects: [], series, seriesIndex,
   *       chapters: [{ file, title, html (body içeriği), viewport?: {w,h}, spread?: 'center'|'left'|'right', bodyClass?, linear? }],
   *       resources: [{ file, data, type?, cover? }],   // OEBPS/ altına göre yollar
   *       toc: [{ label, href (OEBPS'e göre), level }], css (ek CSS ya da false), fixed (pre-paginated), rtl, modified }
   */
  function build(o) {
    const files = new Map();
    const lang = normLang(o.language) || 'und';
    const title = collapse(o.title) || 'Adsız';
    const id = o.identifier || 'urn:uuid:' + uuidFrom(utf8Encode(title + '|' + (o.author || '') + '|' + o.chapters.length));
    files.set('mimetype', 'application/epub+zip');
    files.set('META-INF/container.xml', '<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n' +
      '  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>\n</container>\n');
    const css = o.css === false ? '' : (o.fixed ? '' : BASE_CSS) + (o.css || '');
    const man = [], spine = [];
    let n = 0;
    const mid = () => 'i' + (++n);
    if (css) { files.set('OEBPS/style.css', css); man.push('<item id="css" href="style.css" media-type="text/css"/>'); }
    let coverId = '';
    for (const r of o.resources || []) {
      const ext = (r.file.match(/\.([^.\/]+)$/) || ['', ''])[1].toLowerCase();
      const type = r.type || MIME[ext] || 'application/octet-stream';
      const rid = r.cover ? 'cover-image' : mid();
      if (r.cover) coverId = rid;
      files.set('OEBPS/' + r.file, r.data);
      man.push('<item id="' + rid + '" href="' + escAttr(encodePath(r.file)) + '" media-type="' + type + '"' + (r.cover ? ' properties="cover-image"' : '') + '/>');
    }
    o.chapters.forEach((c, i) => {
      const cid = 'c' + (i + 1);
      files.set('OEBPS/' + c.file, xhtmlDoc({ title: c.title || title, lang: lang === 'und' ? '' : lang, css: css ? relCss(c.file) : '', body: c.html,
        viewport: c.viewport, bodyClass: c.bodyClass, dir: o.rtl && !o.fixed ? 'rtl' : '' }));
      const props = [];
      if (/<svg[\s>]/.test(c.html)) props.push('svg');
      man.push('<item id="' + cid + '" href="' + escAttr(encodePath(c.file)) + '" media-type="application/xhtml+xml"' + (props.length ? ' properties="' + props.join(' ') + '"' : '') + '/>');
      const sp = c.spread ? ' properties="' + (c.spread === 'center' ? 'rendition:page-spread-center' : 'page-spread-' + c.spread) + '"' : '';
      spine.push('<itemref idref="' + cid + '"' + (c.linear === false ? ' linear="no"' : '') + sp + '/>');
    });
    // İçindekiler
    let toc = (o.toc || []).filter(t => t && collapse(t.label));
    if (!toc.length) toc = [{ label: title, href: o.chapters[0].file, level: 1 }];
    const navOl = nestToc(toc, t => '<a href="' + escAttr(encodeHref(t.href)) + '">' + esc(collapse(t.label)) + '</a>');
    files.set('OEBPS/nav.xhtml', xhtmlDoc({ title, lang: lang === 'und' ? '' : lang, body:
      '<nav epub:type="toc" id="toc">\n<h1>İçindekiler</h1>\n' + navOl + '\n</nav>' +
      (o.landmarks !== false ? '\n<nav epub:type="landmarks" hidden="hidden">\n<ol><li><a epub:type="bodymatter" href="' + escAttr(encodeHref(o.chapters[o.startIndex || 0].file)) + '">Başlangıç</a></li></ol>\n</nav>' : '') }));
    man.unshift('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>');
    let play = 0;
    const ncxPoints = nestToc(toc, (t, inner) => '<navPoint id="np' + (++play) + '" playOrder="' + play + '"><navLabel><text>' + esc(collapse(t.label)) + '</text></navLabel><content src="' + escAttr(encodeHref(t.href)) + '"/>' + inner + '</navPoint>', true);
    files.set('OEBPS/toc.ncx', '<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n<head><meta name="dtb:uid" content="' + escAttr(id) + '"/></head>\n' +
      '<docTitle><text>' + esc(title) + '</text></docTitle>\n<navMap>\n' + ncxPoints + '\n</navMap>\n</ncx>\n');
    man.unshift('<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');

    const md = ['<dc:identifier id="bookid">' + esc(id) + '</dc:identifier>', '<dc:title>' + esc(title) + '</dc:title>', '<dc:language>' + esc(lang) + '</dc:language>'];
    for (const a of [].concat(o.author || []).map(collapse).filter(Boolean)) md.push('<dc:creator>' + esc(a) + '</dc:creator>');
    if (o.description) md.push('<dc:description>' + esc(collapse(o.description)) + '</dc:description>');
    if (o.publisher) md.push('<dc:publisher>' + esc(collapse(o.publisher)) + '</dc:publisher>');
    if (o.date && /^\d{4}/.test(o.date)) md.push('<dc:date>' + esc(String(o.date).trim()) + '</dc:date>');
    for (const s of o.subjects || []) if (collapse(s)) md.push('<dc:subject>' + esc(collapse(s)) + '</dc:subject>');
    const mod = o.modified || new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    md.push('<meta property="dcterms:modified">' + mod + '</meta>');
    if (o.series) {
      md.push('<meta property="belongs-to-collection" id="series">' + esc(collapse(o.series)) + '</meta>', '<meta refines="#series" property="collection-type">series</meta>');
      if (o.seriesIndex && /^\d+(\.\d+)?$/.test(String(o.seriesIndex).trim())) md.push('<meta refines="#series" property="group-position">' + String(o.seriesIndex).trim() + '</meta>');
      md.push('<meta name="calibre:series" content="' + escAttr(collapse(o.series)) + '"/>');
      if (o.seriesIndex && /^\d+(\.\d+)?$/.test(String(o.seriesIndex).trim())) md.push('<meta name="calibre:series_index" content="' + String(o.seriesIndex).trim() + '"/>');
    }
    if (o.fixed) md.push('<meta property="rendition:layout">pre-paginated</meta>', '<meta property="rendition:spread">auto</meta>', '<meta property="rendition:orientation">auto</meta>');
    if (coverId) md.push('<meta name="cover" content="' + coverId + '"/>');
    files.set('OEBPS/content.opf', '<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"' + (lang !== 'und' ? ' xml:lang="' + escAttr(lang) + '"' : '') + '>\n' +
      '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n  ' + md.join('\n  ') + '\n</metadata>\n' +
      '<manifest>\n  ' + man.join('\n  ') + '\n</manifest>\n' +
      '<spine toc="ncx"' + (o.rtl ? ' page-progression-direction="rtl"' : '') + '>\n  ' + spine.join('\n  ') + '\n</spine>\n</package>\n');
    return files;
  }
  /** from dosyasından to dosyasına göreli yol (ikisi de aynı köke göre). */
  function relPath(from, to) {
    const a = from.split('/'), b = to.split('/'); a.pop();
    let i = 0; while (i < a.length && i < b.length - 1 && a[i] === b[i]) i++;
    return '../'.repeat(a.length - i) + b.slice(i).join('/');
  }
  function relCss(file) { const d = file.split('/').length - 1; return '../'.repeat(d) + 'style.css'; }
  function encodePath(p) { return p.split('/').map(s => encodeURIComponent(s)).join('/'); }
  function encodeHref(h) { const [p, f] = String(h).split('#'); return encodePath(p) + (f ? '#' + f : ''); }
  function nestToc(toc, render, ncx) {
    // Düzeyleri iç içe listeye çevir (atlanan düzeyler düzleştirilir).
    const rootL = { kids: [] }; const stack = [{ level: 0, node: rootL }];
    for (const t of toc) {
      const lv = Math.max(1, t.level || 1);
      while (stack.length > 1 && stack[stack.length - 1].level >= lv) stack.pop();
      const node = { t, kids: [] }; stack[stack.length - 1].node.kids.push(node); stack.push({ level: lv, node });
    }
    const out = (list) => ncx
      ? list.map(k => render(k.t, k.kids.length ? '\n' + out(k.kids) : '')).join('\n')
      : '<ol>\n' + list.map(k => '<li>' + render(k.t) + (k.kids.length ? '\n' + out(k.kids) : '') + '</li>').join('\n') + '\n</ol>';
    return out(rootL.kids);
  }

  /** Bölüm/blok çıktısından tam kitap: dönüştürücülerin ortak son adımı. */
  function finish(o) {
    for (const b of o.blocks) if (b.level) b.html = b.html.replace(/<\/?b>/g, '');   // başlık zaten kalın
    const { chapters, toc } = chapterize(o.blocks, o);
    const prefix = o.chapterPrefix || 'bolum';
    const pad = String(chapters.length + (o.notesHtml ? 1 : 0)).length;
    chapters.forEach((c, i) => { c.file = 'text/' + prefix + String(i + 1).padStart(Math.max(pad, 2), '0') + '.xhtml'; });
    if (o.notesHtml) chapters.push({ file: 'text/notlar.xhtml', title: 'Notlar', html: '<section class="notes" epub:type="endnotes">\n<h1 id="notlar">Notlar</h1>\n' + o.notesHtml + '\n</section>' });
    for (const c of chapters) c.html = c.html.replace(/\ssrc="(?!data:|https?:|\.\.\/)([^"]+)"/g, ' src="../$1"');   // bölümler text/ altında
    resolveLinks(chapters);
    const tocList = toc.map(t => ({ label: t.label, href: chapters[t.ch].file + '#' + t.id, level: t.level }));
    if (chapters.length && toc.length && toc[0].ch > 0) tocList.unshift({ label: o.title || 'Başlangıç', href: chapters[0].file, level: 1 });
    if (o.notesHtml) tocList.push({ label: 'Notlar', href: 'text/notlar.xhtml', level: 1 });
    return build({ ...o, chapters, toc: tocList });
  }

  const api = { decode, utf8, utf8Encode, validUtf8, normEnc, codepage, byteChar, b64decode, hexdecode, clean, esc, escAttr, xmlId, unent, entity,
    parse, kids, kid, find, findAll, findLocal, textOf, imageInfo, naturalCompare, resolvePath, zipGet, safeDecodeURI, hash, uuidFrom, baseName,
    collapse, unbold, guessLang, guessHeadings, listBuilder, mergeSegs, LCID, normLang, ids, chapterize, resolveLinks, build, finish, xhtmlDoc, MIME, BASE_CSS };
  root.MurekkepEpub2 = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
