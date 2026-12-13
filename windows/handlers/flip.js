// Kâğıt gibi sayfa çevirme — main.swift'teki PageFlip'in karşılığı.
//   flip {forward, spread, dark}: sayfanın anlık görüntüsünü alır, üstüne kıvrılmaya hazır yaprağı koyar
//                                 (eski sayfa görünür kalır, altta içerik değişebilir). Her durumda true.
//   flipGo:                       yaprağı döndürür (tek sayfa 0,62 sn, çift sayfa 0,5 sn), bitince katmanı kaldırır.
// "Anında" ve "E-ink yanıp sönmesi" ayarlarını web/app.js kendisi yapar (S.turn !== 'paper' → flip çağrılmaz;
// yanıp sönme #flash öğesi). Burada yalnızca 'paper' modu var.
//
// Katman, ayrı bir önyükleme betiğinin (_flip-preload.js, session.registerPreloadScript) sayfaya eklediği
// kapalı gölge köklü bir öğedir; animasyon yalnızca transform/opacity ile (bileştiricide) oynar.
'use strict';
const path = require('path');
const { ipcMain, session, screen } = require('electron');

module.exports = (reg, ctx) => {
  // Bu modül main.js'in whenReady içinde, pencere açılmadan önce yükleniyor: önyükleme betiği ilk sayfaya da girer.
  session.defaultSession.registerPreloadScript({
    type: 'frame', id: 'murekkep-flip', filePath: path.join(__dirname, '_flip-preload.js'),
  });

  const demo = ctx.testing && ctx.arg('--flipdemo') != null ? Number(ctx.arg('--flipdemo')) : null;
  let seq = 0;
  const waiters = new Map();   // id → resolve

  ipcMain.on('flip:ack', (e, id) => {
    const w = ctx.win;
    if (!w || e.sender !== w.webContents) return;
    const r = waiters.get(id);
    if (r) { waiters.delete(id); r(true); }
  });

  /** Sayfadaki katmana komut gönderir; boyanınca (ya da zaman aşımında) çözülür. */
  function ask(msg, ms) {
    const w = ctx.win;
    if (!w || w.isDestroyed()) return Promise.resolve(false);
    const id = ++seq;
    return new Promise(res => {
      waiters.set(id, res);
      setTimeout(() => { if (waiters.delete(id)) res(false); }, ms);
      w.webContents.send('flip', { ...msg, id });
    });
  }

  /** Pencere arka planı (= 'theme' komutunun verdiği kâğıt rengi) → [r,g,b] 0…1. Swift: window.backgroundColor */
  function paperRGB(w) {
    let hex = '';
    try { hex = String(w.getBackgroundColor() || ''); } catch {}
    const m = /^#(?:[0-9a-f]{2})?([0-9a-f]{2})([0-9a-f]{2})([0-9a-f]{2})$/i.exec(hex);
    return m ? [m[1], m[2], m[3]].map(x => parseInt(x, 16) / 255) : [1, 1, 1];
  }

  // Aynı anda iki flip gelirse (web tarafı engelliyor ama yine de) sırayla işle.
  let chain = Promise.resolve();

  reg('flip', args => {
    const run = async () => {
      const w = ctx.win;
      if (!w || w.isDestroyed()) return true;
      const forward = typeof args.forward === 'boolean' ? args.forward : true;
      const spread = typeof args.spread === 'boolean' ? args.spread : false;
      const dark = typeof args.dark === 'boolean' ? args.dark : false;
      try {
        // Önceki çevirmenin katmanı hâlâ duruyorsa kaldır: görüntüye o değil, sayfanın kendisi girsin
        // (Mac'te takeSnapshot üstteki katmanı zaten içermez).
        await ask({ op: 'clear' }, 400);
        const wc = w.webContents;
        const img = await wc.capturePage();
        if (img.isEmpty() || w.isDestroyed()) return true;
        let sf = 1;
        try { sf = screen.getDisplayMatching(w.getBounds()).scaleFactor || 1; } catch {}
        if (img.getScaleFactors && !img.getScaleFactors().includes(sf)) sf = img.getScaleFactors()[0] || 1;
        const { width, height } = img.getSize(sf);
        const bmp = img.toBitmap({ scaleFactor: sf });   // BGRA (Chromium N32)
        if (!width || !height || bmp.length !== width * height * 4) return true;   // boyut tutmazsa satırlar kayar (eğri görüntü)
        await ask({ op: 'prepare', forward, spread, dark, paper: paperRGB(w), width, height, bmp, demo }, 1500);
      } catch (e) {
        console.error('flip:', e);
      }
      return true;   // Swift: görüntü alınamasa da true
    };
    const p = chain.then(run, run);
    chain = p.catch(() => {});
    return p;
  });

  reg('flipGo', async () => {
    await chain;   // hazırlık bitmeden 'go' gelirse sırayı koru
    const w = ctx.win;
    if (w && !w.isDestroyed()) w.webContents.send('flip', { op: 'go', id: 0 });
    return true;
  });
};
