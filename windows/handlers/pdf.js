// PDF komutları — main.swift'teki InkScheme.render, pdfInfo, pdfText, pdfSearch, pdfWords'ün karşılığı.
// Motor: handlers/_pdfutil.js (görünmez pencerede pdf.js; yerel modül yok).
'use strict';
const pdf = require('./_pdfutil');

module.exports = (reg, ctx) => {
  // ink://app/pdf/<id>/<n>?h= → 8 bit gri PNG (cropBox, döndürme, beyaz zemin). null → 404.
  ctx.hooks.pdfPage = async (id, n, h) => pdf.bookPage(id, n, h);

  // {id} → {pages, title, author, outline:[{label, page, level}]}; açılamazsa Promise reddedilir.
  reg('pdfInfo', async args => {
    try {
      return await pdf.bookInfo(args.id);
    } catch {
      throw 'PDF açılamadı';
    }
  });

  // {id, pages:[n]} → sayfaların metni (her sayfadan sonra bir boşluk). Swift: `as? [Int]` — tamsayı değilse boş liste.
  reg('pdfText', async args => {
    const pages = Array.isArray(args.pages) && args.pages.every(Number.isInteger) ? args.pages : [];
    try { return await pdf.bookText(args.id, pages); } catch (e) { console.error('pdfText:', e); return ''; }
  });

  // {id, page} → {w, h, items:[{t, x, y, w, h}]}: seçilebilir metin katmanı için kutular (0…1, görüntüye göre).
  // Metni olmayan (taranmış) sayfa ya da hata: boş liste. Swift: `as? Int` — tamsayı değilse boş.
  reg('pdfWords', async args => {
    const empty = { w: 0, h: 0, items: [] };
    if (!Number.isInteger(args.page)) return empty;
    try { return (await pdf.bookWords(args.id, args.page)) || empty; } catch (e) { console.error('pdfWords:', e); return empty; }
  });

  // {id, q} → [{page, hit, text}] (en çok 300; büyük/küçük harf ve aksan duyarsız).
  reg('pdfSearch', async args => {
    if (typeof args.q !== 'string' || !args.q) return [];
    try { return await pdf.bookSearch(args.id, args.q); } catch (e) { console.error('pdfSearch:', e); return []; }
  });
};
