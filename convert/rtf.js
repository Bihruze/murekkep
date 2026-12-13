'use strict';
// RTF → EPUB. Saf JavaScript; RTF baytları doğrudan taranır.
// Desteklenen: kontrol sözcükleri ve gruplar, \ansicpg ve yazı tipi \fcharset kod sayfaları (1252, 1254 Türkçe, 1251 Kiril,
// ISO-8859-9), \uN (\ucN yedek karakter atlama), \'hh, \par/\pard/\line/\tab/\page, kalın/eğik/altı-üstü çizili/üst-alt simge,
// başlıklar (\outlinelevel, stil tablosundaki "heading N"; yoksa yazı boyutundan tahmin), listeler (\ls/\ilvl + \listtext/\pntext),
// tablolar (\intbl/\cell/\row), HYPERLINK alanları, yer imleri, dipnotlar (\footnote → "Notlar"), PNG/JPEG resimler (\pict),
// \info başlık/yazar/konu, \deflang/\lang dili. Cocoa (TextEdit/textutil) çıktısındaki "\<satır sonu>" paragrafları.
// Desteklenmeyen: WMF/EMF/PICT resimler, çok baytlı Asya kod sayfaları (\'hh çiftleri), metin kutuları/şekiller, üst/alt bilgi, RTFD paketleri.
(function (root) {
  const E = root.MurekkepEpub2 || (typeof require === 'function' ? require('./_epub2.js') : null);
  const C = root.MurekkepConvert || (typeof require === 'function' ? require('./index.js') : null);
  const { esc, escAttr } = E;

  // Atlanan hedefler (içerikleri metne girmez).
  const SKIP = new Set(['colortbl', 'header', 'headerl', 'headerr', 'headerf', 'footer', 'footerl', 'footerr', 'footerf', 'listtable', 'listoverridetable',
    'revtbl', 'rsidtbl', 'generator', 'xmlnstbl', 'themedata', 'colorschememapping', 'latentstyles', 'datastore', 'pgdsctbl', 'mmathPr', 'filetbl',
    'userprops', 'docvar', 'ftnsep', 'ftnsepc', 'aftnsep', 'aftnsepc', 'pntxta', 'pntxtb', 'private', 'xe', 'tc', 'txe', 'template', 'annotation', 'atnid',
    'atnauthor', 'atrfstart', 'atrfend', 'atnref', 'atndate', 'atnicn', 'atntime', 'fldtype', 'datafield', 'formfield', 'shpinst', 'sp', 'sn', 'sv', 'shptxt',
    'nesttableprops', 'listpicture', 'background', 'wgrffmtfilter', 'panose', 'falt', 'fontemb', 'fontfile', 'keycode', 'upr', 'nonshppict', 'objdata',
    'objclass', 'objname', 'objalias', 'objsect', 'oldcprops', 'oldpprops', 'oldsprops', 'oldtprops', 'bkmkend', 'blipuid', 'operator', 'company',
    'manager', 'category', 'hlinkbase', 'docproperties', 'expandedcolortbl', 'ftncn', 'aftncn', 'defchp', 'defpap', 'protusertbl', 'passwordhash',
    'mmath', 'factoidname', 'pgptbl', 'tblDesc', 'tblCaption', 'xmlopen', 'xmlclose', 'xmlattrname', 'xmlattrvalue', 'macrotemp', 'printim', 'buptim',
    'creatim', 'revtim', 'nofpages', 'nofwords', 'nofchars', 'version', 'vern', 'edmins', 'id', 'password', 'stylesheet_ignored', 'NeXTGraphic', 'glid', 'hl']);
  const SYMBOL = { 0xB7: '•', 0xA7: '▪', 0xD8: '➢', 0xFC: '✓', 0x6E: '■', 0x71: '❑', 0x76: '❖', 0xA8: '◆' };
  const CHARSET_CP = { 0: 0, 1: 0, 2: -2, 77: 10000, 128: 932, 129: 949, 134: 936, 136: 950, 161: 1253, 162: 1254, 163: 1258, 177: 1255, 178: 1256, 186: 1257, 204: 1251, 222: 874, 238: 1250 };
  const SPECIAL = { emdash: '—', endash: '–', bullet: '•', lquote: '‘', rquote: '’', ldblquote: '“', rdblquote: '”', emspace: ' ', enspace: ' ',
    qmspace: ' ', zwj: '‍', zwnj: '‌', ltrmark: '‎', rtlmark: '‏', zwbo: '​', zwnbo: '﻿' };

  function parseRtf(b, name) {
    // ------------------------------------------------ durum
    let st = { b: false, i: false, u: false, s: false, v: '', hidden: false, fs: 24, f: -1, uc: 1, dest: null, coll: null, own: false, field: null, link: false, skip: false };
    const stack = [];
    let ansiEnc = 'windows-1252', deff = 0;
    const fonts = {};                 // yazı tipi no → kodlama
    const styles = {};                // \sN → { name, outline }
    const meta = {};
    const langs = {}; let deflang = 0;
    let unicodeSkip = 0;
    const resources = []; let imgN = 0;
    const idg = E.ids('k'); const anchors = new Map();
    const notes = []; let noteN = 0;
    let sample = '';

    // Çıktı hedefi (gövde ya da dipnot)
    const newDoc = () => ({ blocks: [], lb: E.listBuilder(), table: null, row: null, cell: null, para: newPara(), noteN: 0 });
    function newPara() { return { segs: [], text: '', media: false, outline: -1, style: -1, align: '', ls: 0, ilvl: 0, intbl: false, marker: '', sizes: new Map(), pageAfter: false }; }
    let doc = newDoc();
    const docStack = [];
    const P = () => doc.para;

    function encFor() {
      const cs = st.f >= 0 ? fonts[st.f] : fonts[deff];
      if (cs === -2) return 'symbol';
      return cs || ansiEnc;
    }
    function emitText(t) {
      if (!t) return;
      if (st.dest) { if (st.coll && typeof st.coll.text === 'string') st.coll.text += t; return; }
      if (st.hidden) return;
      const p = P();
      p.text += t; p.sizes.set(st.fs, (p.sizes.get(st.fs) || 0) + t.length);
      pushSeg(fmtKey(), esc(t));
    }
    function pushSeg(k, h) { const s = P().segs; const last = s[s.length - 1]; if (last && last.k === k && !last.fixed) last.h += h; else s.push({ k, h }); }
    function pushRaw(h) { P().segs.push({ k: '', h, fixed: true }); }
    const fmtKey = () => (st.b ? 'b' : '') + (st.i ? 'i' : '') + (st.u ? 'u' : '') + (st.s ? 's' : '') + st.v;

    // ------------------------------------------------ paragraf/tablo
    function endPara(kind) {
      const p = P();
      if (doc.linkOpen) { pushRaw('</a>'); }
      let html = E.mergeSegs(p.segs);
      if (doc.linkOpen) { /* bağlantı bir sonraki paragrafta yeniden açılmaz */ doc.linkOpen = false; }
      const text = E.collapse(p.text);
      if (sample.length < 20000) sample += ' ' + text;
      doc.para = newPara();
      // sonraki paragraf biçimi \pard gelene dek sürer (RTF kuralı)
      Object.assign(doc.para, { outline: p.outline, style: p.style, align: p.align, ls: p.ls, ilvl: p.ilvl, intbl: p.intbl });
      html = html.replace(/^(\s| )+/, '').replace(/(\s| )+$/, '');
      if (p.intbl && kind !== 'end') {
        if (!doc.table) { flushList(); doc.table = []; doc.row = []; doc.cell = []; }
        if (html || p.media) doc.cell.push(html);
        if (kind === 'cell') { doc.row.push(doc.cell); doc.cell = []; }
        return;
      }
      if (doc.table && !p.intbl) flushTable();
      if (p.ls > 0 && (text || p.media)) {
        const ordered = /^[(\[]?([0-9]+|[a-zA-Z]|[ivxlcdmIVXLCDM]+)[.)\]]?$/.test(p.marker.replace(/[\s \t]/g, ''));
        const start = ordered ? parseInt(p.marker.replace(/\D/g, ''), 10) || 1 : 1;
        doc.lb.item(p.ilvl, ordered, 'ls' + p.ls, start, html);
        if (p.pageAfter) { flushList(); doc.blocks.push({ html: '<div class="pagebreak"></div>', level: 0 }); }
        return;
      }
      flushList();
      let level = 0;
      if (p.outline >= 0 && p.outline < 6) level = p.outline + 1;
      else if (p.style >= 0 && styles[p.style]) { const s = styles[p.style]; if (s.outline >= 0 && s.outline < 6) level = s.outline + 1; else { const m = /^(?:heading|başlık)\s*(\d)$/i.exec(s.name); if (m) level = Math.min(6, +m[1]); else if (/^title$/i.test(s.name)) level = 1; } }
      const cls = p.align === 'c' ? ' class="c"' : p.align === 'r' ? ' class="r"' : '';
      if (level && text) {
        const id = idg.next(); doc.styleHeadings = true;
        doc.blocks.push({ html: '<h' + level + ' id="' + id + '"' + cls + '>' + E.unbold(html) + '</h' + level + '>', level, text, id });
      } else if (!text && !p.media) {
        const last = doc.blocks[doc.blocks.length - 1];
        if (/<span id=/.test(html)) doc.blocks.push({ html: '<p>' + html + '</p>', level: 0 });
        else if (last && !/class="empty"/.test(last.html) && kind !== 'end') doc.blocks.push({ html: '<p class="empty"> </p>', level: 0 });
      } else {
        let size = 0, best = -1; for (const [s, n] of p.sizes) if (n > best) { best = n; size = s; }
        doc.blocks.push({ html: '<p' + (p.media && !text ? ' class="figure"' : cls) + '>' + html + '</p>', level: 0, p: p.media ? null : { inner: html, text, size: size / 2 } });
      }
      if (p.pageAfter) doc.blocks.push({ html: '<div class="pagebreak"></div>', level: 0 });
    }
    function flushList() { const h = doc.lb.close(); if (h) doc.blocks.push({ html: h, level: 0 }); }
    function endRow() {
      if (!doc.table) return;
      if (doc.cell && doc.cell.length) { doc.row.push(doc.cell); doc.cell = []; }
      if (doc.row.length) doc.table.push(doc.row);
      doc.row = [];
    }
    function flushTable() {
      endRow();
      const t = doc.table; doc.table = null;
      if (!t || !t.length) return;
      const cell = parts => parts.length === 1 ? parts[0] : parts.map(x => '<p>' + x + '</p>').join('');
      doc.blocks.push({ html: '<table>\n' + t.map(r => '<tr>' + r.map(c => '<td>' + cell(c) + '</td>').join('') + '</tr>').join('\n') + '\n</table>', level: 0 });
    }
    function finishDoc() {
      if (P().segs.length || P().text) endPara('end');
      if (doc.table) flushTable();
      flushList();
      return doc.blocks;
    }

    // ------------------------------------------------ hedefler
    function startDest(name) {
      st.dest = name; st.own = true;
      if (name === 'fonttbl') st.coll = { kind: 'font', text: '', cur: -1 };
      else if (name === 'stylesheet') st.coll = { kind: 'style', text: '', sid: -1, ol: -1 };
      else if (name === 'pict') st.coll = { kind: 'pict', text: '', type: '', w: 0, h: 0, sx: 100, bin: [] };
      else if (name === 'fldinst') st.coll = { kind: 'fldinst', text: '' };
      else if (name === 'bkmkstart') st.coll = { kind: 'bkmk', text: '' };
      else if (name === 'listtext' || name === 'pntext') st.coll = { kind: 'marker', text: '' };
      else if (/^meta:/.test(name)) st.coll = { kind: 'meta', key: name.slice(5), text: '' };
      else st.coll = null;
    }
    function endDest(s) {
      const c = s.coll; if (!c) return;
      if (c.kind === 'style') commitStyle(c);
      else if (c.kind === 'meta') { meta[c.key] = E.collapse(c.text); }
      else if (c.kind === 'marker') { if (!st.dest) P().marker = c.text; }
      else if (c.kind === 'fldinst') { if (s.field) s.field.instr += c.text; }
      else if (c.kind === 'bkmk') {
        const nm = E.collapse(c.text); if (nm && !st.dest) { const id = anchors.get(nm) || idg.next(nm); anchors.set(nm, id); pushRaw('<span id="' + id + '"></span>'); }
      } else if (c.kind === 'pict') picture(c);
    }
    function commitStyle(c) {
      const nm = E.collapse(c.text.replace(/;$/, ''));
      if (c.sid >= 0 && nm) styles[c.sid] = { name: nm.toLowerCase(), outline: c.ol };
      c.text = ''; c.sid = -1; c.ol = -1;
    }
    function picture(c) {
      if (st.dest) return;   // iç içe atlanan hedefte
      if (c.type !== 'png' && c.type !== 'jpeg') return;
      const data = c.bin.length ? c.bin[0] : E.hexdecode(c.text);
      const info = E.imageInfo(data); if (!info || !/png|jpeg/.test(info.type)) return;
      const file = 'img/resim' + (++imgN) + '.' + info.ext;
      resources.push({ file, data, type: info.type });
      const w = c.w ? Math.round(c.w / 15 * (c.sx || 100) / 100) : 0;
      P().media = true;
      pushRaw('<img src="' + file + '" alt=""' + (w > 0 && w < 2000 ? ' width="' + w + '"' : '') + '/>');
    }
    function anchorHref(nm) { if (!anchors.has(nm)) anchors.set(nm, idg.next(nm)); return '#' + anchors.get(nm); }

    // ------------------------------------------------ kontrol sözcükleri
    function control(word, param, hasParam) {
      const n = hasParam ? param : 1;
      // hedefler
      if (st.dest === 'fonttbl') {
        if (word === 'f') { st.coll.cur = param; return; }
        if (word === 'fcharset') { const cp = CHARSET_CP[param]; if (cp === -2) fonts[st.coll.cur] = -2; else if (cp) fonts[st.coll.cur] = E.codepage(cp) || 'windows-1252'; else delete fonts[st.coll.cur]; return; }
        if (word === 'cpg' && st.coll.cur >= 0) { const e = E.codepage(param); if (e) fonts[st.coll.cur] = e; return; }
        if (SKIP.has(word) || word === 'panose' || word === 'falt') { st.dest = 'skip'; st.coll = null; return; }
        return;
      }
      if (st.dest === 'stylesheet') {
        if (word === 's') { st.coll.sid = param; return; }
        if (word === 'cs' || word === 'ds' || word === 'ts') { st.coll.sid = -1; return; }
        if (word === 'outlinelevel') { st.coll.ol = param; return; }
        return;
      }
      if (st.dest === 'pict') {
        const c = st.coll;
        if (word === 'pngblip') c.type = 'png'; else if (word === 'jpegblip') c.type = 'jpeg';
        else if (word === 'emfblip' || word === 'wmetafile' || word === 'macpict' || word === 'dibitmap' || word === 'wbitmap') c.type = 'other';
        else if (word === 'picwgoal') c.w = param; else if (word === 'pichgoal') c.h = param; else if (word === 'picscalex') c.sx = param;
        return;
      }
      if (st.dest) {
        if (word === 'u' && st.coll && typeof st.coll.text === 'string') { st.coll.text += String.fromCharCode(param < 0 ? param + 65536 : param); unicodeSkip = st.uc; }
        else if (word === 'uc') st.uc = param;
        else if (word === 'tab' && st.coll && st.coll.kind === 'marker') st.coll.text += ' ';
        else if (/^(title|author|subject|doccomm|keywords)$/.test(word) && st.dest === 'info') startDest('meta:' + word);
        return;
      }
      switch (word) {
        // belge
        case 'ansicpg': { const e = E.codepage(param); if (e) ansiEnc = e; return; }
        case 'mac': ansiEnc = 'windows-1252'; return;
        case 'deff': deff = param; return;
        case 'deflang': deflang = param; return;
        case 'lang': if (param && param !== 1024) langs[param] = (langs[param] || 0) + 1; return;
        case 'uc': st.uc = param; return;
        case 'u': { emitText(String.fromCharCode(param < 0 ? param + 65536 : param)); unicodeSkip = st.uc; return; }
        // paragraf
        case 'par': endPara('par'); return;
        case 'sect': endPara('par'); return;
        case 'page': { if (P().text.trim() || P().media) { P().pageAfter = true; endPara('par'); } else if (doc.blocks.length) doc.blocks.push({ html: '<div class="pagebreak"></div>', level: 0 }); return; }
        case 'pard': { const p = P(); p.outline = -1; p.style = -1; p.align = ''; p.ls = 0; p.ilvl = 0; p.intbl = false; return; }
        case 'outlinelevel': P().outline = param; return;
        case 's': P().style = param; return;
        case 'qc': P().align = 'c'; return;
        case 'qr': P().align = 'r'; return;
        case 'ql': case 'qj': P().align = ''; return;
        case 'ls': P().ls = param || 0; return;
        case 'ilvl': P().ilvl = param; return;
        case 'pnlvlblt': if (!P().ls) P().ls = 9999; return;
        case 'pnlvlbody': if (!P().ls) P().ls = 9998; return;
        case 'intbl': P().intbl = true; return;
        case 'itap': if (param > 0) P().intbl = true; else P().intbl = false; return;
        case 'cell': case 'nestcell': if (!P().intbl) P().intbl = true; endPara('cell'); return;
        case 'row': endRow(); return;
        case 'nestrow': return;
        case 'line': pushRaw('<br/>'); P().text += ' '; return;
        case 'tab': emitText(' '); return;
        // karakter biçimi
        case 'plain': st.b = st.i = st.u = st.s = false; st.v = ''; st.hidden = false; st.fs = 24; st.f = -1; return;
        case 'b': st.b = n !== 0; return;
        case 'i': st.i = n !== 0; return;
        case 'ul': case 'uld': case 'uldb': case 'ulw': case 'ulth': case 'uldash': case 'ulwave': case 'uldashd': case 'ulhwave': st.u = n !== 0; return;
        case 'ulnone': st.u = false; return;
        case 'strike': case 'striked': st.s = n !== 0; return;
        case 'super': st.v = 'sup'; return;
        case 'sub': st.v = 'sub'; return;
        case 'up': st.v = n ? 'sup' : ''; return;
        case 'dn': st.v = n ? 'sub' : ''; return;
        case 'nosupersub': st.v = ''; return;
        case 'v': st.hidden = n !== 0; return;
        case 'fs': st.fs = param || 24; return;
        case 'f': st.f = param; return;
        case 'chftn': if (doc.noteN) { pushRaw('<a href="#nref' + doc.noteN + '">' + doc.noteN + '</a> '); doc.sawRef = true; } return;
        // alanlar
        case 'field': st.field = { instr: '' }; return;
        case 'fldrslt': {
          if (st.field) {
            const ins = st.field.instr;
            const m = /HYPERLINK\s+(?:\\l\s+)?"([^"]*)"/i.exec(ins);
            const lm = /\\l\s+"([^"]*)"/.exec(ins);
            let href = '';
            if (lm) href = anchorHref(lm[1]); else if (m && /^(https?:|mailto:)/i.test(m[1])) href = m[1]; else if (m && /^#/.test(m[1])) href = anchorHref(m[1].slice(1));
            if (href && !doc.linkOpen) { pushRaw('<a href="' + escAttr(href) + '">'); doc.linkOpen = true; st.link = true; }
          }
          return;
        }
      }
      if (SPECIAL[word]) { emitText(SPECIAL[word]); return; }
    }

    // ------------------------------------------------ tarayıcı
    const len = b.length;
    let i = 0;
    let groupStart = false;       // "{" sonrası ilk belirteç mi (hedef tanıma)
    let starred = false;
    let textBuf = [];
    const flushText = () => {
      if (!textBuf.length) return;
      const s = String.fromCharCode.apply(null, textBuf); textBuf = [];
      emitText(s);
    };
    const DESTS = new Set(['fonttbl', 'stylesheet', 'info', 'pict', 'footnote', 'fldinst', 'fldrslt', 'bkmkstart', 'listtext', 'pntext', 'shppict', 'object', 'result', 'field', 'shp', 'nonshppict']);
    while (i < len) {
      const c = b[i];
      if (c === 0x7B) {   // {
        flushText(); unicodeSkip = 0;
        stack.push(st); st = Object.assign({}, st, { own: false, noteOwn: false }); i++; groupStart = true; starred = false; continue;
      }
      if (c === 0x7D) {   // }
        flushText(); unicodeSkip = 0;
        const closing = st;
        if (closing.noteOwn) closeNote();
        if (closing.own && closing.dest === 'stylesheet' && closing.coll && closing.coll.text.trim()) commitStyle(closing.coll);
        if (closing.link && !(stack.length && stack[stack.length - 1].link)) { if (doc.linkOpen) { pushRaw('</a>'); doc.linkOpen = false; } }
        st = stack.pop() || st;
        if (closing.own) endDest(closing);
        else if (closing.dest === 'stylesheet' && st.dest === 'stylesheet' && closing.coll && closing.coll.text.trim()) commitStyle(closing.coll);
        else if (closing.dest === 'fldinst' && st.dest !== 'fldinst' && closing.coll) { /* fldinst kendi grubunda bitti */ }
        i++; groupStart = false; continue;
      }
      if (c === 0x5C) {   // \
        const d = b[i + 1];
        if (d === undefined) break;
        const isLetter = (d >= 0x61 && d <= 0x7A) || (d >= 0x41 && d <= 0x5A);
        if (!isLetter) {
          i += 2;
          if (d === 0x27) {   // \'hh
            const h = String.fromCharCode(b[i], b[i + 1]); i += 2;
            if (unicodeSkip > 0) { unicodeSkip--; continue; }
            const v = parseInt(h, 16); if (isNaN(v)) continue;
            if (st.dest === 'pict') continue;
            const enc = encFor();
            flushText();
            emitText(enc === 'symbol' ? (SYMBOL[v] || '') : E.byteChar(v, enc));
            groupStart = false; continue;
          }
          flushText();
          if (d === 0x2A) { starred = true; continue; }   // \*
          if (unicodeSkip > 0 && d !== 0x0A && d !== 0x0D) { unicodeSkip--; continue; }
          if (d === 0x5C || d === 0x7B || d === 0x7D) { textBuf.push(d); groupStart = false; continue; }
          if (d === 0x7E) { emitText(' '); continue; }
          if (d === 0x2D) { emitText('­'); continue; }
          if (d === 0x5F) { emitText('‑'); continue; }
          if (d === 0x0A || d === 0x0D) { if (!st.dest) endPara('par'); continue; }   // "\<satır sonu>" = \par
          if (d === 0x7C || d === 0x3A) continue;
          continue;
        }
        // \sözcük[-N][ ]
        let j = i + 1;
        while (j < len && ((b[j] >= 0x61 && b[j] <= 0x7A) || (b[j] >= 0x41 && b[j] <= 0x5A))) j++;
        const word = String.fromCharCode.apply(null, b.subarray(i + 1, j));
        let hasParam = false, param = 0, neg = false;
        if (b[j] === 0x2D) { neg = true; j++; }
        let k = j; while (k < len && b[k] >= 0x30 && b[k] <= 0x39 && k - j < 10) k++;
        if (k > j) { hasParam = true; param = parseInt(String.fromCharCode.apply(null, b.subarray(j, k)), 10); if (neg) param = -param; j = k; } else if (neg) j--;
        if (b[j] === 0x20) j++;
        i = j;
        flushText();
        if (word === 'bin') {   // ikili veri
          const nb = Math.max(0, param);
          if (st.dest === 'pict' && st.coll) st.coll.bin.push(b.slice(i, i + nb));
          i += nb; groupStart = false; continue;
        }
        if (unicodeSkip > 0) { unicodeSkip--; groupStart = false; continue; }
        if (st.dest === 'skip') { groupStart = false; continue; }
        const wasStart = groupStart; groupStart = false;
        if (wasStart || starred) {
          if (starred && !DESTS.has(word)) { st.dest = 'skip'; st.coll = null; starred = false; continue; }
          starred = false;
          if (SKIP.has(word)) { st.dest = 'skip'; st.coll = null; continue; }
          if (DESTS.has(word)) {
            if (word === 'nonshppict') { st.dest = 'skip'; st.coll = null; continue; }
            if (word === 'shppict' || word === 'object' || word === 'result' || word === 'shp' || word === 'field') { if (word === 'field') control(word, param, hasParam); continue; }
            if (word === 'fldrslt') { control(word, param, hasParam); continue; }
            if (word === 'footnote') { if (st.dest) { st.dest = 'skip'; st.coll = null; continue; } openNote(); continue; }
            if (word === 'info') { st.dest = 'info'; st.own = true; st.coll = null; continue; }
            if ((word === 'listtext' || word === 'pntext') && st.dest) { st.dest = 'skip'; continue; }
            startDest(word); continue;
          }
        }
        if (SKIP.has(word) && !/^(id|hl|password|version|operator|company|manager|category)$/.test(word)) { st.dest = 'skip'; st.coll = null; continue; }
        if (st.dest === 'info' && /^(title|author|subject|doccomm|keywords)$/.test(word)) { startDest('meta:' + word); continue; }
        control(word, param, hasParam);
        continue;
      }
      // düz metin
      groupStart = false;
      if (c === 0x0D || c === 0x0A) { i++; continue; }
      if (unicodeSkip > 0) { unicodeSkip--; i++; continue; }
      if (st.dest === 'skip') { i++; continue; }
      if (st.dest === 'stylesheet' && c === 0x3B) { flushText(); st.coll.text += ';'; commitStyle(st.coll); i++; continue; }
      if (st.dest === 'pict') { if (st.coll) st.coll.text += String.fromCharCode(c); i++; continue; }
      if (c >= 0x80) {   // 8 bitlik baytlar (kurala aykırı ama yaygın)
        flushText(); emitText(E.byteChar(c, encFor() === 'symbol' ? ansiEnc : encFor())); i++; continue;
      }
      if (c === 0x09) { flushText(); emitText(' '); i++; continue; }
      textBuf.push(c); i++;
      if (textBuf.length > 4096) flushText();
    }
    flushText();

    function openNote() {
      const n = ++noteN;
      pushRaw('<a class="noteref" epub:type="noteref" id="nref' + n + '" href="#note' + n + '"><sup>' + n + '</sup></a>');
      docStack.push(doc); doc = newDoc(); doc.noteN = n;
      st.noteOwn = true;
      // dipnot gövdesi ana metnin biçimini devralmaz
      st.b = st.i = st.u = st.s = false; st.v = '';
    }
    function closeNote() {
      const n = doc.noteN, saw = doc.sawRef;
      const blocks = finishDoc().filter(x => !/class="empty"/.test(x.html)).map(x => x.html);
      doc = docStack.pop();
      if (!saw) { if (blocks.length && /^<p[ >]/.test(blocks[0])) blocks[0] = blocks[0].replace(/^<p([^>]*)>/, '<p$1><a href="#nref' + n + '">' + n + '</a> '); else blocks.unshift('<p><a href="#nref' + n + '">' + n + '</a></p>'); }
      notes.push('<div class="note" epub:type="footnote" id="note' + n + '">\n' + blocks.join('\n') + '\n</div>');
    }
    // Dipnot dışı hedefte "footnote" (dest null değil) durumunda stack'te kalan belge varsa kapat.
    while (docStack.length) closeNote();

    const blocks = finishDoc();
    if (!doc.styleHeadings) {
      const lv = E.guessHeadings(blocks.map(x => x.p ? { size: x.p.size, text: x.p.text } : { size: 0, text: '' }));
      blocks.forEach((x, k) => { if (lv[k]) { const id = idg.next(); x.level = lv[k]; x.id = id; x.text = x.p.text; x.html = '<h' + lv[k] + ' id="' + id + '">' + E.unbold(x.p.inner) + '</h' + lv[k] + '>'; } });
    }
    // dil
    let lcid = deflang && deflang !== 1024 ? deflang : 0;
    let best = 0; for (const k of Object.keys(langs)) if (langs[k] > best) { best = langs[k]; lcid = +k; }
    let language = E.LCID[lcid] || '';
    const g = E.guessLang(sample);
    if (!language || (language === 'en' && g === 'tr')) language = g || language;
    let title = meta.title;
    if (!title) { const h = blocks.find(x => x.level === 1); title = h ? h.text : E.baseName(name); }
    return { blocks, title, author: meta.author || '', language, description: meta.doccomm || meta.subject || '', subjects: (meta.keywords || '').split(/[,;]/).map(s => s.trim()).filter(Boolean), resources, notesHtml: notes.join('\n') };
  }

  C.register({
    id: 'rtf', name: 'Zengin metin (RTF)', exts: ['.rtf'],
    sniff(bytes) { return bytes.length > 5 && bytes[0] === 0x7B && bytes[1] === 0x5C && bytes[2] === 0x72 && bytes[3] === 0x74 && bytes[4] === 0x66; },   // {\rtf
    async convert({ name, bytes }) {
      let b = bytes;
      if (b[0] === 0xEF && b[1] === 0xBB && b[2] === 0xBF) b = b.subarray(3);
      if (!(b[0] === 0x7B && b[1] === 0x5C && b[2] === 0x72 && b[3] === 0x74 && b[4] === 0x66)) throw new Error('Bu dosya geçerli bir RTF belgesi değil ("{\\rtf" ile başlamıyor).');
      const r = parseRtf(b, name);
      const files = E.finish(r);
      return { title: r.title, author: r.author, language: r.language, files };
    },
  });
  if (typeof module === 'object' && module.exports) module.exports = { parseRtf };
})(typeof globalThis !== 'undefined' ? globalThis : this);
