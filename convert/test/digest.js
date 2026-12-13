// Dönüştürme sonucunun özeti (Node ve JavaScriptCore'da aynı olmalı). Saf JS.
(function (root) {
  root.murekkepDigest = function (files) {
    const E = root.MurekkepEpub;
    let h = 0x811C9DC5, n = 0, bytes = 0;
    const keys = [...files.keys()].filter(k => k !== 'OEBPS/content.opf').sort();   // OPF'te zaman damgası var
    for (const k of keys) {
      let v = files.get(k);
      if (typeof v === 'string') v = E.encodeUtf8(v);
      const s = E.encodeUtf8(k);
      for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s[i], 16777619) >>> 0;
      for (let i = 0; i < v.length; i++) h = Math.imul(h ^ v[i], 16777619) >>> 0;
      n++; bytes += v.length;
    }
    return n + ' dosya, ' + bytes + ' bayt, özet ' + h.toString(16);
  };
  if (typeof module === 'object' && module.exports) module.exports = root.murekkepDigest;
})(typeof globalThis !== 'undefined' ? globalThis : this);
