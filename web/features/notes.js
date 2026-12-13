// Notlar: altı çizilenlere not ekleme, "Notlar" paneli, Markdown dışa aktarma.
// Not, altı çizgi kaydının `note` alanında durur (App.cur.entry.hl[i].note).
(() => {
  const { h } = App;
  const CUE = 'ink-note';          // çekirdeğin 'ink' anahtarına dokunmadan ikinci bir CSS vurgusu
  const ICON = '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"><path d="M4 16l.9-3.9L13.6 3.4l3 3-8.7 8.7zM11.9 5.1l3 3"/></svg>';

  let pop = null;                  // açık not penceresi: {el, x, ta}

  const hls = () => (App.cur && !App.cur.pdf && App.cur.entry.hl) || [];
  const marks = () => (App.cur && App.cur.entry.marks) || [];
  const ordered = () => hls().slice().sort((a, b) => a.idx - b.idx || a.sn - b.sn || a.so - b.so);
  const chapterOf = x => x.label || `Bölüm ${x.idx + 1}`;
  const quoteOf = x => (x.text || '') + ((x.text || '').length >= 160 ? '…' : '');

  function persist() {
    const c = App.cur;
    if (c) App.api('update', { id: c.entry.id, fields: { hl: c.entry.hl || [] } });
  }

  // Notu olan altı çizgilere sayfada ek işaret.
  function applyCue() {
    const c = App.cur, win = App.frame.contentWindow;
    if (!win || !win.CSS || !win.CSS.highlights || !win.Highlight) return;
    if (!c || c.pdf) { win.CSS.highlights.delete(CUE); return; }
    const ranges = hls().filter(x => x.idx === c.idx && x.note).map(x => App.hlRange(x)).filter(Boolean);
    if (ranges.length) win.CSS.highlights.set(CUE, new win.Highlight(...ranges));
    else win.CSS.highlights.delete(CUE);
  }

  function panelIsOpen() { const p = App.$('#notes'); return !!p && p.classList.contains('open'); }
  function refreshPanel() { if (panelIsOpen()) render(App.$('#notes')); }

  function setNote(x, text) {
    const v = String(text || '').trim();
    if ((x.note || '') === v) return false;
    if (v) x.note = v; else delete x.note;
    persist();
    applyCue();
    return true;
  }

  function removeHighlight(x) {
    const list = App.cur && App.cur.entry.hl, i = list ? list.indexOf(x) : -1;
    if (i < 0) return;
    list.splice(i, 1);
    persist();
    App.applyHighlights();
    applyCue();
  }

  // Yazı alanlarındaki tuşlar çekirdeğe (sayfa çevirme) ulaşmasın.
  function guard(ta) {
    for (const ev of ['keydown', 'keyup', 'keypress']) ta.addEventListener(ev, e => e.stopPropagation());
    return ta;
  }
  const fit = ta => { ta.style.height = 'auto'; ta.style.height = Math.max(34, ta.scrollHeight + 3) + 'px'; };

  // ---------- Sayfadaki not penceresi ----------

  function closePop(save = true) {
    if (!pop) return;
    const p = pop;
    pop = null;
    p.el.remove();
    if (save && hls().includes(p.x) && setNote(p.x, p.ta.value)) refreshPanel();
  }

  function openEditor(x, rect) {
    closePop();
    const ta = guard(h('textarea', { class: 'note-ta', placeholder: 'Not ekle…', rows: 4 }));
    ta.value = x.note || '';
    ta.addEventListener('keydown', e => {
      if (e.key === 'Escape') { e.preventDefault(); closePop(false); }
      else if (e.key === 'Enter' && (App.isMac ? e.metaKey : e.ctrlKey)) { e.preventDefault(); closePop(true); }
    });
    const el = h('div', { id: 'note-pop' },
      h('div', { class: 'note-quote' }, quoteOf(x)),
      ta,
      h('div', { class: 'note-btns' },
        h('button', { onclick: () => closePop(true) }, 'Kaydet'),
        h('button', { onclick: () => { closePop(false); removeHighlight(x); refreshPanel(); } }, 'Altı çizgiyi kaldır')));
    document.body.append(el);
    pop = { el, x, ta };
    // Konum: işaretin altına; sığmazsa üstüne.
    const f = App.frame.getBoundingClientRect(), W = innerWidth, H = innerHeight;
    const r = rect || { left: W / 2 - f.left, right: W / 2 - f.left, top: H / 3 - f.top, bottom: H / 3 - f.top };
    const w = el.offsetWidth, ht = el.offsetHeight;
    const left = App.clamp(f.left + (r.left + r.right) / 2 - w / 2, 10, Math.max(10, W - w - 10));
    let top = f.top + r.bottom + 10;
    if (top + ht > H - 10) top = f.top + r.top - ht - 10;
    el.style.left = Math.round(left) + 'px';
    el.style.top = Math.round(App.clamp(top, 10, Math.max(10, H - ht - 10))) + 'px';
    ta.focus();
  }

  // Tıklanan noktadaki altı çizgi (bu bölümde); yoksa null.
  function hitTest(e) {
    const c = App.cur, doc = App.frame.contentDocument;
    if (!c || c.pdf || !doc || !doc.caretRangeFromPoint) return null;
    const list = hls().filter(x => x.idx === c.idx);
    if (!list.length) return null;
    const cr = doc.caretRangeFromPoint(e.clientX, e.clientY);
    if (!cr) return null;
    for (const x of list) {
      const r = App.hlRange(x);
      if (!r) continue;
      let inside = false;
      try { inside = r.isPointInRange(cr.startContainer, cr.startOffset); } catch (err) { inside = false; }
      if (!inside) continue;
      // İmleç en yakın harfe yapışır; tıklama gerçekten çizili satır kutularından birinde mi?
      const rect = [...r.getClientRects()].find(q =>
        e.clientX >= q.left - 2 && e.clientX <= q.right + 2 && e.clientY >= q.top - 2 && e.clientY <= q.bottom + 2);
      if (rect) return { x, rect };
    }
    return null;
  }

  App.on('frameclick', e => {
    if (pop) closePop();
    const win = App.frame.contentWindow;
    if (win && String(win.getSelection()).trim()) return;   // metin seçiliyor: karışma
    const hit = hitTest(e);
    if (!hit) return;
    e.preventDefault();
    if (App.panelOpen()) App.closePanels();
    openEditor(hit.x, hit.rect);
    return true;
  });

  document.addEventListener('mousedown', e => { if (pop && !pop.el.contains(e.target)) closePop(); }, true);
  App.on('key', e => {
    if (pop && e.key === 'Escape') { closePop(false); return true; }
  });
  App.on('page', () => { closePop(); applyCue(); });
  App.on('doc', () => { closePop(false); applyCue(); });
  App.on('open', () => applyCue());
  App.on('close', () => closePop());
  App.on('layoutcss', () =>
    `::highlight(${CUE}){background-color:${App.S.dark ? 'rgba(255,255,255,.34)' : 'rgba(0,0,0,.26)'};text-decoration:underline double;text-decoration-thickness:1.5px;text-underline-offset:2px}`);

  // ---------- Markdown ----------

  function markdown() {
    const c = App.cur;
    if (!c) return '';
    const e = c.entry, out = [`# ${e.title || 'Adsız kitap'}`, ''];
    if (e.author) out.push(`**Yazar:** ${e.author}  `);
    out.push(`**Dışa aktarma:** ${new Date().toLocaleDateString('tr-TR', { day: 'numeric', month: 'long', year: 'numeric' })}`, '');
    let last = null;
    for (const x of ordered()) {
      const ch = chapterOf(x);
      if (ch !== last) { out.push(`## ${ch}`, ''); last = ch; }
      out.push('> ' + quoteOf(x).replace(/\n/g, '\n> '), '');
      if (x.note) out.push(x.note, '');
    }
    const ms = marks();
    if (ms.length) {
      out.push('## Ayraçlar', '');
      for (const m of ms) {
        const pct = `%${Math.round((m.pct || 0) * 100)}`;
        out.push(`- **${m.label || (m.page != null ? `Sayfa ${m.page + 1}` : 'Ayraç')}** (${pct})${m.text ? ` — ${m.text}…` : ''}`);
      }
      out.push('');
    }
    return out.join('\n');
  }

  const hasAny = () => hls().length || marks().length;

  async function exportNotes(path) {
    if (!App.cur) return null;
    if (!hasAny()) { App.toast('Dışa aktarılacak not ya da ayraç yok.'); return null; }
    const body = { name: `${App.cur.entry.title || 'Kitap'} – notlar.md`, text: markdown() };
    if (path) body.path = path;
    const res = await App.api('notesExport', body);
    if (res && res.ok) App.toast('Notlar kaydedildi: ' + String(res.path).split(/[\\/]/).pop());
    else if (res && res.error) App.toast('Kaydedilemedi: ' + res.error);
    return res;
  }

  async function copyNotes() {
    if (!App.cur) return;
    if (!hasAny()) { App.toast('Kopyalanacak not ya da ayraç yok.'); return; }
    const res = await App.api('notesCopy', { text: markdown() });
    App.toast(res && res.ok ? 'Notlar panoya kopyalandı.' : 'Panoya kopyalanamadı.');
    return res;
  }

  // ---------- Panel ----------

  function jumpMark(m) {
    const c = App.cur;
    App.closePanels();
    App.reader.classList.remove('bar');
    if (c.pdf) return App.showPDF(m.page);
    if (m.idx === c.idx) App.gotoPage(Math.round(m.frac * c.pages)); else App.showChapter(m.idx, { frac: m.frac });
  }

  function render(el) {
    const c = App.cur;
    el.replaceChildren();
    if (!c) return;
    el.append(h('h2', {}, 'Notlar'),
      h('div', { class: 'notes-actions' },
        h('button', { onclick: () => exportNotes() }, 'Dışa aktar…'),
        h('button', { onclick: () => copyNotes() }, 'Kopyala')));

    const list = ordered(), ms = marks();
    if (!list.length) {
      el.append(h('p', { class: 'notes-empty' }, c.pdf
        ? ['PDF kitaplarda metnin altı çizilemez; ', h('b', {}, 'ayraçların'), ' burada listelenir ve dışa aktarılabilir.']
        : ['Henüz altı çizili yer yok. Sayfada bir metni seç, sonra ', h('b', {}, '“Altını çiz”'), ' düğmesine bas ya da ', h('b', {}, App.keyText('⌘U')),
          ' kullan. Çizdiğin yere tıklayarak ya da buradan not ekleyebilirsin.']));
    }
    let last = null;
    for (const x of list) {
      const ch = chapterOf(x);
      if (ch !== last) { el.append(h('h3', { class: 'notes-ch' }, ch)); last = ch; }
      const ta = guard(h('textarea', { class: 'note-ta', placeholder: 'Not ekle…', rows: 1 }));
      ta.value = x.note || '';
      let t = 0;
      const save = () => { clearTimeout(t); if (hls().includes(x)) setNote(x, ta.value); };
      ta.addEventListener('input', () => { fit(ta); clearTimeout(t); t = setTimeout(save, 800); });
      ta.addEventListener('blur', save);
      ta.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); ta.blur(); } });
      el.append(h('div', { class: 'note-item' },
        h('button', { class: 'mark-del', title: 'Altı çizgiyi kaldır', onclick: () => { clearTimeout(t); removeHighlight(x); render(el); } }, '×'),
        h('div', { class: 'note-quote', title: 'Bu yere git', onclick: () => {
          save();
          App.gotoHighlight(x);
          App.closePanels();
          App.reader.classList.remove('bar');
        } }, quoteOf(x)),
        ta));
      fit(ta);
    }
    if (ms.length) {
      el.append(h('h2', { class: 'notes-sec' }, 'Ayraçlar'));
      for (const m of ms) {
        el.append(h('div', { class: 'hit', onclick: () => jumpMark(m) },
          h('small', {}, `${m.label || ''} · %${Math.round((m.pct || 0) * 100)}`), m.text ? m.text + '…' : ''));
      }
    }
  }

  App.registerPanel({ id: 'notes', side: 'left', icon: ICON, title: 'Notlar: altı çizilenler, notlar, dışa aktarma', render });

  // Test ve diğer eklentiler için.
  window.Notes = { markdown, setNote, removeHighlight, openEditor, closeEditor: closePop, exportNotes, copyNotes, applyCue, hitTest };
})();
