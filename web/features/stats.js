/* stats: okuma istatistikleri, günlük hedef, seri.
   Veri: App.kv 'stats.days' = { 'YYYY-AA-GG': { sec, pages, books: { <kitapId>: sec } } }
   Ayar: App.S.statGoal (dakika, varsayılan 20). */
(() => {
  const App = window.App, h = App.h;
  const KEY = 'stats.days', TOAST_KEY = 'stats.goalDay';
  const IDLE_MS = 120000;      // son etkileşimden sonra bu kadar süre "okuyor" sayılır
  const SAVE_EVERY = 30;       // sn etkin okuma başına bir yazma
  const PAGE_GAP = 1500;       // iki sayfa sayımı arasında en az bu kadar ms
  const MAX_DAYS = 400;
  const GOAL_MIN = 5, GOAL_MAX = 180, GOAL_STEP = 5, GOAL_DEF = 20;

  let days = {};               // bellekteki kopya
  let loaded = false;
  let dirty = false, unsaved = 0;
  let lastTick = Date.now();
  let lastAct = 0;             // son okuma etkileşimi (ms)
  let lastKey = null, lastBook = null, lastCount = 0, quietUntil = 0;
  let toastDay = null;         // hedef bildirimi gösterilen gün
  let force = null;            // StatsDebug: odak/görünürlük denetimini atla

  // ---------- yardımcılar ----------
  const pad = n => String(n).padStart(2, '0');
  const dayKey = (d = new Date()) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
  const goal = () => {
    const g = Math.round(Number(App.S.statGoal ?? GOAL_DEF) / GOAL_STEP) * GOAL_STEP;
    return App.clamp(g || GOAL_DEF, GOAL_MIN, GOAL_MAX);
  };
  const num = n => Math.round(n).toLocaleString('tr-TR');
  function dur(sec) {
    sec = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(sec / 60);
    if (m < 1) return sec > 0 ? '<1 dk' : '0 dk';
    if (m < 60) return `${m} dk`;
    const hr = Math.floor(m / 60), mm = m % 60;
    return mm ? `${num(hr)} sa ${mm} dk` : `${num(hr)} sa`;
  }
  const secOf = k => (days[k] && days[k].sec) || 0;
  function rec(k) {
    const r = days[k] || (days[k] = { sec: 0, pages: 0, books: {} });
    if (!r.books) r.books = {};
    return r;
  }
  function clean(obj) {        // depodan gelen veriyi doğrula
    const out = {};
    if (!obj || typeof obj !== 'object') return out;
    for (const k in obj) {
      const r = obj[k];
      if (!/^\d{4}-\d{2}-\d{2}$/.test(k) || !r || typeof r !== 'object') continue;
      const books = {};
      for (const id in r.books || {}) { const v = Number(r.books[id]); if (v > 0) books[id] = v; }
      out[k] = { sec: Math.max(0, Number(r.sec) || 0), pages: Math.max(0, Number(r.pages) || 0), books };
    }
    return out;
  }
  function prune() {
    const keys = Object.keys(days).sort();
    for (const k of keys.slice(0, Math.max(0, keys.length - MAX_DAYS))) delete days[k];
  }

  // ---------- kayıt ----------
  function save() {
    if (!loaded || !dirty) return;
    dirty = false; unsaved = 0;
    prune();
    for (const k in days) {     // tam saniyeye yuvarla
      const r = days[k];
      r.sec = Math.round(r.sec);
      for (const id in r.books) r.books[id] = Math.round(r.books[id]);
    }
    App.kv.set(KEY, days);
  }
  (async () => {
    let stored = null, td = null;
    try { stored = await App.kv.get(KEY); td = await App.kv.get(TOAST_KEY); } catch (e) { /* boş başla */ }
    const mem = days;           // yükleme bitmeden biriken süre
    days = clean(stored);
    for (const k in mem) {
      const r = rec(k);
      r.sec += mem[k].sec; r.pages += mem[k].pages;
      for (const id in mem[k].books) r.books[id] = (r.books[id] || 0) + mem[k].books[id];
    }
    if (typeof td === 'string' && !toastDay) toastDay = td;
    loaded = true;
    render();
  })();

  // ---------- izleme ----------
  const touch = () => { lastAct = Date.now(); };
  function reading() {
    const c = App.cur;
    if (!c || !c.entry) return false;
    if (force !== true) {
      if (force === false) return false;
      if (document.visibilityState !== 'visible' || !document.hasFocus()) return false;
    }
    return !!c.speaking || Date.now() - lastAct < IDLE_MS;
  }
  function tick() {
    const now = Date.now();
    const dt = Math.min((now - lastTick) / 1000, 3);   // uyku / kısılmış zamanlayıcı süreyi şişirmesin
    lastTick = now;
    if (dt <= 0 || !reading()) return;
    const k = dayKey(), r = rec(k), id = App.cur.entry.id;
    const before = r.sec;
    r.sec += dt;
    r.books[id] = (r.books[id] || 0) + dt;
    dirty = true; unsaved += dt;
    const g = goal() * 60;
    if (before < g && r.sec >= g && toastDay !== k) {
      toastDay = k;
      App.kv.set(TOAST_KEY, k);
      App.toast(`Bugünkü hedef tamam: ${goal()} dk`);
    }
    if (unsaved >= SAVE_EVERY) save();
  }
  setInterval(tick, 1000);

  App.on('page', () => {
    const c = App.cur;
    if (!c || !c.entry) return;
    const key = c.pdf ? `p${c.pdf.page}` : `${c.idx}:${c.page}`;
    const now = Date.now();
    if (lastBook !== c.entry.id) {            // kitap açılışındaki ilk sayfa: yalnızca başlangıç noktası
      lastBook = c.entry.id; lastKey = key; touch();
      return;
    }
    if (key === lastKey) return;              // yeniden yerleşim, aynı sayfa
    lastKey = key;
    if (now < quietUntil) return;             // ayar / pencere boyutu değişimi sayfa numarasını kaydırdı
    touch();
    if (now - lastCount < PAGE_GAP) return;
    lastCount = now;
    rec(dayKey()).pages += 1;
    dirty = true;
  });
  App.on('open', touch);
  App.on('close', () => { tick(); lastBook = lastKey = null; save(); });
  App.on('settings', patch => {
    quietUntil = Date.now() + 1000;
    if (patch && 'statGoal' in patch) render();
  });
  window.addEventListener('resize', () => { quietUntil = Date.now() + 1000; });

  // Okuma etkileşimleri: kabukta ve kitap belgesinde tuş, tıklama, tekerlek, fare, seçim.
  const ACTS = ['keydown', 'mousedown', 'wheel', 'mousemove', 'touchstart'];
  for (const ev of ACTS) document.addEventListener(ev, touch, { passive: true, capture: true });
  App.on('doc', doc => {
    for (const ev of ACTS) doc.addEventListener(ev, touch, { passive: true, capture: true });
    doc.addEventListener('selectionchange', touch);
  });
  // Odak geri gelince aradaki süre sayılmasın.
  const resync = () => { lastTick = Date.now(); };
  window.addEventListener('focus', resync);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') { tick(); save(); } else resync(); });
  window.addEventListener('pagehide', () => { tick(); save(); });
  window.addEventListener('beforeunload', () => { tick(); save(); });

  // ---------- hesap ----------
  function streaks() {
    const g = goal() * 60, met = k => secOf(k) >= g;
    const today = new Date();
    let d = met(dayKey(today)) ? today : addDays(today, -1), cur = 0;
    while (met(dayKey(d))) { cur++; d = addDays(d, -1); }
    let best = 0, run = 0, prev = null;
    for (const k of Object.keys(days).sort()) {
      if (!met(k)) { run = 0; prev = null; continue; }
      const [y, m, dd] = k.split('-').map(Number);
      run = prev && dayKey(addDays(prev, 1)) === k ? run + 1 : 1;
      prev = new Date(y, m - 1, dd);
      if (run > best) best = run;
    }
    return { cur, best: Math.max(best, cur) };
  }
  function totals() {
    const now = new Date();
    const weekStart = dayKey(addDays(now, -((now.getDay() + 6) % 7)));   // hafta pazartesi başlar
    const monthStart = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-01`, today = dayKey(now);
    const t = { week: 0, month: 0, all: 0, pages: 0, n: 0, books: {} };
    for (const k in days) {
      const r = days[k];
      t.all += r.sec; t.pages += r.pages;
      if (r.sec > 0) t.n++;
      if (k >= weekStart && k <= today) t.week += r.sec;
      if (k >= monthStart && k <= today) t.month += r.sec;
      for (const id in r.books) t.books[id] = (t.books[id] || 0) + r.books[id];
    }
    return t;
  }

  // ---------- arayüz (kitap rafının altı: #lib-extra) ----------
  const WD = ['P', 'P', 'S', 'Ç', 'P', 'C', 'C'];   // getDay(): Pazar, Pazartesi, Salı, Çarşamba, Perşembe, Cuma, Cumartesi
  const WDL = ['Pazar', 'Pazartesi', 'Salı', 'Çarşamba', 'Perşembe', 'Cuma', 'Cumartesi'];
  const MON = ['Ocak', 'Şubat', 'Mart', 'Nisan', 'Mayıs', 'Haziran', 'Temmuz', 'Ağustos', 'Eylül', 'Ekim', 'Kasım', 'Aralık'];
  let box = null;

  function setGoal(v) {
    v = App.clamp(v, GOAL_MIN, GOAL_MAX);
    if (v !== goal() || App.S.statGoal == null) App.setS({ statGoal: v }, { quiet: true });
  }

  function render() {
    const host = App.$('#lib-extra');
    if (!host) return;
    if (!box) {
      box = h('section', { id: 'stats' });
      box.addEventListener('keydown', e => e.stopPropagation());
    }
    if (box.parentNode !== host) host.append(box);
    const t = totals();
    box.classList.toggle('hidden', !App.books.length && !t.all && !t.pages);
    if (box.classList.contains('hidden')) { box.replaceChildren(); return; }

    const g = goal(), gs = g * 60, now = new Date(), tk = dayKey(now), tsec = secOf(tk);
    const st = streaks();
    const pct = Math.min(100, tsec / gs * 100);
    const left = gs - tsec;

    const today = h('div', { class: 'st-col st-today' },
      h('div', { class: 'st-label' }, 'Bugün'),
      h('div', { class: 'st-big' }, h('b', {}, num(Math.floor(tsec / 60))), h('span', {}, ` / ${g} dk`)),
      h('div', { class: 'st-bar' + (pct >= 100 ? ' full' : ''), title: `%${Math.round(pct)}` }, h('i', { style: `width:${pct}%` })),
      h('div', { class: 'st-note' }, left <= 0 ? 'Bugünkü hedef tamam.' : `Hedefe ${dur(Math.ceil(left / 60) * 60)} kaldı.`),
      h('div', { class: 'st-goal' },
        h('span', { class: 'st-label' }, 'Günlük hedef'),
        h('span', { class: 'st-step' },
          h('button', { title: 'Hedefi azalt', disabled: g <= GOAL_MIN, onclick: () => setGoal(g - GOAL_STEP) }, '−'),
          h('span', { class: 'st-val' }, `${g} dk`),
          h('button', { title: 'Hedefi artır', disabled: g >= GOAL_MAX, onclick: () => setGoal(g + GOAL_STEP) }, '+'))),
      h('div', { class: 'st-streaks' },
        h('div', {}, h('b', {}, num(st.cur)), h('span', {}, 'gün seri')),
        h('div', {}, h('b', {}, num(st.best)), h('span', {}, 'en uzun seri'))));

    // Son 14 gün
    const list = [];
    for (let i = 13; i >= 0; i--) { const d = addDays(now, -i); list.push({ d, k: dayKey(d), sec: secOf(dayKey(d)) }); }
    const top = Math.max(gs * 1.25, ...list.map(x => x.sec));
    const bars = list.map(x => {
      const hp = x.sec > 0 ? Math.max(2, x.sec / top * 100) : 0;
      return h('div', {
        class: 'st-day' + (x.sec >= gs ? ' met' : '') + (x.k === tk ? ' now' : ''),
        title: `${x.d.getDate()} ${MON[x.d.getMonth()]} ${WDL[x.d.getDay()]} · ${dur(x.sec)}`,
      }, h('div', { class: 'st-track' }, hp ? h('i', { style: `height:${hp}%` }) : null), h('span', {}, WD[x.d.getDay()]));
    });
    const chart = h('div', { class: 'st-col st-chartcol' },
      h('div', { class: 'st-label' }, 'Son 14 gün', h('em', {}, `hedef ${g} dk`)),
      h('div', { class: 'st-chart' },
        h('div', { class: 'st-line', style: `bottom:calc(18px + (100% - 18px) * ${(gs / top).toFixed(4)})` }),
        bars));

    const cell = (label, val) => h('div', { class: 'st-cell' }, h('b', {}, val), h('span', {}, label));
    const sums = h('div', { class: 'st-totals' },
      cell('Bu hafta', dur(t.week)), cell('Bu ay', dur(t.month)), cell('Toplam', dur(t.all)), cell('Çevrilen sayfa', num(t.pages)));

    const byId = {};
    for (const b of App.books) byId[b.id] = b;
    const tops = Object.keys(t.books).filter(id => byId[id] && t.books[id] > 0)
      .sort((a, b) => t.books[b] - t.books[a]).slice(0, 5);
    const maxB = tops.length ? t.books[tops[0]] : 1;
    const booksCol = h('div', { class: 'st-col st-books' },
      h('div', { class: 'st-label' }, 'En çok okunanlar'),
      tops.length
        ? tops.map((id, i) => h('div', { class: 'st-book', title: byId[id].title },
            h('span', { class: 'st-rank' }, `${i + 1}.`),
            h('span', { class: 'st-title' }, byId[id].title || 'Adsız'),
            h('span', { class: 'st-time' }, dur(t.books[id])),
            h('i', { style: `width:${Math.max(2, t.books[id] / maxB * 100)}%` })))
        : h('div', { class: 'st-note' }, 'Okudukça burada kitapların görünecek.'));

    box.replaceChildren(
      h('div', { class: 'st-head' }, 'Okuma istatistikleri', h('em', {}, t.n ? `${num(t.n)} gün okundu` : 'henüz kayıt yok')),
      h('div', { class: 'st-grid' }, today, chart, booksCol),
      sums);
  }
  App.on('library', render);
  render();

  // ---------- test yardımcısı ----------
  window.StatsDebug = {
    // Örnek veri: son `n` gün (varsayılan 30). Var olan veriyi değiştirir.
    seed(n = 30) {
      const ids = App.books.map(b => b.id), now = new Date();
      let s = 7;
      const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
      days = {};
      for (let i = n - 1; i >= 0; i--) {
        if (i && rnd() < 0.18) continue;                      // boş günler
        const sec = Math.round((i === 0 ? 14 : 6 + rnd() * 70) * 60);
        const r = rec(dayKey(addDays(now, -i)));
        r.sec = sec; r.pages = Math.round(sec / 55);
        let rest = sec;
        ids.slice(0, 6).forEach((id, j, a) => {
          const part = j === a.length - 1 ? rest : Math.round(rest * (0.3 + rnd() * 0.4));
          if (part > 0) r.books[id] = part;
          rest -= part;
        });
      }
      dirty = true; loaded = true; save(); render();
      return Object.keys(days).length;
    },
    dump() { return JSON.stringify({ goal: goal(), today: days[dayKey()] || null, streaks: streaks(), nDays: Object.keys(days).length, focus: document.hasFocus(), vis: document.visibilityState, reading: reading() }); },
    force(v) { force = v; lastTick = Date.now(); touch(); return 1; },   // true: odak denetimini atla, null: normal
    add(sec) { const r = rec(dayKey()); r.sec += sec; dirty = true; render(); return r.sec; },
    clear() { days = {}; toastDay = null; dirty = true; save(); render(); return 1; },
    save, render, dur,
  };
})();
