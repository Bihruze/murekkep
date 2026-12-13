'use strict';
// Mürekkep biçim dönüştürücüleri — saf JavaScript (DOM yok, Node API'si yok).
// Aynı dosyalar Mac (JavaScriptCore), Windows/Linux (Electron, Node) ve web (tarayıcı) içinde çalışır.
// Her dönüştürücü bir kitabı açılmış bir EPUB klasör ağacına çevirir; platform bu ağacı kitap klasörüne
// yazar ve kitabı normal bir EPUB gibi açar. Sözleşme: convert/README.md.
(function (root) {
  const list = [];
  // EPUB, PDF, TXT ve MD platformların kendi yolundan açılır: dönüştürücülere hiç girmez.
  const NATIVE = ['.epub', '.pdf', '.txt', '.text', '.md', '.markdown'];
  // Açılamayan ama tanınan biçimler: "desteklenmiyor" yerine nedenini söyleyen Türkçe ileti.
  const REFUSED = {
    '.doc': 'Bu dosya eski Word (.doc) biçiminde; Mürekkep yalnızca .docx açabilir. Word\'de ya da LibreOffice\'te .docx olarak kaydedip yeniden deneyin.',
    '.kfx': 'Bu bir KFX (yeni Kindle) dosyası; Mürekkep yalnızca DRM\'siz MOBI ve AZW3 Kindle dosyalarını açabilir.',
  };
  const isZip = b => !!b && b.length > 3 && b[0] === 0x50 && b[1] === 0x4B && (b[2] === 3 || b[2] === 5 || b[2] === 7);
  const lower = s => String(s || '').toLowerCase();
  const tail = (name, e) => lower(name).endsWith(e);
  /** Dosyanın uzantısı: kayıtlı uzantılardan en uzun eşleşen (".fb2.zip"), yoksa son nokta sonrası. */
  function extOf(name) {
    const n = lower(name).replace(/^.*[\\/]/, '');
    let best = '';
    for (const d of list) for (const e of d.exts) { const x = lower(e); if (x.length > best.length && n.endsWith(x)) best = x; }
    if (best) return best;
    const m = /\.[^.]+$/.exec(n);
    return m ? m[0] : '';
  }
  const byExt = name => {
    const ext = extOf(name);
    return list.find(d => d.exts.some(e => lower(e) === ext)) || null;
  };
  // Zip kapları: dosyalar açıldıktan sonra içlerindeki işaret dosyalarına bakılır (uzantı yanıltabilir).
  const IMG = /\.(jpe?g|png|gif|webp|bmp|avif)$/i;
  const JUNK = /(^|\/)(__MACOSX\/|\.)/;
  const MARKERS = {
    docx: names => names.has('word/document.xml') || [...names].some(n => /^word\/document\d*\.xml$/i.test(n)),
    odt: (names, get) => {
      const m = names.has('mimetype') && get('mimetype');
      if (m && /^application\/vnd\.oasis\.opendocument\.text/.test(ascii(m, 0, 80))) return true;
      return !m && names.has('content.xml') && names.has('META-INF/manifest.xml');
    },
    fb2: names => [...names].some(n => /\.fb2$/i.test(n) && !JUNK.test(n)),
    html: names => [...names].some(n => /\.(x?html?|xht)$/i.test(n) && !JUNK.test(n)) && !names.has('META-INF/container.xml'),
    cbz: names => { const real = [...names].filter(n => !JUNK.test(n) && !/\/$/.test(n)); return real.length > 0 && real.filter(n => IMG.test(n)).length >= Math.max(1, real.length * 0.6); },
  };
  const PRIORITY = ['docx', 'odt', 'fb2', 'html', 'cbz'];   // belirgin işaretten genele
  const rank = c => { const i = PRIORITY.indexOf(c.id); return i < 0 ? PRIORITY.length : i; };
  function ascii(b, s, n) { let o = ''; for (let i = s; i < Math.min(b.length, s + n); i++) o += String.fromCharCode(b[i]); return o; }

  const api = {
    /** d = { id, name, exts: ['.mobi', …], sniff?(bytes, ext) → bool, zipMarker?(names:Set, get) → bool, convert(input) → Promise<output> } */
    register(d) {
      if (!d || typeof d.id !== 'string' || !Array.isArray(d.exts) || typeof d.convert !== 'function') throw new TypeError('MurekkepConvert.register: geçersiz tanım');
      list.push(d);
    },
    /** Dönüştürücülerin yönettiği uzantılar (küçük harf, noktalı). {all: true}: açılamayıp açık bir iletiyle
     *  reddedilenler (.doc, .kfx) de katılır — platformların içe aktarma yönlendirmesi bunu kullanır. */
    exts(opts) {
      const out = list.flatMap(d => d.exts.map(e => lower(e)));
      if (opts && opts.all) out.push(...Object.keys(REFUSED));
      return [...new Set(out)];
    },
    /** Bu dosya adı dönüştürücü yoluna mı gider? (EPUB/PDF/TXT/MD asla.) */
    handles(name) {
      const ext = extOf(name);
      if (NATIVE.some(e => tail(name, e))) return false;
      return !!REFUSED[ext] || api.exts().includes(ext) || ext === '.zip';
    },
    extOf,
    /** Dosya adı ve ilk baytlara göre dönüştürücüyü seç (eşzamanlı). Zip kaplarında uzantı belirler (iç işaretler
     *  `convert` içinde, açıldıktan sonra denetlenir); diğerlerinde önce içerik imzası, sonra uzantı. */
    find(name, bytes) {
      if (NATIVE.some(e => tail(name, e))) return null;
      const ext = extOf(name);
      if (isZip(bytes)) {
        const d = byExt(name);
        if (d) return d;
        for (const c of list) { try { if (c.sniff && c.sniff(bytes, ext)) return c; } catch (_) {} }
        return null;
      }
      for (const d of list) { try { if (d.sniff && bytes && d.sniff(bytes, ext)) return d; } catch (_) {} }
      return byExt(name);
    },
    /** input = { name, bytes: Uint8Array, unzip(bytes) → Promise<Map<yol, Uint8Array>>, log?(…) } */
    async convert(input) {
      const name = String(input.name || '');
      if (NATIVE.some(e => tail(name, e))) throw new Error('Bu dosya dönüştürülmeden açılır: ' + name);
      const ext = extOf(name);
      if (REFUSED[ext]) throw new Error(REFUSED[ext]);
      const bytes = input.bytes instanceof Uint8Array ? input.bytes : new Uint8Array(input.bytes);
      // Aynı baytlar için zip bir kez açılır (seçim ve dönüştürücü aynı sonucu paylaşır).
      let zipP = null;
      const unzip = input.unzip ? (b => (b === bytes ? (zipP = zipP || Promise.resolve(input.unzip(bytes))) : input.unzip(b))) : null;
      let d = null;
      if (isZip(bytes) && unzip) {
        let z = null;
        try { z = await unzip(bytes); } catch (_) { z = null; }   // bozuk zip: dönüştürücü kendi iletisini versin
        if (z) {
          const names = new Set([...z.keys()].map(k => String(k).replace(/\\/g, '/')));
          const get = k => z.get(k);
          const hit = c => { const m = c.zipMarker || MARKERS[c.id]; try { return !!(m && m(names, get)); } catch (_) { return false; } };
          const e = byExt(name);
          const order = list.slice().sort((a, b) => rank(a) - rank(b));
          d = (e && hit(e)) ? e : order.find(c => c !== e && hit(c)) || e;
          if (!d) {
            if (names.has('META-INF/container.xml')) throw new Error('Bu dosya aslında bir EPUB kitabı; uzantısını .epub yapıp yeniden deneyin: ' + name);
            throw new Error('Bu zip dosyasının içinde tanınan bir kitap bulunamadı: ' + name);
          }
        }
      }
      if (!d) d = api.find(name, bytes);
      if (!d) throw new Error('Bu dosya biçimi desteklenmiyor: ' + name);
      const out = await d.convert({ ...input, bytes, unzip: unzip || input.unzip });
      if (!out || !(out.files instanceof Map) || !out.files.has('META-INF/container.xml')) throw new Error(d.id + ': geçersiz dönüştürme sonucu');
      return { format: d.id, ...out };
    },
    list,
  };
  root.MurekkepConvert = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
