// Odak modu: sayfadaki metin blokları soluklaşır, yalnızca odaktaki blok tam mürekkep kalır.
// ↓ / ↑ odağı sonraki / önceki bloğa taşır; sayfanın son bloğundan sonra sayfa çevrilir.
// Ayarlar: App.S.focus (açık/kapalı), App.S.focusDim ('hafif' | 'orta' | 'guclu').
(() => {
  'use strict';
  const App = window.App;
  if (!App) return;

  const XHTML = 'http://www.w3.org/1999/xhtml';
  const FB = 'data-ink-fb';        // odaklanabilir blok
  const FOCUS = 'data-ink-focus';  // odaktaki blok
  const DIMS = { hafif: 0.6, orta: 0.42, guclu: 0.26 };
  const DIM_NAMES = [['hafif', 'Hafif'], ['orta', 'Orta'], ['guclu', 'Güçlü']];
  const ICON = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round">'
    + '<path d="M5 4.5h10M5 15.5h10" opacity=".45"/><path d="M3 8h14v4H3z"/></svg>';

  let blocksDoc = null;   // blokları toplanmış belge
  let blocks = [];        // belge sırasıyla bloklar
  let focusEl = null;
  let last = null;        // {idx, page}: odağın en son kurulduğu yer
  let want = null;        // {dir: 'first'|'last', t}: ok tuşuyla istenen sayfa değişimi
  let sticky = null;      // {idx, t}: "son blok" isteği, yazı tipi yüklenince yinelenen yerleşimde korunur

  let sessionOn = false;   // kaydedilmiş ayar tek başına yetmez: uygulama her açılışta odak modu kapalı başlar
  const isOn = () => !!App.S.focus && sessionOn;
  const active = () => !!(isOn() && App.cur && !App.cur.pdf);
  const dimKey = () => (DIMS[App.S.focusDim] ? App.S.focusDim : 'orta');

  // ---------- Blokları bul ----------

  function collectBlocks(doc) {
    const body = doc.body, win = doc.defaultView;
    if (!body || !win) return [];
    const dispCache = new Map();
    const display = el => {
      let d = dispCache.get(el);
      if (d === undefined) { d = win.getComputedStyle(el).display || ''; dispCache.set(el, d); }
      return d;
    };
    const inline = el => { const d = display(el); return d.startsWith('inline') || d === 'contents' || d.startsWith('ruby'); };
    const tag = el => (el.localName || '').toLowerCase();

    // 1) Her metin düğümünün en yakın satır içi olmayan atası bir bloktur (tablolar tek blok sayılır).
    const byParent = new Map();
    const set = new Set();
    const nodes = (App.cur && App.cur.nodes && App.cur.nodes.length && App.cur.nodes[0].ownerDocument === doc) ? App.cur.nodes : (() => {
      const out = [], w = doc.createTreeWalker(body, NodeFilter.SHOW_TEXT);
      while (w.nextNode()) out.push(w.currentNode);
      return out;
    })();
    for (const n of nodes) {
      if (!n.nodeValue || !App.clean(n.nodeValue).trim()) continue;
      const p = n.parentNode;
      if (!p || p.nodeType !== 1 || !body.contains(p)) continue;
      let b = byParent.get(p);
      if (b === undefined) {
        b = p;
        let hidden = false;
        for (let a = p; a && a !== body; a = a.parentNode) {
          const t = tag(a);
          if (t === 'script' || t === 'style' || t === 'noscript' || t === 'template' || display(a) === 'none') { hidden = true; break; }
        }
        if (hidden) b = null;
        else {
          while (b !== body && inline(b)) b = b.parentNode;
          for (let a = b; a && a !== body; a = a.parentNode) if (tag(a) === 'table') b = a;
        }
        byParent.set(p, b);
      }
      if (b) set.add(b);
    }

    // Her atanın içinde kaç blok var?
    const countIn = () => {
      const cnt = new Map();
      for (const b of set) for (let a = b.parentNode; a && a !== body.parentNode; a = a.parentNode) cnt.set(a, (cnt.get(a) || 0) + 1);
      return cnt;
    };

    // 2) Tek bloklu liste maddesi / alıntı: madde imi de solsun diye kabın kendisi blok olur.
    let cnt = countIn();
    for (const b of Array.from(set)) {
      let top = b;
      for (let a = b.parentNode; a && a !== body && !set.has(a) && cnt.get(a) === 1; a = a.parentNode) {
        const t = tag(a);
        if (display(a) === 'list-item' || t === 'blockquote' || t === 'figure' || t === 'dd') top = a;
      }
      if (top !== b) { set.delete(b); set.add(top); }
    }

    // 3) Hem kendi metni hem alt blokları olan kaplar (ve gövde): opaklık alt bloklara da bulaşacağı için
    //    kabın kendi satır içi parçalarını bir <span> ile sarıp onu blok yap. Metin düğümleri aynı kalır.
    cnt = countIn();
    const mixed = Array.from(set).filter(b => b === body || cnt.get(b));
    for (const A of mixed) {
      set.delete(A);
      let run = [], hasText = false;
      const flush = () => {
        if (hasText) {
          while (run.length && run[run.length - 1].nodeType === 3 && !App.clean(run[run.length - 1].nodeValue).trim()) run.pop();
          const span = doc.createElementNS(XHTML, 'span');
          A.insertBefore(span, run[0]);
          for (const n of run) span.appendChild(n);
          set.add(span);
        }
        run = []; hasText = false;
      };
      for (const c of Array.from(A.childNodes)) {
        if (c.nodeType === 3) {
          const t = !!App.clean(c.nodeValue).trim();
          if (t || run.length) run.push(c);
          if (t) hasText = true;
        } else if (c.nodeType === 1 && !set.has(c) && !cnt.get(c) && inline(c)) {
          run.push(c);
          if (App.clean(c.textContent || '').trim()) hasText = true;
        } else if (c.nodeType === 1) flush();
      }
      flush();
    }

    // 4) Blok dışında kalan resimler de birer bloktur.
    for (const b of set) b.setAttribute(FB, '');
    let media = [];
    try { media = Array.from(doc.querySelectorAll('img, svg')); } catch (e) { /* yok say */ }
    for (const m of media) {
      if (m.closest && m.closest('[' + FB + ']')) continue;
      if (display(m) === 'none') continue;
      m.setAttribute(FB, '');
      set.add(m);
    }

    return Array.from(set).sort((a, b) => (a.compareDocumentPosition(b) & 4) ? -1 : 1);   // 4 = b, a'dan sonra
  }

  function ensureBlocks() {
    const doc = App.frame.contentDocument;
    if (!doc || !doc.body) { blocks = []; blocksDoc = null; return blocks; }
    if (blocksDoc !== doc) {
      blocksDoc = doc;
      focusEl = null;
      try { blocks = collectBlocks(doc); } catch (e) { blocks = []; App.log('focus: ' + e.message); }
    }
    return blocks;
  }

  // ---------- Görünürlük ----------

  // Blok geçerli sayfada mı? (Bir blok iki sayfaya bölünebilir: satır kutularına bakılır.)
  function onPage(el, vw) {
    const hit = rects => {
      if (App.cur.scroll) {   // kaydırma modu: görünürlük dikey eksende, üstteki ilk satırı görünen blok sayılır
        const vh = App.cur.vh || App.frame.clientHeight;
        for (const r of rects) if (r.height > 0.5 && r.bottom > 8 && r.top < vh - 8) return true;
        return false;
      }
      for (const r of rects) if ((r.width > 0.5 || r.height > 0.5) && r.left >= -1 && r.left < vw - 1) return true;
      return false;
    };
    const doc = el.ownerDocument;
    const name = (el.localName || '').toLowerCase();
    if (name !== 'img' && name !== 'svg') {
      const range = doc.createRange();
      range.selectNodeContents(el);
      const rs = range.getClientRects();
      if (rs.length) return hit(rs);
    }
    return hit(el.getClientRects());
  }

  function visibleBlocks() {
    const vw = App.cur.vw || App.frame.clientWidth;
    const out = [];
    for (const el of ensureBlocks()) {
      const b = el.getBoundingClientRect();
      if (!App.cur.scroll && b.left >= vw && b.right >= vw) continue;          // tümüyle sonraki sayfalarda
      if (b.right < -1) continue;                           // tümüyle önceki sayfalarda (kutu, parçaların birleşimidir)
      if (onPage(el, vw)) out.push(el);
    }
    return out;
  }

  function setFocus(el) {
    if (focusEl && focusEl !== el) { try { focusEl.removeAttribute(FOCUS); } catch (e) { /* eski belge */ } }
    focusEl = el || null;
    if (focusEl) focusEl.setAttribute(FOCUS, '');
    last = App.cur ? { idx: App.cur.idx, page: App.cur.page } : null;
  }

  // Sayfa değişti / yeniden yerleşti: odağı yerleştir.
  function refocus() {
    if (!active()) return;
    const now = Date.now();
    let dir = want && now - want.t < 6000 ? want.dir : null;
    want = null;
    if (dir === 'last') sticky = { idx: App.cur.idx, t: now };
    else if (dir) sticky = null;
    else if (sticky && sticky.idx === App.cur.idx && now - sticky.t < 3000) dir = 'last';
    const vis = visibleBlocks();
    if (!dir && focusEl && last && last.idx === App.cur.idx && last.page === App.cur.page && vis.includes(focusEl)) { setFocus(focusEl); return; }
    const prose = el => !/^(h[1-6]|img|svg|figure|table)$/i.test(el.localName || '') && App.clean(el.textContent || '').trim().length >= 40;
    const pick = dir === 'last' ? vis[vis.length - 1] : (vis.find(prose) || vis[0]);
    setFocus(vis.length ? pick : null);
  }

  function step(d) {
    const c = App.cur;
    if (want && Date.now() - want.t < 1500) return;   // sayfa çevrilirken yinelenen tuşu yut
    const vis = visibleBlocks();
    const i = focusEl ? vis.indexOf(focusEl) : -1;
    if (i < 0 && vis.length) { setFocus(d > 0 ? vis[0] : vis[vis.length - 1]); return; }
    const j = i + d;
    if (j >= 0 && j < vis.length) { setFocus(vis[j]); return; }
    if (d > 0) {
      if (c.page < c.pages - 1 || c.idx < c.spine.length - 1) { want = { dir: 'first', t: Date.now() }; App.next(); }
    } else if (c.page > 0 || c.idx > 0) { want = { dir: 'last', t: Date.now() }; App.prev(); }
  }

  // ---------- Aç / kapat ----------

  let button = null;
  function updateButton() {
    if (!button) return;
    const pdf = !!(App.cur && App.cur.pdf);
    button.classList.toggle('on', isOn() && !pdf);
    button.classList.toggle('na', pdf);
    button.title = pdf ? 'Odak modu PDF kitaplarda kullanılamaz' : App.keyText('Odak modu: yalnızca okunan paragraf koyu kalır (⌘J)');
  }

  function toggle() {
    if (App.cur && App.cur.pdf) { App.toast('Odak modu PDF kitaplarda kullanılamaz'); return; }
    const onNow = !isOn();
    sessionOn = onNow;
    if (!onNow) { want = null; sticky = null; }
    App.setS({ focus: onNow });
    App.toast(onNow ? 'Odak modu açık — ↓ / ↑ ile paragraf değiştir' : 'Odak modu kapalı');
  }

  button = App.addToolButton({ id: 'btn-focus', icon: ICON, title: 'Odak modu (⌘J)', onclick: toggle });
  updateButton();

  // ---------- Kancalar ----------

  App.on('layoutcss', () => {
    if (!active()) return null;
    const o = DIMS[dimKey()];
    return `[${FB}]{opacity:${o}!important}\n[${FB}][${FOCUS}]{opacity:1!important}`;
  });

  App.on('doc', doc => {
    blocksDoc = null; blocks = []; focusEl = null; last = null;
    if (active()) ensureBlocks();
    doc.addEventListener('wheel', () => { sticky = null; }, { passive: true });
  });

  App.on('page', () => { updateButton(); refocus(); });
  App.on('open', updateButton);
  App.on('close', () => { blocksDoc = null; blocks = []; focusEl = null; last = null; want = null; sticky = null; });
  App.on('settings', updateButton);

  App.on('key', e => {
    sticky = null;
    if (!active()) return false;
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return false;
    if (e.metaKey || e.ctrlKey || e.altKey) return false;
    const t = e.target, tn = t && t.localName ? String(t.localName).toLowerCase() : '';
    if (tn === 'input' || tn === 'textarea' || tn === 'select' || (t && t.isContentEditable)) return false;
    step(e.key === 'ArrowDown' ? 1 : -1);
    return true;
  });

  App.on('frameclick', e => {
    sticky = null;
    if (!active() || App.panelOpen()) return false;
    const vw = App.cur.vw || App.frame.clientWidth;
    const r = e.clientX / vw;
    if (r < 0.3 || r > 0.7) return false;                       // kenarlar sayfa çevirmeye devam eder
    const t = e.target;
    if (!t || !t.closest || t.closest('a')) return false;
    try { if (String(App.frame.contentWindow.getSelection()).trim()) return false; } catch (err) { /* yok say */ }
    const el = t.closest('[' + FB + ']');
    if (!el || el === focusEl || !ensureBlocks().includes(el)) return false;   // odaktaki bloğa tıklamak menüyü açar
    setFocus(el);
    return true;
  });
  document.addEventListener('mousedown', () => { sticky = null; }, true);

  App.on('cmd', name => {
    if (name !== 'focus') return false;
    toggle();
    return true;
  });

  App.on('prefs', (el, { row, btn }) => {
    const pdf = !!(App.cur && App.cur.pdf);
    const k = dimKey();
    const r = row(App.keyText('Odak modu (⌘J)') + ' — ↓ / ↑ paragraf değiştirir' + (pdf ? '; PDF’te kullanılamaz' : ''),
      btn('Açık', isOn(), () => { if (!isOn()) toggle(); }),
      btn('Kapalı', !isOn(), () => { if (isOn()) toggle(); }));
    const r2 = row('Odak karartması', ...DIM_NAMES.map(([key, text]) => btn(text, k === key, () => App.setS({ focusDim: key }))));
    const hint = el.querySelector('.hint');
    for (const x of [r, r2]) { if (hint && hint.parentNode === el) el.insertBefore(x, hint); else el.appendChild(x); }
  });
})();
