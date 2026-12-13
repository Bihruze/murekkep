'use strict';
// Okunurluk koruması: kitabın kendi stili metni ince (font-weight < 400) ya da çok küçük yaptıysa düzeltir.
// Renk, opaklık ve filtre gibi soluklaştıran kurallar app.js'teki sayfa stilinde zaten ezilir.
(() => {
  App.on('doc', doc => {
    const win = doc.defaultView, body = doc.body;
    if (!win || !body || doc.documentElement.hasAttribute('data-ink-pdf')) return;   // PDF metin katmanı: boyutlar kutulara göre
    const base = parseFloat(win.getComputedStyle(body).fontSize) || 16;
    let fixed = 0;
    for (const el of body.querySelectorAll('*')) {
      const name = el.localName;
      if (name === 'img' || name === 'svg' || el.closest('svg, sup, sub')) continue;   // üst/alt simge içindeki <span>/<a> da küçük kalmalı
      if (!el.firstChild) continue;
      const cs = win.getComputedStyle(el);
      if ((parseInt(cs.fontWeight, 10) || 400) < 400) { el.style.setProperty('font-weight', '400', 'important'); fixed++; }
      const fs = parseFloat(cs.fontSize);
      // CSS ile yükseltilmiş dipnot işaretleri (vertical-align: super) de üst simgedir.
      // Boyut rem ile verilir: 'doc' olayı layout()'tan önce gelir; px yazılırsa kullanıcının punto ayarını izlemez.
      if (fs && fs < base * 0.8 && /^(p|div|li|span|blockquote|td|dd)$/.test(name) && cs.verticalAlign === 'baseline') { el.style.setProperty('font-size', '0.85rem', 'important'); fixed++; }
    }
    if (fixed) App.api('log', { msg: 'okunurluk: ' + fixed + ' öğe düzeltildi' });   // App.log hata listesine yazar; bu bir hata değil
  });
})();
