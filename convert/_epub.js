'use strict';
// Mürekkep dönüştürücüleri için ortak küçük yardımcılar — saf JavaScript (DOM, TextDecoder, Node API'si yok).
// İçerik: metin çözme (UTF-8, cp1252, cp1251, cp1254, KOI8-R, UTF-16), base64, resim türü tanıma,
// hoşgörülü HTML/XML ayrıştırıcı (ağaç), güvenli XHTML yazıcı, CSS temizleme ve EPUB ağacı kurucu.
(function (root) {
  // ---------------------------------------------------------------- metin çözme
  const CP1252_80 = [0x20AC, 0xFFFD, 0x201A, 0x0192, 0x201E, 0x2026, 0x2020, 0x2021, 0x02C6, 0x2030, 0x0160, 0x2039, 0x0152, 0xFFFD, 0x017D, 0xFFFD,
    0xFFFD, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0x02DC, 0x2122, 0x0161, 0x203A, 0x0153, 0xFFFD, 0x017E, 0x0178];
  const CP1251_80 = [0x0402, 0x0403, 0x201A, 0x0453, 0x201E, 0x2026, 0x2020, 0x2021, 0x20AC, 0x2030, 0x0409, 0x2039, 0x040A, 0x040C, 0x040B, 0x040F,
    0x0452, 0x2018, 0x2019, 0x201C, 0x201D, 0x2022, 0x2013, 0x2014, 0xFFFD, 0x2122, 0x0459, 0x203A, 0x045A, 0x045C, 0x045B, 0x045F,
    0x00A0, 0x040E, 0x045E, 0x0408, 0x00A4, 0x0490, 0x00A6, 0x00A7, 0x0401, 0x00A9, 0x0404, 0x00AB, 0x00AC, 0x00AD, 0x00AE, 0x0407,
    0x00B0, 0x00B1, 0x0406, 0x0456, 0x0491, 0x00B5, 0x00B6, 0x00B7, 0x0451, 0x2116, 0x0454, 0x00BB, 0x0458, 0x0405, 0x0455, 0x0457];
  const KOI8R_80 = [0x2500, 0x2502, 0x250C, 0x2510, 0x2514, 0x2518, 0x251C, 0x2524, 0x252C, 0x2534, 0x253C, 0x2580, 0x2584, 0x2588, 0x258C, 0x2590,
    0x2591, 0x2592, 0x2593, 0x2320, 0x25A0, 0x2219, 0x221A, 0x2248, 0x2264, 0x2265, 0x00A0, 0x2321, 0x00B0, 0x00B2, 0x00B7, 0x00F7,
    0x2550, 0x2551, 0x2552, 0x0451, 0x2553, 0x2554, 0x2555, 0x2556, 0x2557, 0x2558, 0x2559, 0x255A, 0x255B, 0x255C, 0x255D, 0x255E,
    0x255F, 0x2560, 0x2561, 0x0401, 0x2562, 0x2563, 0x2564, 0x2565, 0x2566, 0x2567, 0x2568, 0x2569, 0x256A, 0x256B, 0x256C, 0x00A9];
  const KOI8R_C0 = 'юабцдефгхийклмнопярстужвьызшэщчъЮАБЦДЕФГХИЙКЛМНОПЯРСТУЖВЬЫЗШЭЩЧЪ';
  let tables = null;
  function table(enc) {
    if (!tables) {
      const mk = f => { const t = new Uint16Array(256); for (let i = 0; i < 256; i++) t[i] = f(i); return t; };
      tables = {
        cp1252: mk(i => i >= 0x80 && i < 0xA0 ? CP1252_80[i - 0x80] : i),
        cp1251: mk(i => i < 0x80 ? i : i < 0xC0 ? CP1251_80[i - 0x80] : 0x0410 + (i - 0xC0)),
        // cp1254 = cp1252, yalnızca altı konum Türkçe harflerle değişir.
        cp1254: mk(i => ({ 0x8E: 0xFFFD, 0x9E: 0xFFFD, 0xD0: 0x011E, 0xDD: 0x0130, 0xDE: 0x015E, 0xF0: 0x011F, 0xFD: 0x0131, 0xFE: 0x015F })[i] ||
          (i >= 0x80 && i < 0xA0 ? CP1252_80[i - 0x80] : i)),
        koi8r: mk(i => i < 0x80 ? i : i < 0xC0 ? KOI8R_80[i - 0x80] : KOI8R_C0.charCodeAt(i - 0xC0)),
        latin1: mk(i => i),
      };
    }
    return tables[enc];
  }
  function normEnc(enc) {
    const e = String(enc || 'utf-8').toLowerCase().replace(/[^a-z0-9]/g, '');
    if (e === 'utf8' || e === '65001') return 'utf8';
    if (e === 'utf16' || e === 'utf16le' || e === 'unicode') return 'utf16le';
    if (e === 'utf16be') return 'utf16be';
    if (e === 'windows1252' || e === 'cp1252' || e === '1252' || e === 'usascii' || e === 'ascii') return 'cp1252';
    if (e === 'iso88591' || e === 'latin1' || e === 'l1') return 'cp1252';   // HTML ile aynı davranış
    if (e === 'windows1251' || e === 'cp1251' || e === '1251') return 'cp1251';
    if (e === 'windows1254' || e === 'cp1254' || e === '1254' || e === 'iso88599' || e === 'latin5') return 'cp1254';
    if (e === 'koi8r' || e === 'koi8') return 'koi8r';
    return null;
  }
  function decodeUtf8(b, start, end) {
    let out = '', chunk = [];
    for (let i = start; i < end;) {
      const c = b[i];
      let cp, n = 0;
      if (c < 0x80) { cp = c; n = 1; }
      else if (c >= 0xC2 && c < 0xE0 && i + 1 < end && (b[i + 1] & 0xC0) === 0x80) { cp = ((c & 0x1F) << 6) | (b[i + 1] & 0x3F); n = 2; }
      else if (c >= 0xE0 && c < 0xF0 && i + 2 < end && (b[i + 1] & 0xC0) === 0x80 && (b[i + 2] & 0xC0) === 0x80) {
        cp = ((c & 0x0F) << 12) | ((b[i + 1] & 0x3F) << 6) | (b[i + 2] & 0x3F); n = 3;
        if (cp < 0x800 || (cp >= 0xD800 && cp < 0xE000)) { cp = 0xFFFD; }
      } else if (c >= 0xF0 && c < 0xF5 && i + 3 < end && (b[i + 1] & 0xC0) === 0x80 && (b[i + 2] & 0xC0) === 0x80 && (b[i + 3] & 0xC0) === 0x80) {
        cp = ((c & 0x07) << 18) | ((b[i + 1] & 0x3F) << 12) | ((b[i + 2] & 0x3F) << 6) | (b[i + 3] & 0x3F); n = 4;
        if (cp < 0x10000 || cp > 0x10FFFF) cp = 0xFFFD;
      } else { cp = 0xFFFD; n = 1; }
      i += n;
      if (cp >= 0x10000) { cp -= 0x10000; chunk.push(0xD800 + (cp >> 10), 0xDC00 + (cp & 0x3FF)); }
      else chunk.push(cp);
      if (chunk.length >= 8192) { out += String.fromCharCode.apply(null, chunk); chunk = []; }
    }
    return out + String.fromCharCode.apply(null, chunk);
  }
  /** Baytları metne çevir. enc: 'utf-8', 'windows-1252', 'windows-1251', 'windows-1254', 'koi8-r', 'utf-16le/be' … */
  function decode(bytes, enc) {
    const b = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
    let e = normEnc(enc) || 'utf8', start = 0;
    if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) { e = 'utf8'; start = 3; }
    else if (b[0] === 0xFF && b[1] === 0xFE) { e = 'utf16le'; start = 2; }
    else if (b[0] === 0xFE && b[1] === 0xFF) { e = 'utf16be'; start = 2; }
    if (e === 'utf8') return decodeUtf8(b, start, b.length);
    let out = '';
    if (e === 'utf16le' || e === 'utf16be') {
      const le = e === 'utf16le', u = new Uint16Array(Math.max(0, (b.length - start) >> 1));
      for (let i = 0; i < u.length; i++) { const p = start + 2 * i; u[i] = le ? b[p] | (b[p + 1] << 8) : (b[p] << 8) | b[p + 1]; }
      for (let i = 0; i < u.length; i += 8192) out += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
      return out;
    }
    const t = table(e), u = new Uint16Array(b.length);
    for (let i = 0; i < b.length; i++) u[i] = t[b[i]];
    for (let i = 0; i < u.length; i += 8192) out += String.fromCharCode.apply(null, u.subarray(i, i + 8192));
    return out;
  }
  /** Bir baytı bir karaktere eşleyen "ikili dize" (bayt konumlarıyla çalışmak için). */
  function binString(b, start, end) {
    start = start || 0; end = end === undefined ? b.length : end;
    let out = '';
    for (let i = start; i < end; i += 8192) out += String.fromCharCode.apply(null, b.subarray(i, Math.min(end, i + 8192)));
    return out;
  }
  function binBytes(s) { const u = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) u[i] = s.charCodeAt(i) & 0xFF; return u; }
  function encodeUtf8(s) {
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

  // ---------------------------------------------------------------- base64, resimler
  const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let b64rev = null;
  function base64(s) {
    if (!b64rev) { b64rev = new Int16Array(128).fill(-1); for (let i = 0; i < 64; i++) b64rev[B64.charCodeAt(i)] = i; b64rev[45] = 62; b64rev[95] = 63; }
    const out = new Uint8Array(Math.floor(s.length * 3 / 4) + 3);
    let n = 0, acc = 0, bits = 0;
    for (let i = 0; i < s.length; i++) {
      const c = s.charCodeAt(i), v = c < 128 ? b64rev[c] : -1;
      if (v < 0) { if (c === 61) break; continue; }
      acc = (acc << 6) | v; bits += 6;
      if (bits >= 8) { bits -= 8; out[n++] = (acc >> bits) & 0xFF; }
    }
    return out.slice(0, n);
  }
  /** Resim türü: { ext, mime } ya da null. */
  function imageType(b) {
    if (!b || b.length < 4) return null;
    if (b[0] === 0xFF && b[1] === 0xD8 && b[2] === 0xFF) return { ext: 'jpg', mime: 'image/jpeg' };
    if (b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4E && b[3] === 0x47) return { ext: 'png', mime: 'image/png' };
    if (b[0] === 0x47 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x38) return { ext: 'gif', mime: 'image/gif' };
    if (b[0] === 0x42 && b[1] === 0x4D && b.length > 26) return { ext: 'bmp', mime: 'image/bmp' };
    if (b.length > 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45 && b[10] === 0x42 && b[11] === 0x50) return { ext: 'webp', mime: 'image/webp' };
    return null;
  }

  // ---------------------------------------------------------------- HTML/XML ayrıştırıcı
  const ENT = { amp: 38, lt: 60, gt: 62, quot: 34, apos: 39, nbsp: 160, iexcl: 161, cent: 162, pound: 163, curren: 164, yen: 165, brvbar: 166, sect: 167,
    uml: 168, copy: 169, ordf: 170, laquo: 171, not: 172, shy: 173, reg: 174, macr: 175, deg: 176, plusmn: 177, sup2: 178, sup3: 179, acute: 180,
    micro: 181, para: 182, middot: 183, cedil: 184, sup1: 185, ordm: 186, raquo: 187, frac14: 188, frac12: 189, frac34: 190, iquest: 191, times: 215,
    divide: 247, OElig: 338, oelig: 339, Scaron: 352, scaron: 353, Yuml: 376, fnof: 402, circ: 710, tilde: 732, ensp: 8194, emsp: 8195, thinsp: 8201,
    zwnj: 8204, zwj: 8205, lrm: 8206, rlm: 8207, ndash: 8211, mdash: 8212, lsquo: 8216, rsquo: 8217, sbquo: 8218, ldquo: 8220, rdquo: 8221,
    bdquo: 8222, dagger: 8224, Dagger: 8225, bull: 8226, hellip: 8230, permil: 8240, prime: 8242, Prime: 8243, lsaquo: 8249, rsaquo: 8250,
    oline: 8254, frasl: 8260, euro: 8364, trade: 8482, larr: 8592, uarr: 8593, rarr: 8594, darr: 8595, harr: 8596, minus: 8722, infin: 8734,
    ne: 8800, le: 8804, ge: 8805, loz: 9674, spades: 9824, clubs: 9827, hearts: 9829, diams: 9830, Alpha: 913, Beta: 914, Gamma: 915, Delta: 916,
    alpha: 945, beta: 946, gamma: 947, delta: 948, epsilon: 949, pi: 960, sigma: 963, omega: 969, Omega: 937, mu: 956, lambda: 955, theta: 952 };
  // Latin-1 harfleri (À–ÿ) adlarıyla.
  'Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml - Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml - oslash ugrave uacute ucirc uuml yacute thorn yuml'
    .split(' ').forEach((n, i) => { if (n !== '-') ENT[n] = 0xC0 + i; });
  function decodeEntities(s) {
    if (s.indexOf('&') < 0) return s;
    return s.replace(/&(#[xX][0-9a-fA-F]{1,6}|#[0-9]{1,7}|[A-Za-z][A-Za-z0-9]{1,31});?/g, (m, e) => {
      let cp;
      if (e[0] === '#') cp = e[1] === 'x' || e[1] === 'X' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      else { cp = ENT[e]; if (cp === undefined) return m; }
      if (!(cp > 0 && cp <= 0x10FFFF) || (cp >= 0xD800 && cp < 0xE000)) return '�';
      if (cp >= 0x80 && cp < 0xA0) cp = CP1252_80[cp - 0x80];   // HTML: &#150; → –
      return String.fromCodePoint(cp);
    });
  }
  const VOID = new Set(['area', 'base', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'param', 'source', 'track', 'wbr', 'basefont', 'frame', 'keygen', 'mbp:pagebreak']);
  const RAW = new Set(['script', 'style', 'textarea', 'title', 'xmp']);
  const CLOSES_P = new Set(['address', 'article', 'aside', 'blockquote', 'center', 'div', 'dl', 'fieldset', 'figure', 'footer', 'form', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'header', 'hr', 'menu', 'nav', 'ol', 'p', 'pre', 'section', 'table', 'ul']);
  /**
   * Hoşgörülü ayrıştırıcı → düğüm dizisi. Öğe: { n: ad, a: {öznitelikler}, c: [çocuklar] }, metin: dize.
   * opts.html: HTML kuralları (küçük harf, boş öğeler, örtük kapanışlar). Aksi hâlde XML (büyük/küçük harf korunur).
   */
  function parse(src, opts) {
    const html = !!(opts && opts.html);
    const top = { n: '#root', a: {}, c: [] }, stack = [top];
    let i = 0;
    const len = src.length;
    const cur = () => stack[stack.length - 1];
    const pushText = t => { if (!t) return; const c = cur().c; if (typeof c[c.length - 1] === 'string') c[c.length - 1] += t; else c.push(t); };
    const closeTo = name => {   // yığında name'i bul ve ona kadar kapat; yoksa bir şey yapma
      for (let k = stack.length - 1; k > 0; k--) if (stack[k].n === name) { stack.length = k; return true; }
      return false;
    };
    const inScope = (name, stops) => {
      for (let k = stack.length - 1; k > 0; k--) { if (stack[k].n === name) return true; if (stops.has(stack[k].n)) return false; }
      return false;
    };
    const LI_STOP = new Set(['ul', 'ol', 'menu', 'td', 'th', 'table']), TD_STOP = new Set(['table', 'tr']), TR_STOP = new Set(['table']), P_STOP = new Set(['td', 'th', 'table', 'li', 'blockquote', 'div', 'button']);
    while (i < len) {
      const lt = src.indexOf('<', i);
      if (lt < 0) { pushText(decodeEntities(src.slice(i))); break; }
      if (lt > i) pushText(decodeEntities(src.slice(i, lt)));
      i = lt;
      if (src.startsWith('<!--', i)) { const e = src.indexOf('-->', i + 4); i = e < 0 ? len : e + 3; continue; }
      if (src.startsWith('<![CDATA[', i)) { const e = src.indexOf(']]>', i + 9); pushText(src.slice(i + 9, e < 0 ? len : e)); i = e < 0 ? len : e + 3; continue; }
      if (src[i + 1] === '!' || src[i + 1] === '?') { const e = src.indexOf('>', i + 2); i = e < 0 ? len : e + 1; continue; }
      if (src[i + 1] === '/') {
        const m = /^<\/\s*([A-Za-z_][\w:.-]*)\s*[^>]*>?/.exec(src.slice(i, i + 300));
        if (!m) { pushText('<'); i++; continue; }
        i += m[0].length;
        let name = html ? m[1].toLowerCase() : m[1];
        if (html && (name === 'br')) { cur().c.push({ n: 'br', a: {}, c: [] }); continue; }
        closeTo(name);
        continue;
      }
      const nm = /^<([A-Za-z_][\w:.-]*)/.exec(src.slice(i, i + 200));
      if (!nm) { pushText('<'); i++; continue; }
      let j = i + nm[0].length;
      const name = html ? nm[1].toLowerCase() : nm[1];
      const attrs = {};
      let selfClose = false;
      // öznitelikler
      while (j < len) {
        while (j < len && /\s/.test(src[j])) j++;
        if (src[j] === '>') { j++; break; }
        if (src[j] === '/' && src[j + 1] === '>') { selfClose = true; j += 2; break; }
        if (src[j] === '<') break;   // kapanmamış etiket
        const am = /^([^\s=>\/<"']+)/.exec(src.slice(j, j + 200));
        if (!am) { j++; continue; }
        let an = html ? am[1].toLowerCase() : am[1];
        j += am[1].length;
        while (j < len && /\s/.test(src[j])) j++;
        let val = '';
        if (src[j] === '=') {
          j++;
          while (j < len && /\s/.test(src[j])) j++;
          const q = src[j];
          if (q === '"' || q === "'") { const e = src.indexOf(q, j + 1); val = src.slice(j + 1, e < 0 ? len : e); j = e < 0 ? len : e + 1; }
          else { const vm = /^[^\s>]*/.exec(src.slice(j, j + 2000)); val = vm[0]; if (val.endsWith('/') && src[j + val.length] === '>') val = val.slice(0, -1); j += val.length; }
        }
        if (!(an in attrs)) attrs[an] = decodeEntities(val);
      }
      i = j;
      const el = { n: name, a: attrs, c: [] };
      if (html) {
        if (name === 'p' || CLOSES_P.has(name)) { if (inScope('p', P_STOP)) closeTo('p'); }
        if (name === 'li' && inScope('li', LI_STOP)) closeTo('li');
        if ((name === 'dt' || name === 'dd')) { if (inScope('dd', LI_STOP)) closeTo('dd'); else if (inScope('dt', LI_STOP)) closeTo('dt'); }
        if ((name === 'td' || name === 'th')) { if (inScope('td', TD_STOP)) closeTo('td'); else if (inScope('th', TD_STOP)) closeTo('th'); }
        if (name === 'tr' && inScope('tr', TR_STOP)) closeTo('tr');
        if (name === 'option' && cur().n === 'option') stack.pop();
      }
      cur().c.push(el);
      if (selfClose || (html && VOID.has(name))) continue;
      if (html && RAW.has(name)) {
        const re = new RegExp('</' + name + '\\s*>', 'i');
        const m = re.exec(src.slice(i));
        const end = m ? i + m.index : len;
        const body = src.slice(i, end);
        el.c.push(name === 'title' || name === 'textarea' ? decodeEntities(body) : body);
        i = m ? end + m[0].length : len;
        continue;
      }
      stack.push(el);
    }
    return top.c;
  }
  /** Düğümlerin düz metni. */
  function text(nodes) {
    let s = '';
    const walk = ns => { for (const x of ns) { if (typeof x === 'string') s += x; else if (x.n !== 'script' && x.n !== 'style') walk(x.c); } };
    walk(Array.isArray(nodes) ? nodes : [nodes]);
    return s;
  }
  /** Ağaçta ilk eşleşeni bul. */
  function find(nodes, pred) {
    for (const x of nodes) { if (typeof x === 'string') continue; if (pred(x)) return x; const r = find(x.c, pred); if (r) return r; }
    return null;
  }
  function findAll(nodes, pred, out) {
    out = out || [];
    for (const x of nodes) { if (typeof x === 'string') continue; if (pred(x)) out.push(x); findAll(x.c, pred, out); }
    return out;
  }

  // ---------------------------------------------------------------- XHTML yazıcı
  // XML'de geçersiz denetim karakterlerini ve eşsiz vekilleri at.
  function clean(s) { return s.replace(/[\x00-\x08\x0B\x0C\x0E-\x1F￾￿]|[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?:[^\uD800-\uDBFF]|^)[\uDC00-\uDFFF]/g, m => m.length > 1 ? m[0] : ''); }
  function esc(s) { return clean(String(s)).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;'); }
  function escAttr(s) { return esc(s).replace(/"/g, '&quot;').replace(/[\t\n\r]/g, ' '); }
  const DROP = new Set(['script', 'noscript', 'iframe', 'object', 'embed', 'applet', 'frame', 'frameset', 'base', 'meta', 'link', 'style', 'title', 'head',
    'input', 'button', 'select', 'textarea', 'option', 'keygen', 'audio', 'video', 'canvas', 'template', 'param', 'source', 'track', 'guide']);
  const UNWRAP = new Set(['html', 'body', 'form', 'font', 'basefont', 'nobr', 'blink', 'marquee', 'noframes']);
  const XVOID = new Set(['area', 'br', 'col', 'hr', 'img', 'wbr']);
  const URL_ATTR = new Set(['href', 'src', 'xlink:href', 'poster', 'background', 'longdesc', 'cite', 'action', 'data']);
  // HTML kipinde küçük harfe çevrilen SVG adlarının doğru yazımı.
  const SVG_CASE = {};
  ('viewBox preserveAspectRatio linearGradient radialGradient clipPath clipPathUnits foreignObject textPath gradientUnits gradientTransform ' +
   'patternUnits patternContentUnits patternTransform markerWidth markerHeight markerUnits refX refY spreadMethod stdDeviation ' +
   'feGaussianBlur feOffset feBlend feColorMatrix feComposite feFlood feMerge feMergeNode feImage filterUnits primitiveUnits ' +
   'textLength lengthAdjust startOffset maskUnits maskContentUnits pathLength baseFrequency numOctaves kernelMatrix tableValues').split(' ').forEach(w => { SVG_CASE[w.toLowerCase()] = w; });
  const NS = { svg: 'http://www.w3.org/2000/svg', math: 'http://www.w3.org/1998/Math/MathML' };
  /**
   * Düğümleri iyi biçimli, güvenli XHTML'e yaz.
   * opts.onElement(el) → el'i yerinde değiştirebilir; 'drop' (çocuklarıyla at), 'unwrap' (etiketi at, çocukları koru) ya da undefined döner.
   * opts.onText(s) → metni değiştirir.
   */
  function serialize(nodes, opts) {
    opts = opts || {};
    const out = [];
    const walk = (ns, inForeign) => {
      for (const x of ns) {
        if (typeof x === 'string') { out.push(esc(opts.onText ? opts.onText(x) : x)); continue; }
        let r = opts.onElement ? opts.onElement(x) : undefined;
        let name = x.n;
        if (r === 'drop' || (!inForeign && DROP.has(name))) continue;
        const foreign = inForeign || name === 'svg' || name === 'math';
        if (r === 'unwrap' || (!foreign && UNWRAP.has(name)) || !/^[A-Za-z_][\w.-]*$/.test(name) || (name.indexOf(':') >= 0)) {
          if (name === 'font' && !r && x.a.color === undefined) { /* font → yalnızca içerik */ }
          walk(x.c, inForeign); continue;
        }
        if (foreign && SVG_CASE[name]) name = SVG_CASE[name];
        let s = '<' + name;
        const top = foreign && !inForeign;
        if (top) { s += ' xmlns="' + NS[name] + '"'; if (name === 'svg') s += ' xmlns:xlink="http://www.w3.org/1999/xlink"'; }
        for (let k in x.a) {
          let v = x.a[k];
          if (v === null || v === undefined) continue;
          const kl = k.toLowerCase();
          if (kl.startsWith('on') || kl === 'style' && /expression\s*\(|javascript:|behavior\s*:|url\s*\(\s*['"]?\s*(?:https?:|\/\/)/i.test(v)) continue;
          if (k === 'xmlns' || k.startsWith('xmlns:')) continue;   // ad alanları yukarıda yazılır
          if (foreign && SVG_CASE[k]) k = SVG_CASE[k];
          if (k.indexOf(':') >= 0) { if (!/^(xml:lang|xml:space|xlink:href|xlink:title|epub:type)$/.test(k)) continue; }
          else if (!/^[A-Za-z_][\w.-]*$/.test(k)) continue;
          if (URL_ATTR.has(kl)) {
            if (/^\s*(javascript|vbscript|data:text\/html|file)\s*:/i.test(v)) continue;
            if (kl !== 'href' && kl !== 'cite' && /^\s*(https?:|\/\/|ftp:)/i.test(v)) continue;   // dış yükleme yok
          }
          s += ' ' + k + '="' + escAttr(v) + '"';
        }
        if (foreign && x.c.length === 0) { out.push(s + '/>'); continue; }
        if (XVOID.has(name) && !foreign) { out.push(s + '/>'); continue; }
        out.push(s + '>');
        walk(x.c, foreign);
        out.push('</' + name + '>');
      }
    };
    walk(nodes, false);
    return out.join('');
  }
  /** CSS'i temizle: dış @import ve url()'ler, expression/behavior atılır. resolveUrl(u) → yeni url ya da null. */
  function cleanCss(css, resolveUrl) {
    css = String(css).replace(/<\/?style[^>]*>/gi, '').replace(/@import[^;]*;?/gi, '').replace(/expression\s*\(/gi, 'x(').replace(/behavior\s*:/gi, 'x-b:');
    return css.replace(/url\(\s*(['"]?)([^'")]*)\1\s*\)/gi, (m, q, u) => {
      if (/^\s*(https?:|\/\/|javascript:|file:)/i.test(u)) return 'none';
      const r = resolveUrl ? resolveUrl(u) : u;
      return r ? 'url("' + r.replace(/"/g, '%22') + '")' : 'none';
    });
  }

  // ---------------------------------------------------------------- EPUB kurucu
  function xhtml(o) {
    // o = { title, lang, css: [href], style: 'css metni', body: 'xhtml', bodyAttrs: {class…} }
    const lang = escAttr(o.lang || 'en');
    let b = '';
    for (const k in (o.bodyAttrs || {})) if (/^(class|id|dir|lang|xml:lang|style)$/.test(k) && o.bodyAttrs[k]) b += ' ' + k + '="' + escAttr(o.bodyAttrs[k]) + '"';
    return '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n' +
      '<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xmlns:xlink="http://www.w3.org/1999/xlink" xml:lang="' + lang + '" lang="' + lang + '">\n<head>\n' +
      '<meta charset="utf-8"/>\n<title>' + esc(o.title || '') + '</title>\n' +
      (o.css || []).map(h => '<link rel="stylesheet" type="text/css" href="' + escAttr(h) + '"/>\n').join('') +
      (o.style ? '<style type="text/css">' + esc(o.style).replace(/&gt;/g, '>') + '</style>\n' : '') +
      '</head>\n<body' + b + '>\n' + (o.body || '') + '\n</body>\n</html>\n';
  }
  const MIME = { xhtml: 'application/xhtml+xml', html: 'application/xhtml+xml', css: 'text/css', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png',
    gif: 'image/gif', svg: 'image/svg+xml', bmp: 'image/bmp', webp: 'image/webp', ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2', ncx: 'application/x-dtbncx+xml' };
  function mimeOf(p) { return MIME[(p.match(/\.([^.]+)$/) || ['', ''])[1].toLowerCase()] || 'application/octet-stream'; }
  function uuid(seed) {   // tohumdan belirlenimci, biçimce UUID
    let h1 = 0x811C9DC5, h2 = 0x12345678;
    const s = String(seed || Math.random());
    for (let i = 0; i < s.length; i++) { h1 = Math.imul(h1 ^ s.charCodeAt(i), 16777619) >>> 0; h2 = Math.imul(h2 + s.charCodeAt(i), 2246822507) >>> 0; }
    const hex = (h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0') + (h1 ^ h2).toString(16).padStart(8, '0') + Math.imul(h2, 31).toString(16).padStart(8, '0').slice(0, 8)).slice(0, 32);
    return hex.slice(0, 8) + '-' + hex.slice(8, 12) + '-4' + hex.slice(13, 16) + '-8' + hex.slice(17, 20) + '-' + hex.slice(20, 32);
  }
  /**
   * EPUB 3 ağacı kur (OEBPS/ altında). b = {
   *   title, author (dize ya da dizi), language, identifier?, description?,
   *   chapters: [{ href:'text/ch1.xhtml', title, xhtml:'tam belge' }],   // omurga sırası
   *   resources: [{ href:'img/1.jpg', data:Uint8Array|string, mime? }], // resimler, CSS, svg…
   *   cover: 'img/cover.jpg' (resources içinde),  coverPage: true → kapak sayfası ekle,
   *   toc: [{ title, href:'text/ch1.xhtml#x', children:[…] }]
   * } → Map
   */
  function build(b) {
    const files = new Map();
    const lang = b.language || 'en';
    const authors = (Array.isArray(b.author) ? b.author : [b.author]).filter(Boolean);
    const id = b.identifier || 'urn:uuid:' + uuid((b.title || '') + '|' + authors.join(',') + '|' + (b.chapters || []).length);
    files.set('mimetype', 'application/epub+zip');
    files.set('META-INF/container.xml', '<?xml version="1.0" encoding="utf-8"?>\n<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">\n' +
      '  <rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles>\n</container>\n');
    const chapters = (b.chapters || []).slice();
    if (!chapters.length) chapters.push({ href: 'text/empty.xhtml', title: b.title || '', xhtml: xhtml({ title: b.title, lang, body: '<p></p>' }) });
    const manifest = [], spine = [];
    const used = new Set();
    const mid = (h) => { let base = 'i_' + h.replace(/[^A-Za-z0-9]/g, '_'); let k = base, n = 1; while (used.has(k)) k = base + '_' + n++; used.add(k); return k; };
    if (b.cover && b.coverPage) {
      const rel = '../' + b.cover;
      chapters.unshift({ href: 'text/cover.xhtml', title: 'Kapak', linear: true, xhtml: xhtml({ title: 'Kapak', lang, style: 'body{margin:0;padding:0;text-align:center}img{max-width:100%;max-height:100vh;height:auto}',
        body: '<div class="cover"><img src="' + escAttr(rel) + '" alt="' + escAttr(b.title || '') + '"/></div>' }) });
    }
    for (const r of b.resources || []) {
      if (files.has('OEBPS/' + r.href)) continue;
      files.set('OEBPS/' + r.href, r.data);
      manifest.push('<item id="' + mid(r.href) + '" href="' + escAttr(r.href) + '" media-type="' + (r.mime || mimeOf(r.href)) + '"' + (r.href === b.cover ? ' properties="cover-image"' : '') + '/>');
    }
    for (const c of chapters) {
      files.set('OEBPS/' + c.href, c.xhtml);
      const k = mid(c.href);
      const props = /<svg[\s>]/.test(c.xhtml) ? ' properties="svg"' : '';
      manifest.push('<item id="' + k + '" href="' + escAttr(c.href) + '" media-type="application/xhtml+xml"' + props + '/>');
      spine.push('<itemref idref="' + k + '"/>');
    }
    // İçindekiler (nav + ncx)
    let toc = b.toc && b.toc.length ? b.toc : chapters.filter(c => c.title && c.href !== 'text/cover.xhtml').map(c => ({ title: c.title, href: c.href }));
    const navLi = items => '<ol>\n' + items.map(t => '<li><a href="' + escAttr(t.href) + '">' + esc(t.title || '…') + '</a>' + (t.children && t.children.length ? navLi(t.children) : '') + '</li>\n').join('') + '</ol>';
    files.set('OEBPS/nav.xhtml', '<?xml version="1.0" encoding="utf-8"?>\n<!DOCTYPE html>\n<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="' + escAttr(lang) + '" lang="' + escAttr(lang) + '">\n' +
      '<head><meta charset="utf-8"/><title>İçindekiler</title></head>\n<body>\n<nav epub:type="toc" id="toc"><h1>İçindekiler</h1>\n' + (toc.length ? navLi(toc) : '<ol><li><a href="' + escAttr(chapters[0].href) + '">' + esc(b.title || '…') + '</a></li></ol>') + '\n</nav>\n</body>\n</html>\n');
    let order = 0;
    const ncxPts = items => items.map(t => { order++; return '<navPoint id="np' + order + '" playOrder="' + order + '"><navLabel><text>' + esc(t.title || '…') + '</text></navLabel><content src="' + escAttr(t.href) + '"/>' + (t.children && t.children.length ? ncxPts(t.children) : '') + '</navPoint>\n'; }).join('');
    files.set('OEBPS/toc.ncx', '<?xml version="1.0" encoding="utf-8"?>\n<ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1">\n<head><meta name="dtb:uid" content="' + escAttr(id) + '"/></head>\n' +
      '<docTitle><text>' + esc(b.title || '') + '</text></docTitle>\n<navMap>\n' + ncxPts(toc.length ? toc : [{ title: b.title || '…', href: chapters[0].href }]) + '</navMap>\n</ncx>\n');
    manifest.unshift('<item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>', '<item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/>');
    const now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    files.set('OEBPS/content.opf', '<?xml version="1.0" encoding="utf-8"?>\n<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid" xml:lang="' + escAttr(lang) + '">\n' +
      '<metadata xmlns:dc="http://purl.org/dc/elements/1.1/">\n<dc:identifier id="bookid">' + esc(id) + '</dc:identifier>\n<dc:title>' + esc(b.title || 'Adsız') + '</dc:title>\n' +
      authors.map(a => '<dc:creator>' + esc(a) + '</dc:creator>\n').join('') + '<dc:language>' + esc(lang) + '</dc:language>\n' +
      (b.description ? '<dc:description>' + esc(b.description) + '</dc:description>\n' : '') +
      (b.cover && manifestIdOf(manifest, b.cover) ? '<meta name="cover" content="' + manifestIdOf(manifest, b.cover) + '"/>\n' : '') +
      '<meta property="dcterms:modified">' + now + '</meta>\n</metadata>\n<manifest>\n' + manifest.join('\n') + '\n</manifest>\n<spine toc="ncx">\n' + spine.join('\n') + '\n</spine>\n</package>\n');
    return files;
  }
  function manifestIdOf(manifest, href) {
    for (const m of manifest) { const r = /id="([^"]+)" href="([^"]+)"/.exec(m); if (r && r[2] === escAttr(href)) return r[1]; }
    return '';
  }
  /** Bir bölüm dosyasından diğerine göreli yol (aynı klasördeyse yalnızca ad). */
  function relPath(from, to) {
    const f = from.split('/'), t = to.split('/');
    f.pop();
    while (f.length && t.length > 1 && f[0] === t[0]) { f.shift(); t.shift(); }
    return f.map(() => '..').concat(t).join('/');
  }

  const api = { decode, normEnc, binString, binBytes, encodeUtf8, base64, imageType, decodeEntities, parse, text, find, findAll, serialize, esc, escAttr, clean, cleanCss, xhtml, build, mimeOf, uuid, relPath };
  root.MurekkepEpub = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
