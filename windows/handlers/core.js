// Çekirdek komutlar — main.swift userContentController'daki switch'in pencere/durum kısmı.
// Sözleşme: module.exports = (reg, ctx) => { reg('ad', async (args, ctx) => sonuç) }   (WINDOWS.md)
'use strict';
const fs = require('fs');
const path = require('path');
const { shell, screen, nativeTheme } = require('electron');

module.exports = (reg, ctx) => {
  const { store, booksDir, isValidId, jsonSafe } = ctx;
  const isObj = x => x && typeof x === 'object' && !Array.isArray(x);
  // IPC (yapılandırılmış klon) döngülü nesne de taşır: depoya girerse her store.save() JSON.stringify'da düşer ve
  // sonraki HİÇBİR kayıt diske yazılmaz. Girişte JSON'a çevir (NaN/Infinity → null); çevrilemeyen değer reddedilir.
  const clean = v => { try { return jsonSafe(v); } catch { throw 'Değer kaydedilemiyor (JSON değil).'; } };

  // Sayfa hazır: ayarlar + kitaplar; açılışta bekleyen dosya varsa içe aktarılıp `pending` olarak döner.
  reg('state', async () => {
    ctx.ready = true;
    const reply = { settings: store.settings };
    if (ctx.pending.length) {
      const list = ctx.pending.splice(0);
      const b = await ctx.importFiles(list);
      if (b) reply.pending = b;
    }
    reply.books = store.sorted;
    return reply;
  });

  // Kitap seçme penceresi; seçilenler içe aktarılıp açılır. Swift gibi her durumda true döner.
  reg('pick', async () => {
    await ctx.openDocument();
    return true;
  });

  // {id, fields} → kayıttaki alanları günceller ("id" hariç).
  reg('update', async args => {
    const i = store.index(args.id);
    if (i >= 0 && isObj(args.fields)) {
      const fields = clean(args.fields);
      for (const [k, v] of Object.entries(fields)) if (k !== 'id') store.books[i][k] = v;
      store.save();
    }
    return true;
  });

  // {id} → kitabı ve klasörünü siler; sıralı kitap listesini döndürür.
  reg('remove', async args => {
    const id = args.id;
    if (isValidId(id)) {
      const i = store.index(id);
      if (i >= 0) {
        store.books.splice(i, 1);
        // Windows: virüs tarayıcısı/dizin oluşturucu yeni dosyaları kısa süre kilitleyebilir (EBUSY/EPERM) → yeniden dene.
        try { fs.rmSync(path.join(booksDir, id), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }); } catch {}
        store.save();
      }
    }
    return store.sorted;
  });

  // {settings} → ayarların tamamını değiştirir.
  reg('settings', async args => {
    if (isObj(args.settings)) { store.settings = clean(args.settings); store.save(); }
    return true;
  });

  // {id, paths:[göreli yol]} → bayt boyutları (okunamayan için 1).
  reg('sizes', async args => {
    const out = [];
    if (isValidId(args.id) && Array.isArray(args.paths)) {
      const root = path.join(booksDir, args.id, 'content');
      for (const p of args.paths) {
        let n = 1;
        if (typeof p === 'string') {
          const f = path.resolve(root, p);
          if (f.startsWith(root + path.sep)) { try { n = fs.statSync(f).size; } catch {} }
        }
        out.push(n);
      }
    }
    return out;
  });

  // {url} → yalnızca http/https/mailto varsayılan tarayıcıda/postada açılır.
  reg('external', async args => {
    if (typeof args.url === 'string') {
      let u = null;
      try { u = new URL(args.url); } catch {}
      if (u && ['http:', 'https:', 'mailto:'].includes(u.protocol.toLowerCase())) {
        // Linux'ta xdg-open / varsayılan tarayıcı yoksa reddedilir: sessizce kaybolmasın.
        try { await shell.openExternal(u.href); } catch (e) {
          console.error('external:', (e && e.message) || e);
          ctx.toJS({ type: 'error', message: u.protocol.toLowerCase() === 'mailto:' ? 'E-posta uygulaması açılamadı.' : 'Bağlantı tarayıcıda açılamadı (varsayılan tarayıcı ayarlı değil).' });
        }
      }
    }
    return true;
  });

  // {paper:"#rrggbb", dark} → pencere arka planı ve açık/koyu görünüm.
  reg('theme', async args => {
    const hex = args.paper;
    if (typeof hex === 'string' && /^#[0-9a-fA-F]{6}$/.test(hex)) {
      if (ctx.win) ctx.win.setBackgroundColor(hex);
      nativeTheme.themeSource = args.dark ? 'dark' : 'light';
    }
    return true;
  });

  // İki sayfa açılınca dar pencereyi genişlet (en çok 1320 px, ekranda kalacak şekilde).
  reg('widen', async () => {
    const win = ctx.win;
    if (!win || win.isFullScreen() || win.isMaximized()) return true;
    const b = win.getBounds();
    if (b.width < 1040) {
      const vis = screen.getDisplayMatching(b).workArea;
      const w = Math.min(1320, vis.width);
      const x = Math.max(vis.x, Math.min(Math.round(b.x + b.width / 2 - w / 2), vis.x + vis.width - w));
      win.setBounds({ x, y: b.y, width: w, height: b.height }, true);
    }
    return true;
  });

  // {title} → pencere başlığı.
  reg('title', async args => {
    if (ctx.win) ctx.win.setTitle(typeof args.title === 'string' ? args.title : 'Mürekkep');
    return true;
  });

  // Mac'te başlıksız pencereyi içerikten sürükler; Windows'ta standart başlık çubuğu var → işlem yok.
  reg('drag', async () => true);

  // {msg} → stdout'a "JS: ..." (test düzeneği bunu okur).
  reg('log', async args => {
    console.log('JS:', typeof args.msg === 'string' ? args.msg : '');
    return true;
  });

  // Eklentilerin anahtar-değer deposu.
  reg('kvGet', async args => {
    const v = store.kv[typeof args.key === 'string' ? args.key : ''];
    return v === undefined ? null : v;
  });
  reg('kvSet', async args => {
    if (typeof args.key === 'string') {
      if (args.value !== undefined && args.value !== null) store.kv[args.key] = clean(args.value);
      else delete store.kv[args.key];
      store.save();
    }
    return true;
  });

  // Yer tutucular: kâğıt sayfa çevirme (Mac'te yerel Core Animation katmanı). Kayıt olmazsa web/app.js'teki
  // withFlip() reddedilen Promise yüzünden sayfayı hiç çevirmezdi. Gerçek modül reg('flip') ile bunları geçersiz kılar.
  reg.fallback('flip', async () => true);
  reg.fallback('flipGo', async () => true);

  // Araçlar menüsü — ext/*.swift içindeki Ext.menu kayıtları (Swift'teki kayıt sırasıyla).
  ctx.addMenu({ title: 'Odak Modu', cmd: 'focus', key: 'j' });          // ext/Focus.swift (işi web/features/focus.js yapar)
  ctx.addMenu({ title: 'İzlenen Klasör…', cmd: 'watch', key: '' });     // ext/Watch.swift
};
