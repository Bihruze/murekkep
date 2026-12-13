'use strict';
// Çizgi roman arşivleri → sabit düzenli (pre-paginated) EPUB. Saf JavaScript.
//   .cbz (zip, platformun input.unzip'i ile) ve .cbt (tar, burada okunur) desteklenir.
//   .cbr (RAR) ve .cb7 (7-Zip): saf JS'te açmak büyük ve lisansı uygun olmayan kod gerektirir → açık Türkçe hata (CBZ'ye çevirin).
// Sayfalar doğal sırayla dizilir ("sayfa2" < "sayfa10"), __MACOSX / gizli dosyalar / resim olmayanlar atlanır.
// ComicInfo.xml: Title, Series, Number, Volume, Writer, Penciller, Summary, Publisher, Year, LanguageISO, Manga (YesAndRightToLeft → rtl),
// Pages/Page Type="FrontCover" (kapak) ve Type="Deleted" (atla). Her resim için bir XHTML sayfası, görüntü alanı resim boyutundan.
(function (root) {
  const E = root.MurekkepEpub2 || (typeof require === 'function' ? require('./_epub2.js') : null);
  const C = root.MurekkepConvert || (typeof require === 'function' ? require('./index.js') : null);
  const { esc, escAttr, find, findAll, textOf } = E;

  const IMG_EXT = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;
  const WEB_IMG = /^image\/(png|jpeg|gif|webp|bmp|avif)$/;
  const isZip = b => b.length > 4 && b[0] === 0x50 && b[1] === 0x4B && (b[2] === 3 || b[2] === 5 || b[2] === 7);
  const isRar = b => b.length > 7 && b[0] === 0x52 && b[1] === 0x61 && b[2] === 0x72 && b[3] === 0x21 && b[4] === 0x1A && b[5] === 0x07;
  const is7z = b => b.length > 6 && b[0] === 0x37 && b[1] === 0x7A && b[2] === 0xBC && b[3] === 0xAF && b[4] === 0x27 && b[5] === 0x1C;
  const isTar = b => b.length > 512 && String.fromCharCode(b[257], b[258], b[259], b[260], b[261]) === 'ustar';

  const RAR_ERR = 'Bu çizgi roman RAR (CBR) biçiminde sıkıştırılmış; Mürekkep RAR arşivlerini açamıyor. ' +
    'Dosyayı bir arşiv programıyla açıp sayfaları ZIP olarak yeniden sıkıştırın ve uzantısını .cbz yapın (ör. Calibre ya da Keka ile CBR → CBZ).';
  const SZ_ERR = 'Bu çizgi roman 7-Zip (CB7) biçiminde sıkıştırılmış; Mürekkep 7-Zip arşivlerini açamıyor. Sayfaları ZIP olarak sıkıştırıp uzantısını .cbz yapın.';

  /** POSIX/GNU tar okuyucu (sıkıştırmasız). */
  function untar(b) {
    const out = new Map(); let o = 0; let longName = null, paxPath = null;
    const str = (s, n) => { let e = s; while (e < s + n && b[e]) e++; return E.utf8(b, s, e); };
    while (o + 512 <= b.length) {
      if (b[o] === 0 && b[o + 1] === 0) break;
      const size = parseInt(str(o + 124, 12).trim() || '0', 8) || 0;
      const type = String.fromCharCode(b[o + 156] || 48);
      let name = str(o, 100); const prefix = str(o + 345, 155);
      if (prefix && String.fromCharCode(b[o + 257], b[o + 258], b[o + 259], b[o + 260], b[o + 261]) === 'ustar') name = prefix + '/' + name;
      const data = b.subarray(o + 512, o + 512 + size);
      o += 512 + Math.ceil(size / 512) * 512;
      if (type === 'L') { longName = E.utf8(data).replace(/\0+$/, ''); continue; }
      if (type === 'x') { const m = /\d+ path=([^\n]*)\n/.exec(E.utf8(data)); paxPath = m ? m[1] : null; continue; }
      if (type === 'g') continue;
      if (longName) { name = longName; longName = null; }
      if (paxPath) { name = paxPath; paxPath = null; }
      if (type === '0' || type === '\0' || type === '7') out.set(name, data);
    }
    return out;
  }

  function comicInfo(files) {
    for (const [k, v] of files) if (/(^|\/)comicinfo\.xml$/i.test(k)) return E.parse(E.decode(v));
    return null;
  }

  function convertComic(name, files, log) {
    const ci = comicInfo(files);
    const get = tag => { if (!ci) return ''; const el = E.findLocal(ci, tag); return el ? E.collapse(textOf(el)) : ''; };
    let entries = [...files.keys()].filter(k => IMG_EXT.test(k) && !/(^|\/)(__MACOSX|\.)/.test(k) && !/(^|\/)thumbs\.db$/i.test(k));
    entries.sort(E.naturalCompare);
    // ComicInfo sayfa türleri (Image = sıralı resim dizini)
    const types = {};
    if (ci) for (const p of findAll(ci, 'Page')) if (p.attrs.Image != null) types[+p.attrs.Image] = p.attrs.Type || '';
    const pages = [];
    entries.forEach((k, idx) => {
      if (/deleted/i.test(types[idx] || '')) return;
      const data = files.get(k);
      const info = E.imageInfo(data);
      if (!info || !WEB_IMG.test(info.type)) return;
      pages.push({ key: k, data, info, cover: /frontcover/i.test(types[idx] || '') });
    });
    if (!pages.length) throw new Error('Bu çizgi roman arşivinde okunabilir sayfa resmi bulunamadı (JPEG, PNG, GIF ya da WebP bekleniyor).');

    const series = get('Series'), number = get('Number'), volume = get('Volume'), ctitle = get('Title');
    let title = ctitle;
    if (series) title = series + (volume && !number ? ' Cilt ' + volume : '') + (number ? ' #' + number : '') + (ctitle && ctitle !== series ? ': ' + ctitle : '');
    if (!title) title = E.baseName(name);
    const writers = [get('Writer'), get('Penciller')].filter(Boolean).join(', ').split(/\s*[,;]\s*/).filter((v, i, a) => v && a.indexOf(v) === i);
    const author = writers.join(', ');
    const language = E.normLang(get('LanguageISO'));
    const rtl = /^yesandrighttoleft$/i.test(get('Manga'));
    const year = get('Year'), month = get('Month');
    const date = /^\d{4}$/.test(year) ? year + (/^\d{1,2}$/.test(month) ? '-' + month.padStart(2, '0') : '') : '';

    let coverIdx = pages.findIndex(p => p.cover); if (coverIdx < 0) coverIdx = 0;
    const pad = Math.max(4, String(pages.length).length);
    const resources = [], chapters = [], toc = [];
    let lastDir = null;
    pages.forEach((p, i) => {
      const num = String(i + 1).padStart(pad, '0');
      const img = 'img/s' + num + '.' + p.info.ext;
      resources.push({ file: img, data: p.data, type: p.info.type, cover: i === coverIdx });
      const w = p.info.w || 1000, h = p.info.h || 1500;
      const file = 'text/s' + num + '.xhtml';
      chapters.push({
        file, title: title + ' · ' + (i + 1), viewport: { w, h }, spread: w > h * 1.1 ? 'center' : '',
        html: '<div class="sayfa"><img src="../' + img + '" alt="' + escAttr('Sayfa ' + (i + 1)) + '" width="' + w + '" height="' + h + '"/></div>',
      });
      const dir = p.key.indexOf('/') >= 0 ? p.key.replace(/\/[^/]*$/, '') : '';
      if (i === 0) toc.push({ label: i === coverIdx ? 'Kapak' : 'Başlangıç', href: file, level: 1 });
      else if (dir !== lastDir && dir) toc.push({ label: dir.replace(/^.*\//, '').replace(/[_]+/g, ' '), href: file, level: 1 });
      lastDir = dir;
    });
    if (toc.length === 1 && pages.length > 1) toc.push({ label: 'Son sayfa', href: chapters[chapters.length - 1].file, level: 1 });
    const css = 'html,body{margin:0;padding:0;width:100%;height:100%;overflow:hidden;background:#fff;}\n' +
      'div.sayfa{width:100%;height:100%;display:flex;align-items:center;justify-content:center;}\n' +
      'div.sayfa img{display:block;max-width:100%;max-height:100%;width:auto;height:auto;object-fit:contain;}\n';
    const filesOut = E.build({
      title, author: writers, language, description: get('Summary'), publisher: get('Publisher'), date,
      series, seriesIndex: number, chapters, resources, toc, css, fixed: true, rtl, landmarks: false,
      identifier: 'urn:uuid:' + E.uuidFrom(E.utf8Encode(title + '|' + pages.length + '|' + pages.map(p => p.data.length).join(','))),
    });
    return { title, author, language, files: filesOut };
  }

  C.register({
    id: 'cbz', name: 'Çizgi roman (CBZ/CBR/CBT)', exts: ['.cbz', '.cbr', '.cbt', '.cb7'],
    sniff(bytes, ext) { return /^\.(cbz|cbr|cbt|cb7)$/.test(ext) && (isZip(bytes) || isRar(bytes) || is7z(bytes) || isTar(bytes)); },
    async convert({ name, bytes, unzip, log }) {
      if (isRar(bytes)) throw new Error(RAR_ERR);
      if (is7z(bytes)) throw new Error(SZ_ERR);
      let files;
      if (isTar(bytes)) files = untar(bytes);
      else if (isZip(bytes)) {
        try { files = await unzip(bytes); } catch (e) { throw new Error('Bu çizgi roman arşivi açılamadı (bozuk ZIP): ' + (e && e.message || e)); }
      } else if (/\.cbr$/i.test(name)) throw new Error(RAR_ERR);
      else throw new Error('Bu dosya tanınan bir çizgi roman arşivi değil (ZIP, RAR, TAR bekleniyor).');
      return convertComic(name, files, log);
    },
  });
  if (typeof module === 'object' && module.exports) module.exports = { convertComic, untar };
})(typeof globalThis !== 'undefined' ? globalThis : this);
