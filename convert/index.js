'use strict';
// Mürekkep biçim dönüştürücüleri — saf JavaScript (DOM yok, Node API'si yok).
// Aynı dosyalar Mac (JavaScriptCore), Windows/Linux (Electron, Node) ve web (tarayıcı) içinde çalışır.
// Her dönüştürücü bir kitabı açılmış bir EPUB klasör ağacına çevirir; platform bu ağacı kitap klasörüne
// yazar ve kitabı normal bir EPUB gibi açar. Sözleşme: convert/README.md.
(function (root) {
  const list = [];
  const api = {
    /** d = { id, name, exts: ['.mobi', …], sniff?(bytes) → bool, convert(input) → Promise<output> } */
    register(d) {
      if (!d || typeof d.id !== 'string' || !Array.isArray(d.exts) || typeof d.convert !== 'function') throw new TypeError('MurekkepConvert.register: geçersiz tanım');
      list.push(d);
    },
    /** Desteklenen uzantılar (küçük harf, noktalı). */
    exts() { return [...new Set(list.flatMap(d => d.exts.map(e => e.toLowerCase())))]; },
    /** Dosya adı ve ilk baytlara göre dönüştürücüyü seç (önce içerik imzası, sonra uzantı). */
    find(name, bytes) {
      const ext = (String(name).match(/\.[^.]+(\.(zip))?$/i) || [''])[0].toLowerCase();
      for (const d of list) { try { if (d.sniff && bytes && d.sniff(bytes, ext)) return d; } catch (_) {} }
      return list.find(d => d.exts.some(e => ext === e.toLowerCase() || ext.endsWith(e.toLowerCase()))) || null;
    },
    /** input = { name, bytes: Uint8Array, unzip(bytes) → Promise<Map<yol, Uint8Array>>, log?(…) } */
    async convert(input) {
      const d = api.find(input.name, input.bytes);
      if (!d) throw new Error('Bu dosya biçimi desteklenmiyor: ' + input.name);
      const out = await d.convert(input);
      if (!out || !(out.files instanceof Map) || !out.files.has('META-INF/container.xml')) throw new Error(d.id + ': geçersiz dönüştürme sonucu');
      return { format: d.id, ...out };
    },
    list,
  };
  root.MurekkepConvert = api;
  if (typeof module === 'object' && module.exports) module.exports = api;
})(typeof globalThis !== 'undefined' ? globalThis : this);
