'use strict';
// HTML / XHTML tek dosya ve HTMLZ (calibre: index.html + resimler + metadata.opf, zip) → EPUB. Saf JavaScript, DOM'suz.
// Güvenli XHTML'e arındırır: betikler, iframe/object/embed, biçim formları, olay öznitelikleri, stil ve dış kaynaklar atılır;
// yalnızca okunabilir metin öğeleri (izin listesi) kalır. Resimler: data: URL'leri dosyaya çevrilir, HTMLZ içindeki yerel resimler
// kopyalanır, uzak (http) resimler yüklenmez (alt metni kalır). Uzun dosyalar <h1>/<h2>'de bölümlere ayrılır.
// Başlık <title>'dan (yoksa ilk <h1>), yazar <meta name="author">'dan, dil <html lang>'den alınır.
(function (root) {
  const E = root.MurekkepEpub2 || (typeof require === 'function' ? require('./_epub2.js') : null);
  const C = root.MurekkepConvert || (typeof require === 'function' ? require('./index.js') : null);
  const { esc, escAttr, kids, find, findAll, textOf } = E;

  const DROP = new Set(['script', 'style', 'iframe', 'object', 'embed', 'applet', 'frame', 'frameset', 'noframes', 'noscript', 'template', 'svg', 'math',
    'canvas', 'video', 'audio', 'source', 'track', 'map', 'area', 'input', 'button', 'select', 'textarea', 'option', 'optgroup', 'datalist', 'output',
    'progress', 'meter', 'link', 'meta', 'base', 'head', 'title', 'param', 'dialog', 'portal', 'slot', 'xml', 'picture', 'noembed', 'xmp', 'plaintext', 'basefont', 'bgsound', 'marquee']);
  const RENAME = { center: 'div', font: 'span', big: 'span', strike: 's', tt: 'code', acronym: 'abbr', listing: 'pre', dir: 'ul', menu: 'ul', nobr: 'span', blink: 'span', u: 'u' };
  const KEEP = new Set(['p', 'div', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'blockquote', 'pre', 'ul', 'ol', 'li', 'dl', 'dt', 'dd', 'table', 'caption', 'thead', 'tbody',
    'tfoot', 'tr', 'td', 'th', 'colgroup', 'col', 'hr', 'figure', 'figcaption', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'address',
    'details', 'summary', 'a', 'span', 'em', 'strong', 'b', 'i', 'u', 's', 'del', 'ins', 'sub', 'sup', 'small', 'br', 'img', 'code', 'kbd', 'samp', 'var', 'q',
    'cite', 'abbr', 'dfn', 'mark', 'ruby', 'rt', 'rp', 'rb', 'bdi', 'bdo', 'time', 'wbr', 'hgroup']);
  const VOIDS = new Set(['br', 'hr', 'img', 'col', 'wbr']);
  const CONTAINERS = new Set(['div', 'section', 'article', 'main', 'center', 'font', 'span', 'header', 'body', 'html', 'form', 'hgroup', 'blockquote', 'aside', 'footer', 'nav', 'td', 'table', 'tbody', 'tr']);
  const HEAD = /^h([1-6])$/;
  const IMG_TYPES = /^image\/(png|jpeg|gif|webp|svg\+xml|bmp|avif)$/;

  function sniffCharset(b) {
    const head = E.utf8(b, 0, Math.min(b.length, 4096));
    const m = /<meta[^>]+charset\s*=\s*["']?\s*([A-Za-z0-9_:.-]+)/i.exec(head) || /<\?xml[^>]+encoding\s*=\s*["']([A-Za-z0-9_.-]+)/i.exec(head);
    return m ? m[1] : '';
  }

  /**
   * src: HTML metni. opts: { name, zip?, path? (zip içindeki HTML yolu), meta? }
   */
  function convertHtml(src, opts) {
    const doc = E.parse(src, { html: true });
    const ctx = { zip: opts.zip, path: opts.path || '', resources: [], images: new Map(), used: new Set(), ids: new Map(), idg: E.ids('k'), n: 0, emitted: new Set() };
    const htmlEl = find(doc, 'html'), head = find(doc, 'head');
    const body = find(doc, 'body') || doc;
    // Üst veri
    const metas = findAll(head || doc, 'meta');
    const metaVal = re => { for (const m of metas) if (re.test(m.attrs.name || m.attrs.property || m.attrs['http-equiv'] || '')) return E.collapse(m.attrs.content); return ''; };
    const om = opts.meta || {};
    let title = om.title || E.collapse(textOf(find(head || doc, 'title'))) || metaVal(/^(dc\.title|og:title)$/i);
    const author = om.author || metaVal(/^(author|dc\.creator|dcterms\.creator)$/i);
    const language = E.normLang(om.language || (htmlEl && (htmlEl.attrs.lang || htmlEl.attrs['xml:lang'])) || (body.attrs && body.attrs.lang) || metaVal(/^(content-language|language|dc\.language)$/i));
    const description = om.description || metaVal(/^(description|dc\.description)$/i);

    // 1. geçiş: kimlikler (bağlantılar ileriye de gösterebilir)
    const walkIds = n => { for (const c of n.children || []) if (c.name) { const id = c.attrs.id || (c.name === 'a' && c.attrs.name); if (id && !ctx.ids.has(id)) ctx.ids.set(id, ctx.idg.next(id)); walkIds(c); } };
    walkIds(body);

    // 2. geçiş: düzleştirme + arındırma
    const blocks = [];
    let inlineBuf = '';
    const flushInline = () => { if (inlineBuf.trim()) blocks.push({ html: '<div>' + inlineBuf + '</div>', level: 0 }); inlineBuf = ''; };
    const hasHeading = n => (n.children || []).some(c => c.name && (/^h[1-3]$/.test(c.name) || (CONTAINERS.has(c.name) && !DROP.has(c.name) && hasHeading(c))));
    const BLOCKISH = /^(p|div|h[1-6]|blockquote|pre|ul|ol|dl|table|hr|figure|section|article|aside|header|footer|nav|main|address|details|center|hgroup)$/;
    const flatten = n => {
      for (const c of n.children || []) {
        if (c.text != null) { inlineBuf += esc(c.text); continue; }
        if (DROP.has(c.name)) continue;
        if (CONTAINERS.has(c.name) && !/^(td|table|tbody|tr)$/.test(c.name) && hasHeading(c)) {
          flushInline();
          const id = c.attrs.id || '';
          if (id && ctx.ids.has(id)) blocks.push({ html: '<span id="' + ctx.ids.get(id) + '"></span>', level: 0 });
          flatten(c); flushInline(); continue;
        }
        const m = HEAD.exec(c.name);
        if (m) {
          flushInline();
          const text = E.collapse(textOf(c));
          let id = c.attrs.id && ctx.ids.get(c.attrs.id);
          if (!id) id = ctx.idg.next(); else ctx.emitted.add(c.attrs.id);
          const inner = serChildren(c, ctx, false, false);
          blocks.push({ html: '<' + c.name + ' id="' + id + '"' + attrs(c, ctx, true) + '>' + inner + '</' + c.name + '>', level: text ? +m[1] : 0, text, id });
          continue;
        }
        const name = RENAME[c.name] || c.name;
        if (BLOCKISH.test(c.name) || BLOCKISH.test(name)) { flushInline(); blocks.push({ html: ser(c, ctx, false, false), level: 0 }); }
        else inlineBuf += ser(c, ctx, false, false);
      }
    };
    flatten(body);
    flushInline();
    if (!blocks.length) blocks.push({ html: '<p> </p>', level: 0 });
    if (!title) { const h = blocks.find(b => b.level === 1 || b.level === 2); title = h ? h.text : E.baseName(opts.name); }
    const total = blocks.reduce((s, b) => s + b.html.length, 0);
    let lang = language;
    if (!lang) lang = E.guessLang(textOf(body));
    if (opts.cover) ctx.resources.unshift(opts.cover);
    const files = E.finish({ blocks, title, author, language: lang, description, resources: ctx.resources, splitLevel: total > 40000 ? undefined : 0, css: 'div.figure{text-align:center;}\n' });
    return { title, author, language: lang, files };
  }

  function attrs(el, ctx, skipId) {
    const a = el.attrs; let s = '';
    if (!skipId) { const id = a.id || (el.name === 'a' && a.name); if (id && ctx.ids.has(id) && !ctx.emitted.has(id)) { s += ' id="' + ctx.ids.get(id) + '"'; ctx.emitted.add(id); } }
    if (a.title) s += ' title="' + escAttr(a.title) + '"';
    const lang = E.normLang(a.lang || a['xml:lang']); if (lang) s += ' xml:lang="' + escAttr(lang) + '" lang="' + escAttr(lang) + '"';
    if (/^(ltr|rtl|auto)$/i.test(a.dir || '')) s += ' dir="' + a.dir.toLowerCase() + '"';
    if (el.name === 'td' || el.name === 'th') {
      if (/^\d{1,3}$/.test(a.colspan || '') && +a.colspan > 1) s += ' colspan="' + a.colspan + '"';
      if (/^\d{1,4}$/.test(a.rowspan || '') && +a.rowspan > 1) s += ' rowspan="' + a.rowspan + '"';
    }
    if (el.name === 'ol') { if (/^-?\d{1,6}$/.test(a.start || '')) s += ' start="' + a.start + '"'; if (/^[1aAiI]$/.test(a.type || '')) s += ' type="' + a.type + '"'; }
    if (el.name === 'col' || el.name === 'colgroup') { if (/^\d{1,3}$/.test(a.span || '')) s += ' span="' + a.span + '"'; }
    const al = String(a.align || '').toLowerCase() || (/text-align\s*:\s*(center|right)/i.exec(a.style || '') || [])[1];
    if (el.name === 'center' || al === 'center') s += ' class="c"'; else if (al === 'right') s += ' class="r"';
    return s;
  }

  function serChildren(el, ctx, inA, inPre) { let s = ''; for (const c of el.children || []) s += c.text != null ? esc(c.text) : ser(c, ctx, inA, inPre); return s; }

  function ser(el, ctx, inA, inPre) {
    if (!ctx.emitted) ctx.emitted = new Set();
    if (DROP.has(el.name)) return '';
    const name = RENAME[el.name] || el.name;
    if (!KEEP.has(name)) return serChildren(el, ctx, inA, inPre);   // bilinmeyen öğe: içeriği kalsın
    if (name === 'img') return img(el, ctx);
    if (name === 'a') {
      const href = link(el.attrs.href, ctx);
      const inner = serChildren(el, ctx, true, inPre);
      const id = attrs(el, ctx, false);
      if (inA) return (id ? '<span' + id + '></span>' : '') + inner;   // iç içe <a> yok
      return '<a' + id + (href ? ' href="' + escAttr(href) + '"' : '') + '>' + inner + '</a>';
    }
    if (VOIDS.has(name)) return '<' + name + attrs(el, ctx, false) + '/>';
    return '<' + name + attrs(el, ctx, false) + '>' + serChildren(el, ctx, inA, inPre || name === 'pre') + '</' + name + '>';
  }

  function link(href, ctx) {
    href = String(href || '').trim();
    if (!href) return '';
    if (/^(https?:|mailto:)/i.test(href)) return href;
    const hash = href.indexOf('#');
    if (hash >= 0) {
      const frag = E.safeDecodeURI(href.slice(hash + 1));
      if (ctx.ids.has(frag)) return '#' + ctx.ids.get(frag);
    }
    return '';   // javascript:, file:, başka dosyalar, ölü çapalar
  }

  function img(el, ctx) {
    const src = String(el.attrs.src || '').trim();
    const alt = E.collapse(el.attrs.alt || '');
    let file = '';
    const dm = /^data:(image\/[a-z0-9.+-]+)?(;[^,]*)?,/i.exec(src);
    if (dm) {
      const key = 'data:' + E.hash(E.utf8Encode(src.slice(0, 20000))) + src.length;
      file = ctx.images.get(key);
      if (file == null) {
        const data = /;base64/i.test(dm[2] || '') ? E.b64decode(src.slice(dm[0].length)) : E.utf8Encode(E.safeDecodeURI(src.slice(dm[0].length)));
        file = add(ctx, key, data, 'resim');
      }
    } else if (ctx.zip && src && !/^[a-z][a-z0-9+.-]*:/i.test(src) && !/^\/\//.test(src)) {
      const p = E.resolvePath(ctx.path, E.safeDecodeURI(src.split(/[?#]/)[0]));
      file = ctx.images.get(p);
      if (file == null) { const b = E.zipGet(ctx.zip, p); file = b ? add(ctx, p, b, p.replace(/^.*\//, '').replace(/\.[^.]*$/, '')) : ''; }
    }
    const id = attrs({ name: 'img', attrs: { id: el.attrs.id } }, ctx, false);
    if (!file) return alt ? '<span' + id + ' class="alt">[' + esc(alt) + ']</span>' : (id ? '<span' + id + '></span>' : '');
    const w = /^\d{1,4}$/.test(el.attrs.width || '') ? ' width="' + el.attrs.width + '"' : '';
    const h = /^\d{1,4}$/.test(el.attrs.height || '') && w ? ' height="' + el.attrs.height + '"' : '';
    return '<img' + id + ' src="' + escAttr(file) + '" alt="' + escAttr(alt) + '"' + w + h + '/>';
  }
  function add(ctx, key, data, base) {
    const info = E.imageInfo(data);
    if (!info || !IMG_TYPES.test(info.type)) { ctx.images.set(key, ''); return ''; }
    if (info.type === 'image/svg+xml' && /<script|\bon[a-z]+\s*=|javascript:|<foreignObject/i.test(E.utf8(data))) { ctx.images.set(key, ''); return ''; }
    base = String(base || 'resim').replace(/[^A-Za-z0-9_-]/g, '_').slice(0, 40) || 'resim';
    let fn = 'img/' + base + '.' + info.ext, n = 1;
    while (ctx.used.has(fn)) fn = 'img/' + base + '_' + (++n) + '.' + info.ext;
    ctx.used.add(fn); ctx.resources.push({ file: fn, data, type: info.type }); ctx.images.set(key, fn);
    return fn;
  }

  const isZip = b => b.length > 4 && b[0] === 0x50 && b[1] === 0x4B;
  C.register({
    id: 'html', name: 'Web sayfası (HTML/XHTML/HTMLZ)', exts: ['.html', '.htm', '.xhtml', '.xht', '.shtml', '.htmlz'],
    sniff(bytes, ext) {
      if (ext === '.htmlz') return isZip(bytes);
      if (!/^\.(x?html?|xht|shtml)$/.test(ext)) return false;
      const head = E.utf8(bytes, 0, Math.min(bytes.length, 2048)).replace(/^﻿/, '');
      return /<(!doctype\s+html|html[\s>]|head[\s>]|body[\s>]|p[\s>]|div[\s>]|h1[\s>])/i.test(head);
    },
    async convert({ name, bytes, unzip }) {
      if (isZip(bytes)) {
        let zip;
        try { zip = await unzip(bytes); } catch (e) { throw new Error('Bu HTMLZ dosyası açılamadı (bozuk zip): ' + (e && e.message || e)); }
        const htmls = [...zip.keys()].filter(k => /\.(x?html?|xht)$/i.test(k) && !/(^|\/)(__MACOSX|\.)/.test(k)).sort((a, b) => (/(^|\/)index\.x?html?$/i.test(b) - /(^|\/)index\.x?html?$/i.test(a)) || a.split('/').length - b.split('/').length || a.length - b.length);
        if (!htmls.length) throw new Error('HTMLZ dosyasında HTML sayfası bulunamadı.');
        const meta = {}; let cover = null;
        const opfKey = [...zip.keys()].find(k => /\.opf$/i.test(k));
        if (opfKey) {
          const opf = E.parse(E.decode(zip.get(opfKey)));
          for (const [k, t] of [['title', 'title'], ['author', 'creator'], ['language', 'language'], ['description', 'description']]) { const el = E.findLocal(opf, t); if (el) meta[k] = E.collapse(textOf(el)); }
          const ref = findAll(opf, 'reference').find(r => /cover/i.test(r.attrs.type || ''));
          const cp = ref && E.resolvePath(opfKey, ref.attrs.href || '');
          const cb = cp && E.zipGet(zip, cp);
          const ci = cb && E.imageInfo(cb);
          if (ci && IMG_TYPES.test(ci.type)) cover = { file: 'img/kapak.' + ci.ext, data: cb, type: ci.type, cover: true };
        }
        if (!cover) for (const k of zip.keys()) if (/(^|\/)cover\.(jpe?g|png)$/i.test(k)) { const ci = E.imageInfo(zip.get(k)); if (ci) { cover = { file: 'img/kapak.' + ci.ext, data: zip.get(k), type: ci.type, cover: true }; break; } }
        const hb = zip.get(htmls[0]);
        return convertHtml(E.decode(hb, sniffCharset(hb)), { name, zip, path: htmls[0], meta, cover });
      }
      return convertHtml(E.decode(bytes, sniffCharset(bytes)), { name });
    },
  });
  if (typeof module === 'object' && module.exports) module.exports = { convertHtml };
})(typeof globalThis !== 'undefined' ? globalThis : this);
