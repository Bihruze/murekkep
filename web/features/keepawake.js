// Okurken ekranı açık tut.
// Kitap açıkken ve okur gerçekten okurken (son sayfa çevirme / kaydırma / tuş / tıklamadan bu yana
// S.keepAwakeMin dakikadan az geçtiyse; sesli okuma sürerken her zaman) yerel tarafa
// App.api('keepAwake', {on: true}) gönderir; okuma bitince {on: false}. Komut yalnızca durum değişince gider.
// Yerel taraf: macOS ext/KeepAwake.swift (IOPM iddiası), Windows/Linux windows/handlers/keepawake.js
// (powerSaveBlocker), tarayıcı webapp/handlers/keepawake.js (navigator.wakeLock). Yanıt {supported:false}
// ise (tarayıcı desteklemiyor) ayar satırında kısa bir not gösterilir.
// Ayarlar: S.keepAwake (varsayılan true), S.keepAwakeMin (dakika, varsayılan 10; 0 = sınırsız).
(() => {
  const { h } = App;
  const LIMITS = [[5, '5 dk'], [10, '10 dk'], [30, '30 dk'], [0, 'Sınırsız']];
  const SPEAK_POLL = 30000;   // süre dolduğunda sesli okuma sürüyorsa bu aralıkla yeniden bak
  const enabled = () => App.S.keepAwake ?? true;
  const limitMin = () => { const v = App.S.keepAwakeMin; return typeof v === 'number' && v >= 0 ? v : 10; };

  let last = Date.now();   // son etkileşim
  let sent = false;        // yerel tarafa en son gönderilen durum
  let timer = null;
  let unsupported = false;

  function want() {
    const c = App.cur;
    if (!enabled() || !c || document.hidden) return false;
    if (c.speaking) return true;
    const lim = limitMin();
    return !lim || Date.now() - last < lim * 60000;
  }

  function schedule(on) {
    clearTimeout(timer); timer = null;
    const lim = limitMin();
    if (!on || !lim) return;
    const left = lim * 60000 - (Date.now() - last);
    timer = setTimeout(update, left > 0 ? left : SPEAK_POLL);
  }

  function update() {
    const on = want();
    schedule(on);
    if (on === sent) return;
    sent = on;
    App.api('keepAwake', { on }).then(r => {
      if (r && r.supported === false && !unsupported) {
        unsupported = true;
        if (App.$('#prefs').classList.contains('open')) App.setS({});
      }
    }).catch(() => {});   // eski yerel sürüm ("unknown command"): sessizce geç
  }

  // Etkileşim: zaman damgası + (bırakılmışsa) yeniden al. Açıkken yerel tarafa hiçbir şey gitmez.
  function activity() {
    last = Date.now();
    if (!sent) update();
  }

  const opts = { capture: true, passive: true };
  const listen = doc => { for (const t of ['keydown', 'pointerdown', 'wheel', 'touchstart']) doc.addEventListener(t, activity, opts); };
  listen(document);
  App.on('doc', doc => { try { listen(doc); } catch (e) {} });
  App.on('page', activity);
  App.on('scroll', activity);
  App.on('open', activity);
  App.on('close', () => setTimeout(update, 0));   // başka kitap açılıyorsa App.cur yeni kitap olur, bırakmaz
  App.on('library', update);
  App.on('settings', update);
  document.addEventListener('visibilitychange', update);

  App.on('prefs', (el, { row, btn }) => {
    const on = enabled(), lim = limitMin();
    const rows = [
      row('Okurken ekranı açık tut',
        btn('Açık', on, () => App.setS({ keepAwake: true })),
        btn('Kapalı', !on, () => App.setS({ keepAwake: false }))),
    ];
    if (on) {
      rows.push(row('Hareketsiz kalınca bırak',
        ...LIMITS.map(([v, text]) => btn(text, lim === v, () => { last = Date.now(); App.setS({ keepAwakeMin: v }); }))));
      rows.push(h('p', { class: 'hint', style: 'margin-top:-8px;border:0;padding:0' },
        unsupported ? 'Bu tarayıcı ekranı açık tutmayı desteklemiyor.'
          : (lim ? 'Bu süre sayfa çevirmeden geçince, kitaplığa' : 'Kitaplığa') + ' dönünce ya da pencere küçülünce bırakılır; sesli okurken açık kalır. Başından kalkınca sistemin kendi kilidi yine geçerlidir.'));
    }
    const other = [...el.children].find(c => c.classList.contains('row') && c.firstChild && c.firstChild.textContent === 'Diğer');
    const before = other ? other.nextSibling : [...el.children].find(n => n.tagName === 'H2' && /Sesli okuma/i.test(n.textContent));
    for (const r of rows) el.insertBefore(r, before || null);
  });

  window.KeepAwake = { get on() { return sent; }, get unsupported() { return unsupported; }, update };
})();
