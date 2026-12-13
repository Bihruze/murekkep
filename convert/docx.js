'use strict';
// DOCX (Office Open XML / Word) → EPUB. Saf JavaScript; zip açma platformdan (input.unzip).
// Desteklenen: Başlık 1–6 / Konu Başlığı / Alt Konu Başlığı biçemleri (yoksa yazı boyutundan tahmin), Başlık 1'de bölümleme,
// kalın/eğik/altı çizili/üstü çizili/üst-alt simge, numbering.xml listeleri (ul/ol, iç içe, numara sürmesi), tablolar
// (gridSpan → colspan, vMerge → rowspan), köprüler (ilişkiler ve yer imleri, HYPERLINK alanları), resimler (word/media,
// a:blip ve VML), dipnot/sonnotlar (sona "Notlar" bölümü, geri bağlantılı), sayfa sonları, docProps/core.xml üst verisi.
// Desteklenmeyen: EMF/WMF/TIFF resimler (atlanır), metin kutuları, SmartArt/grafikler, açıklamalar, değişiklik izleme (kabul edilmiş gibi),
// sütunlar, üst/alt bilgiler, parolalı ve eski .doc dosyaları (Türkçe hata).
(function (root) {
  const E = root.MurekkepEpub2 || (typeof require === 'function' ? require('./_epub2.js') : null);
  const C = root.MurekkepConvert || (typeof require === 'function' ? require('./index.js') : null);
  const { esc, escAttr, kids, kid, find, findAll, textOf } = E;

  const on = el => !!el && !/^(0|false|off|none)$/i.test(el.attrs['w:val'] || '');
  const val = (el, a) => (el ? el.attrs[a || 'w:val'] : undefined);
  const WEB_IMG = /^image\/(png|jpeg|gif|webp|svg\+xml|bmp|avif)$/;

  function rels(zip, part) {
    const m = new Map();
    const path = part.replace(/[^/]*$/, '') + '_rels/' + part.replace(/^.*\//, '') + '.rels';
    const b = E.zipGet(zip, path);
    if (!b) return m;
    for (const r of findAll(E.parse(E.decode(b)), 'Relationship')) {
      const ext = /^external$/i.test(r.attrs.TargetMode || '');
      m.set(r.attrs.Id, { type: r.attrs.Type || '', ext, target: ext ? r.attrs.Target : E.resolvePath(part, r.attrs.Target || '') });
    }
    return m;
  }

  function readStyles(zip) {
    const st = new Map(); let defSize = 0, lang = '';
    const b = E.zipGet(zip, 'word/styles.xml');
    if (b) {
      const doc = E.parse(E.decode(b));
      const dd = find(doc, 'w:docDefaults');
      if (dd) { defSize = +val(find(dd, 'w:sz')) || 0; lang = val(find(dd, 'w:lang')) || ''; }
      for (const s of findAll(doc, 'w:style')) {
        const pPr = kid(s, 'w:pPr'), rPr = kid(s, 'w:rPr');
        st.set(s.attrs['w:styleId'], {
          type: s.attrs['w:type'], name: String(val(kid(s, 'w:name')) || '').toLowerCase(), basedOn: val(kid(s, 'w:basedOn')),
          outline: pPr && kid(pPr, 'w:outlineLvl') ? +val(kid(pPr, 'w:outlineLvl')) : null,
          numId: pPr && find(pPr, 'w:numId') ? val(find(pPr, 'w:numId')) : null, ilvl: pPr && find(pPr, 'w:ilvl') ? +val(find(pPr, 'w:ilvl')) : null,
          rPr,
        });
      }
    }
    const chain = id => { const out = []; for (let i = 0; id && st.has(id) && i < 20; i++) { out.push(st.get(id)); id = st.get(id).basedOn; } return out; };
    const cache = new Map();
    function info(id) {
      if (cache.has(id)) return cache.get(id);
      const ch = chain(id); const r = { level: 0, kind: '', numId: null, ilvl: null, rPrs: ch.map(s => s.rPr).filter(Boolean) };
      for (const s of ch) {
        const m = /^(?:heading|başlık|überschrift|titre|titolo|título|kop)\s*(\d)$/.exec(s.name) || (/^heading(\d)$/i.exec(id || '') && s === ch[0] ? /^heading(\d)$/i.exec(id) : null);
        if (!r.level && m && +m[1] >= 1 && +m[1] <= 9) r.level = Math.min(6, +m[1]);
        if (!r.level && s.outline != null && s.outline < 6) r.level = s.outline + 1;
        if (!r.kind && /^(title|konu başlığı|başlık)$/.test(s.name)) r.kind = 'title';
        if (!r.kind && /^(subtitle|alt konu başlığı|alt başlık)$/.test(s.name)) r.kind = 'subtitle';
        if (!r.kind && /^(quote|intense quote|alıntı|block text|blockquote)$/.test(s.name)) r.kind = 'quote';
        if (!r.kind && /^toc \d|^(içindekiler|toc heading|table of contents|tablo of figures)/.test(s.name)) r.kind = 'toc';
        if (!r.kind && /^(html preformatted|plain text|code|source code)$/.test(s.name)) r.kind = 'pre';
        if (r.numId == null && s.numId != null) { r.numId = s.numId; r.ilvl = s.ilvl || 0; }
      }
      if (r.kind === 'title') r.level = 1;
      cache.set(id, r); return r;
    }
    return { info, defSize, lang, has: id => st.has(id) };
  }

  function readNumbering(zip) {
    const abs = new Map(), nums = new Map();
    const b = E.zipGet(zip, 'word/numbering.xml');
    if (b) {
      const doc = E.parse(E.decode(b));
      for (const a of findAll(doc, 'w:abstractNum')) {
        const lv = {};
        for (const l of kids(a, 'w:lvl')) lv[+l.attrs['w:ilvl']] = { fmt: val(kid(l, 'w:numFmt')) || 'decimal', start: +val(kid(l, 'w:start')) || 1, text: val(kid(l, 'w:lvlText')) || '' };
        abs.set(a.attrs['w:abstractNumId'], lv);
      }
      for (const n of findAll(doc, 'w:num')) {
        const over = {};
        for (const o of kids(n, 'w:lvlOverride')) { const so = kid(o, 'w:startOverride'); if (so) over[+o.attrs['w:ilvl']] = +val(so); }
        nums.set(n.attrs['w:numId'], { abs: val(kid(n, 'w:abstractNumId')), over });
      }
    }
    return (numId, ilvl) => {
      const n = nums.get(String(numId)); const lv = n && abs.get(n.abs); const l = lv && (lv[ilvl] || lv[0]);
      if (!l) return { ordered: false, start: 1, none: false };
      return { ordered: !/^(bullet|none)$/.test(l.fmt), none: l.fmt === 'none' && !l.text, start: n.over[ilvl] || l.start, key: n.abs };
    };
  }

  function convertDocx(name, zip, log) {
    let main = 'word/document.xml';
    for (const r of rels(zip, '').values()) if (/\/officeDocument$/.test(r.type) && !r.ext) main = r.target;
    const mainBytes = E.zipGet(zip, main);
    if (!mainBytes) throw new Error('Bu DOCX dosyası okunamadı: belge gövdesi (word/document.xml) bulunamadı.');
    const doc = E.parse(E.decode(mainBytes));
    const body = find(doc, 'w:body');
    if (!body) throw new Error('Bu DOCX dosyası okunamadı: belge gövdesi boş.');

    const styles = readStyles(zip);
    const numbering = readNumbering(zip);
    const ctx = {
      rels: rels(zip, main), styles, numbering, zip, idg: E.ids('k'),
      images: new Map(), resources: [], usedNames: new Set(),
      anchors: new Map(), notes: { foot: new Map(), end: new Map() }, noteQueue: [], noteN: 0, curNote: 0,
      styleHeadings: false, textLen: 0, sample: '',
    };
    for (const [kind, part] of [['foot', 'footnotes'], ['end', 'endnotes']]) {
      let path = 'word/' + part + '.xml';
      for (const r of ctx.rels.values()) if (new RegExp('/' + part.slice(0, -1) + 's$').test(r.type)) path = r.target;
      const b = E.zipGet(zip, path);
      if (!b) continue;
      const nd = E.parse(E.decode(b));
      const relsN = rels(zip, path);
      for (const f of findAll(nd, 'w:' + part.slice(0, -1))) {
        if (/separator|continuation/i.test(f.attrs['w:type'] || '')) continue;
        ctx.notes[kind].set(f.attrs['w:id'], { node: f, rels: relsN });
      }
    }

    const blocks = convertBlocks(body, ctx, true);
    // Biçem başlığı yoksa: yazı boyutundan tahmin.
    if (!ctx.styleHeadings) {
      const recs = blocks.map(b => b.p ? { size: b.p.size, text: b.p.text } : { size: 0, text: '' });
      const lv = E.guessHeadings(recs);
      blocks.forEach((b, i) => { if (lv[i]) headingize(b, lv[i], ctx); });
    }
    // Notlar
    let notesHtml = '';
    for (let q = 0; q < ctx.noteQueue.length; q++) {
      const { kind, id, n } = ctx.noteQueue[q];
      const note = ctx.notes[kind].get(String(id));
      if (!note) continue;
      const saved = ctx.rels; ctx.rels = note.rels; ctx.curNote = n; ctx.sawNoteRef = false;
      let html = convertBlocks(note.node, ctx, false).map(b => b.html).join('\n');
      ctx.rels = saved; ctx.curNote = 0;
      if (!ctx.sawNoteRef) html = '<p><a href="#nref' + n + '">' + n + '</a></p>\n' + html;
      notesHtml += '<div class="note" epub:type="' + (kind === 'end' ? 'endnote' : 'footnote') + '" id="note' + n + '">\n' + html + '\n</div>\n';
    }

    // Üst veri
    const meta = {};
    const core = E.zipGet(zip, 'docProps/core.xml');
    if (core) {
      const cd = E.parse(E.decode(core));
      for (const k of ['title', 'creator', 'language', 'description', 'subject', 'keywords', 'created']) { const el = E.findLocal(cd, k); if (el) meta[k] = E.collapse(textOf(el)); }
    }
    let title = meta.title;
    if (!title) { const h = blocks.find(b => b.level === 1 || b.kind === 'title'); title = h ? h.text : E.baseName(name); }
    let language = E.normLang(meta.language) || E.normLang(styles.lang);
    if (!language) { const sb = E.zipGet(zip, 'word/settings.xml'); if (sb) { const m = /<w:themeFontLang\b[^>]*\bw:val="([^"]+)"/.exec(E.decode(sb)); if (m) language = E.normLang(m[1]); } }
    if (!language) language = E.guessLang(ctx.sample);
    if (language && /^en/i.test(language) && E.guessLang(ctx.sample) === 'tr') language = 'tr';   // "en-US" varsayılanı Türkçe metinde yanıltıcı
    const author = meta.creator || '';
    const files = E.finish({
      blocks, title, author, language, description: meta.description, date: meta.created,
      subjects: (meta.keywords || '').split(/[,;]/).map(s => s.trim()).filter(Boolean), resources: ctx.resources, notesHtml,
    });
    return { title, author, language, files };
  }

  function headingize(b, level, ctx) {
    const id = ctx.idg.next();
    b.level = level; b.id = id; b.text = b.p.text;
    b.html = '<h' + level + ' id="' + id + '"' + (b.p.cls ? ' class="' + b.p.cls + '"' : '') + '>' + E.unbold(b.p.inner) + '</h' + level + '>';
  }

  /** Gövde/hücre/not içeriğini bloklara çevir. */
  function convertBlocks(node, ctx, top) {
    const out = [];
    const lb = E.listBuilder();
    const flush = () => { const h = lb.close(); if (h) out.push({ html: h, level: 0 }); };
    const walk = parent => {
      for (const el of parent.children) {
        if (!el.name) continue;
        if (el.name === 'w:p') para(el);
        else if (el.name === 'w:tbl') { flush(); out.push({ html: table(el, ctx), level: 0 }); }
        else if (el.name === 'w:sdt') {
          const gal = find(el, 'w:docPartGallery');
          if (gal && /table of contents/i.test(val(gal) || '')) continue;
          const c = kid(el, 'w:sdtContent'); if (c) walk(c);
        } else if (el.name === 'w:customXml' || el.name === 'w:ins' || el.name === 'w:moveTo' || el.name === 'w:smartTag') walk(el);
        else if (el.name === 'w:bookmarkStart') { const a = anchor(el, ctx); if (a) { flush(); out.push({ html: a, level: 0 }); } }
      }
    };
    const para = p => {
      const pPr = kid(p, 'w:pPr');
      const sid = pPr ? val(kid(pPr, 'w:pStyle')) : null;
      const si = ctx.styles.info(sid || 'Normal');
      if (si.kind === 'toc') return;
      const r = inline(p, ctx, si);
      if (r.pageBefore || (pPr && on(kid(pPr, 'w:pageBreakBefore')))) { flush(); if (out.length) out.push({ html: '<div class="pagebreak"></div>', level: 0 }); }
      let level = si.level;
      if (pPr && kid(pPr, 'w:outlineLvl')) { const o = +val(kid(pPr, 'w:outlineLvl')); if (o < 6) level = o + 1; }
      const jc = pPr ? val(kid(pPr, 'w:jc')) : '';
      let cls = jc === 'center' ? 'c' : jc === 'right' || jc === 'end' ? 'r' : '';
      const text = E.collapse(r.text);
      ctx.textLen += text.length; if (ctx.sample.length < 20000) ctx.sample += ' ' + text;
      const numPr = pPr && kid(pPr, 'w:numPr');
      let numId = numPr ? val(kid(numPr, 'w:numId')) : si.numId;
      const ilvl = numPr && kid(numPr, 'w:ilvl') ? +val(kid(numPr, 'w:ilvl')) : (si.ilvl || 0);
      if (numId != null && String(numId) !== '0' && !level && si.kind !== 'title') {
        const li = ctx.numbering(numId, ilvl);
        if (!li.none) { lb.item(ilvl, li.ordered, li.key || numId, li.start, r.html || ''); if (r.pageAfter) { flush(); out.push({ html: '<div class="pagebreak"></div>', level: 0 }); } return; }
      }
      flush();
      if (level && text) {
        ctx.styleHeadings = true;
        const id = ctx.idg.next();
        if (si.kind === 'title') cls = 'title';
        out.push({ html: '<h' + level + ' id="' + id + '"' + (cls ? ' class="' + cls + '"' : '') + '>' + r.html + '</h' + level + '>', level, text, id, kind: si.kind });
      } else if (!text && !r.media) {
        const last = out[out.length - 1];
        if (r.html.trim()) out.push({ html: '<p>' + r.html + '</p>', level: 0 });   // yalnızca yer imi vb.
        else if (top && last && !/class="empty"/.test(last.html)) out.push({ html: '<p class="empty"> </p>', level: 0 });
      } else {
        if (si.kind === 'subtitle') cls = 'subtitle';
        if (r.media && !text) cls = cls ? cls + ' figure' : 'figure';
        const tag = si.kind === 'quote' ? 'blockquote' : si.kind === 'pre' ? 'pre' : 'p';
        const html = tag === 'blockquote' ? '<blockquote><p' + (cls ? ' class="' + cls + '"' : '') + '>' + r.html + '</p></blockquote>'
          : '<' + tag + (cls ? ' class="' + cls + '"' : '') + '>' + r.html + '</' + tag + '>';
        out.push({ html, level: 0, p: top && !r.media && tag === 'p' ? { inner: r.html, text, size: r.size / 2, cls: cls } : null });
      }
      if (r.pageAfter) out.push({ html: '<div class="pagebreak"></div>', level: 0 });
    };
    walk(node);
    flush();
    return out;
  }

  function anchor(el, ctx) {
    const nm = el.attrs['w:name'];
    if (!nm || nm === '_GoBack') return '';
    const id = ctx.anchors.get(nm) || ctx.idg.next(nm);
    ctx.anchors.set(nm, id);
    return '<span id="' + id + '"></span>';
  }
  function anchorHref(nm, ctx) { if (!ctx.anchors.has(nm)) ctx.anchors.set(nm, ctx.idg.next(nm)); return '#' + ctx.anchors.get(nm); }

  // ---------------------------------------------------------------- satır içi
  function runFormat(rPr, ctx, si) {
    const f = { b: false, i: false, u: false, s: false, v: '', hidden: false, size: 0 };
    const apply = rp => {
      if (!rp) return;
      for (const c of rp.children) {
        if (!c.name) continue;
        switch (c.name) {
          case 'w:b': f.b = on(c); break;
          case 'w:i': f.i = on(c); break;
          case 'w:u': f.u = on(c) && val(c) !== 'none'; break;
          case 'w:strike': case 'w:dstrike': f.s = on(c); break;
          case 'w:vertAlign': f.v = val(c) === 'superscript' ? 'sup' : val(c) === 'subscript' ? 'sub' : ''; break;
          case 'w:vanish': f.hidden = on(c); break;
          case 'w:sz': f.size = +val(c) || f.size; break;
        }
      }
    };
    f.size = ctx.styles.defSize || 0;
    for (let k = si.rPrs.length - 1; k >= 0; k--) apply(si.rPrs[k]);
    const rs = rPr && kid(rPr, 'w:rStyle');
    if (rs) { const ci = ctx.styles.info(val(rs)); for (let k = ci.rPrs.length - 1; k >= 0; k--) apply(ci.rPrs[k]); }
    apply(rPr);
    return f;
  }

  /** Paragraf içeriği → { html, text, size (yarım punto, baskın), media, pageBefore, pageAfter } */
  function inline(p, ctx, si) {
    const segs = [];            // { k: biçim anahtarı, h: html }
    let text = '', media = false, pageBefore = false, pageAfter = false;
    const sizes = new Map();
    const fields = [];         // karmaşık alanlar: { instr, phase, segs }
    const target = () => { for (let i = fields.length - 1; i >= 0; i--) { if (fields[i].phase === 'instr') return null; return fields[i].segs; } return segs; };
    const push = (k, h) => { const t = target(); if (t && h) t.push({ k, h }); };
    const keyOf = f => (f.b ? 'b' : '') + (f.i ? 'i' : '') + (f.u ? 'u' : '') + (f.s ? 's' : '') + f.v;

    const run = r => {
      const rPr = kid(r, 'w:rPr');
      const f = runFormat(rPr, ctx, si);
      if (f.hidden) return;
      const k = keyOf(f);
      for (const c of r.children) {
        if (!c.name) continue;
        switch (c.name) {
          case 'w:t': { const t = textOf(c); if (target()) { text += t; sizes.set(f.size, (sizes.get(f.size) || 0) + t.length); } push(k, esc(t)); break; }
          case 'w:tab': case 'w:ptab': push(k, ' '); if (target()) text += ' '; break;
          case 'w:br': case 'w:cr':
            if (val(c, 'w:type') === 'page') { if (!text.trim() && !media) pageBefore = true; else pageAfter = true; }
            else if (val(c, 'w:type') !== 'column') push(k, '<br/>');
            break;
          case 'w:noBreakHyphen': push(k, '‑'); text += '-'; break;
          case 'w:softHyphen': push(k, '­'); break;
          case 'w:sym': {
            const ch = parseInt(c.attrs['w:char'] || '', 16);
            const s = ch === 0xF0B7 || ch === 0xB7 ? '•' : ch === 0xF0A7 ? '▪' : ch >= 0xF000 ? '' : ch > 0 ? String.fromCharCode(ch) : '';
            if (s) { push(k, esc(s)); text += s; }
            break;
          }
          case 'w:drawing': case 'w:pict': case 'w:object': case 'mc:AlternateContent': {
            const h = picture(c, ctx); if (h) { media = true; push('', h); }
            break;
          }
          case 'w:footnoteReference': case 'w:endnoteReference': {
            const n = ++ctx.noteN;
            ctx.noteQueue.push({ kind: c.name === 'w:footnoteReference' ? 'foot' : 'end', id: c.attrs['w:id'], n });
            push('', '<a class="noteref" epub:type="noteref" id="nref' + n + '" href="#note' + n + '"><sup>' + n + '</sup></a>');
            break;
          }
          case 'w:footnoteRef': case 'w:endnoteRef':
            if (ctx.curNote) { ctx.sawNoteRef = true; push('', '<a href="#nref' + ctx.curNote + '">' + ctx.curNote + '</a>'); }
            break;
          case 'w:fldChar': {
            const t = c.attrs['w:fldCharType'];
            if (t === 'begin') fields.push({ instr: '', phase: 'instr', segs: [] });
            else if (t === 'separate' && fields.length) fields[fields.length - 1].phase = 'result';
            else if (t === 'end' && fields.length) {
              const fl = fields.pop(); const html = merge(fl.segs);
              const m = /^\s*HYPERLINK\s+(?:\\l\s+)?"([^"]*)"(?:\s+\\l\s+"([^"]*)")?/i.exec(fl.instr);
              const lm = /\\l\s+"([^"]*)"/.exec(fl.instr);
              let href = '';
              if (m) href = /\\l\s+"/.test(fl.instr.slice(0, fl.instr.indexOf('"'))) ? anchorHref(m[1], ctx) : (lm ? anchorHref(lm[1], ctx) : safeHref(m[1]));
              push('', href ? '<a href="' + escAttr(href) + '">' + html + '</a>' : html);
            }
            break;
          }
          case 'w:instrText': if (fields.length && fields[fields.length - 1].phase === 'instr') fields[fields.length - 1].instr += textOf(c); break;
          case 'm:oMath': case 'm:oMathPara': { const t = mathText(c); push('i', esc(t)); text += t; break; }
        }
      }
    };
    const walk = parent => {
      for (const c of parent.children) {
        if (!c.name) continue;
        switch (c.name) {
          case 'w:r': run(c); break;
          case 'w:hyperlink': {
            const sub = [];
            const save = segs.length; walk(c);
            const inner = segs.splice(save).map(s => s); sub.push(...inner);
            const rid = c.attrs['r:id'], anc = c.attrs['w:anchor'];
            let href = '';
            if (rid && ctx.rels.has(rid)) href = safeHref(ctx.rels.get(rid).target) + (anc ? '#' + anc : '');
            else if (anc) href = anchorHref(anc, ctx);
            const html = merge(sub);
            segs.push({ k: '', h: href ? '<a href="' + escAttr(href) + '">' + html + '</a>' : html });
            break;
          }
          case 'w:fldSimple': {
            const save = segs.length; walk(c);
            const inner = merge(segs.splice(save));
            const m = /^\s*HYPERLINK\s+"([^"]*)"/i.exec(c.attrs['w:instr'] || '');
            const lm = /\\l\s+"([^"]*)"/.exec(c.attrs['w:instr'] || '');
            const href = lm ? anchorHref(lm[1], ctx) : m ? safeHref(m[1]) : '';
            segs.push({ k: '', h: href ? '<a href="' + escAttr(href) + '">' + inner + '</a>' : inner });
            break;
          }
          case 'w:ins': case 'w:moveTo': case 'w:smartTag': case 'w:customXml': case 'w:dir': case 'w:bdo': walk(c); break;
          case 'w:sdt': { const sc = kid(c, 'w:sdtContent'); if (sc) walk(sc); break; }
          case 'w:bookmarkStart': { const a = anchor(c, ctx); if (a) push('', a); break; }
          case 'm:oMath': case 'm:oMathPara': { const t = mathText(c); push('i', esc(t)); text += t; break; }
        }
      }
    };
    walk(p);
    let size = 0, best = -1; for (const [s, n] of sizes) if (n > best) { best = n; size = s; }
    return { html: merge(segs), text, size, media, pageBefore, pageAfter };
  }
  function mathText(n) { return findAll(n, 'm:t').map(textOf).join(''); }
  function safeHref(u) {
    u = String(u || '').trim();
    if (/^(https?:|mailto:|ftp:)/i.test(u)) return u;
    if (u[0] === '#') return u;
    return /^[a-z][a-z0-9+.-]*:/i.test(u) ? '' : (u ? '' : '');   // yerel dosya / file: bağlantıları kitapta çalışmaz
  }

  /** Aynı biçimli ardışık parçaları birleştirip etiketle sar. */
  function merge(segs) {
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
    for (const s of segs) {
      if (s.k !== k) { html += wrap(k, buf); buf = ''; k = s.k; }
      buf += s.h;
    }
    return html + wrap(k, buf);
  }

  function picture(node, ctx) {
    if (node.name === 'mc:AlternateContent') {
      for (const c of kids(node)) { const h = picture(c, ctx); if (h) return h; }
      return '';
    }
    let rid = '', cx = 0, alt = '';
    const blip = find(node, 'a:blip');
    if (blip) rid = blip.attrs['r:embed'] || blip.attrs['r:link'] || '';
    if (!rid) { const im = find(node, 'v:imagedata'); if (im) { rid = im.attrs['r:id'] || ''; alt = im.attrs['o:title'] || ''; } }
    if (!rid) return '';
    const ext = find(node, 'wp:extent'); if (ext) cx = +ext.attrs.cx || 0;
    const pr = find(node, 'wp:docPr'); if (pr) alt = pr.attrs.descr || pr.attrs.title || alt;
    const rel = ctx.rels.get(rid);
    if (!rel || rel.ext) return '';
    const file = addImage(ctx, rel.target);
    if (!file) return alt ? '<span class="alt">[' + esc(alt) + ']</span> ' : '';
    const w = cx ? Math.round(cx / 9525) : 0;
    return '<img src="' + escAttr(file) + '" alt="' + escAttr(E.collapse(alt)) + '"' + (w > 0 && w < 2000 ? ' width="' + w + '"' : '') + '/>';
  }

  function addImage(ctx, path) {
    if (ctx.images.has(path)) return ctx.images.get(path);
    const b = E.zipGet(ctx.zip, path);
    const info = b && E.imageInfo(b);
    if (!info || !WEB_IMG.test(info.type)) { ctx.images.set(path, ''); return ''; }
    let base = path.replace(/^.*\//, '').replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]/g, '_') || 'resim';
    let fn = 'img/' + base + '.' + info.ext, n = 1;
    while (ctx.usedNames.has(fn)) fn = 'img/' + base + '_' + (++n) + '.' + info.ext;
    ctx.usedNames.add(fn);
    ctx.resources.push({ file: fn, data: b, type: info.type });
    ctx.images.set(path, fn);
    return fn;
  }

  // ---------------------------------------------------------------- tablolar
  function table(tbl, ctx) {
    const rows = [];
    const above = {};
    for (const tr of kids(tbl, 'w:tr')) {
      const trPr = kid(tr, 'w:trPr');
      const header = trPr && on(kid(trPr, 'w:tblHeader'));
      let col = trPr && kid(trPr, 'w:gridBefore') ? +val(kid(trPr, 'w:gridBefore')) || 0 : 0;
      const cells = [];
      const tcs = [];
      const collect = n => { for (const c of kids(n)) { if (c.name === 'w:tc') tcs.push(c); else if (c.name === 'w:sdt') { const sc = kid(c, 'w:sdtContent'); if (sc) collect(sc); } else if (c.name === 'w:customXml') collect(c); } };
      collect(tr);
      for (const tc of tcs) {
        const pr = kid(tc, 'w:tcPr');
        const span = pr && kid(pr, 'w:gridSpan') ? Math.max(1, +val(kid(pr, 'w:gridSpan')) || 1) : 1;
        const vm = pr && kid(pr, 'w:vMerge');
        if (vm && val(vm) !== 'restart' && above[col]) { above[col].rowspan++; col += span; continue; }
        const bl = convertBlocks(tc, ctx, false).map(b => b.html);
        let inner = bl.join('');
        const m = bl.length === 1 && /^<p>([\s\S]*)<\/p>$/.exec(bl[0]);
        if (m && m[1].indexOf('<p') < 0) inner = m[1];
        const cell = { tag: header ? 'th' : 'td', colspan: span, rowspan: 1, inner };
        if (vm) above[col] = cell; else delete above[col];
        cells.push(cell); col += span;
      }
      rows.push(cells);
    }
    return '<table>\n' + rows.map(r => '<tr>' + r.map(c => '<' + c.tag + (c.colspan > 1 ? ' colspan="' + c.colspan + '"' : '') + (c.rowspan > 1 ? ' rowspan="' + c.rowspan + '"' : '') + '>' + c.inner + '</' + c.tag + '>').join('') + '</tr>').join('\n') + '\n</table>';
  }

  const isOle = b => b.length > 8 && b[0] === 0xD0 && b[1] === 0xCF && b[2] === 0x11 && b[3] === 0xE0;
  C.register({
    id: 'docx', name: 'Word (DOCX)', exts: ['.docx', '.docm', '.dotx'],
    sniff(bytes, ext) { return (ext === '.docx' || ext === '.docm' || ext === '.dotx') && bytes.length > 4 && (bytes[0] === 0x50 && bytes[1] === 0x4B || isOle(bytes)); },
    async convert({ name, bytes, unzip, log }) {
      if (isOle(bytes)) throw new Error('Bu Word dosyası parolayla korunuyor ya da eski .doc biçiminde. Word\'de parolasız .docx olarak kaydedip yeniden deneyin.');
      let zip;
      try { zip = await unzip(bytes); } catch (e) { throw new Error('Bu DOCX dosyası açılamadı (bozuk zip): ' + (e && e.message || e)); }
      return convertDocx(name, zip, log);
    },
  });
  if (typeof module === 'object' && module.exports) module.exports = { convertDocx };
})(typeof globalThis !== 'undefined' ? globalThis : this);
