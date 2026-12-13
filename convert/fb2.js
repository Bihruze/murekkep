'use strict';
// FictionBook 2 (.fb2) ve sıkıştırılmış FB2 (.fb2.zip) → EPUB ağacı. Saf JavaScript; XML DOM'suz ayrıştırılır.
(function (root) {
  const E = root.MurekkepEpub || (typeof require === 'function' ? require('./_epub.js') : null);
  const C = root.MurekkepConvert || (typeof require === 'function' ? require('./index.js') : null);
  const ERR_BAD = 'Bu FB2 dosyası okunamadı (bozuk ya da desteklenmeyen bir biçim).';

  const head = (b, n) => { let s = ''; for (let i = 0; i < Math.min(n, b.length); i++) s += String.fromCharCode(b[i]); return s; };
  const local = n => n.replace(/^.*:/, '');
  const kids = (el, name) => el.c.filter(x => typeof x !== 'string' && local(x.n) === name);
  const kid = (el, name) => kids(el, name)[0] || null;
  const hrefOf = el => { for (const k in el.a) if (k === 'href' || /:href$/.test(k)) return el.a[k]; return ''; };
  const txt = el => (el ? E.text(el.c).replace(/\s+/g, ' ').trim() : '');

  function sniff(b) {
    const s = head(b, 1024);
    if (/<FictionBook[\s>]/.test(s) || /<\w+:FictionBook[\s>]/.test(s)) return true;
    if (s.length > 2 && s.charCodeAt(0) === 0xFF && s.charCodeAt(1) === 0xFE && /<\0F\0i\0c\0t\0i\0o\0n\0B\0o\0o\0k/.test(s)) return true;
    return false;
  }
  function decodeXml(b) {
    const s = head(b, 300);
    let enc = (/<\?xml[^>]*encoding\s*=\s*["']([^"']+)["']/i.exec(s) || [])[1] || 'utf-8';
    if (b[0] === 0xFF && b[1] === 0xFE) enc = 'utf-16le';
    else if (b[0] === 0xFE && b[1] === 0xFF) enc = 'utf-16be';
    else if (b[0] === 0x3C && b[1] === 0 && b[2] === 0x3F) enc = 'utf-16le';
    if (!E.normEnc(enc)) enc = 'utf-8';
    return E.decode(b, enc);
  }

  async function convert(input) {
    try { return await convertInner(input); } catch (e) {
      const m = String(e && e.message || e);
      if (/[çğıöşüÇĞİÖŞÜ]/.test(m)) throw e;   // kendi (Türkçe) iletilerimiz
      if (input.log) input.log('fb2: ' + m);
      throw new Error(ERR_BAD);
    }
  }
  async function convertInner(input) {
    let bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
    const log = input.log || (() => {});
    if (bytes[0] === 0x50 && bytes[1] === 0x4B) {
      if (!input.unzip) throw new Error('Sıkıştırılmış FB2 açılamadı: zip desteği yok.');
      const z = await input.unzip(bytes);
      const names = [...z.keys()].filter(n => /\.fb2$/i.test(n) && !/(^|\/)__MACOSX\//.test(n));
      const pick = names[0] || [...z.keys()].find(n => sniff(z.get(n)));
      if (!pick) throw new Error('Zip dosyasının içinde FB2 kitabı bulunamadı.');
      bytes = z.get(pick);
    }
    const doc = E.parse(decodeXml(bytes), { html: false });
    const fb = E.find(doc, x => local(x.n) === 'FictionBook');
    if (!fb) throw new Error(ERR_BAD);

    // ---------------------------------------------------------------- üst veri
    const desc = kid(fb, 'description');
    const ti = desc && kid(desc, 'title-info');
    const title = txt(ti && kid(ti, 'book-title')) || String(input.name || '').replace(/\.fb2(\.zip)?$/i, '') || 'Adsız';
    const authors = ti ? kids(ti, 'author').map(a => {
      const n = ['first-name', 'middle-name', 'last-name'].map(k => txt(kid(a, k))).filter(Boolean).join(' ');
      return n || txt(kid(a, 'nickname'));
    }).filter(Boolean) : [];
    let language = txt(ti && kid(ti, 'lang')).replace(/_/g, '-');
    if (!/^[A-Za-z]{2,3}(-[A-Za-z0-9]{1,8})*$/.test(language)) language = '';
    const lang = language || 'en';
    const annotation = ti && kid(ti, 'annotation');
    const description = annotation ? txt(annotation) : '';

    // ---------------------------------------------------------------- ikili veriler (resimler)
    const images = {}, resources = [];
    let nImg = 0;
    for (const bin of kids(fb, 'binary')) {
      const id = bin.a.id;
      if (!id) continue;
      const data = E.base64(E.text(bin.c));
      const t = E.imageType(data);
      if (!t || t.ext === 'bmp') { log('FB2: desteklenmeyen ikili veri atlandı: ' + id); continue; }
      const href = 'img/' + String(++nImg).padStart(4, '0') + '-' + id.replace(/\.[A-Za-z]{3,4}$/, '').replace(/[^\w-]/g, '_').slice(0, 40) + '.' + t.ext;
      images[id] = { href, data, mime: t.mime, used: false };
    }
    const imgFor = h => { const id = String(h || '').replace(/^#/, ''); return images[id] || null; };
    let cover = '';
    const cp = ti && kid(ti, 'coverpage');
    if (cp) { const im = kid(cp, 'image'); const r = im && imgFor(hrefOf(im)); if (r) { cover = r.href; r.used = true; } }

    // ---------------------------------------------------------------- gövdeler
    const bodies = kids(fb, 'body');
    if (!bodies.length) throw new Error(ERR_BAD);
    const isNotes = b => /^(notes|comments|footnotes)$/i.test(b.a.name || '');
    const main = bodies.find(b => !isNotes(b)) || bodies[0];
    const notesBodies = bodies.filter(b => b !== main);

    // 1. geçiş: bölümleri planla, kimlik → dosya eşlemesi
    const chapters = [];   // { href, nodes: [öğeler], level, section }
    const idFile = {};
    let auto = 0;
    const chHref = () => 'text/ch' + String(chapters.length + 1).padStart(4, '0') + '.xhtml';
    const indexIds = (nodes, href) => { for (const x of E.findAll(nodes, x => x.a.id !== undefined)) if (!(x.a.id in idFile)) idFile[x.a.id] = href; };
    const BIG = 150000;
    const plan = (sec, level) => {
      const subs = kids(sec, 'section');
      if (subs.length && E.text(sec.c).length > BIG) {
        const pre = sec.c.filter(x => typeof x === 'string' || local(x.n) !== 'section');
        const href = chHref();
        chapters.push({ href, section: sec, own: pre, level });
        if (sec.a.id) idFile[sec.a.id] = href;
        indexIds(pre, href);
        for (const s of subs) plan(s, level + 1);
        return;
      }
      const href = chHref();
      chapters.push({ href, section: sec, own: sec.c, level });
      if (sec.a.id) idFile[sec.a.id] = href;
      indexIds(sec.c, href);
    };
    const front = main.c.filter(x => typeof x !== 'string' && local(x.n) !== 'section');
    const topSecs = kids(main, 'section');
    if (front.length) {
      const href = chHref();
      chapters.push({ href, section: null, own: front, level: 0, front: true });
      indexIds(front, href);
    }
    for (const s of topSecs) plan(s, 1);
    // Notlar
    const noteIds = new Set();
    const NOTES = 'text/notes.xhtml';
    for (const nb of notesBodies) for (const x of E.findAll(nb.c, x => x.a.id !== undefined)) { noteIds.add(x.a.id); idFile[x.a.id] = NOTES; }
    const backRefs = {};   // not kimliği → [geri bağlantı (dosya#kimlik)]

    // 2. geçiş: XHTML üret
    const A = (k, v) => (v === undefined || v === null || v === '' ? '' : ' ' + k + '="' + E.escAttr(v) + '"');
    let curHref = '';
    const rel = target => (target.split('#')[0] === curHref ? '#' + target.split('#')[1] : E.relPath(curHref, target));
    const img = (el, block) => {
      const r = imgFor(hrefOf(el));
      if (!r) return '';
      r.used = true;
      const t = '<img' + A('src', E.relPath(curHref, r.href)) + ' alt="' + E.escAttr(el.a.alt || el.a.title || '') + '"' + A('id', el.a.id) + '/>';
      return block ? '<div class="image">' + t + (el.a.title ? '<p class="image-title">' + E.esc(el.a.title) + '</p>' : '') + '</div>' : t;
    };
    const inline = nodes => nodes.map(x => {
      if (typeof x === 'string') return E.esc(x);
      const n = local(x.n), id = A('id', x.a.id), inner = () => inline(x.c);
      switch (n) {
        case 'emphasis': return '<em' + id + '>' + inner() + '</em>';
        case 'strong': return '<strong' + id + '>' + inner() + '</strong>';
        case 'strikethrough': return '<del' + id + '>' + inner() + '</del>';
        case 'sub': case 'sup': case 'code': return '<' + n + id + '>' + inner() + '</' + n + '>';
        case 'style': return '<span' + id + A('class', x.a.name) + '>' + inner() + '</span>';
        case 'image': return img(x, false);
        case 'a': {
          const h = hrefOf(x);
          if (h[0] === '#') {
            const tid = h.slice(1);
            if (noteIds.has(tid) || x.a.type === 'note') {
              if (!noteIds.has(tid)) return '<sup>' + inner() + '</sup>';
              const list = backRefs[tid] = backRefs[tid] || [];
              const rid = 'ref-' + tid.replace(/\s/g, '_') + '-' + (list.length + 1);
              list.push(curHref + '#' + rid);
              return '<a class="noteref" epub:type="noteref"' + A('id', rid) + A('href', rel(NOTES + '#' + tid)) + '><sup>' + inner() + '</sup></a>';
            }
            if (idFile[tid]) return '<a' + id + A('href', rel(idFile[tid] + '#' + tid)) + '>' + inner() + '</a>';
            return '<span' + id + '>' + inner() + '</span>';
          }
          if (/^(https?|mailto|ftp):/i.test(h)) return '<a' + id + A('href', h) + '>' + inner() + '</a>';
          return '<span' + id + '>' + inner() + '</span>';
        }
        default: return inner();
      }
    }).join('');
    const titleLines = el => el.c.filter(x => typeof x !== 'string').map(x => local(x.n) === 'empty-line' ? '' : inline(x.c)).filter(Boolean).join('<br/>') || inline(el.c);
    const block = (nodes, level) => nodes.map(x => {
      if (typeof x === 'string') return /\S/.test(x) ? '<p>' + E.esc(x.trim()) + '</p>' : '';
      const n = local(x.n), id = A('id', x.a.id);
      switch (n) {
        case 'p': return '<p' + id + A('class', x.a.style) + '>' + inline(x.c) + '</p>';
        case 'title': { const h = Math.min(6, Math.max(1, level)); return '<h' + h + id + ' class="title">' + titleLines(x) + '</h' + h + '>'; }
        case 'subtitle': return '<p class="subtitle"' + id + '>' + inline(x.c) + '</p>';
        case 'empty-line': return '<p class="empty-line"> </p>';
        case 'image': return img(x, true);
        case 'epigraph': return '<blockquote class="epigraph"' + id + '>' + block(x.c, level) + '</blockquote>';
        case 'cite': return '<blockquote class="cite"' + id + '>' + block(x.c, level) + '</blockquote>';
        case 'annotation': return '<div class="annotation"' + id + '>' + block(x.c, level) + '</div>';
        case 'text-author': return '<p class="text-author"' + id + '>' + inline(x.c) + '</p>';
        case 'poem': return '<div class="poem"' + id + '>' + x.c.map(y => typeof y === 'string' ? '' : local(y.n) === 'title' ? '<p class="poem-title">' + titleLines(y) + '</p>' : block([y], level)).join('') + '</div>';
        case 'stanza': return '<div class="stanza"' + id + '>' + x.c.map(y => typeof y === 'string' ? '' : local(y.n) === 'title' ? '<p class="stanza-title">' + titleLines(y) + '</p>' : local(y.n) === 'subtitle' ? '<p class="subtitle">' + inline(y.c) + '</p>' : local(y.n) === 'v' ? '<p class="v"' + A('id', y.a.id) + '>' + inline(y.c) + '</p>' : '').join('') + '</div>';
        case 'v': return '<p class="v"' + id + '>' + inline(x.c) + '</p>';
        case 'date': return '<p class="date"' + id + '>' + inline(x.c) + '</p>';
        case 'section': {
          if (!x.a.id && kid(x, 'title')) x.a.id = 's' + (++auto);
          return '<div class="section"' + A('id', x.a.id) + '>' + block(x.c, level + 1) + '</div>';
        }
        case 'table': return '<table' + id + '>' + kids(x, 'tr').map(tr => '<tr>' + tr.c.filter(c => typeof c !== 'string').map(c => {
          const t = local(c.n) === 'th' ? 'th' : 'td';
          return '<' + t + A('colspan', /^\d+$/.test(c.a.colspan || '') ? c.a.colspan : '') + A('rowspan', /^\d+$/.test(c.a.rowspan || '') ? c.a.rowspan : '') +
            A('style', /^(left|right|center)$/.test(c.a.align || '') ? 'text-align: ' + c.a.align : '') + '>' + inline(c.c) + '</' + t + '>';
        }).join('') + '</tr>').join('') + '</table>';
        case 'a': case 'emphasis': case 'strong': case 'style': case 'strikethrough': case 'sub': case 'sup': case 'code': return '<p>' + inline([x]) + '</p>';
        default: return block(x.c, level);
      }
    }).join('\n');

    const out = [];
    for (const ch of chapters) {
      curHref = ch.href;
      const lvl = ch.front ? 1 : Math.min(ch.level, 3);
      if (ch.section && !ch.section.a.id) ch.section.a.id = 's' + (++auto);
      if (ch.section) idFile[ch.section.a.id] = ch.href;
      const body = (ch.section ? '<div class="section"' + A('id', ch.section.a.id) + '>' : '') + block(ch.own, lvl) + (ch.section ? '</div>' : '');
      const t = ch.section ? txt(kid(ch.section, 'title')) : (txt(kid(main, 'title')) || title);
      out.push({ href: ch.href, title: t, xhtml: E.xhtml({ title: t || title, lang, css: ['../css/fb2.css'], body }) });
    }
    // Notlar sayfası (geri bağlantılarla)
    if (notesBodies.length) {
      curHref = NOTES;
      let body = '';
      for (const nb of notesBodies) {
        const bt = kid(nb, 'title');
        body += '<h1 class="title">' + (bt ? titleLines(bt) : 'Notlar') + '</h1>\n';
        const secs = E.findAll(nb.c, x => local(x.n) === 'section' && x.a.id !== undefined);
        const done = new Set();
        for (const s of secs) {
          if (done.has(s)) continue;
          done.add(s);
          const st = kid(s, 'title');
          const backs = (backRefs[s.a.id] || []).map((b, i) => '<a class="backref" href="' + E.escAttr(E.relPath(NOTES, b.split('#')[0]) + '#' + b.split('#')[1]) + '">↩' + (i ? ' ' + (i + 1) : '') + '</a>').join(' ');
          const rest = s.c.filter(x => typeof x === 'string' || local(x.n) !== 'title');
          body += '<div class="note" epub:type="footnote"' + A('id', s.a.id) + '>' +
            '<p class="note-title">' + (st ? titleLines(st) : '') + (backs ? ' ' + backs : '') + '</p>' + block(rest, 3) + '</div>\n';
        }
        // Bölümsüz not gövdeleri
        if (!secs.length) body += block(nb.c.filter(x => typeof x === 'string' || local(x.n) !== 'title'), 2);
      }
      out.push({ href: NOTES, title: txt(kid(notesBodies[0], 'title')) || 'Notlar', xhtml: E.xhtml({ title: 'Notlar', lang, css: ['../css/fb2.css'], body }) });
    }
    // İçindekiler: üst bölümler + başlıklı alt bölümler
    const tocFor = (sec, href, depth) => {
      const t = txt(kid(sec, 'title'));
      const children = depth < 4 ? kids(sec, 'section').map(s => {
        const h = idFile[s.a.id] && idFile[s.a.id] !== href ? idFile[s.a.id] : href;
        return tocFor(s, h, depth + 1);
      }).filter(Boolean) : [];
      if (!t) return children.length ? { title: '…', href: href + (sec.a.id ? '#' + sec.a.id : ''), children } : null;
      return { title: t, href: href + (sec.a.id ? '#' + sec.a.id : ''), children };
    };
    const toc = [];
    for (const ch of chapters) {
      if (!ch.section) { if (txt(kid(main, 'title'))) toc.push({ title: txt(kid(main, 'title')), href: ch.href }); continue; }
      if (ch.level > 1 && chapters.some(o => o.section && kids(o.section, 'section').includes(ch.section) && o.own !== o.section.c)) continue;   // üst bölümün altında
      const e = tocFor(ch.section, ch.href, 1);
      if (e) toc.push(e);
    }
    if (notesBodies.length) toc.push({ title: out[out.length - 1].title, href: NOTES });

    const css = 'body { margin: 0; } p { margin: 0; text-indent: 1.5em; } h1, h2, h3, h4, h5, h6 { text-align: center; text-indent: 0; margin: 1em 0 0.8em; }\n' +
      '.title p, h1.title, h2.title { text-indent: 0; } .subtitle { text-align: center; text-indent: 0; font-weight: bold; margin: 0.8em 0; }\n' +
      '.empty-line { height: 1em; } .epigraph { margin: 1em 0 1em 30%; font-style: italic; } .epigraph p { text-indent: 0; }\n' +
      '.text-author { text-align: right; font-style: normal; font-weight: bold; text-indent: 0; } .cite { margin: 1em 2em; }\n' +
      '.poem { margin: 1em 0 1em 2em; } .stanza { margin: 0.8em 0; } .v { text-indent: 0; margin-left: 1em; text-indent: -1em; } .poem-title, .stanza-title { font-weight: bold; text-indent: 0; }\n' +
      '.date { text-align: right; font-style: italic; } .image { text-align: center; margin: 1em 0; text-indent: 0; } .image img, img { max-width: 100%; height: auto; }\n' +
      '.image-title { text-align: center; font-size: 0.9em; text-indent: 0; } .noteref { text-decoration: none; } .note { margin: 0 0 1em; } .note-title { font-weight: bold; text-indent: 0; }\n' +
      '.backref { text-decoration: none; font-weight: normal; } table { border-collapse: collapse; margin: 1em auto; } td, th { border: 1px solid; padding: 0.2em 0.4em; }';
    resources.push({ href: 'css/fb2.css', data: css });
    for (const id in images) if (images[id].used) resources.push({ href: images[id].href, data: images[id].data, mime: images[id].mime });
    const files = E.build({ title, author: authors, language: lang, description, chapters: out, resources, cover, coverPage: !!cover, toc });
    return { title, author: authors.join(', '), language, files };
  }

  const def = { id: 'fb2', name: 'FictionBook (FB2)', exts: ['.fb2', '.fb2.zip', '.fbz'], sniff, convert };
  if (C && C.register) C.register(def);
  root.MurekkepFb2 = def;
  if (typeof module === 'object' && module.exports) module.exports = def;
})(typeof globalThis !== 'undefined' ? globalThis : this);
