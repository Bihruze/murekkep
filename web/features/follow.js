'use strict';
// Satır takibi: fare yazının üstündeyken imlecin altındaki satır net kalır, sayfanın gerisi solar.
(() => {
  const { h, $ } = App;
  const top = h('div', { class: 'follow-dim' }), bottom = h('div', { class: 'follow-dim' }), line = h('div', { id: 'follow-line' });
  const rest = h('div', { class: 'follow-dim', id: 'follow-rest' }), trail = h('div', { id: 'follow-trail' });
  const box = h('div', { id: 'follow', class: 'hidden' }, top, bottom, rest, trail, line);
  $('#stage').append(box);
  const mode = () => App.S.follow ?? 'off';   // 'off' | 'finger' (parmakla takip: kelime kelime) | 'line' (satırı öne çıkar) | 'rule' (yalnızca alt çizgi)
  const hide = () => box.classList.add('hidden');
  let raf = 0, down = false;

  function update(doc, x, y) {
    const cur = App.cur;
    if (!cur || cur.pdf || mode() === 'off' || down || App.panelOpen()) return hide();
    const r = doc.caretRangeFromPoint(x, y);
    if (!r || r.startContainer.nodeType !== 3) return hide();
    const n = r.startContainer, len = n.data.length;
    if (!len) return hide();
    const o = Math.min(r.startOffset, len - 1), rg = doc.createRange();
    rg.setStart(n, o); rg.setEnd(n, o + 1);
    const rects = [...rg.getClientRects()];
    const lr = rects.find(q => y >= q.top - 2 && y <= q.bottom + 2) || rects[0];
    // İmleç satırın dışındaysa (kenar boşluğu, paragraf arası) takip etme.
    if (!lr || y < lr.top - 6 || y > lr.bottom + 6) return hide();
    const fr = App.frame.getBoundingClientRect(), st = $('#stage').getBoundingClientRect();
    const two = App.reader.classList.contains('spread'), half = fr.width / 2;
    const right = two && lr.left >= half;
    // İmleç sayfa ortasındaki boşluktaysa en yakın satır öbür sayfadan gelebilir; o zaman takip etme.
    if (two && (x >= half) !== right) return hide();
    const colL = right ? half : 0, colW = two ? half : fr.width;
    const pad = 3, lt = lr.top - pad, lb = lr.bottom + pad;
    const L = fr.left - st.left + colL, T = fr.top - st.top;
    box.className = mode();
    Object.assign(top.style, { left: L + 'px', top: T + 'px', width: colW + 'px', height: Math.max(0, lt) + 'px' });
    Object.assign(bottom.style, { left: L + 'px', top: T + lb + 'px', width: colW + 'px', height: Math.max(0, fr.height - lb) + 'px' });
    Object.assign(line.style, { left: L + 'px', top: T + lb + 'px', width: colW + 'px' });
    if (mode() === 'finger') {
      // Parmak ucu: imlecin altındaki kelimenin sonuna kadar olan kısım "okundu" sayılır.
      let e = o;
      while (e < len && !/\s/.test(n.data[e])) e++;
      let wordRight = e > o ? lr.right : lr.left;   // boşluktaysa önceki kelimenin sonunda dur
      if (e > o) {
        const wr = doc.createRange();
        wr.setStart(n, o); wr.setEnd(n, e);
        const same = [...wr.getClientRects()].filter(q => Math.abs(q.top - lr.top) < 4);
        if (same.length) wordRight = Math.max(...same.map(q => q.right));
      }
      // Satırın başı: aynı satırdaki en soldaki metin (paragrafın bu sütundaki kutusundan).
      const blk = n.parentElement.closest('p,li,blockquote,h1,h2,h3,h4,h5,h6,div,td,dd,pre') || n.parentElement;
      const br = [...blk.getClientRects()].find(q => lr.top >= q.top - 2 && lr.bottom <= q.bottom + 2 && (!two || (q.left >= half) === right));
      const lineLeft = br ? br.left : colL, lineRight = br ? br.right : colL + colW;
      const x0 = fr.left - st.left;
      Object.assign(rest.style, { left: x0 + wordRight + 3 + 'px', top: T + lt + 'px', width: Math.max(0, colL + colW - wordRight - 3) + 'px', height: lb - lt + 'px' });
      Object.assign(trail.style, { left: x0 + lineLeft + 'px', top: T + lr.bottom + 1 + 'px', width: Math.max(0, Math.min(wordRight, lineRight) - lineLeft) + 'px' });
    }
  }

  App.on('doc', doc => {
    doc.addEventListener('mousemove', e => {
      cancelAnimationFrame(raf);
      const x = e.clientX, y = e.clientY;
      raf = requestAnimationFrame(() => update(doc, x, y));
    });
    doc.addEventListener('mousedown', () => { down = true; hide(); });
    doc.addEventListener('mouseup', () => { down = false; });
    doc.addEventListener('mouseleave', hide);
    doc.addEventListener('scroll', hide, true);
    doc.addEventListener('wheel', hide, { passive: true });
  });
  App.on('page', hide);
  App.on('scroll', hide);
  App.on('close', hide);
  App.on('settings', hide);
  document.addEventListener('mousemove', e => { if (e.target !== App.frame) hide(); });

  App.on('prefs', (el, { row, btn }) => {
    const opt = (v, label) => { const b = btn(label, () => App.setS({ follow: v })); b.classList.toggle('on', mode() === v); return b; };
    const r = row('Fareyle satır takibi (fare yazının üstündeyken)', opt('finger', 'Parmakla takip (kelime kelime)'), opt('line', 'Satırı öne çıkar'), opt('rule', 'Yalnızca alt çizgi'), opt('off', 'Kapalı'));
    const before = [...el.children].find(c => /Sayfa çevirme/i.test(c.textContent) && c.classList.contains('row'));
    el.insertBefore(r, before || null);
  });
  window.Follow = { update, hide };
})();
