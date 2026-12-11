'use strict';
// Kelime defteri: sözlük kutusundan kelime kaydetme ve kitap rafında "Kelimelerim" listesi.
(() => {
  const { h, $ } = App;
  const KEY = 'vocab.words';
  let words = [];   // [{ w, def, tr, book, lang, t }]
  let loaded = App.kv.get(KEY).then(v => { if (Array.isArray(v)) words = v; update(); }, () => {});
  const fold = s => String(s || '').toLocaleLowerCase('tr').trim();
  const find = w => words.findIndex(x => fold(x.w) === fold(w));
  const save = () => App.kv.set(KEY, words.slice(0, 5000));

  // Sözlük kutusuna "Deftere ekle" düğmesi
  App.on('dictfoot', (foot, st) => {
    if (!st || !st.text) return;
    const b = h('button', { class: 'vocab-add' });
    const paint = () => { const has = find(st.text) >= 0; b.textContent = has ? '✓ Defterde' : 'Kelime defterine ekle'; b.classList.toggle('on', has); };
    b.addEventListener('click', async () => {
      await loaded;
      const i = find(st.text);
      if (i >= 0) words.splice(i, 1);
      else {
        const cur = App.cur;
        words.unshift({
          w: st.text,
          def: st.defs && st.defs[0] ? String(st.defs[0].text).slice(0, 700)
            : st.wiki && st.wiki.defs && st.wiki.defs.length ? st.wiki.defs.slice(0, 3).map(d => (d.pos ? d.pos + ': ' : '') + d.text).join('; ').slice(0, 700) : '',
          tr: st.tr && st.tr.state === 'ok' ? st.tr.text : (st.mm && st.mm.text) || '',
          ctx: (window.TrBar && TrBar.ctxFor && TrBar.ctxFor(st.text)) || '',   // yapay zekâdan bağlamdaki anlam (varsa)
          book: cur ? cur.entry.title : '', lang: cur ? cur.lang || '' : '', t: Date.now(),
        });
      }
      save(); paint(); update();
    });
    paint();
    foot.insertBefore(b, foot.firstChild);
  });

  // Kitap rafı: "Kelimelerim" düğmesi ve liste
  const btn = h('button', { id: 'btn-vocab', title: 'Kaydettiğin kelimeler' }, 'Kelimelerim');
  const head = $('.head-btns');
  head.insertBefore(btn, head.firstChild);
  const sheet = h('div', { id: 'vocab', class: 'hidden' });
  document.body.append(sheet);
  sheet.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') close(); });
  let query = '';

  function update() {
    btn.textContent = words.length ? `Kelimelerim · ${words.length}` : 'Kelimelerim';
    if (!sheet.classList.contains('hidden')) renderList();
  }
  function close() { sheet.classList.add('hidden'); }
  function markdown() {
    return '# Kelime defteri\n\n' + words.map(x =>
      `## ${x.w}\n\n${x.ctx ? `**Bu cümlede:** ${x.ctx}\n\n` : ''}${x.tr ? `**Çeviri:** ${x.tr}\n\n` : ''}${x.def ? x.def + '\n\n' : ''}${x.book ? `*${x.book}*\n\n` : ''}`).join('');
  }
  function renderList() {
    const list = sheet.querySelector('.vocab-list');
    if (!list) return;
    const q = fold(query);
    const shown = words.filter(x => !q || fold(x.w).includes(q) || fold(x.def).includes(q) || fold(x.tr).includes(q) || fold(x.ctx).includes(q));
    list.replaceChildren();
    if (!words.length) list.append(h('p', { class: 'vocab-empty' }, 'Defter boş. Kitap okurken bir kelimeye sağ tıkla (ya da kelimeyi seçip "Sözlük"e bas), açılan kutuda "Kelime defterine ekle"ye tıkla.'));
    else if (!shown.length) list.append(h('p', { class: 'vocab-empty' }, 'Aramayla eşleşen kelime yok.'));
    for (const x of shown) {
      const def = h('p', { class: 'vocab-def clamp', title: 'Tamamını görmek için tıkla', onclick: () => def.classList.toggle('clamp') }, x.def || 'Sözlükte tanım bulunamadı.');
      list.append(h('div', { class: 'vocab-item' },
        h('div', { class: 'vocab-top' },
          h('b', {}, x.w),
          h('span', { class: 'vocab-meta' }, [x.book, new Date(x.t).toLocaleDateString('tr-TR')].filter(Boolean).join(' · ')),
          h('button', { class: 'vocab-del', title: 'Defterden çıkar', onclick: () => { const i = words.indexOf(x); if (i >= 0) { words.splice(i, 1); save(); } update(); } }, '×')),
        x.ctx ? h('p', { class: 'vocab-ctx' }, h('span', {}, 'Bu cümlede: '), x.ctx) : null,
        x.tr ? h('p', { class: 'vocab-tr' }, x.tr) : null,
        def));
    }
  }
  function open() {
    const search = h('input', { type: 'search', placeholder: 'Kelimelerde ara', value: query });
    search.addEventListener('input', () => { query = search.value; renderList(); });
    const copy = h('button', {}, 'Kopyala');
    copy.addEventListener('click', () => App.api('dictCopy', { text: markdown() }).then(() => { copy.textContent = 'Kopyalandı'; }, () => {}));
    const exp = h('button', {}, 'Dışa aktar…');
    exp.addEventListener('click', () => App.api('notesExport', { name: 'Kelime defteri.md', text: markdown() }).catch(() => {}));
    sheet.replaceChildren(h('div', { class: 'vocab-box' },
      h('div', { class: 'vocab-head' }, h('h2', {}, 'Kelime defteri'), search, copy, exp, h('button', { class: 'vocab-x', title: 'Kapat (Esc)', onclick: close }, '×')),
      h('div', { class: 'vocab-list' })));
    sheet.classList.remove('hidden');
    renderList();
  }
  btn.addEventListener('click', async () => { await loaded; open(); });
  sheet.addEventListener('mousedown', e => { if (e.target === sheet) close(); });
  App.on('open', close);
  window.Vocab = { open, close, get words() { return words; } };
})();
