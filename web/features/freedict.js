'use strict';
// Ücretsiz sözlük: Mac sözlükleri (internetsiz) + Apple çevirisi (dil paketi) + çevrimiçi Vikisözlük / MyMemory (anahtarsız).
// Genel API: App.freeDict = { lookup(word, lang), translate(text, from, to), sources(), online() } — hepsi Promise (online() hariç).
// Swift tarafı: ext/FreeDict.swift
(() => {
  const { h } = App;
  const online = () => App.S.freeOnline ?? true;
  const base = l => String(l || '').toLowerCase().split(/[-_]/)[0] || 'en';
  const OFF = { error: 'Çevrimiçi ücretsiz sözlük kapalı (Ayarlar).', off: true };

  // Aynı anda gelen aynı istekleri birleştir; kalıcı önbellek Swift tarafında.
  const inflight = new Map();
  const once = (key, fn) => {
    if (inflight.has(key)) return inflight.get(key);
    const p = fn().catch(e => ({ error: String((e && e.message) || e || 'Hata') })).finally(() => inflight.delete(key));
    inflight.set(key, p);
    return p;
  };

  function lookup(word, lang) {
    word = App.clean(String(word || '')).replace(/\s+/g, ' ').trim();
    if (!online()) return Promise.resolve(OFF);
    if (!word) return Promise.resolve({ error: 'Kelime boş.' });
    const l = base(lang);
    return once('L|' + l + '|' + word, () => App.api('freeLookup', { word, lang: l }));
  }
  function translate(text, from, to) {
    text = App.clean(String(text || '')).replace(/\s+/g, ' ').trim();
    if (!online()) return Promise.resolve(OFF);
    if (!text) return Promise.resolve({ error: 'Metin boş.' });
    if (text.length > 500) text = text.slice(0, 500);
    const f = base(from), t = base(to || 'tr');
    return once('T|' + f + '|' + t + '|' + text, () => App.api('freeTranslate', { text, from: f, to: t }));
  }
  let srcP = null, srcAt = 0;
  function sources(fresh) {
    if (fresh || !srcP || Date.now() - srcAt > 30000) {
      srcAt = Date.now();
      srcP = App.api('dictSources').catch(() => ({ dicts: [], apple: { available: false, langs: [] } }));
    }
    return srcP;
  }
  App.freeDict = { lookup, translate, sources, online };

  // ---------- Ayarlar ----------
  const STATE = { installed: 'yüklü', notInstalled: 'indirilmedi', unsupported: 'desteklenmiyor', unknown: '?' };
  let box = null, tools = null;
  function fill(row, btn, data) {
    if (!box || !box.isConnected) return;
    const dicts = (data && data.dicts) || [], apple = (data && data.apple) || {};
    const list = dicts.length
      ? h('ul', { class: 'fd-list' }, dicts.map(d => h('li', {}, h('b', {}, d.name || 'Sözlük'),
          d.pairs && d.pairs.length ? h('span', { class: 'fd-pairs' }, ' — ' + d.pairs.join(', ')) : '')))
      : h('p', { class: 'fd-note' }, 'Etkin sözlük bulunamadı.');
    const langs = apple.langs || [];
    const inst = langs.filter(l => l.state === 'installed'), miss = langs.filter(l => l.state === 'notInstalled');
    const appleText = !apple.available
      ? 'Bu macOS sürümünde cihaz içi çeviri yok (macOS 26 gerekir).'
      : (inst.length ? 'Yüklü (→ Türkçe): ' + inst.map(l => l.name).join(', ') + '. ' : 'Henüz hiç dil paketi yüklü değil. ')
        + (miss.length ? 'İndirilebilir: ' + miss.map(l => l.name).join(', ') + '.' : '');
    const isMac = /Mac/i.test(navigator.platform || navigator.userAgent);
    const online_ = [
      row('Çevrimiçi ücretsiz sözlük (Vikisözlük + MyMemory)',
        btn('Açık', online(), () => App.setS({ freeOnline: true })),
        btn('Kapalı', !online(), () => App.setS({ freeOnline: false }))),
      h('p', { class: 'fd-note' }, 'Seçtiğin kelime bu servislere gönderilir; anahtar gerekmez.')];
    if (!isMac) {   // Windows: Mac sözlükleri ve Apple çevirisi yok; uygulama içi sözlük + çevrimiçi
      box.replaceChildren(row('Uygulama içi sözlük (internetsiz · her zaman açık)'), list, ...online_);
      return;
    }
    box.replaceChildren(
      row('Mac sözlükleri (cihaz içi, internetsiz · her zaman açık)',
        btn('Sözlük uygulamasında başka dil aç', false, () => { App.api('openDictSettings'); srcP = null; })),
      list,
      h('p', { class: 'fd-note' }, 'Sözlük uygulamasında Sözlük → Ayarlar\'dan Oxford\'un Almanca, Fransızca, İspanyolca, İtalyanca, Japonca, Çince, Korece, Rusça gibi sözlüklerini ücretsiz etkinleştirebilirsin; Mürekkep onları kendiliğinden kullanır.'),
      row('Apple çevirisi (internetsiz)',
        ...(apple.available ? [btn('Dil paketi indir', false, () => { App.api('openTranslateSettings'); srcP = null; })] : [])),
      h('p', { class: 'fd-note' }, appleText,
        apple.available ? ' Sistem Ayarları → Genel → Dil ve Bölge → Çeviri Dilleri.' : ''),
      row('Çevrimiçi ücretsiz sözlük (Vikisözlük + MyMemory)',
        btn('Açık', online(), () => App.setS({ freeOnline: true })),
        btn('Kapalı', !online(), () => App.setS({ freeOnline: false }))),
      h('p', { class: 'fd-note' }, 'Seçtiğin kelime bu servislere gönderilir; anahtar gerekmez.'));
  }
  App.on('prefs', (el, { row, btn }) => {
    const anchor = [...el.children].find(n => n.tagName === 'H2' && /Sesli okuma/i.test(n.textContent));
    box = h('div', { id: 'fd-prefs' });
    el.insertBefore(h('h2', { id: 'fd-head', style: 'margin-top:26px' }, 'Ücretsiz sözlük'), anchor || null);
    el.insertBefore(box, anchor || null);
    tools = { row, btn };
    box.replaceChildren(h('p', { class: 'fd-note' }, 'Sözlükler okunuyor…'));
    sources().then(d => fill(row, btn, d));
  });
  // Sistem Ayarları / Sözlük'ten dönünce listeyi tazele
  window.addEventListener('focus', () => { if (box && box.isConnected && tools) sources(true).then(d => fill(tools.row, tools.btn, d)); });
})();
