/* Sözlük ve çeviri: sözcüğe sağ tıkla (ya da metni seçip "Sözlük"e bas) → sistem sözlüğü + aygıt içi çeviri.
   Swift tarafı: ext/Dict.swift (dictLookup, dictTranslate, dictCopy). */
(() => {
  const { h, $ } = App;
  const WORD = /[\p{L}\p{M}\p{N}­]/u;
  const APOS = /['’]/;
  const MAX_TEXT = 400;

  let pop = null;        // açık pencere öğesi
  let st = null;         // {text, anchor, defs, tr, wantTr}
  let seq = 0;           // geç gelen yanıtları ayıklamak için
  let swallow = false;   // pencereyi kapatan tıklama sayfa çevirmesin

  // ---------- "Sözlük" düğmesi ("Altını çiz"in yanında) ----------
  const hlBtn = $('#hl-btn');
  const btn = h('button', { id: 'dict-btn', class: 'hidden', title: 'Seçili metni sözlükte ara' }, 'Sözlük');
  document.body.append(btn);
  btn.addEventListener('mousedown', e => e.preventDefault());   // seçimi bozma
  btn.addEventListener('click', () => {
    const cur = App.cur;
    if (!cur || cur.pdf || !cur.selRange) return;
    const text = norm(cur.selRange.toString());
    if (text.length < 2) return;
    const fw = App.frame.contentWindow;
    show(text, anchorOf([...cur.selRange.getClientRects()], fw.innerWidth, fw.innerHeight));
  });
  function syncBtn() {
    const hidden = hlBtn.classList.contains('hidden') || !App.cur || !!App.cur.pdf;
    btn.classList.toggle('hidden', hidden);
    if (!hidden) btn.style.left = Math.round(hlBtn.getBoundingClientRect().right + 8) + 'px';
  }
  new MutationObserver(syncBtn).observe(hlBtn, { attributes: true, attributeFilter: ['class'] });
  window.addEventListener('resize', syncBtn);

  // ---------- Metni bulma ----------
  function norm(s) { return App.clean(String(s)).replace(/\s+/g, ' ').trim().slice(0, MAX_TEXT); }

  // Görünür dikdörtgenlerin sınır kutusu (iframe koordinatları)
  function anchorOf(rects, vw, vh) {
    const vis = rects.filter(r => r.width > 0 && r.right > 0 && r.left < vw && r.bottom > 0 && r.top < vh);
    const list = vis.length ? vis : rects;
    if (!list.length) return { left: vw / 2, right: vw / 2, top: vh / 2, bottom: vh / 2 };
    return {
      left: Math.min(...list.map(r => r.left)), right: Math.max(...list.map(r => r.right)),
      top: Math.min(...list.map(r => r.top)), bottom: Math.max(...list.map(r => r.bottom)),
    };
  }
  const inside = (r, x, y, t = 3) => x >= r.left - t && x <= r.right + t && y >= r.top - t && y <= r.bottom + t;

  // İmlecin altındaki seçim ya da sözcük → {text, anchor}
  function pickAt(doc, x, y) {
    const win = doc.defaultView;
    const sel = win.getSelection();
    if (sel && sel.rangeCount && !sel.isCollapsed) {
      const text = norm(sel);
      const hit = [...sel.getRangeAt(0).getClientRects()].filter(r => inside(r, x, y, 4));
      if (text.length > 1 && hit.length) return { text, anchor: /\s/.test(text) ? hit[0] : anchorOf(hit, win.innerWidth, win.innerHeight) };
    }
    const caret = doc.caretRangeFromPoint ? doc.caretRangeFromPoint(x, y) : null;
    const node = caret && caret.startContainer;
    if (!node || node.nodeType !== 3) return null;
    const s = node.data;
    const isW = i => i >= 0 && i < s.length && (WORD.test(s[i]) || (APOS.test(s[i]) && i > 0 && i < s.length - 1 && WORD.test(s[i - 1]) && WORD.test(s[i + 1])));
    let a = caret.startOffset, b = caret.startOffset;
    if (!isW(a) && isW(a - 1)) { a--; b--; }
    if (!isW(a)) return null;
    while (isW(a - 1)) a--;
    while (isW(b)) b++;
    const r = doc.createRange();
    r.setStart(node, a); r.setEnd(node, b);
    const rects = [...r.getClientRects()];
    if (!rects.some(q => inside(q, x, y))) return null;   // boşluğa tıklandı
    const text = norm(s.slice(a, b));
    if (!/\p{L}/u.test(text)) return null;
    return { text, anchor: anchorOf(rects.filter(q => inside(q, x, y)), win.innerWidth, win.innerHeight) };
  }

  // ---------- Pencere ----------
  function close() {
    seq++;
    if (!pop) return;
    pop.remove(); pop = null; st = null;
  }

  function show(text, anchor, frameEl) {
    close();
    if (window.TrBar) TrBar.hide();   // kelime kartıyla üst üste binmesin
    const cur = App.cur;
    if (!cur || !text) return;
    const lang = String(cur.lang || 'tr').toLowerCase();
    const multi = /\s/.test(text);
    st = { text, anchor, frame: frameEl || App.frame, defs: null, tr: null, wantTr: multi || !lang.startsWith('tr') };
    pop = h('div', { id: 'dict-pop', tabindex: '-1', role: 'dialog', 'aria-label': 'Sözlük' });
    pop.addEventListener('keydown', e => {      // pencere içindeki tuşlar çekirdeğe (sayfa çevirme) ulaşmasın
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(); }
    });
    pop.addEventListener('contextmenu', e => e.stopPropagation());
    document.body.append(pop);
    render();

    const id = ++seq;
    const fd = App.freeDict && App.freeDict.online && App.freeDict.online() ? App.freeDict : null;
    const from = lang.split(/[-_]/)[0], to = (window.Aitr && Aitr.targetCode && Aitr.targetCode()) || 'tr';
    App.api('dictLookup', { text, lang }).then(r => (r && r.defs) || [], () => []).then(defs => {
      if (id !== seq || !st) return;
      st.defs = defs;
      if (!defs.length && fd && text.split(/\s+/).length <= 3) {   // Mac sözlüğünde yok: Vikisözlük
        st.wiki = { wait: true };
        fd.lookup(text, from).then(r => { if (id === seq && st) { st.wiki = r || { error: 'Hata' }; render(); } });
      }
      render();
    });
    if (st.wantTr) {
      const timeout = new Promise(res => setTimeout(() => res({ state: 'error' }), 12000));
      Promise.race([App.api('dictTranslate', { text, lang }).catch(() => ({ state: 'error' })), timeout]).then(r => {
        if (id !== seq || !st) return;
        st.tr = r || { state: 'error' };
        if (st.tr.state !== 'ok' && st.tr.state !== 'same' && fd && from !== to) {   // cihaz içi çeviri yok: MyMemory
          st.mm = { wait: true };
          fd.translate(text, from, to).then(m => { if (id === seq && st) { st.mm = m || { error: 'Hata' }; render(); } });
        }
        render();
      });
    }
  }

  function langName(code) {
    try { return new Intl.DisplayNames(['tr'], { type: 'language' }).of(code) || code; } catch (e) { return code; }
  }

  function trHint(tr) {
    const src = tr.source ? langName(tr.source) : '';
    if (tr.state === 'notInstalled') {
      return `Aygıt içi çeviri için ${src ? src + ' – Türkçe' : 'bu'} dil paketi yüklü değil. ` +
        'Sistem Ayarları → Genel → Dil ve Bölge → Çeviri Dilleri bölümünden indirebilirsin.';
    }
    if (tr.state === 'unsupported') return `${src || 'Bu dil'} → Türkçe için aygıt içi çeviri desteklenmiyor.`;
    if (tr.state === 'unavailable') return 'Aygıt içi çeviri bu macOS sürümünde kullanılamıyor (macOS 26 ya da sonrası gerekir).';
    return 'Çeviri yapılamadı.';
  }

  function copyText() {
    const parts = [st.text];
    for (const d of st.defs || []) parts.push(d.text);
    if (st.tr && st.tr.state === 'ok') parts.push('Çeviri: ' + st.tr.text);
    else if (st.mm && st.mm.text) parts.push('Çeviri (MyMemory): ' + st.mm.text);
    if (!(st.defs || []).length && st.wiki && st.wiki.defs) for (const d of st.wiki.defs.slice(0, 4)) parts.push((d.pos ? d.pos + ': ' : '') + d.text);
    return parts.join('\n\n');
  }

  function render() {
    if (!pop || !st) return;
    const body = h('div', { class: 'dict-body' });
    const wiki = st.wiki, wikiOk = wiki && wiki.defs && wiki.defs.length && !wiki.error;
    if (st.defs == null) body.append(h('p', { class: 'dict-note' }, 'Aranıyor…'));
    else if (!st.defs.length && !wiki) body.append(h('p', { class: 'dict-note' }, 'Sözlükte bulunamadı'));
    else if (!st.defs.length) {
      if (wiki.wait) body.append(h('p', { class: 'dict-note' }, 'Vikisözlükte aranıyor…'));
      else if (wikiOk) body.append(h('section', {},
        h('div', { class: 'dict-label dict-src' }, 'Vikisözlük' + (wiki.word && wiki.word.toLocaleLowerCase('tr') !== st.text.toLocaleLowerCase('tr') ? ` · “${wiki.word}” maddesi` : '')),
        ...wiki.defs.slice(0, 4).map(d => h('p', { class: 'dict-def' }, d.pos ? h('i', {}, d.pos + ': ') : null, d.text)),
        ...(wiki.url ? [h('p', {}, h('button', { class: 'dict-link', onclick: () => App.api('external', { url: wiki.url }) }, 'Vikisözlükte aç'))] : [])));
      else body.append(h('p', { class: 'dict-note' }, wiki.off || wiki.notFound ? 'Sözlükte bulunamadı' : 'Sözlükte bulunamadı (Vikisözlük: ' + String(wiki.error || '').slice(0, 80) + ')'));
    }
    else for (const d of st.defs) {
      const same = d.term.toLocaleLowerCase('tr') === st.text.toLocaleLowerCase('tr');
      const label = [d.dict, same ? null : `“${d.term}” maddesi`].filter(Boolean).join(' · ');
      body.append(h('section', {}, label ? h('div', { class: 'dict-label dict-src' }, label) : null, h('p', { class: 'dict-def' }, d.text)));
    }
    const mm = st.mm, mmOk = mm && mm.text && !mm.error;
    if (st.wantTr && !(st.tr && st.tr.state === 'same')) {
      const ok = st.tr && st.tr.state === 'ok';
      if (mm && !ok) body.append(h('section', {},
        h('div', { class: 'dict-label' }, 'Çeviri (MyMemory)'),
        h('p', { class: mmOk ? 'dict-tr' : 'dict-note' }, mm.wait ? 'Çevriliyor…' : mmOk ? mm.text : mm.off ? trHint(st.tr) : 'Çeviri yapılamadı. ' + String(mm.error || '').slice(0, 100))));
      else body.append(h('section', {},
        h('div', { class: 'dict-label' }, 'Türkçe çeviri'),
        h('p', { class: ok ? 'dict-tr' : 'dict-note' }, !st.tr ? 'Çevriliyor…' : ok ? st.tr.text : trHint(st.tr))));
    }
    const anyResult = (st.defs && st.defs.length) || wikiOk || (st.tr && st.tr.state === 'ok') || mmOk;
    const pending = st.defs == null || (wiki && wiki.wait) || (mm && mm.wait) || (st.wantTr && !st.tr);
    if (!anyResult && !pending) body.append(h('p', {}, h('button', { class: 'dict-link', onclick: () => App.api('openDictSettings') }, 'Sözlük uygulamasında başka dil aç')));
    const copy = h('button', { class: 'dict-copy' }, 'Kopyala');
    copy.addEventListener('click', () => {
      App.api('dictCopy', { text: copyText() }).then(() => { copy.textContent = 'Kopyalandı'; }, () => {});
    });
    const foot = h('div', { class: 'dict-foot' }, copy);
    App.emit('dictfoot', foot, st);   // başka eklentiler (kelime defteri) düğme ekleyebilir
    const old = pop.querySelector('.dict-body');
    const top = old ? old.scrollTop : 0;
    pop.replaceChildren(
      h('div', { class: 'dict-head' },
        h('div', { class: 'dict-word' }, st.text),
        h('button', { class: 'dict-x', title: 'Kapat (Esc)', onclick: close }, '×')),
      body,
      foot);
    body.scrollTop = top;
    place();
  }

  // iframe dikdörtgenini kabuk koordinatlarına çevir; sözcüğün altına (sığmazsa üstüne) yerleştir
  function place() {
    if (!pop || !st) return;
    const fr = (st.frame && st.frame.isConnected ? st.frame : App.frame).getBoundingClientRect();
    const a = st.anchor, M = 12, GAP = 8;
    const W = window.innerWidth, H = window.innerHeight;
    const w = pop.offsetWidth, ph = pop.offsetHeight;
    const cx = fr.left + (a.left + a.right) / 2;
    const left = Math.max(M, Math.min(cx - w / 2, W - w - M));
    const below = fr.top + a.bottom + GAP, above = fr.top + a.top - GAP - ph;
    let top;
    if (below + ph <= H - M) top = below;
    else if (above >= M) top = above;
    else top = Math.max(M, H - M - ph);
    pop.style.left = Math.round(left) + 'px';
    pop.style.top = Math.round(top) + 'px';
  }

  // ---------- Olaylar ----------
  App.on('doc', doc => {
    close();
    doc.addEventListener('contextmenu', e => {
      const cur = App.cur;
      if (!cur) return;
      const pick = pickAt(doc, e.clientX, e.clientY);
      if (!pick) { close(); return; }
      e.preventDefault(); e.stopPropagation();
      show(pick.text, pick.anchor, App.frameOf(doc));
    });
    doc.addEventListener('mousedown', e => {
      if (pop && e.button === 0 && !e.ctrlKey) { close(); swallow = true; }
    });
    doc.addEventListener('mouseup', () => { if (swallow) setTimeout(() => { swallow = false; }, 0); });
  });
  App.on('frameclick', e => {
    if (!swallow) return false;
    swallow = false;
    e.preventDefault();      // bağlantıya denk geldiyse iframe gezinmesin
    return true;
  });
  document.addEventListener('mousedown', e => {
    if (pop && !pop.contains(e.target) && e.target !== btn) close();
  }, true);
  App.on('key', e => {
    if (pop && e.key === 'Escape') { close(); return true; }
    return false;
  });
  App.on('page', close);
  App.on('close', () => { close(); syncBtn(); });
  App.on('open', syncBtn);
  window.addEventListener('resize', close);

  App.dict = { show, close, pickAt };   // test ve diğer eklentiler için
})();
