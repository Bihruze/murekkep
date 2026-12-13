'use strict';
// Alt çeviri şeridi: seçilen kelimenin/cümlenin Türkçesi sayfanın altında görünür.
// Önce aygıt içi çeviri (dil paketi yüklüyse), yoksa Mac'in iki dilli sözlüğündeki karşılık kullanılır.
(() => {
  const { h, $ } = App;
  const bar = h('div', { id: 'tr-bar', class: 'hidden' });
  App.reader.append(bar);
  const enabled = () => App.S.trBar ?? true;
  const atWord = () => (App.S.trPos || 'word') === 'word';   // kart kelimenin altında mı, sayfanın altında mı
  let seq = 0, timer = 0, lastText = '', anchor = null, anchorFrame = null;   // anchorFrame: kelimenin belgesinin iframe'i
  let ctx = null, lastArgs = null, ctxT = 0, ctxBusy = false, ctxNext = null, lastCtx = null;   // bağlamdaki anlam (yapay zekâ)
  const hide = () => { seq++; lastText = ''; anchor = null; ctx = null; clearTimeout(ctxT); ctxNext = null; bar.classList.add('hidden'); };

  // Kartı seçilen kelimenin hemen altına (yer yoksa üstüne) koy; içerik büyüdükçe yeniden hizalanır.
  function place() {
    const word = atWord() && anchor;
    bar.classList.toggle('at-word', !!word);
    if (!word) { bar.style.left = bar.style.top = ''; return; }
    const fr = (anchorFrame && anchorFrame.isConnected ? anchorFrame : App.frame).getBoundingClientRect(), rr = App.reader.getBoundingClientRect();
    const W = App.reader.clientWidth, H = App.reader.clientHeight, bw = bar.offsetWidth, bh = bar.offsetHeight;
    const cx = fr.left - rr.left + anchor.left + anchor.width / 2;
    const below = fr.top - rr.top + anchor.bottom + 10, above = fr.top - rr.top + anchor.top - 10 - bh;
    const x = Math.min(Math.max(12, cx - bw / 2), W - bw - 12);
    const y = below + bh <= H - 12 || above < 12 ? Math.min(below, H - bh - 12) : above;
    bar.style.left = Math.round(x) + 'px'; bar.style.top = Math.round(y) + 'px';
    bar.style.setProperty('--tip', Math.round(Math.min(Math.max(14, cx - x), bw - 14)) + 'px');
    bar.classList.toggle('up', y !== Math.min(below, H - bh - 12));
  }

  // Seçimi kapsayan cümle (seçimin bulunduğu blok öğenin metninden, en fazla ~400 karakter).
  const BLOCKS = /^(p|h[1-6]|li|blockquote|dd|dt|td|th|pre|figcaption|caption|div|section|article|body)$/i;
  function sentenceOf(range) {
    let el = range.startContainer.nodeType === 1 ? range.startContainer : range.startContainer.parentElement;
    while (el && !BLOCKS.test(el.localName || '')) el = el.parentElement;
    if (!el) return '';
    const doc = el.ownerDocument, pre = doc.createRange();
    pre.setStart(el, 0);
    try { pre.setEnd(range.startContainer, range.startOffset); } catch (e) { return ''; }
    const norm = s => App.clean(s).replace(/\s+/g, ' ');
    const all = norm(el.textContent), a = norm(pre.toString()).length, b = a + norm(range.toString()).length;
    let st = a, en = b;
    while (st > 0 && !(/[.!?…]/.test(all[st - 1]) && /\s/.test(all[st] || ' ')) && a - st < 300) st--;
    while (en < all.length && !/[.!?…]/.test(all[en - 1] || '') && en - b < 300) en++;
    let out = all.slice(st, en).trim();
    if (out.length > 400) out = all.slice(Math.max(0, a - 200), Math.min(all.length, b + 200)).trim();
    return out;
  }
  function askCtx(word, sentence, id) {
    if (ctxBusy) { ctxNext = [word, sentence, id]; return; }   // sırada en fazla bir istek
    ctxBusy = true;
    window.Aitr.contextMeaning(word, sentence).then(r => r, () => null).then(r => {
      ctxBusy = false;
      if (r && r.text) lastCtx = { word, text: r.text };
      if (id === seq && !ctxNext) { ctx = r ? (r.text ? { text: r.text } : { error: r.error }) : null; if (lastArgs) show(...lastArgs); }
      const n = ctxNext; ctxNext = null;
      if (n && n[2] === seq) askCtx(...n);
    });
  }

  // Sözlük maddesinden kısa karşılık çıkar: baştaki madde başı ve okunuşu at, ilk anlamları al.
  function brief(def, term) {
    let t = String(def.text || '').replace(/\s+/g, ' ').trim();
    const low = t.toLocaleLowerCase('tr'), w = String(term || '').toLocaleLowerCase('tr');
    if (w && low.startsWith(w)) t = t.slice(w.length).trim();
    t = t.replace(/^.{0,40}?\|[^|]*\|\s*/, '');   // madde başı + |okunuş|
    t = t.replace(/^[|/\[][^|/\]]*[|/\]]\s*/, '');           // |okunuş| ya da /okunuş/
    t = t.replace(/^(n|v|vt|vi|adj|adv|prep|pron|conj|det|excl|abbr)\b\.?\s*/i, '');   // sözcük türü
    t = t.replace(/^(plural|past|past participle|pres part)\s+\S+\s*/i, '');
    t = t.replace(/(\D)(\d)\s/g, '$1 $2 ').replace(/^1\s+/, '').trim();
    return t.length > 190 ? t.slice(0, 190).replace(/\s+\S*$/, '') + '…' : t;
  }

  const FD = () => App.freeDict && App.freeDict.online && App.freeDict.online() ? App.freeDict : null;
  const tgtCode = () => { const A = window.Aitr; return (A && A.targetCode && A.targetCode()) || 'tr'; };
  // Hedef dil Türkçe/İngilizce dışındaysa ve çevrimiçi ücretsiz çeviri kapalıysa şeridin sınırını belirt.
  const otherTarget = () => { const t = tgtCode(); return !FD() && t !== 'tr' && t !== 'en'; };
  // opts: {defs: [metin], src: 'Kaynak: …', link: [etiket, fn]}
  function show(word, body, note, opts = {}) {
    lastArgs = [word, body, note, opts];
    bar.replaceChildren(
      ...(ctx ? [h('div', { class: 'tr-ctx' }, h('span', { class: 'tr-ctx-l' }, 'Bu cümlede:'), ' ',
        ctx.text ? h('span', {}, ctx.text) : ctx.error ? h('span', { class: 'tr-ctx-w' }, 'anlam alınamadı (' + String(ctx.error).slice(0, 90) + ')') : h('span', { class: 'tr-ctx-w' }, 'bakılıyor…'))] : []),
      h('div', { class: 'tr-text' }, h('b', {}, word.length > 60 ? word.slice(0, 60) + '…' : word), h('span', { class: 'tr-arrow' }, '→'), h('span', { class: 'tr-out' }, body)),
      ...(opts.defs || []).map(d => h('div', { class: 'tr-def' }, d)),
      ...(note ? [h('div', { class: 'tr-note' }, note, ...(opts.link ? [' ', h('button', { class: 'tr-link', onclick: opts.link[1] }, opts.link[0])] : []))] : []),
      ...(opts.src ? [h('div', { class: 'tr-src' }, opts.src)] : []),
      ...(otherTarget() ? [h('div', { class: 'tr-note' }, 'Ücretsiz sözlük yalnızca Türkçe–İngilizce; bağlamlı anlam yapay zekâ ile.')] : []));
    bar.classList.remove('hidden');
    place();
  }

  async function run(text, range) {
    const cur = App.cur;
    if (!cur) return hide();
    const id = ++seq, lang = String(cur.lang || 'tr').toLowerCase();
    clearTimeout(ctxT); ctx = null;
    const A = window.Aitr;
    if (range && A && A.ctxReady && A.ctxReady() && text.split(/\s+/).length <= 4) {
      const sentence = sentenceOf(range);
      if (sentence && sentence.length > text.length) {
        ctx = { wait: true };
        ctxT = setTimeout(() => { if (id === seq) askCtx(text, sentence, id); }, 250);   // seçimden ~600 ms sonra
      }
    }
    const foreign = !lang.startsWith('tr'), multi = /\s/.test(text);
    show(text, '…');
    const trP = foreign || multi ? App.api('dictTranslate', { text, lang }).catch(() => null) : Promise.resolve(null);
    const defP = text.split(/\s+/).length <= 3 ? App.api('dictLookup', { text, lang }).then(r => (r && r.defs) || [], () => []) : Promise.resolve([]);
    const [tr, defs] = await Promise.all([trP, defP]);
    if (id !== seq) return;
    if (tr && tr.state === 'ok' && tr.text) return show(text, tr.text);
    // Yabancı dilde: adı "Türkçe/Turkish" içeren iki dilli sözlüğü yeğle.
    const bi = defs.find(d => /turk|türk/i.test(d.dict || '') && !/türkçe sözlük/i.test(d.dict || ''));
    const pick = foreign ? (bi || defs[0]) : defs[0];
    if (pick && (!foreign || bi)) return showPick(text, pick, false);
    // Mac'te uygun sonuç yok: çevrimiçi ücretsiz sözlük (MyMemory + Vikisözlük)
    const fd = FD();
    if (fd) {
      const from = lang.split(/[-_]/)[0], to = tgtCode();
      const [ft, fl] = await Promise.all([
        from !== to ? fd.translate(text, from, to).catch(() => null) : Promise.resolve(null),
        text.split(/\s+/).length <= 3 ? fd.lookup(text, from).catch(() => null) : Promise.resolve(null)]);
      if (id !== seq) return;
      const okT = ft && ft.text && !ft.error, okL = fl && fl.defs && fl.defs.length && !fl.error;
      if (okT || okL) {
        const src = 'Kaynak: ' + [okT ? 'MyMemory' : '', okL ? 'Vikisözlük' : ''].filter(Boolean).join(' · ');
        const defs2 = okL ? fl.defs.slice(0, 2).map(d => (d.pos ? d.pos + ': ' : '') + String(d.text || '').slice(0, 160)) : [];
        const main = okT ? ft.text : pick ? brief(pick, pick.term) : (fl.defs[0].text || '');
        const note = tr && tr.state === 'notInstalled' ? 'Cihaz içi çeviri için dil paketi gerekli.' : null;
        return show(text, main, note, { defs: okT ? defs2 : defs2.slice(1), src, link: note ? ['Dil paketi indir', () => App.api('openTranslateSettings')] : null });
      }
      const errs = [ft, fl].filter(r => r && r.error && !r.off && !r.notFound).map(r => r.error);
      if (!pick) {
        if (errs.length) return show(text, 'Bulunamadı.', 'Çevrimiçi sözlük: ' + String(errs[0]).slice(0, 120));
        if (!(tr && tr.state === 'notInstalled') && ((ft && !ft.off) || (fl && !fl.off))) return show(text, 'Bulunamadı.');
      }
    }
    if (pick) return showPick(text, pick, foreign && !bi);
    if (tr && tr.state === 'notInstalled')
      return show(text, 'Çeviri bulunamadı.', 'Cümle çevirisi için dil paketi gerekli.', { link: ['Dil paketi indir', () => App.api('openTranslateSettings')] });
    show(text, foreign || multi ? 'Çeviri bulunamadı.' : 'Sözlükte bulunamadı.');
  }

  function showPick(text, pick, noBi) {
    const same = String(pick.term).toLocaleLowerCase('tr') === text.toLocaleLowerCase('tr');
    show(same ? text : `${text} (${pick.term})`, brief(pick, pick.term), noBi ? 'Türkçe karşılık bulunamadı; sözlük tanımı gösteriliyor.' : null);
  }

  // ---------- Cümle seçimi: seçimin üstünde "文A" simgesi → çeviri balonu ----------
  const isLong = t => t.split(/\s+/).length >= 3 || t.length >= 25;
  const sbtn = h('button', { id: 'tr-sel-btn', class: 'hidden', title: 'Seçilen metni çevir' }, '文A');
  const spop = h('div', { id: 'tr-sel-pop', class: 'hidden', role: 'dialog', 'aria-label': 'Çeviri' });
  document.body.append(sbtn, spop);
  let selText = '', selRects = [], selFrame = null, popSeq = 0;
  sbtn.addEventListener('mousedown', e => e.preventDefault());   // seçimi bozma
  sbtn.addEventListener('click', () => openSel());
  spop.addEventListener('keydown', e => { e.stopPropagation(); if (e.key === 'Escape') { e.preventDefault(); closeSel(); } });
  const hideBtn = () => sbtn.classList.add('hidden');
  function closeSel() { popSeq++; spop.classList.add('hidden'); }
  // Seçim dikdörtgenleri → kabuk koordinatlarında sınır kutusu (görünenler)
  function box(rects) {
    const f = selFrame && selFrame.isConnected ? selFrame : App.frame;
    const fr = f.getBoundingClientRect(), fw = f.clientWidth, fh = f.clientHeight;
    const vis = rects.filter(r => r.width > 0 && r.right > 0 && r.left < fw && r.bottom > 0 && r.top < fh);
    if (!vis.length) return null;
    const top = Math.min(...vis.map(r => r.top)), first = vis.filter(r => r.top - top < 4);
    return {
      left: fr.left + Math.min(...first.map(r => r.left)), right: fr.left + Math.max(...first.map(r => r.right)),
      top: fr.top + top, bottom: fr.top + Math.max(...vis.map(r => r.bottom)), ftop: fr.top,
    };
  }
  function placeBtn() {
    const b = box(selRects);
    if (!b) return hideBtn();
    sbtn.classList.remove('hidden');
    const w = sbtn.offsetWidth, ht = sbtn.offsetHeight;
    let top = b.top - ht - 8;
    if (top < b.ftop + 50) top = b.bottom + 8;   // sayfanın üst kenarına çok yakın: altına
    sbtn.style.left = Math.round(App.clamp((b.left + b.right) / 2 - w / 2, 8, innerWidth - w - 8)) + 'px';
    sbtn.style.top = Math.round(App.clamp(top, 8, innerHeight - ht - 8)) + 'px';
  }
  function placePop() {
    const b = box(selRects) || { left: innerWidth / 2, right: innerWidth / 2, top: innerHeight / 3, bottom: innerHeight / 3, ftop: 0 };
    const w = spop.offsetWidth, ht = spop.offsetHeight, M = 10;
    let top = b.top - ht - 10;
    if (top < b.ftop + 46) top = b.bottom + 10;
    if (top + ht > innerHeight - M) top = Math.max(M, innerHeight - M - ht);
    spop.style.left = Math.round(App.clamp((b.left + b.right) / 2 - w / 2, M, Math.max(M, innerWidth - w - M))) + 'px';
    spop.style.top = Math.round(top) + 'px';
  }
  function renderPop(text, state) {
    const btn = (label, fn, cls) => h('button', { class: cls || '', onclick: fn }, label);
    let body;
    if (state.wait) body = [h('p', { class: 'tr-sel-note' }, 'Çevriliyor…')];
    else if (state.text) body = [h('p', { class: 'tr-sel-out' }, state.text), ...(state.via ? [h('p', { class: 'tr-sel-via' }, state.via)] : [])];
    else if (state.nokey) body = [h('p', { class: 'tr-sel-note' }, 'API anahtarı yok — çeviri ayarlarından ekle.'),
      h('p', {}, btn('Çeviri ayarlarını aç', () => { closeSel(); window.Aitr && Aitr.openPop(); }, 'on'))];
    else body = [h('p', { class: 'tr-sel-note' }, 'Çeviri yapılamadı. ' + String(state.error || '').slice(0, 200))];
    const copy = btn('Kopyala', () => App.api('dictCopy', { text: state.text }).then(() => { copy.textContent = 'Kopyalandı'; }, () => {}));
    spop.replaceChildren(
      h('div', { class: 'tr-sel-src' }, text.length > 140 ? text.slice(0, 140) + '…' : text),
      h('div', { class: 'tr-sel-body' }, ...body),
      h('div', { class: 'tr-sel-foot' }, ...(state.text ? [copy] : []), btn('Kapat', closeSel)));
    spop.classList.remove('hidden');
    placePop();
  }
  async function openSel() {
    const text = selText, cur = App.cur;
    if (!text || !cur) return;
    hideBtn();
    const id = ++popSeq, A = window.Aitr;
    renderPop(text, { wait: true });
    let r = A && A.translateText ? await A.translateText(text).catch(e => ({ error: String(e) })) : null;
    if (id !== popSeq) return;
    if (r && r.text) return renderPop(text, { text: r.text });
    if (r && r.error) return renderPop(text, r);
    // Anahtar yok: ücretsiz çevrimiçi çeviri (MyMemory)
    const fd = FD();
    if (fd) {
      const { from, to } = A && A.langCodes ? A.langCodes() : { from: String(cur.lang || 'en').split(/[-_]/)[0], to: 'tr' };
      const f = from !== to ? await fd.translate(text, from, to).catch(() => null) : null;
      if (id !== popSeq) return;
      if (f && f.text && !f.error) return renderPop(text, { text: f.text, via: 'Ücretsiz çeviri (MyMemory)' + (text.length > 500 ? ' · ilk 500 karakter' : '') });
    }
    renderPop(text, { nokey: true });
  }

  // Çift tıkta kelimeyi kendimiz seçeriz (Chromium/Windows): tıklarken fare bir piksel kayarsa ilk tık tek harf seçer,
  // Chromium da "zaten seçim var" diye çift tıkta kelimeyi seçmez; dokunmatik ekranda çift dokunuş hiç seçim yapmaz.
  const WCH = /[\p{L}\p{M}\p{N}\u00AD]/u, APOS = /['’]/;
  const isW = (s, i) => i >= 0 && i < s.length && (WCH.test(s[i]) || (APOS.test(s[i]) && WCH.test(s[i - 1] || '') && WCH.test(s[i + 1] || '')));
  function wordAt(doc, x, y) {
    const c = doc.caretRangeFromPoint ? doc.caretRangeFromPoint(x, y) : null, n = c && c.startContainer;
    if (!n || n.nodeType !== 3) return null;
    const s = n.data;
    let a = c.startOffset;
    if (!isW(s, a) && isW(s, a - 1)) a--;
    if (!isW(s, a)) return null;
    let b = a + 1;
    while (isW(s, a - 1)) a--;
    while (isW(s, b)) b++;
    const r = doc.createRange();
    r.setStart(n, a); r.setEnd(n, b);
    return [...r.getClientRects()].some(q => x >= q.left - 2 && x <= q.right + 2 && y >= q.top - 2 && y <= q.bottom + 2) ? r : null;
  }
  const within = (r, w) => w.compareBoundaryPoints(Range.START_TO_START, r) <= 0 && w.compareBoundaryPoints(Range.END_TO_END, r) >= 0;
  // Kelimenin içindeki tek harf: kayan tıklamanın artığı, bilerek yapılmış seçim değil.
  function stray(r) {
    const n = r.startContainer;
    return n === r.endContainer && n.nodeType === 3 && App.clean(n.data.slice(r.startOffset, r.endOffset)).length === 1 &&
      (isW(n.data, r.startOffset - 1) || isW(n.data, r.endOffset));
  }

  let lastDoc = null;   // son seçimin belgesi
  App.on('doc', doc => {
    closeSel(); hideBtn();
    const check = () => {
        const sel = doc.defaultView && doc.defaultView.getSelection();
        const text = sel && !sel.isCollapsed ? App.clean(String(sel)).replace(/\s+/g, ' ').trim() : '';
        if (!text) { if (doc === lastDoc || !lastDoc || !lastDoc.defaultView) { hideBtn(); hide(); } return; }   // başka sayfanın (PDF çift sayfa) boş seçimi açık kartı kapatmasın
        lastDoc = doc;
        if (!/\p{L}/u.test(text) || !App.cur || stray(sel.getRangeAt(0))) { hideBtn(); return hide(); }
        if (document.getElementById('dict-pop')) { hideBtn(); return hide(); }   // sağ tık / uzun basma sözlüğü açık: üstüne kart açma
        if (isLong(text)) {   // cümle: altta şerit yerine seçimin üstünde çeviri simgesi
          hide();
          selText = text.slice(0, 4000); selRects = [...sel.getRangeAt(0).getClientRects()]; selFrame = App.frameOf(doc);
          return placeBtn();
        }
        hideBtn();
        if (!enabled() || text.length > 300) return hide();
        const range = sel.getRangeAt(0);
        anchor = range.getBoundingClientRect(); anchorFrame = App.frameOf(doc);
        if (text === lastText) return place();
        lastText = text;
        run(text, range.cloneRange());
    };
    doc.addEventListener('selectionchange', () => { clearTimeout(timer); timer = setTimeout(check, 350); });
    doc.addEventListener('dblclick', e => {   // çift tık: anlam hemen
      const sel = doc.defaultView.getSelection(), w = e.button === 0 && sel ? wordAt(doc, e.clientX, e.clientY) : null;
      if (w && (!sel.rangeCount || sel.isCollapsed || (within(sel.getRangeAt(0), w) && String(sel) !== w.toString()))) { sel.removeAllRanges(); sel.addRange(w); }
      clearTimeout(timer); timer = setTimeout(check, 0);
    });
    doc.addEventListener('mousedown', e => { if (e.button === 0) closeSel(); });
    doc.addEventListener('scroll', () => { hideBtn(); closeSel(); if (bar.classList.contains('at-word')) hide(); }, true);   // kelime kaydı: kart kelimeden kopmasın
  });
  document.addEventListener('mousedown', e => { if (!spop.classList.contains('hidden') && !spop.contains(e.target) && e.target !== sbtn) closeSel(); }, true);
  App.on('key', e => { if (!spop.classList.contains('hidden') && e.key === 'Escape') { closeSel(); return true; } });
  App.on('key', e => { if (e.key === 'Escape' && !bar.classList.contains('hidden')) { hide(); return true; } });   // Esc önce kartı kapatır, kitap rafına atmaz
  window.addEventListener('resize', () => { hideBtn(); closeSel(); });
  App.$('#pdf').addEventListener('scroll', () => { hideBtn(); closeSel(); if (bar.classList.contains('at-word')) hide(); }, { passive: true });   // büyütülmüş PDF kaydı
  App.on('page', () => { hide(); hideBtn(); closeSel(); });
  App.on('close', () => { hide(); hideBtn(); closeSel(); });
  App.on('prefs', (el, { row, btn }) => {
    const cur = !enabled() ? 'off' : atWord() ? 'word' : 'bottom';
    const opt = (v, label) => { const b = btn(label, () => App.setS(v === 'off' ? { trBar: false } : { trBar: true, trPos: v })); b.classList.toggle('on', cur === v); return b; };
    const r = row('Kelimenin anlamı (çift tıkla)', opt('word', 'Kelimenin altında'), opt('bottom', 'Sayfanın altında'), opt('off', 'Kapalı'));
    const before = [...el.children].find(c => /Sayfa çevirme/i.test(c.textContent) && c.classList.contains('row'));
    el.insertBefore(r, before || null);
  });
  App.on('settings', () => { if (!enabled()) hide(); else if (!bar.classList.contains('hidden')) place(); });
  window.addEventListener('resize', () => { if (!bar.classList.contains('hidden')) hide(); });
  // Kelime defteri için: bu kelimenin son alınan bağlamdaki anlamı
  const ctxFor = w => lastCtx && lastCtx.word.toLocaleLowerCase('tr') === String(w || '').toLocaleLowerCase('tr') ? lastCtx.text : '';
  window.TrBar = { run, hide, ctxFor, sentenceOf, openSel, closeSel };
})();
