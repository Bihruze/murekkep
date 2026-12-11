/* shelves: kitaplıkta raflar (Okuyorum / Okunacak / Bitti), sıralama ve arama.
   Raf durumu kendiliğinden hesaplanır; kitap kaydındaki `shelf` alanı ('reading' | 'want' | 'done') elle seçimi tutar. */
(() => {
  const { h, $ } = App;

  const TABS = [['all', 'Tümü'], ['reading', 'Okuyorum'], ['want', 'Okunacak'], ['done', 'Bitti']];
  const SORTS = [['recent', 'Son okunan'], ['added', 'Eklenme tarihi'], ['title', 'Kitap adı'], ['author', 'Yazar'], ['progress', 'İlerleme'], ['manual', 'Benim sıram']];
  const ORDER_KEY = 'shelves.order';   // "Benim sıram": kitap kimlikleri, raftaki sırayla
  const MANUAL = ['reading', 'want', 'done'];

  let query = '';        // arama metni (kalıcı değil)
  let shown = 0;         // son çizimde rafta kalan kitap sayısı
  let bar = null;        // araç çubuğu (bir kez kurulur)
  let input, select;
  const tabBtns = {};
  let menu = null;       // açık kart menüsü: { el, card }
  let order = [];        // "Benim sıram"
  let orderLoaded = false;

  const fold = s => App.clean(String(s || '')).normalize('NFC').toLocaleLowerCase('tr');
  const curTab = () => (TABS.some(t => t[0] === App.S.libTab) ? App.S.libTab : 'all');
  const curSort = () => (SORTS.some(s => s[0] === App.S.libSort) ? App.S.libSort : 'recent');

  function statusOf(b) {
    if (MANUAL.includes(b.shelf)) return b.shelf;
    const p = b.progress || 0;
    if (p >= 0.995) return 'done';   // çekirdekle aynı eşik: kartta "bitti", "Okumaya devam et"te yok
    return b.pos && p > 0.005 ? 'reading' : 'want';   // açılıp hiç okunmamış kitap "Okunacak" sayılır
  }

  const num = v => (typeof v === 'number' ? v : 0);
  const byText = (a, b) => fold(a).localeCompare(fold(b), 'tr', { numeric: true });   // "Cilt 2" < "Cilt 10"
  const SORTERS = {
    recent: (a, b) => num(b.opened) - num(a.opened),
    added: (a, b) => num(b.added) - num(a.added),
    title: (a, b) => byText(a.title, b.title),
    author: (a, b) => (!a.author - !b.author) || byText(a.author, b.author) || byText(a.title, b.title),
    progress: (a, b) => num(b.progress) - num(a.progress) || num(b.opened) - num(a.opened),
    // Sırada olmayan (yeni eklenen) kitaplar başa gelir, kendi aralarında en yeni önce.
    manual: (a, b) => {
      const ia = order.indexOf(a.id), ib = order.indexOf(b.id);
      if (ia < 0 || ib < 0) return (ib < 0) - (ia < 0) || num(b.added) - num(a.added);
      return ia - ib;
    },
  };
  App.kv.get(ORDER_KEY).then(v => {
    order = Array.isArray(v) ? v.filter(x => typeof x === 'string') : [];
    orderLoaded = true;
    if (curSort() === 'manual') App.renderLibrary();
  }).catch(() => { orderLoaded = true; });

  App.libFilters.push(list => {
    const tab = curTab(), q = fold(query).trim();
    let out = list;
    if (tab !== 'all') out = out.filter(b => statusOf(b) === tab);
    if (q) out = out.filter(b => fold(b.title).includes(q) || fold(b.author).includes(q));
    out = out.slice().sort(SORTERS[curSort()]);
    shown = out.length;
    return out;
  });

  // ---------- Araç çubuğu ----------

  function build() {
    const host = $('#lib-tools');
    if (!host) return;
    const tabs = h('div', { class: 'sh-tabs' }, TABS.map(([id, label]) =>
      (tabBtns[id] = h('button', {
        class: 'sh-tab',
        onclick: () => { if (curTab() !== id) { App.setS({ libTab: id }, { quiet: true }); App.renderLibrary(); } },
      }, label, h('span', { class: 'sh-n' }, '0')))));

    select = h('select', {
      title: 'Sıralama',
      onchange: () => { App.setS({ libSort: select.value }, { quiet: true }); App.renderLibrary(); },
      onkeydown: e => e.stopPropagation(),
    }, SORTS.map(([id, label]) => h('option', { value: id }, label)));

    input = h('input', {
      type: 'text', class: 'sh-search', placeholder: 'Kitap ya da yazar ara', title: 'Rafta ara (⌘F)',
      spellcheck: 'false', autocomplete: 'off', autocorrect: 'off', autocapitalize: 'off',
      oninput: () => { query = input.value; App.renderLibrary(); },
      onkeydown: e => {
        e.stopPropagation();
        if (e.key === 'Escape') {
          e.preventDefault();
          if (input.value) { input.value = query = ''; App.renderLibrary(); } else input.blur();
        }
      },
      onkeyup: e => e.stopPropagation(),
      onkeypress: e => e.stopPropagation(),
    });

    bar = h('div', { class: 'sh-bar' }, tabs,
      h('div', { class: 'sh-right' },
        h('label', { class: 'sh-sort' }, h('span', { class: 'sh-lbl' }, 'Sırala'), h('span', { class: 'sh-sel' }, select)),
        input));
    host.append(bar);
  }

  function refresh() {
    if (!bar) build();
    if (!bar) return;
    const books = App.books || [];
    bar.classList.toggle('hidden', !books.length);
    const counts = { all: books.length, reading: 0, want: 0, done: 0 };
    for (const b of books) counts[statusOf(b)]++;
    const tab = curTab();
    for (const [id] of TABS) {
      tabBtns[id].classList.toggle('on', id === tab);
      tabBtns[id].lastChild.textContent = counts[id];
    }
    if (select.value !== curSort()) select.value = curSort();
  }

  App.on('library', () => {
    menu = null;   // kartlar yeniden kuruldu; açık menü de gitti
    if (drag) { if (drag.on) end(false); else drag = null; }   // sürüklenen kart artık yok: sürüklemeyi bırak
    refresh();
    if ((App.books || []).length && !shown) {
      $('#grid').append(h('div', { class: 'sh-empty' },
        fold(query).trim() ? 'Aramayla eşleşen kitap yok.' : 'Bu rafta kitap yok.'));
    }
  });

  // Kitaplıkta ⌘F: arama alanına git (okuyucuda çekirdeğin kitap içi araması çalışır).
  App.on('cmd', name => {
    if (name !== 'search' || App.cur || !input || bar.classList.contains('hidden')) return false;
    input.focus();
    input.select();
    return true;
  });

  // ---------- Kart: durum işareti ve raf menüsü ----------

  function closeMenu() {
    if (!menu) return;
    menu.el.remove();
    menu.card.classList.remove('sh-open');
    menu = null;
  }

  async function setShelf(b, value) {
    closeMenu();
    if (value) b.shelf = value; else delete b.shelf;
    App.renderLibrary();
    await App.api('update', { id: b.id, fields: { shelf: value || null } });
  }

  function openMenu(card, b) {
    const same = menu && menu.card === card;
    closeMenu();
    if (same) return;
    const manual = MANUAL.includes(b.shelf) ? b.shelf : null;
    const auto = TABS.find(t => t[0] === statusOf({ ...b, shelf: null }))[1];
    const item = (value, label, note) => h('div', {
      class: 'sh-item' + (manual === value ? ' cur' : ''),
      onclick: ev => { ev.stopPropagation(); setShelf(b, value); },
    }, h('span', { class: 'sh-dot' }, manual === value ? '•' : ''), label, note ? h('small', {}, note) : null);
    const el = h('div', { class: 'sh-menu', onclick: ev => ev.stopPropagation() },
      item('reading', 'Okuyorum'), item('want', 'Okunacak'), item('done', 'Bitti'),
      item(null, 'Otomatik', auto));
    card.append(el);
    card.classList.add('sh-open');
    menu = { el, card };
  }

  App.on('bookcard', (card, b) => {
    const st = statusOf(b);
    card.dataset.shelf = st;
    if (st === 'done') {
      const stand = card.querySelector('.stand');
      if (stand) stand.append(h('span', { class: 'sh-badge', title: 'Bitti' }, '✓'));
    }
    const more = h('button', { class: 'sh-more', title: 'Rafı değiştir' }, '⋯');
    more.addEventListener('click', ev => { ev.stopPropagation(); openMenu(card, b); });
    card.append(more);
  });

  document.addEventListener('mousedown', e => {
    if (menu && !menu.el.contains(e.target) && !(e.target.closest && e.target.closest('.sh-more'))) closeMenu();
  });
  document.addEventListener('keydown', e => { if (menu && e.key === 'Escape') closeMenu(); });

  // ---------- Sürükle-bırak: kapağı tut, sırayı değiştir ya da üstteki raf sekmesine bırak ----------
  // Pointer olaylarıyla (HTML5 drag&drop değil: pencereye dosya bırakma ayrı kalır).
  const MOVE_MIN = 5;          // bundan az hareket tıklamadır
  const EDGE = 64;             // pencere kenarına bu kadar yaklaşınca raf kayar
  let drag = null;             // { card, b, x0, y0, gx, gy, on, reorder, tab, raf, x, y, line, start }
  let swallowClick = false;
  let cancelled = null;        // Esc ile iptal edilen sürüklemenin işaretçi kimliği: bırakınca gelen tıklama da yutulur

  const gridEl = () => $('#grid');
  const cards = () => Array.from(gridEl().querySelectorAll(':scope > .book'));

  function flip(els, mutate) {
    const first = new Map(els.map(e => [e, e.getBoundingClientRect()]));
    mutate();
    for (const e of els) {
      const a = first.get(e), z = e.getBoundingClientRect();
      const dx = a.left - z.left, dy = a.top - z.top;
      if (!dx && !dy) continue;
      e.style.transition = 'none';
      e.style.transform = `translate(${dx}px, ${dy}px)`;
      e.getBoundingClientRect();   // yeniden akış: başlangıç konumunu sabitle
      e.style.transition = 'transform .22s ease-out';
      e.style.transform = '';
    }
  }

  function placeDragged() {
    const d = drag, g = gridEl().getBoundingClientRect();
    const tx = d.x - g.left - d.gx - d.card.offsetLeft, ty = d.y - g.top - d.gy - d.card.offsetTop;
    d.card.style.transform = `translate(${tx}px, ${ty}px)`;
    const stand = d.card.querySelector('.stand');
    const showLine = d.reorder && !d.tab;
    d.line.style.display = showLine ? 'block' : 'none';
    if (showLine) Object.assign(d.line.style, {
      left: d.card.offsetLeft + d.card.offsetWidth / 2 - 1 + 'px',
      top: d.card.offsetTop + (stand ? stand.offsetTop + 8 : 0) + 'px',
      height: (stand ? stand.offsetHeight - 8 : d.card.offsetHeight) + 'px',
    });
  }

  function setTab(id) {
    if (drag.tab === id) return;
    drag.tab = id;
    for (const [t, el] of Object.entries(tabBtns)) el.classList.toggle('sh-drop', t === id);
  }

  // İşaretçinin altındaki yere göre sürüklenen kartı yeni yuvasına taşı.
  function reorderAt(x, y) {
    const d = drag, others = cards().filter(c => c !== d.card);
    if (!others.length) return;
    const g = gridEl().getBoundingClientRect(), px = x - g.left, py = y - g.top;
    let best = null, bd = Infinity;
    for (const c of others) {   // offsetLeft/Top dönüşümden etkilenmez: canlandırma sürerken de doğru
      const cx = c.offsetLeft + c.offsetWidth / 2, cy = c.offsetTop + c.offsetHeight / 2;
      const dist = Math.abs(cx - px) + 3 * Math.abs(cy - py);
      if (dist < bd) { bd = dist; best = c; }
    }
    const after = px > best.offsetLeft + best.offsetWidth / 2;
    const ref = after ? best.nextElementSibling : best;
    if (ref === d.card || (after ? best.nextElementSibling === d.card : best.previousElementSibling === d.card)) return;
    flip(others, () => gridEl().insertBefore(d.card, ref));
  }

  function frame() {
    if (!drag || !drag.on) return;
    const lib = $('#library'), r = lib.getBoundingClientRect();
    const v = drag.y < r.top + EDGE ? -(r.top + EDGE - drag.y) : drag.y > r.bottom - EDGE ? drag.y - (r.bottom - EDGE) : 0;
    if (v) { lib.scrollTop += Math.max(-24, Math.min(24, v / 3)); update(); }
    drag.raf = requestAnimationFrame(frame);
  }

  function update() {
    const d = drag;
    const el = document.elementFromPoint(d.x, d.y);
    const tabEl = el && el.closest && el.closest('.sh-tab');
    const tab = tabEl ? Object.keys(tabBtns).find(k => tabBtns[k] === tabEl) : null;
    setTab(tab && MANUAL.includes(tab) ? tab : null);
    if (d.reorder && !d.tab && el && el.closest && el.closest('#grid')) reorderAt(d.x, d.y);
    placeDragged();
  }

  function begin() {
    const d = drag;
    d.on = true;
    closeMenu();
    // Arama ya da raf süzgeci açıkken rafta yalnızca bir bölüm görünür: sıra değiştirmek yanıltıcı olur.
    d.reorder = curTab() === 'all' && !fold(query).trim();
    d.start = cards();
    const c = d.card, r = c.getBoundingClientRect();
    d.gx = d.x0 - r.left; d.gy = d.y0 - r.top;
    d.line = h('div', { class: 'sh-slot' });
    gridEl().append(d.line);
    gridEl().classList.add('sh-dragging');
    document.body.classList.add('sh-grabbing');
    c.classList.add('sh-lift');
    try { c.setPointerCapture(d.pid); } catch (e) { /* yok say */ }
    d.raf = requestAnimationFrame(frame);
  }

  function end(commit) {
    const d = drag;
    drag = null;
    if (!d || !d.on) return;
    cancelAnimationFrame(d.raf);
    if (!commit) cancelled = d.pid;
    swallowClick = true;
    setTimeout(() => { swallowClick = false; }, 0);
    try { d.card.releasePointerCapture(d.pid); } catch (e) { /* yok say */ }
    for (const el of Object.values(tabBtns)) el.classList.remove('sh-drop');
    d.line.remove();
    gridEl().classList.remove('sh-dragging');
    document.body.classList.remove('sh-grabbing');
    const tab = d.tab;
    if (commit && tab) {
      const label = TABS.find(t => t[0] === tab)[1];
      const was = statusOf(d.b);
      setShelf(d.b, tab);
      App.toast(was === tab && MANUAL.includes(d.b.shelf) ? `Zaten “${label}” rafında` : `“${App.clean(d.b.title || 'Kitap')}” → ${label}`);
      return;
    }
    if (commit && d.reorder && cards().some((c, i) => c !== d.start[i])) {
      const ids = cards().map(c => c.dataset.id).filter(Boolean);
      order = ids.concat(order.filter(id => !ids.includes(id) && (App.books || []).some(b => b.id === id)));
      App.kv.set(ORDER_KEY, order);
      // Kartı bıraktığı yuvaya kaydırarak indir, sonra rafı yeni kipte çiz.
      d.card.classList.remove('sh-lift');
      d.card.style.transition = 'transform .16s ease-out';
      d.card.style.transform = '';
      setTimeout(() => {
        if (curSort() !== 'manual') App.setS({ libSort: 'manual' }, { quiet: true });
        App.renderLibrary();
      }, 170);
      return;
    }
    // İptal ya da yer değişmedi: başlangıç sırasına kayarak dön.
    d.card.classList.remove('sh-lift');
    if (!d.card.isConnected) return;   // raf bu arada yeniden çizildi (kapak taraması, yeni kitap)
    const all = d.start.filter(c => c.isConnected);
    flip(all.filter(c => c !== d.card), () => { for (const c of all) gridEl().insertBefore(c, d.line.nextSibling || null); });
    d.card.style.transition = 'transform .18s ease-out';
    d.card.style.transform = '';
  }

  App.on('bookcard', (card, b) => {
    card.dataset.id = b.id;
    card.addEventListener('pointerdown', e => {
      if (e.button !== 0 || drag || App.cur || (e.target.closest && e.target.closest('.del, .sh-more, .sh-menu'))) return;
      drag = { card, b, x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pid: e.pointerId, on: false, tab: null };
    });
  });
  document.addEventListener('pointermove', e => {
    if (!drag || e.pointerId !== drag.pid) return;
    drag.x = e.clientX; drag.y = e.clientY;
    if (!drag.on) {
      if (Math.hypot(drag.x - drag.x0, drag.y - drag.y0) < MOVE_MIN) return;
      begin();
    }
    e.preventDefault();
    update();   // kenarda kaydırma rAF ile; yerleşim her harekette
  });
  document.addEventListener('pointerup', e => {
    if (cancelled !== null && e.pointerId === cancelled) {
      cancelled = null; swallowClick = true;
      setTimeout(() => { swallowClick = false; }, 0);
      return;
    }
    if (drag && e.pointerId === drag.pid) { if (drag.on) end(true); else drag = null; }
  });
  document.addEventListener('pointerdown', () => { cancelled = null; }, true);
  document.addEventListener('pointercancel', () => { if (drag) { if (drag.on) end(false); else drag = null; } });
  window.addEventListener('blur', () => { if (drag && drag.on) end(false); });
  // Sürüklemenin sonundaki tıklama kitabı açmasın.
  window.addEventListener('click', e => { if (swallowClick) { e.stopPropagation(); e.preventDefault(); } }, true);
  window.addEventListener('keydown', e => {
    if (drag && drag.on && e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); end(false); }
  }, true);
  App.on('open', () => { if (drag && drag.on) end(false); drag = null; });
})();
