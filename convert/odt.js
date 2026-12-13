'use strict';
// ODT / FODT (OpenDocument metin: LibreOffice, Pages dışa aktarımı, textutil) → EPUB. Saf JavaScript.
// Desteklenen: text:h (outline-level) ve başlık biçemleri, Konu Başlığı/Alt Başlık, (biçem yoksa yazı boyutundan başlık tahmini),
// 1. düzeyde bölümleme, kalın/eğik/altı-üstü çizili/üst-alt simge (otomatik ve adlı biçemler), listeler (iç içe, numaralı/madde),
// tablolar (sütun/satır birleştirme), resimler (Pictures/ ya da gömülü base64), metin kutusu içindeki resim+altyazı, köprüler,
// yer imleri, dipnot/sonnotlar ("Notlar" bölümü), sayfa sonları, meta.xml üst verisi. Düz XML .fodt da açılır.
// Desteklenmeyen: içindekiler/dizin alanları (EPUB içindekiler tablosu kullanılır), çizimler/grafikler, açıklamalar, parolalı belgeler (Türkçe hata).
(function (root) {
  const E = root.MurekkepEpub2 || (typeof require === 'function' ? require('./_epub2.js') : null);
  const C = root.MurekkepConvert || (typeof require === 'function' ? require('./index.js') : null);
  const { esc, escAttr, kids, kid, find, findAll, textOf } = E;
  const WEB_IMG = /^image\/(png|jpeg|gif|webp|svg\+xml|bmp|avif)$/;

  function lengthPx(s) {
    const m = /^([\d.]+)\s*(cm|mm|in|pt|pc|px)?$/.exec(String(s || '').trim()); if (!m) return 0;
    const v = parseFloat(m[1]); return Math.round(v * ({ cm: 37.795, mm: 3.7795, in: 96, pt: 1.3333, pc: 16, px: 1 }[m[2] || 'px']));
  }

  function readStyles(roots) {
    const st = new Map(), lists = new Map();
    for (const r of roots) {
      if (!r) continue;
      for (const sec of ['office:styles', 'office:automatic-styles', 'office:master-styles']) {
        for (const s of kids(find(r, sec) || { children: [] })) {
          if (s.name === 'style:style') {
            const tp = kid(s, 'style:text-properties') || { attrs: {} }, pp = kid(s, 'style:paragraph-properties') || { attrs: {} };
            const a = tp.attrs;
            const pos = a['style:text-position'] || '';
            st.set(s.attrs['style:family'] + ':' + s.attrs['style:name'], {
              parent: s.attrs['style:parent-style-name'], family: s.attrs['style:family'],
              display: String(s.attrs['style:display-name'] || s.attrs['style:name'] || '').replace(/_20_/g, ' ').toLowerCase(),
              outline: s.attrs['style:default-outline-level'] ? +s.attrs['style:default-outline-level'] : 0,
              listStyle: s.attrs['style:list-style-name'],
              b: a['fo:font-weight'] != null ? /^(bold|[6-9]00)$/.test(a['fo:font-weight']) : null,
              i: a['fo:font-style'] != null ? /^(italic|oblique)$/.test(a['fo:font-style']) : null,
              u: a['style:text-underline-style'] != null ? a['style:text-underline-style'] !== 'none' : null,
              s: a['style:text-line-through-style'] != null ? a['style:text-line-through-style'] !== 'none' : null,
              v: pos ? (/^super/.test(pos) || /^\d/.test(pos) && parseFloat(pos) > 0 ? 'sup' : /^sub/.test(pos) || /^-/.test(pos) ? 'sub' : '') : null,
              hidden: a['text:display'] === 'none' ? true : null,
              size: /pt$/.test(a['fo:font-size'] || '') ? parseFloat(a['fo:font-size']) : null,
              align: pp.attrs['fo:text-align'] || null,
              breakBefore: pp.attrs['fo:break-before'] === 'page', breakAfter: pp.attrs['fo:break-after'] === 'page',
            });
          } else if (s.name === 'text:list-style') {
            const lv = {};
            for (const l of kids(s)) {
              const n = +l.attrs['text:level'] || 1;
              lv[n] = { ordered: l.name === 'text:list-level-style-number' && !!(l.attrs['style:num-format'] || '1'), start: +l.attrs['text:start-value'] || 1 };
              if (l.name === 'text:list-level-style-number' && l.attrs['style:num-format'] === '') lv[n].ordered = false;
            }
            lists.set(s.attrs['style:name'], lv);
          } else if (s.name === 'style:default-style' && s.attrs['style:family'] === 'paragraph') {
            const tp = kid(s, 'style:text-properties');
            if (tp) st.set('default:paragraph', { lang: tp.attrs['fo:language'] ? tp.attrs['fo:language'] + (tp.attrs['fo:country'] && tp.attrs['fo:country'] !== 'none' ? '-' + tp.attrs['fo:country'] : '') : '', size: /pt$/.test(tp.attrs['fo:font-size'] || '') ? parseFloat(tp.attrs['fo:font-size']) : null });
          }
        }
      }
    }
    const cache = new Map();
    function info(family, name) {
      const key = family + ':' + name;
      if (cache.has(key)) return cache.get(key);
      const r = { b: false, i: false, u: false, s: false, v: '', hidden: false, size: 0, align: '', outline: 0, kind: '', listStyle: null, breakBefore: false, breakAfter: false };
      const set = { b: 0, i: 0, u: 0, s: 0, v: 0, hidden: 0, size: 0, align: 0 };
      let n = name;
      for (let d = 0; n && d < 20; d++) {
        const s = st.get(family + ':' + n); if (!s) break;
        for (const k of Object.keys(set)) if (!set[k] && s[k] != null) { r[k] = s[k]; set[k] = 1; }
        if (!r.outline && s.outline) r.outline = s.outline;
        if (!r.listStyle && s.listStyle) r.listStyle = s.listStyle;
        if (d === 0) { r.breakBefore = s.breakBefore; r.breakAfter = s.breakAfter; }
        if (!r.kind) {
          if (/^(title|konu başlığı)$/.test(s.display)) r.kind = 'title';
          else if (/^(subtitle|alt başlık|alt konu başlığı)$/.test(s.display)) r.kind = 'subtitle';
          else if (/^(quotations|quotation|alıntılar|alıntı)$/.test(s.display)) r.kind = 'quote';
          else if (/^(preformatted text|önceden biçimlendirilmiş metin|source text)$/.test(s.display)) r.kind = 'pre';
          else if (/^contents \d|^(contents heading|içindekiler)/.test(s.display)) r.kind = 'toc';
          const m = /^(?:heading|başlık)\s*(\d)$/.exec(s.display); if (m && !r.outline) r.outline = +m[1];
        }
        n = s.parent;
      }
      if (!set.size && family === 'paragraph') { const d = st.get('default:paragraph'); if (d && d.size) r.size = d.size; }
      cache.set(key, r); return r;
    }
    const def = st.get('default:paragraph');
    return { info, lists, lang: def ? def.lang : '' };
  }

  function convertOdt(name, docs, zip) {
    const { content, styles, meta } = docs;
    const body = find(content, 'office:text');
    if (!body) throw new Error('Bu ODT dosyası okunamadı: metin gövdesi (office:text) bulunamadı.');
    const S = readStyles([styles, content]);
    const ctx = { S, zip, idg: E.ids('k'), images: new Map(), resources: [], usedNames: new Set(), anchors: new Map(), notes: [], noteN: 0,
      styleHeadings: false, sample: '', bin: 0 };
    const blocks = convertBlocks(body, ctx, true, null);
    if (!ctx.styleHeadings) {
      const lv = E.guessHeadings(blocks.map(b => b.p ? { size: b.p.size, text: b.p.text } : { size: 0, text: '' }));
      blocks.forEach((b, i) => { if (lv[i]) { const id = ctx.idg.next(); b.level = lv[i]; b.id = id; b.text = b.p.text; b.html = '<h' + lv[i] + ' id="' + id + '">' + E.unbold(b.p.inner) + '</h' + lv[i] + '>'; } });
    }
    const notesHtml = ctx.notes.join('\n');
    const md = {};
    const mroot = meta && (find(meta, 'office:meta') || meta);
    if (mroot) for (const k of ['dc:title', 'dc:creator', 'meta:initial-creator', 'dc:language', 'dc:description', 'dc:subject', 'meta:creation-date', 'dc:date']) { const el = find(mroot, k); if (el) md[k] = E.collapse(textOf(el)); }
    const keywords = mroot ? findAll(mroot, 'meta:keyword').map(k => E.collapse(textOf(k))).filter(Boolean) : [];
    let title = md['dc:title'];
    if (!title) { const h = blocks.find(b => b.level === 1); title = h ? h.text : E.baseName(name); }
    const author = md['dc:creator'] || md['meta:initial-creator'] || '';
    let language = E.normLang(md['dc:language']) || E.normLang(S.lang);
    if (!language || (/^en/i.test(language) && E.guessLang(ctx.sample) === 'tr')) language = E.guessLang(ctx.sample) || language;
    const files = E.finish({ blocks, title, author, language, description: md['dc:description'], date: md['meta:creation-date'] || md['dc:date'], subjects: keywords,
      resources: ctx.resources, notesHtml });
    return { title, author, language, files };
  }

  function convertBlocks(node, ctx, top, listCtx) {
    const out = [];
    for (const el of node.children) {
      if (!el.name) continue;
      switch (el.name) {
        case 'text:p': case 'text:h': para(el, ctx, out, top); break;
        case 'text:list': out.push({ html: list(el, ctx, listCtx ? listCtx.style : null, 1), level: 0 }); break;
        case 'text:numbered-paragraph': { const p = kid(el, 'text:p') || kid(el, 'text:h'); if (p) para(p, ctx, out, top); break; }
        case 'table:table': out.push({ html: table(el, ctx), level: 0 }); break;
        case 'text:section': case 'text:index-body': case 'office:text': case 'text:change-start': out.push(...convertBlocks(el, ctx, top, listCtx)); break;
        case 'text:bookmark': case 'text:bookmark-start': { const a = anchor(el, ctx); if (a) out.push({ html: a, level: 0 }); break; }
        case 'draw:frame': case 'draw:a': { const h = inline(el, ctx).html; if (h) out.push({ html: '<div class="figure">' + h + '</div>', level: 0 }); break; }
        // atlananlar: text:table-of-content, text:alphabetical-index, text:sequence-decls, text:tracked-changes, office:forms…
      }
    }
    return out;
  }

  function para(el, ctx, out, top) {
    const si = ctx.S.info('paragraph', el.attrs['text:style-name']);
    if (si.kind === 'toc') return;
    if (si.breakBefore && out.length) out.push({ html: '<div class="pagebreak"></div>', level: 0 });
    const r = inline(el, ctx);
    const text = E.collapse(r.text);
    if (ctx.sample.length < 20000) ctx.sample += ' ' + text;
    let level = el.name === 'text:h' ? Math.min(6, Math.max(1, +el.attrs['text:outline-level'] || si.outline || 1)) : si.outline ? Math.min(6, si.outline) : 0;
    if (si.kind === 'title') level = 1;
    let cls = /^(center)$/.test(si.align) ? 'c' : /^(end|right)$/.test(si.align) ? 'r' : '';
    if (level && text) {
      ctx.styleHeadings = true;
      const id = ctx.idg.next();
      if (si.kind === 'title') cls = 'title';
      out.push({ html: '<h' + level + ' id="' + id + '"' + (cls ? ' class="' + cls + '"' : '') + '>' + r.html + '</h' + level + '>', level, text, id });
    } else if (!text && !r.media) {
      const last = out[out.length - 1];
      if (r.html.trim()) out.push({ html: '<p>' + r.html + '</p>', level: 0 });
      else if (top && last && !/class="empty"/.test(last.html)) out.push({ html: '<p class="empty"> </p>', level: 0 });
    } else {
      if (si.kind === 'subtitle') cls = 'subtitle';
      if (r.media && !text) cls = 'figure';
      const html = si.kind === 'quote' ? '<blockquote><p>' + r.html + '</p></blockquote>' : si.kind === 'pre' ? '<pre>' + r.html + '</pre>'
        : '<p' + (cls ? ' class="' + cls + '"' : '') + '>' + r.html + '</p>';
      out.push({ html, level: 0, p: top && !r.media && !si.kind ? { inner: r.html, text, size: r.size } : null });
    }
    if (si.breakAfter) out.push({ html: '<div class="pagebreak"></div>', level: 0 });
  }

  function list(el, ctx, inheritedStyle, depth) {
    const style = el.attrs['text:style-name'] || inheritedStyle;
    const lv = (style && ctx.S.lists.get(style)) || {};
    const L = lv[depth] || { ordered: false, start: 1 };
    const tag = L.ordered ? 'ol' : 'ul';
    let start = L.ordered ? (+el.attrs['text:start-value'] || L.start) : 1;
    const items = [];
    for (const it of kids(el)) {
      if (it.name !== 'text:list-item' && it.name !== 'text:list-header') continue;
      const parts = [];
      for (const c of it.children) {
        if (!c.name) continue;
        if (c.name === 'text:list') parts.push(list(c, ctx, style, depth + 1));
        else if (c.name === 'text:p' || c.name === 'text:h') {
          const r = inline(c, ctx);
          parts.push(parts.length ? '<p>' + r.html + '</p>' : r.html);
          if (ctx.sample.length < 20000) ctx.sample += ' ' + r.text;
        } else if (c.name === 'table:table') parts.push(table(c, ctx));
      }
      if (it.attrs['text:start-value'] && !items.length && L.ordered) start = +it.attrs['text:start-value'];
      items.push('<li' + (it.name === 'text:list-header' ? ' class="lh"' : '') + '>' + parts.join('') + '</li>');
    }
    return '<' + tag + (tag === 'ol' && start !== 1 ? ' start="' + start + '"' : '') + '>' + items.join('') + '</' + tag + '>';
  }

  function anchor(el, ctx) {
    const nm = el.attrs['text:name']; if (!nm) return '';
    const id = ctx.anchors.get(nm) || ctx.idg.next(nm); ctx.anchors.set(nm, id);
    return '<span id="' + id + '"></span>';
  }
  function anchorHref(nm, ctx) { if (!ctx.anchors.has(nm)) ctx.anchors.set(nm, ctx.idg.next(nm)); return '#' + ctx.anchors.get(nm); }

  function wrap(f, h) {
    if (!h) return h;
    if (f.v === 'sup') h = '<sup>' + h + '</sup>'; else if (f.v === 'sub') h = '<sub>' + h + '</sub>';
    if (f.s) h = '<s>' + h + '</s>';
    if (f.u) h = '<u>' + h + '</u>';
    if (f.i) h = '<i>' + h + '</i>';
    if (f.b) h = '<b>' + h + '</b>';
    return h;
  }
  const diff = (a, b) => ({ b: a.b && !b.b, i: a.i && !b.i, u: a.u && !b.u, s: a.s && !b.s, v: a.v !== b.v ? a.v : '' });

  /** Paragraf içi → { html, text, size, media } */
  function inline(el, ctx) {
    const pf = ctx.S.info('paragraph', el.attrs['text:style-name']);
    let text = '', media = false; const sizes = new Map();
    const walk = (n, f) => {
      let h = '';
      for (const c of n.children) {
        if (c.text != null) {
          const t = c.text.replace(/[\t\n\r ]+/g, ' ');
          text += t; sizes.set(f.size, (sizes.get(f.size) || 0) + t.length);
          h += esc(t); continue;
        }
        switch (c.name) {
          case 'text:span': {
            const sf = ctx.S.info('text', c.attrs['text:style-name']);
            if (sf.hidden) break;
            const nf = { b: sf.b || f.b, i: sf.i || f.i, u: sf.u || f.u, s: sf.s || f.s, v: sf.v || f.v, size: sf.size || f.size };
            h += wrap(diff(nf, f), walk(c, nf)); break;
          }
          case 'text:a': {
            const href = safeHref(c.attrs['xlink:href'], ctx); const inner = walk(c, f);
            h += href ? '<a href="' + escAttr(href) + '">' + inner + '</a>' : inner; break;
          }
          case 'text:s': { const k = Math.min(50, +c.attrs['text:c'] || 1); h += ' '.repeat(k); text += ' '; break; }
          case 'text:tab': h += ' '; text += ' '; break;
          case 'text:line-break': h += '<br/>'; text += ' '; break;
          case 'text:bookmark': case 'text:bookmark-start': h += anchor(c, ctx); break;
          case 'text:reference-ref': case 'text:bookmark-ref': { const inner = walk(c, f); h += c.attrs['text:ref-name'] ? '<a href="' + escAttr(anchorHref(c.attrs['text:ref-name'], ctx)) + '">' + inner + '</a>' : inner; break; }
          case 'text:note': h += note(c, ctx); break;
          case 'draw:frame': { const fh = frame(c, ctx); if (fh) { media = true; h += fh; } break; }
          case 'draw:a': { const href = safeHref(c.attrs['xlink:href'], ctx); const inner = walk(c, f); h += href ? '<a href="' + escAttr(href) + '">' + inner + '</a>' : inner; break; }
          case 'text:ruby': { const b = kid(c, 'text:ruby-base'), t = kid(c, 'text:ruby-text'); h += '<ruby>' + (b ? walk(b, f) : '') + '<rt>' + esc(textOf(t)) + '</rt></ruby>'; break; }
          case 'office:annotation': case 'office:annotation-end': case 'text:soft-page-break': case 'text:change': case 'text:change-start': case 'text:change-end':
          case 'text:hidden-text': case 'text:hidden-paragraph': case 'text:toc-mark': case 'text:alphabetical-index-mark': case 'text:bookmark-end':
          case 'text:reference-mark': case 'text:reference-mark-start': case 'text:reference-mark-end': case 'draw:custom-shape': case 'draw:rect': case 'draw:line': case 'draw:g':
            break;
          default: if (c.children) h += walk(c, f);   // text:sequence, text:page-number, text:date, text:meta, text:user-field-get, …
        }
      }
      return h;
    };
    const base = { b: false, i: false, u: false, s: false, v: '', size: pf.size };
    const pfmt = { b: pf.b, i: pf.i, u: pf.u, s: pf.s, v: pf.v };
    let html = walk(el, { ...base, ...pfmt, size: pf.size });
    if (!/^(title|subtitle)$/.test(pf.kind) && el.name !== 'text:h' && !pf.outline) html = wrap(pfmt, html);
    // paragraf başı/sonu boşlukları
    html = html.replace(/^ +/, '').replace(/ +$/, '');
    let size = 0, best = -1; for (const [s, n] of sizes) if (s && n > best) { best = n; size = s; }
    return { html, text, size, media };
  }

  function note(c, ctx) {
    const n = ++ctx.noteN;
    const nb = kid(c, 'text:note-body');
    const blocks = nb ? convertBlocks(nb, ctx, false, null).map(b => b.html) : [];
    let first = blocks.length && /^<p[ >]/.test(blocks[0]) ? blocks.shift().replace(/^<p([^>]*)>/, '<p$1><a href="#nref' + n + '">' + n + '</a> ') : '<p><a href="#nref' + n + '">' + n + '</a></p>';
    const cls = c.attrs['text:note-class'] === 'endnote' ? 'endnote' : 'footnote';
    ctx.notes.push('<div class="note" epub:type="' + cls + '" id="note' + n + '">\n' + first + (blocks.length ? '\n' + blocks.join('\n') : '') + '\n</div>');
    return '<a class="noteref" epub:type="noteref" id="nref' + n + '" href="#note' + n + '"><sup>' + n + '</sup></a>';
  }

  function frame(fr, ctx) {
    const alt = E.collapse(textOf(kid(fr, 'svg:title')) || textOf(kid(fr, 'svg:desc')) || fr.attrs['draw:name'] || '');
    const w = lengthPx(fr.attrs['svg:width']);
    let out = '';
    for (const c of kids(fr)) {
      if (c.name === 'draw:image' && !out) {
        let file = '';
        const href = c.attrs['xlink:href'];
        const bin = kid(c, 'office:binary-data');
        if (bin) file = addImage(ctx, 'bin' + (++ctx.bin), E.b64decode(textOf(bin)));
        else if (href && !/^[a-z][a-z0-9+.-]*:/i.test(href)) file = addImage(ctx, E.resolvePath('', E.safeDecodeURI(href).replace(/^\.\//, '')));
        if (file) out = '<img src="' + escAttr(file) + '" alt="' + escAttr(/^(Image|Picture|Resim|Graphics)\s*\d*$/i.test(alt) ? '' : alt) + '"' + (w > 0 && w < 2000 ? ' width="' + w + '"' : '') + '/>';
      } else if (c.name === 'draw:text-box') {
        const parts = [];
        for (const p of kids(c)) if (p.name === 'text:p' || p.name === 'text:h') { const r = inline(p, ctx); if (r.html) parts.push(r.html); }
        if (parts.length) out += (out ? '<br/>' : '') + parts.join('<br/>');
      }
    }
    return out;
  }

  function addImage(ctx, path, bytes) {
    if (ctx.images.has(path)) return ctx.images.get(path);
    const b = bytes || (ctx.zip && E.zipGet(ctx.zip, path));
    const info = b && E.imageInfo(b);
    if (!info || !WEB_IMG.test(info.type)) { ctx.images.set(path, ''); return ''; }
    const base = path.replace(/^.*\//, '').replace(/\.[^.]*$/, '').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) || 'resim';
    let fn = 'img/' + base + '.' + info.ext, n = 1;
    while (ctx.usedNames.has(fn)) fn = 'img/' + base + '_' + (++n) + '.' + info.ext;
    ctx.usedNames.add(fn); ctx.resources.push({ file: fn, data: b, type: info.type }); ctx.images.set(path, fn);
    return fn;
  }

  function safeHref(u, ctx) {
    u = String(u || '').trim();
    if (/^(https?:|mailto:|ftp:)/i.test(u)) return u;
    if (u[0] === '#') { const nm = E.safeDecodeURI(u.slice(1)).replace(/\|.*$/, ''); return anchorHref(nm, ctx); }
    return '';
  }

  function table(t, ctx) {
    const rows = [];
    const walkRows = (n, header) => {
      for (const c of kids(n)) {
        if (c.name === 'table:table-row') {
          const cells = [];
          for (const tc of kids(c)) {
            if (tc.name !== 'table:table-cell') continue;
            const rep = Math.min(50, +tc.attrs['table:number-columns-repeated'] || 1);
            const bl = convertBlocks(tc, ctx, false, null).map(b => b.html);
            let inner = bl.join('');
            const m = bl.length === 1 && /^<p>([\s\S]*)<\/p>$/.exec(bl[0]); if (m && m[1].indexOf('<p') < 0) inner = m[1];
            const cs = +tc.attrs['table:number-columns-spanned'] || 1, rs = +tc.attrs['table:number-rows-spanned'] || 1;
            for (let k = 0; k < rep; k++) cells.push('<' + (header ? 'th' : 'td') + (cs > 1 ? ' colspan="' + cs + '"' : '') + (rs > 1 ? ' rowspan="' + rs + '"' : '') + '>' + inner + '</' + (header ? 'th' : 'td') + '>');
          }
          const rep = Math.min(100, +c.attrs['table:number-rows-repeated'] || 1);
          for (let k = 0; k < rep; k++) rows.push('<tr>' + cells.join('') + '</tr>');
        } else if (c.name === 'table:table-header-rows') walkRows(c, true);
        else if (c.name === 'table:table-rows' || c.name === 'table:table-row-group') walkRows(c, header);
      }
    };
    walkRows(t, false);
    // sondaki boş satırlar (hesap tablosu kalıntısı)
    while (rows.length && /^<tr>(<t[dh][^>]*><\/t[dh]>)*<\/tr>$/.test(rows[rows.length - 1])) rows.pop();
    return '<table>\n' + rows.join('\n') + '\n</table>';
  }

  const isZip = b => b.length > 4 && b[0] === 0x50 && b[1] === 0x4B;
  C.register({
    id: 'odt', name: 'OpenDocument metin (ODT)', exts: ['.odt', '.fodt', '.ott'],
    sniff(bytes, ext) {
      if (isZip(bytes)) { const head = E.utf8(bytes, 30, Math.min(bytes.length, 120)); return /^mimetypeapplication\/vnd\.oasis\.opendocument\.text/.test(head); }
      return ext === '.fodt';
    },
    async convert({ name, bytes, unzip }) {
      if (!isZip(bytes)) {   // düz XML (.fodt)
        const doc = E.parse(E.decode(bytes));
        const d = find(doc, 'office:document');
        if (!d) throw new Error('Bu dosya bir OpenDocument metni değil.');
        return convertOdt(name, { content: d, styles: d, meta: find(d, 'office:meta') }, null);
      }
      let zip;
      try { zip = await unzip(bytes); } catch (e) { throw new Error('Bu ODT dosyası açılamadı (bozuk zip): ' + (e && e.message || e)); }
      const man = E.zipGet(zip, 'META-INF/manifest.xml');
      if (man && /encryption-data/.test(E.decode(man))) throw new Error('Bu ODT belgesi parolayla korunuyor. LibreOffice\'te parolasız kaydedip yeniden deneyin.');
      const get = p => { const b = E.zipGet(zip, p); return b ? E.parse(E.decode(b)) : null; };
      const content = get('content.xml');
      if (!content) throw new Error('Bu ODT dosyası okunamadı: content.xml bulunamadı.');
      return convertOdt(name, { content, styles: get('styles.xml'), meta: get('meta.xml') }, zip);
    },
  });
  if (typeof module === 'object' && module.exports) module.exports = { convertOdt };
})(typeof globalThis !== 'undefined' ? globalThis : this);
