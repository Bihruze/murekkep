'use strict';
// Okurken ekranı açık tut — tarayıcı karşılığı (macOS: ext/KeepAwake.swift, Windows/Linux:
// windows/handlers/keepawake.js). webapp/handlers/ içine kopyalanır; bkz. README-keepawake.md.
// web/features/keepawake.js yalnızca durum değişince App.api('keepAwake', {on}) çağırır.
// Screen Wake Lock API: sekme gizlenince tarayıcı kilidi kendisi bırakır; görünür olunca (hâlâ
// isteniyorsa) burada yeniden istenir. Desteklenmiyorsa (iOS < 16.4, Firefox < 126, güvensiz bağlam)
// sessizce {supported:false} döner; "sessiz video" hilesi kullanılmaz.
MurekkepWeb.module('keepawake', (reg, ctx) => {
  const nav = typeof navigator !== 'undefined' ? navigator : null;
  const supported = !!(nav && nav.wakeLock && typeof nav.wakeLock.request === 'function');
  let wanted = false, sentinel = null, busy = null;

  const held = () => !!(sentinel && !sentinel.released);

  async function sync() {
    if (busy) await busy.catch(() => {});   // istekler üst üste binmesin
    busy = (async () => {
      if (wanted && !held() && !document.hidden) {
        try {
          const s = await nav.wakeLock.request('screen');
          s.addEventListener('release', () => { if (sentinel === s) sentinel = null; });
          if (!wanted) { await s.release(); return; }   // bu arada kapatıldı
          sentinel = s;
        } catch (e) { sentinel = null; }   // NotAllowedError (gizli sekme, pil tasarrufu, izin politikası)
      } else if (!wanted && sentinel) {
        const s = sentinel; sentinel = null;
        try { await s.release(); } catch (e) {}
      }
    })();
    return busy;
  }

  if (supported) document.addEventListener('visibilitychange', () => { if (!document.hidden && wanted) sync(); });

  reg('keepAwake', async ({ on }) => {
    if (!supported) return { supported: false, held: false };
    wanted = !!on;
    await sync();
    return { supported: true, held: held() };
  });
});
