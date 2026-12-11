'use strict';
// Temalar: hazır renk takımları + kişisel tema. Çekirdekteki 'theme' kancası üzerinden renkleri belirler.
(() => {
  const { h, $ } = App;
  // Her temanın açık ve koyu hâli var; ☾ düğmesi (S.dark) ikisi arasında geçer.
  const THEMES = {
    gri: { name: 'Standart gri' },   // çekirdeğin nötr e-ink grisi
    murekkep: { name: 'Mürekkep', light: ['#e4e3dd', '#17264a'], dark: ['#0e1524', '#b4bdd2'] },
    sepya: { name: 'Sepya', light: ['#e6dcc6', '#3a2817'], dark: ['#1b1510', '#cbb998'] },
    krem: { name: 'Krem', light: ['#efe9d8', '#22201c'], dark: ['#171612', '#d0cab9'] },
    yesil: { name: 'Yeşil', light: ['#d8e1d2', '#1b2a1e'], dark: ['#101812', '#b3c4b6'] },
    ozel: { name: 'Kişisel' },
  };
  const DEF_CUSTOM = { paper: '#e8e4da', ink: '#1c1c2e' };

  const rgb = hex => [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16));
  const hex = c => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');
  const lum = c => (0.299 * c[0] + 0.587 * c[1] + 0.114 * c[2]) / 255;
  const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);
  const relLum = c => c.map(v => { v = Math.max(0, Math.min(255, v)) / 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const contrast = (a, b) => { const x = relLum(a), y = relLum(b); return (Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05); };

  function pair() {
    const S = App.S, id = S.theme || 'gri';
    if (id === 'gri' || !THEMES[id]) return null;
    if (id === 'ozel') {
      const c = { ...DEF_CUSTOM, ...(S.customTheme || {}) };
      const p = rgb(c.paper), k = rgb(c.ink);
      // Kişisel temada koyu/açık geçişi iki rengin yerini değiştirir.
      return (lum(p) < 0.42) === !!S.dark ? [p, k] : [k, p];
    }
    return (S.dark ? THEMES[id].dark : THEMES[id].light).map(rgb);
  }

  App.on('theme', () => {
    const pr = pair();
    if (!pr) return null;
    let [paper, ink] = pr;
    const S = App.S, f = [0.86, 0.93, 1, 1.04, 1.08][Math.max(1, Math.min(5, S.light || 3)) - 1], w = S.warmth || 0;
    if (lum(paper) >= 0.42) paper = [paper[0] * f, paper[1] * f * (1 - 0.022 * w), paper[2] * f * (1 - 0.066 * w)];
    else ink = [ink[0] * f, ink[1] * f * (1 - 0.022 * w), ink[2] * f * (1 - 0.066 * w)];
    // Kişisel temada birbirine çok yakın iki renk seçilirse yazı okunmaz: mürekkebi kâğıttan uzaklaştır (en az 4.5:1).
    const lightPaper = lum(paper) >= 0.42, far = lightPaper ? [0, 0, 0] : [255, 255, 255];
    for (let i = 0; i < 20 && contrast(ink, paper) < 4.5; i++) ink = mix(ink, far, 0.15);
    return { paper: hex(paper), ink: hex(ink), mid: hex(mix(ink, paper, 0.42)) };
  });

  function choose(id) {
    const patch = { theme: id };
    if (id === 'ozel') {
      const c = { ...DEF_CUSTOM, ...(App.S.customTheme || {}) };
      patch.customTheme = c;
      patch.dark = lum(rgb(c.paper)) < 0.42;
    }
    App.setS(patch);
  }

  // Renk seçici sürüklenirken ayarlar paneli / açılır kutu yeniden çizilmemeli: çizilirse <input type=color>
  // yok olur ve macOS renk penceresi bağını kaybeder (yalnızca ilk renk değişikliği uygulanır).
  let live = false;
  function setCustom(key, value) {
    const c = { ...DEF_CUSTOM, ...(App.S.customTheme || {}), [key]: value };
    live = true;
    try { App.setS({ theme: 'ozel', customTheme: c, dark: lum(rgb(c.paper)) < 0.42 }, { quiet: true }); } finally { live = false; }
    App.relayout();
  }

  // Tema seçici: hem ayarlar panelinde hem kitap rafındaki "Tema" açılır kutusunda kullanılır.
  function picker(onChange) {
    const S = App.S, cur = S.theme || 'gri';
    const box = h('div', { class: 'theme-picker' });
    for (const [id, t] of Object.entries(THEMES)) {
      let p, k;
      if (id === 'gri') { p = S.dark ? '#121212' : '#dadad6'; k = S.dark ? '#9c9a94' : '#1a1a19'; }
      else if (id === 'ozel') { const c = { ...DEF_CUSTOM, ...(S.customTheme || {}) }; p = c.paper; k = c.ink; }
      else [p, k] = S.dark ? t.dark : t.light;
      box.append(h('button', {
        class: 'swatch' + (cur === id ? ' sel' : ''), title: t.name, style: `background:${p};color:${k};border-color:${k}`,
        onclick: ev => { ev.stopPropagation(); choose(id); onChange(); },
      }, h('b', {}, 'Aa'), h('span', {}, t.name)));
    }
    if (cur === 'ozel') {
      const c = { ...DEF_CUSTOM, ...(S.customTheme || {}) };
      const colorInput = (label, key) => {
        const inp = h('input', { type: 'color', value: c[key] });
        inp.addEventListener('input', () => setCustom(key, inp.value));
        inp.addEventListener('change', onChange);
        inp.addEventListener('click', ev => ev.stopPropagation());
        return h('label', { class: 'theme-color' }, label, inp);
      };
      box.append(h('div', { class: 'theme-custom' }, colorInput('Kâğıt rengi', 'paper'), colorInput('Yazı rengi', 'ink')));
    }
    return box;
  }

  // Ayarlar paneli: "Ekran" satırının hemen altına.
  App.on('prefs', (el, { row }) => {
    const r = row('Tema', picker(() => App.setS({})));   // renk seçimi bitince paneli yeniden çiz (örnek kutusu güncellensin)
    r.classList.add('theme-row');
    el.insertBefore(r, el.children[2] || null);
  });

  // Kitap rafı: sağ üstte "Tema" düğmesi ve açılır kutu.
  const pop = h('div', { id: 'theme-pop', class: 'hidden' });
  const btn = h('button', { id: 'btn-theme', title: 'Tema seç' }, 'Tema');
  const redraw = () => pop.replaceChildren(h('div', { class: 'theme-pop-title' }, 'Tema'), picker(redraw));
  btn.addEventListener('click', ev => {
    ev.stopPropagation();
    pop.classList.toggle('hidden');
    if (!pop.classList.contains('hidden')) redraw();
  });
  pop.addEventListener('click', ev => ev.stopPropagation());
  document.addEventListener('click', () => pop.classList.add('hidden'));
  const head = $('.head-btns');
  head.insertBefore(btn, head.firstChild);
  $('#lib-head').append(pop);
  App.on('settings', () => { if (!live && !pop.classList.contains('hidden')) redraw(); });
})();
