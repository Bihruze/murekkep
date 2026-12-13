'use strict';
// Yapay zekâ ile sayfa çevirisi (kullanıcının kendi API anahtarıyla). Swift tarafı: ext/Aitr.swift.
// Çeviriler paragraf paragraf saklanır (books/<id>/translations.json, aiCacheGet/aiCachePut);
// aynı paragraf, yazı boyutu ya da model değişse bile ikinci kez çevrilmez.
(() => {
  const { h, $ } = App;
  const PROVIDERS = {
    anthropic: { name: 'Anthropic (Claude)', model: 'claude-opus-5-5', models: [['claude-opus-5-5', 'Opus 5.5 — en iyi'], ['claude-sonnet-5-5', 'Sonnet 5.5'], ['claude-haiku-5-5', 'Haiku 5.5 — en ucuz']], keyHint: 'sk-ant-…' },
    gemini: { name: 'Google Gemini', model: 'gemini-2.5-flash', models: [['gemini-2.5-flash', 'gemini-2.5-flash']], keyHint: 'AIza…' },
    openai: { name: 'OpenAI (ChatGPT)', model: 'gpt-4o-mini', models: [['gpt-4o-mini', 'gpt-4o-mini']], keyHint: 'sk-…' },
    other: { name: 'Diğer (OpenAI uyumlu)', model: '', keyHint: 'API anahtarı' },
  };
  const cfg = () => ({ provider: 'anthropic', models: {}, baseURL: '', target: 'Türkçe', source: '', ...(App.S.aitr || {}) });
  // Diller: [Türkçe adı, istekte gönderilen İngilizce adı, kod]
  const LANGS = [['Türkçe', 'Turkish', 'tr'], ['İngilizce', 'English', 'en'], ['Almanca', 'German', 'de'], ['Fransızca', 'French', 'fr'], ['İspanyolca', 'Spanish', 'es'],
    ['İtalyanca', 'Italian', 'it'], ['Portekizce', 'Portuguese', 'pt'], ['Portekizce (Brezilya)', 'Brazilian Portuguese', 'pt-br'], ['Felemenkçe', 'Dutch', 'nl'], ['Rusça', 'Russian', 'ru'],
    ['Ukraynaca', 'Ukrainian', 'uk'], ['Lehçe', 'Polish', 'pl'], ['Çekçe', 'Czech', 'cs'], ['Slovakça', 'Slovak', 'sk'], ['Macarca', 'Hungarian', 'hu'], ['Rumence', 'Romanian', 'ro'],
    ['Bulgarca', 'Bulgarian', 'bg'], ['Sırpça', 'Serbian', 'sr'], ['Hırvatça', 'Croatian', 'hr'], ['Boşnakça', 'Bosnian', 'bs'], ['Arnavutça', 'Albanian', 'sq'], ['Yunanca', 'Greek', 'el'],
    ['İsveççe', 'Swedish', 'sv'], ['Norveççe', 'Norwegian', 'no'], ['Danca', 'Danish', 'da'], ['Fince', 'Finnish', 'fi'], ['İzlandaca', 'Icelandic', 'is'], ['Estonca', 'Estonian', 'et'],
    ['Letonca', 'Latvian', 'lv'], ['Litvanca', 'Lithuanian', 'lt'], ['Arapça', 'Arabic', 'ar'], ['Farsça', 'Persian', 'fa'], ['İbranice', 'Hebrew', 'he'], ['Kürtçe (Kurmanci)', 'Kurdish (Kurmanji)', 'ku'],
    ['Azerbaycanca', 'Azerbaijani', 'az'], ['Kazakça', 'Kazakh', 'kk'], ['Özbekçe', 'Uzbek', 'uz'], ['Türkmence', 'Turkmen', 'tk'], ['Kırgızca', 'Kyrgyz', 'ky'], ['Tatarca', 'Tatar', 'tt'],
    ['Gürcüce', 'Georgian', 'ka'], ['Ermenice', 'Armenian', 'hy'], ['Hintçe', 'Hindi', 'hi'], ['Urduca', 'Urdu', 'ur'], ['Bengalce', 'Bengali', 'bn'], ['Tamilce', 'Tamil', 'ta'],
    ['Japonca', 'Japanese', 'ja'], ['Korece', 'Korean', 'ko'], ['Çince (basitleştirilmiş)', 'Simplified Chinese', 'zh'], ['Çince (geleneksel)', 'Traditional Chinese', 'zh-hant'],
    ['Vietnamca', 'Vietnamese', 'vi'], ['Tayca', 'Thai', 'th'], ['Endonezce', 'Indonesian', 'id'], ['Malayca', 'Malay', 'ms'], ['Filipince', 'Filipino', 'fil'], ['Svahili', 'Swahili', 'sw'],
    ['Amharca', 'Amharic', 'am'], ['Hausa', 'Hausa', 'ha'], ['Afrikaanca', 'Afrikaans', 'af'], ['Katalanca', 'Catalan', 'ca'], ['Baskça', 'Basque', 'eu'], ['Galiçyaca', 'Galician', 'gl'],
    ['Galce', 'Welsh', 'cy'], ['İrlandaca', 'Irish', 'ga'], ['Latince', 'Latin', 'la']];
  const AUTO = 'Otomatik (kitabın dili)';
  const fold = s => String(s || '').trim().toLocaleLowerCase('tr');
  const langOf = name => LANGS.find(l => fold(l[0]) === fold(name) || fold(l[1]) === fold(name)) || null;
  const langEn = name => { const l = langOf(name); return l ? l[1] : String(name || '').trim(); };   // listede yoksa ("Diğer") yazıldığı gibi
  const codeOf = name => { const l = langOf(name); return l ? l[2].split('-')[0] : ''; };
  const bookCode = () => String((App.cur && App.cur.lang) || '').toLowerCase().split(/[-_]/)[0];
  // Kaynak dilin İngilizce adı: elle seçildiyse o, otomatikte kitabın dili (bilinmiyorsa '' → modele bırak)
  function sourceEn(c) {
    if (c.source) return langEn(c.source);
    const b = bookCode(), l = LANGS.find(x => x[2] === b);
    if (l) return l[1];
    try { return b ? new Intl.DisplayNames(['en'], { type: 'language' }).of(b) || '' : ''; } catch (e) { return ''; }
  }
  const dl = (id, extra) => { const d = h('datalist', { id }, ...extra.map(v => h('option', { value: v })), ...LANGS.map(l => h('option', { value: l[0] }))); document.body.append(d); };
  dl('aitr-langs', []); dl('aitr-langs-src', [AUTO]);
  const setCfg = patch => App.setS({ aitr: { ...cfg(), ...patch } }, { quiet: true });
  const modelOf = (c, p) => c.models[p] || PROVIDERS[p].model;
  let keys = {};
  const masks = {};   // kaydedilen anahtarın baş/son kısmı — yalnızca bellekte, hiçbir yere yazılmaz
  let keyNote = '';   // anahtarın nasıl saklandığı (yalnızca Linux'ta dolu; Mac'te komut yok → boş kalır)
  const loadKeys = () => Promise.all([
    App.api('aiKeys').then(k => { keys = k || {}; }, () => {}),
    App.api('aiKeyStorage').then(r => { keyNote = (r && typeof r.note === 'string') ? r.note : ''; }, () => {}),
  ]);
  loadKeys();

  // ---------- paragraf önbelleği ----------
  const hash = s => {
    let a = 5381, b = 0x811c9dc5;
    for (let i = 0; i < s.length; i++) { const c = s.charCodeAt(i); a = ((a << 5) + a + c) | 0; b = Math.imul(b ^ c, 16777619); }
    return (a >>> 0).toString(36) + '.' + (b >>> 0).toString(36) + '.' + s.length.toString(36);
  };
  const pkey = (c, text) => hash(fold(langEn(c.target)) + '|' + (c.source ? fold(langEn(c.source)) : 'auto') + '|' + text);
  const BLK = '\u0000blk:';   // işaretler tutmadığında: paragraf → toplu çeviri kaydına yönlendirme
  let store = { id: null, map: {}, ready: Promise.resolve() };
  let putQ = {}, putT = 0;
  function loadStore(id) {
    if (store.id === id) return store.ready;
    flush();
    const s = { id, map: {}, ready: null };
    s.ready = App.api('aiCacheGet', { id }).then(r => { if (r && r.map && typeof r.map === 'object') for (const [k, v] of Object.entries(r.map)) if (typeof v === 'string' && v) s.map[k] = v; }, () => {});
    store = s;
    App.kv.set('aitr.cache.' + id, null);   // eski (sayfa bazlı, kv'deki) önbellek artık kullanılmıyor
    return s.ready;
  }
  // Toplu yazma; hata olursa kayıtlar kuyruğa geri döner ve yeniden denenir (çeviri kaybolmasın).
  function flush() {
    clearTimeout(putT);
    const q = putQ;
    putQ = {};
    for (const id of Object.keys(q)) {
      const entries = q[id];
      App.api('aiCachePut', { id, entries }).then(r => { if (r && r.ok === false && r.error) throw new Error(r.error); }).catch(() => {
        const mine = putQ[id] || {};
        putQ[id] = { ...entries, ...mine };   // bu arada gelen daha yeni değerler önde
        clearTimeout(putT);
        putT = setTimeout(flush, 3000);
      });
    }
    noteSummary();
  }
  window.addEventListener('pagehide', flush);
  window.addEventListener('beforeunload', flush);

  // Kitap rafı rozeti için özet: kv 'aitr.books' = {kitapId: çevrilen paragraf sayısı}
  let summary = {};
  const summaryP = App.kv.get('aitr.books').then(v => { if (v && typeof v === 'object') summary = v; if (Object.keys(summary).length && !App.cur) App.renderLibrary(); }, () => {});
  function noteSummary() {
    if (!store.id) return;
    const n = doneCount();
    if ((summary[store.id] || 0) === n) return;
    summaryP.then(() => {
      if (n) summary[store.id] = n; else delete summary[store.id];
      App.kv.set('aitr.books', summary);
    });
  }
  App.on('bookcard', (card, b) => {
    const n = summary[b.id];
    const stand = card.querySelector('.stand');
    if (n && stand) stand.append(h('span', { class: 'aitr-badge', title: `Çevirisi var: ${n} paragraf` }, '文'));
  });
  function remember(id, entries) {
    if (store.id === id) Object.assign(store.map, entries);
    putQ[id] = Object.assign(putQ[id] || {}, entries);
    clearTimeout(putT);
    putT = setTimeout(flush, 400);
  }
  const doneCount = () => Object.entries(store.map).filter(([k, v]) => v && typeof v === 'string' && !k.startsWith('w:') && !k.startsWith('s:') && !k.startsWith('blk.')).length;

  // Sayfada görünen metnin kapsadığı blokları BÜTÜN olarak al (yarım kalan paragraflar dahil).
  const BLOCK = new Set(['p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'li', 'blockquote', 'dd', 'dt', 'td', 'th', 'pre', 'figcaption', 'caption', 'div', 'section', 'article', 'aside', 'header', 'footer', 'nav', 'main', 'body', 'table', 'ul', 'ol', 'dl', 'figure']);
  const SKIP = new Set(['script', 'style', 'rt', 'rp', 'head', 'title']);
  const isBlock = el => BLOCK.has(String(el.localName || '').toLowerCase());
  function blockOf(node) {
    for (let e = node.parentElement; e; e = e.parentElement) {
      if (SKIP.has(String(e.localName).toLowerCase())) return null;
      if (isBlock(e)) return e;
    }
    return null;
  }
  function visibleRange(d) {
    const cur = App.cur;
    if (!d || !d.body || !d.caretRangeFromPoint) return null;
    const px = (cur.padH || 40) + 3, f = App.frame;
    const a = d.caretRangeFromPoint(px, cur.scroll ? 3 : 58);
    const b = d.caretRangeFromPoint(f.clientWidth - px, f.clientHeight - (cur.scroll ? 3 : 62));
    if (!a || !b) return null;
    const r = d.createRange();
    try { r.setStart(a.startContainer, a.startOffset); r.setEnd(b.startContainer, b.startOffset); } catch (e) { return null; }
    if (r.collapsed) { try { r.setStart(b.startContainer, b.startOffset); r.setEnd(a.startContainer, a.startOffset); } catch (e) { return null; } }
    return r;
  }
  function ownText(block) {
    const d = block.ownerDocument, out = [];
    const w = d.createTreeWalker(block, 5 /* ELEMENT|TEXT */, { acceptNode: n => n.nodeType === 1 && (isBlock(n) || SKIP.has(String(n.localName).toLowerCase())) ? 2 /* REJECT */ : 1 });
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (n.nodeType === 3) out.push(n.data.replace(/\s+/g, ' '));
      else if (String(n.localName).toLowerCase() === 'br') out.push('\n');
    }
    return App.clean(out.join('')).replace(/ *\n */g, '\n').replace(/ {2,}/g, ' ').trim();
  }
  function pageBlocks() {
    const d = App.frame.contentDocument, r = visibleRange(d);
    if (!r) return [];
    const seen = new Set(), list = [];
    const w = d.createTreeWalker(r.commonAncestorContainer.nodeType === 3 ? r.commonAncestorContainer.parentNode : r.commonAncestorContainer, 4 /* TEXT */);
    for (let n = w.nextNode(); n; n = w.nextNode()) {
      if (!/\S/.test(n.data) || !r.intersectsNode(n)) continue;
      const b = blockOf(n);
      if (!b || seen.has(b)) continue;
      seen.add(b);
      const text = ownText(b);
      if (/\p{L}|\p{N}/u.test(text)) list.push({ text, head: /^h\d$/i.test(b.localName) });
    }
    return list;
  }

  // ---------- çeviri katmanı ----------
  // Çeviri, sayfanın kendisiyle aynı yazı tipi, kenar boşlukları ve sütunlarla sayfanın yerine çizilir.
  const chip = h('span', { class: 'aitr-job' });   // tüm kitap çevirisinin ilerlemesi
  const body = h('div', { class: 'aitr-body' }), headText = h('span', { class: 'aitr-lang' }, 'Çeviri'), foot = h('div', { class: 'aitr-foot' });
  const sheet = h('div', { id: 'aitr', class: 'hidden' }, body,
    h('div', { class: 'aitr-head' }, chip, headText, h('button', { title: 'Özgün metne dön', onclick: () => show(false) }, 'Özgün metin')), foot);
  $('#stage').append(sheet);
  sheet.addEventListener('click', e => {   // kitaptaki gibi: kenarlar sayfa çevirir, yazıya tek tık menüyü açar
    App.cancelClick();
    if (e.detail > 1 || e.target.closest('button') || String(getSelection()).trim()) return;
    App.textClick(e.clientX - sheet.getBoundingClientRect().left);
  });
  sheet.addEventListener('dblclick', () => App.cancelClick(true));
  sheet.addEventListener('mousemove', e => App.updateEdge(e.clientX - sheet.getBoundingClientRect().left));
  sheet.addEventListener('mouseleave', () => App.updateEdge(null));
  // Kitaptaki gibi: tekerlek / iki parmak kaydırma sayfayı çevirir (taşan çeviri kendi içinde kayar).
  let wheelLast = 0;
  sheet.addEventListener('wheel', e => {
    const cur = App.cur;
    if (!on || !cur || cur.pdf || sheet.scrollHeight > sheet.clientHeight + 1) return;
    e.preventDefault();
    const now = Date.now(), gap = now - wheelLast, d = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
    wheelLast = now;
    if (gap < 160 || Math.abs(d) < 4) return;
    if (d > 0) App.next(); else App.prev();
  }, { passive: false });
  let on = false, seq = 0;
  const inflight = new Map();   // paragraf anahtarı → istek sözü (aynı paragraf iki kez gönderilmesin)

  let baseFs = 16;
  function frameStyle() {
    const d = App.frame.contentDocument, win = App.frame.contentWindow, cur = App.cur;
    const cs = d && d.body ? win.getComputedStyle(d.body) : null;
    const para = d && d.querySelector('p'), ps = para ? win.getComputedStyle(para) : null;
    const two = !!cur && !cur.scroll && App.reader.classList.contains('spread');
    const padH = (cur && cur.padH) || 40, padT = (cur && cur.padT) || 54, padB = (cur && cur.padB) || 58;
    baseFs = cs ? parseFloat(cs.fontSize) || 16 : 16;
    Object.assign(body.style, {
      fontFamily: cs ? cs.fontFamily : '', fontSize: baseFs + 'px', lineHeight: cs ? cs.lineHeight : '',
      webkitTextStroke: cs ? cs.webkitTextStroke : '', textAlign: ps ? ps.textAlign : 'justify',
      padding: `${padT}px ${padH}px ${padB}px`, columnCount: two ? 2 : 1, columnGap: 2 * padH + 'px', height: '',
    });
    body.classList.remove('flow');
  }
  // Çeviri genelde özgünden uzun: önce yazıyı biraz küçült (en çok %18), yine sığmazsa sayfa içinde kaydır.
  function fit() {
    const over = () => body.scrollWidth > body.clientWidth + 2 || body.scrollHeight > body.clientHeight + 2;
    body.style.fontSize = baseFs + 'px';
    for (let f = 0.96; over() && f >= 0.82; f -= 0.035) body.style.fontSize = (baseFs * f).toFixed(2) + 'px';
    // Sığmadı: sütunlar (WebKit'te yükseklik serbestken bile) yana taşar; yüksekliği taşma bitene dek büyüt, sayfa kayar.
    if (over()) {
      body.classList.add('flow');
      const h0 = sheet.clientHeight, step = Math.max(40, Math.round(h0 * 0.08));
      for (let hh = h0, i = 0; body.scrollWidth > body.clientWidth + 2 && i < 80; i++) body.style.height = (hh += step) + 'px';
    }
    sheet.scrollTop = 0;
  }
  function setFoot(...kids) { foot.replaceChildren(...kids); foot.classList.toggle('hidden', !kids.length); }
  function paint(text, note) {
    frameStyle();
    body.replaceChildren(...String(text).split(/\n{2,}/).map(p => h('p', { class: note ? 'aitr-note' : '' }, p)));
    setFoot();
    fit();
  }
  function setHead(c) {
    const n = doneCount();
    headText.textContent = `${c.source || 'Otomatik'} → ${c.target}`;
    headText.title = `${modelOf(c, c.provider)}` + (n ? ` · bu kitapta ${n} paragraf çevrildi` : '');
  }
  // Paragrafları özgün sırayla çiz; çevrilmemiş olanlar soluk özgün metinle durur.
  function paintBlocks(blocks, c, state, extra) {
    frameStyle();
    const out = [], shownBlk = new Set();
    let missing = 0;
    for (const b of blocks) {
      let v = store.map[b.key];
      if (typeof v === 'string' && v.startsWith(BLK)) {
        const bk = v.slice(BLK.length);
        if (shownBlk.has(bk)) continue;
        shownBlk.add(bk); v = store.map[bk];
      }
      if (typeof v === 'string' && v) { for (const p of v.split(/\n{2,}/)) out.push(h('p', { class: b.head ? 'aitr-h' : '' }, p)); continue; }
      missing++;
      out.push(h('p', { class: 'aitr-orig' + (b.head ? ' aitr-h' : '') }, b.text));
    }
    const notes = [];
    if (state === 'busy') notes.push(h('span', { class: 'aitr-busy' }, `Çevriliyor… (${missing} paragraf)`));
    else if (state === 'error') notes.push(h('span', { class: 'aitr-errline' }, 'Çeviri yapılamadı: ' + String(extra).slice(0, 160)));
    if (missing && state !== 'busy') notes.push(h('button', { class: 'on', onclick: () => translatePage(true) }, missing === blocks.length ? 'Bu sayfayı çevir' : `Bu sayfayı çevir (${missing} paragraf eksik)`));
    body.replaceChildren(...out);
    setFoot(...notes);
    fit();
    setHead(c);
  }

  // Yanıtı işaretlere göre böl: ⟦1⟧ … ⟦2⟧ …
  function splitMarked(out, n) {
    const parts = String(out).split(/\s*⟦\s*(\d+)\s*⟧\s*/);
    const got = {};
    for (let i = 1; i + 1 < parts.length; i += 2) {
      const k = +parts[i], t = parts[i + 1].trim();
      if (k >= 1 && k <= n && t && !(k in got)) got[k] = t;
    }
    if (Object.keys(got).length === n) return Array.from({ length: n }, (_, i) => got[i + 1]);
    const paras = String(out).replace(/⟦\s*\d+\s*⟧/g, '').trim().split(/\n{2,}/).map(s => s.trim()).filter(Boolean);
    return paras.length === n ? paras : null;
  }

  async function request(c, model, id, todo) {
    const text = todo.length === 1 ? todo[0].text : todo.map((b, i) => `⟦${i + 1}⟧ ${b.text}`).join('\n\n');
    const src = sourceEn(c), tgt = langEn(c.target), req = { provider: c.provider, model, baseURL: c.baseURL, target: tgt, text };
    if (src) req.source = src;
    if (todo.length > 1) req.system = `You are a literary translator. Translate the user's text${src ? ' from ' + src : ''} into ${tgt}. The text is consecutive paragraphs of a book page; each paragraph starts with a marker like ⟦1⟧. Translate each paragraph separately and keep every marker exactly as it is at the start of its translated paragraph, separated by blank lines. The first and last paragraphs may be incomplete; translate them as they are. Output only the marked translations, with no preface or notes.`;
    const r = await App.api('aiTranslate', req)
      .catch(e => ({ error: String(e && e.message || e) }));
    if (!r || !r.text) return r || { error: 'Bilinmeyen hata.' };
    const parts = todo.length === 1 ? [String(r.text).trim()] : splitMarked(r.text, todo.length);
    const entries = {};
    if (parts) todo.forEach((b, i) => { entries[b.key] = parts[i]; });
    else {   // sayı tutmadı: bütün yanıtı tek kayıt olarak sakla, paragraflar ona yönlensin (veri kaybı yok)
      const bk = 'blk.' + hash(todo.map(b => b.key).join(','));
      entries[bk] = String(r.text).replace(/⟦\s*\d+\s*⟧\s*/g, '').trim();
      for (const b of todo) entries[b.key] = BLK + bk;
    }
    remember(id, entries);
    return { ok: true };
  }

  async function translatePage(force) {
    const cur = App.cur;
    if (!on || !cur) return;
    const id = ++seq, c = cfg(), model = modelOf(c, c.provider);
    if (cur.pdf) return paint('Sayfa çevirisi PDF kitaplarda kullanılamıyor.', true);
    setHead(c);
    const bookId = cur.entry.id;
    await loadStore(bookId);
    if (id !== seq || !on || App.cur !== cur) return;
    const blocks = pageBlocks();
    if (!blocks.length) return paint('Bu sayfada çevrilecek metin yok.', true);
    for (const b of blocks) b.key = pkey(c, b.text);
    const need = blocks.filter(b => !store.map[b.key]);
    if (!need.length) return paintBlocks(blocks, c);
    if (!force && !c.auto) return paintBlocks(blocks, c, 'ask');
    if (!keys[c.provider]) { await loadKeys(); if (id !== seq) return; }
    if (!keys[c.provider]) return nokey();
    if (!model) return paintBlocks(blocks, c, 'error', 'Model adı boş.');
    if (c.source && fold(langEn(c.source)) === fold(langEn(c.target))) return paintBlocks(blocks, c, 'error', 'Kaynak dil ile hedef dil aynı; çeviri ayarlarından birini değiştir.');
    paintBlocks(blocks, c, 'busy');
    const uniq = [...new Map(need.map(b => [b.key, b])).values()];
    const todo = uniq.filter(b => !inflight.has(b.key));
    const waits = uniq.filter(b => inflight.has(b.key)).map(b => inflight.get(b.key));
    if (todo.length) {
      const p = request(c, model, bookId, todo);
      for (const b of todo) inflight.set(b.key, p);
      p.finally(() => { for (const b of todo) if (inflight.get(b.key) === p) inflight.delete(b.key); });
      waits.push(p);
    }
    const res = await Promise.all(waits);
    if (id !== seq || !on || App.cur !== cur) return;   // eski sayfanın sonucu: önbelleğe yine de yazıldı
    const bad = res.find(r => r && r.error);
    if (bad && bad.error === 'nokey') return nokey();
    paintBlocks(blocks, c, bad ? 'error' : null, bad ? String(bad.error) : '');
  }
  function nokey() { show(false); popErr = NOKEY; renderPop(); pop.classList.remove('hidden'); }

  async function clearBook() {
    const cur = App.cur;
    if (!cur || cur.pdf) return;
    const id = cur.entry.id;
    await loadStore(id);
    const blank = {};
    for (const k of Object.keys(store.map)) blank[k] = '';   // boş değer = silinmiş (aiCachePut birleştirerek yazar)
    store.map = {};
    delete putQ[id];
    await App.api('aiCachePut', { id, clear: true, entries: blank }).catch(() => {});
    App.toast('Bu kitabın çevirileri silindi');
    noteSummary();
    if (on) translatePage(true);
  }

  const NOKEY = 'API anahtarı yok. Bu servis için anahtarını ekleyip "Kaydet"e bas.';
  function show(v) {
    on = v;
    if (on) mark.classList.add('hidden'); else setTimeout(markPage, 0);
    sheet.classList.toggle('hidden', !on);
    btn.classList.toggle('on', on);
    if (on) translatePage(true); else seq++;
  }

  // ---------- tüm kitabı çevir ----------
  // Bütün bölümler okunur, çevrilmemiş paragraflar toplu isteklerle (en çok 2 aynı anda) çevrilir.
  // Her parti hemen diske yazılır; duraklatılıp sonra kaldığı yerden devam eder (çevrilmiş olan tekrar gönderilmez).
  const PRICES = { 'claude-opus-5-5': [4, 20], 'claude-sonnet-5-5': [2, 10], 'claude-haiku-5-5': [0.10, 0.50] };   // $ / milyon token: giriş, çıkış
  const job = { state: 'idle', bookId: null, title: '', todo: [], done: 0, total: 0, err: '', plan: null };
  const BATCH_CHARS = 5000, BATCH_MAX = 30, PARALLEL = 2;
  async function bookBlocks(cur, c) {
    const out = [], seenKey = new Set();
    for (let i = 0; i < cur.spine.length; i++) {
      let d;
      try { d = new DOMParser().parseFromString(await App.xhrText(cur.spine[i].url), 'text/html'); } catch (e) { continue; }
      if (!d.body) continue;
      const seen = new Set(), w = d.createTreeWalker(d.body, 4 /* TEXT */);
      for (let n = w.nextNode(); n; n = w.nextNode()) {
        if (!/\S/.test(n.data)) continue;
        const b = blockOf(n);
        if (!b || seen.has(b)) continue;
        seen.add(b);
        const text = ownText(b);
        if (!/\p{L}|\p{N}/u.test(text)) continue;
        const key = pkey(c, text);
        if (seenKey.has(key)) continue;
        seenKey.add(key);
        out.push({ text, key, head: /^h\d$/i.test(b.localName) });
      }
    }
    return out;
  }
  function estimate(chars, c) {
    const model = modelOf(c, c.provider), price = c.provider === 'anthropic' ? PRICES[model] : null;
    const batches = Math.ceil(chars / BATCH_CHARS);
    const tin = Math.round(chars / 4 + batches * 220), tout = Math.round(chars / 4 * 1.5);   // çeviri çıktısı genelde daha çok token tutar
    return { tin, tout, usd: price ? (tin * price[0] + tout * price[1]) / 1e6 : null, model };
  }
  const fmtUsd = v => v < 0.01 ? '0,01 $\'dan az' : '~' + (v < 1 ? v.toFixed(2) : v < 10 ? v.toFixed(1) : Math.round(v)).toString().replace('.', ',') + ' $';
  const fmtK = n => n >= 1e6 ? (n / 1e6).toFixed(1).replace('.', ',') + ' milyon' : n >= 1000 ? Math.round(n / 1000) + ' bin' : String(n);
  function jobChanged() {
    if (!pop.classList.contains('hidden')) { renderPop(); const b = pop.querySelector('.aitr-book'); if (b) b.scrollIntoView({ block: 'nearest' }); }
    renderPrefsBox(); jobChip();
  }
  async function planBook() {
    const cur = App.cur, c = cfg();
    if (!cur || cur.pdf) return;
    if (!keys[c.provider]) await loadKeys();
    if (!keys[c.provider]) { popErr = NOKEY; return jobChanged(); }
    if (!modelOf(c, c.provider)) { popErr = 'Model adı boş.'; return jobChanged(); }
    if (c.source && fold(langEn(c.source)) === fold(langEn(c.target))) { popErr = 'Kaynak dil ile hedef dil aynı. Birini değiştir.'; return jobChanged(); }
    Object.assign(job, { state: 'planning', bookId: cur.entry.id, title: cur.entry.title || '', err: '', plan: null });
    jobChanged();
    await loadStore(cur.entry.id);
    const all = await bookBlocks(cur, c);
    if (job.state !== 'planning' || job.bookId !== cur.entry.id) return;
    const todo = all.filter(b => !store.map[b.key]);
    const chars = todo.reduce((a, b) => a + b.text.length, 0);
    job.plan = { all: all.length, todo, chars, est: estimate(chars, c), cfg: c };
    job.state = todo.length ? 'confirm' : 'done';
    job.done = all.length - todo.length; job.total = all.length;
    jobChanged();
  }
  async function runBook() {
    if (!job.plan || !['confirm', 'paused'].includes(job.state)) return;
    const { cfg: c } = job.plan, model = modelOf(c, c.provider), id = job.bookId;
    job.state = 'running'; job.err = '';
    jobChanged();
    // kalanlar: önbellekte olmayanlar (duraklatıp devam edince yapılanlar atlanır)
    const left = () => job.plan.todo.filter(b => !(store.id === id ? store.map[b.key] : done.has(b.key)));
    const done = new Set();
    const queue = [];
    let cur = [], n = 0;
    for (const b of left()) {
      if (cur.length && (n + b.text.length > BATCH_CHARS || cur.length >= BATCH_MAX)) { queue.push(cur); cur = []; n = 0; }
      cur.push(b); n += b.text.length;
    }
    if (cur.length) queue.push(cur);
    let failed = 0;
    const worker = async () => {
      while (queue.length && job.state === 'running' && job.bookId === id) {
        const part = queue.shift();
        let r = await request(c, model, id, part);
        if (r && r.error && r.error !== 'nokey') { await new Promise(t => setTimeout(t, 3000)); if (job.state === 'running') r = await request(c, model, id, part); }
        if (r && r.error) {
          queue.unshift(part);
          if (job.state === 'running') { job.state = 'paused'; job.err = r.error === 'nokey' ? NOKEY : String(r.error).slice(0, 200); }
          failed++;
          break;
        }
        for (const b of part) done.add(b.key);
        job.done += part.length;
        flush();   // her parti hemen diske
        jobChanged();
        if (on && App.cur && App.cur.entry.id === id) translatePage(false);   // açık sayfa da çevrildiyse göster
      }
    };
    await Promise.all(Array.from({ length: PARALLEL }, worker));
    if (job.bookId !== id) return;
    bookShare();
    if (job.state === 'running') { job.state = queue.length || failed ? 'paused' : 'done'; if (job.state === 'done') App.toast(`Kitap çevrildi: ${job.title}`); }
    jobChanged();
  }
  function pauseBook() { if (job.state === 'running') { job.state = 'paused'; jobChanged(); } }
  function cancelBook() { Object.assign(job, { state: 'idle', plan: null, err: '', done: 0, total: 0 }); jobChanged(); }
  // Çeviri açıkken sağ üstte küçük ilerleme yazısı
  function jobChip() {
    const show = job.state === 'running' && App.cur && App.cur.entry.id === job.bookId;
    chip.textContent = show ? `Kitap: %${Math.floor(job.done / Math.max(1, job.total) * 100)}` : '';
  }
  function bookBox() {
    const mk = (text, isOn, fn) => h('button', { class: isOn ? 'on' : '', onclick: fn }, text);
    const box = h('div', { class: 'aitr-book' }, h('h3', {}, 'Tüm kitap'));
    if (share && share.total && job.state !== 'running') box.append(h('p', { class: 'aitr-share' },
      share.done === share.total ? 'Bu kitabın tamamı çevrilmiş.' : share.done ? `Bu kitabın %${Math.max(1, Math.floor(share.done / share.total * 100))}'i çevrilmiş (${share.done} / ${share.total} paragraf). Çevrilmiş yerler tekrar gönderilmez.` : 'Bu kitabın henüz çevrilmiş yeri yok.'));
    const cur = App.cur, mine = cur && job.bookId === cur.entry.id;
    const bar = () => h('div', { class: 'aitr-prog' }, h('i', { style: `width:${Math.floor(job.done / Math.max(1, job.total) * 100)}%` }));
    const st = mine ? job.state : (job.state === 'running' || job.state === 'paused') ? 'other' : 'idle';
    if (st === 'other') box.append(h('p', { class: 'aitr-hint' }, `Şu an başka bir kitap çevriliyor: ${job.title} (%${Math.floor(job.done / Math.max(1, job.total) * 100)}).`));
    else if (st === 'idle') box.append(mk('Tüm kitabı çevir…', false, () => planBook()),
      h('p', { class: 'aitr-hint' }, 'Önce kitabın uzunluğuna göre tahmini ücret gösterilir; onaylamadan hiçbir şey gönderilmez.'));
    else if (st === 'planning') box.append(h('p', { class: 'aitr-hint' }, 'Kitap okunuyor, hesaplanıyor…'));
    else if (st === 'confirm') {
      const { est, chars, all, todo } = job.plan;
      const words = Math.round(chars / 6);
      box.append(h('p', {}, `${todo.length} paragraf (yaklaşık ${fmtK(words)} kelime) çevrilecek` + (all > todo.length ? `; ${all - todo.length} paragraf zaten çevrili.` : '.')),
        h('p', {}, est.usd != null ? `Tahmini ücret: ${fmtUsd(est.usd)} (${est.model}). Gerçek tutar biraz farklı olabilir.`
          : `Yaklaşık ${fmtK(est.tin)} giriş + ${fmtK(est.tout)} çıkış tokenı (${est.model}). Ücreti servisin fiyat sayfasından hesaplayabilirsin.`),
        h('div', { class: 'aitr-go' }, mk('Başlat', true, () => runBook()), mk('Vazgeç', false, cancelBook)));
    } else if (st === 'running') box.append(bar(), h('p', {}, `Çevriliyor: ${job.done} / ${job.total} paragraf. Okumaya devam edebilirsin.`),
      h('div', { class: 'aitr-go' }, mk('Duraklat', false, pauseBook)));
    else if (st === 'paused') box.append(bar(), h('p', {}, `Duraklatıldı: ${job.done} / ${job.total} paragraf.`),
      ...(job.err ? [h('p', { class: 'aitr-err' }, job.err)] : []),
      h('div', { class: 'aitr-go' }, mk('Devam et', true, () => runBook()), mk('Durdur', false, cancelBook)));
    else if (st === 'done') box.append(h('p', {}, `Tüm kitap çevrildi (${job.total} paragraf). Çeviriler kalıcı olarak kaydedildi.`),
      h('div', { class: 'aitr-go' }, mk('Tamam', false, cancelBook)));
    return box;
  }

  // ---------- model listesi ----------
  const modelState = {};   // `${sağlayıcı}|${adres}` → {state:'loading'|'ok'|'err', models}
  const mkey = (p, c) => p + '|' + (p === 'other' ? c.baseURL : '');
  function loadModels(p, force, rerender) {
    const c = cfg(), k = mkey(p, c);
    if (!keys[p] || (!force && modelState[k])) return;
    modelState[k] = { state: 'loading' };
    Promise.resolve().then(() => App.api('aiModels', { provider: p, baseURL: c.baseURL }))
      .then(r => {
        const ms = r && Array.isArray(r.models) ? r.models.map(m => typeof m === 'string' ? { id: m, name: m } : { id: String(m.id || ''), name: String(m.name || m.id || '') }).filter(m => m.id) : [];
        return ms.length ? { state: 'ok', models: ms } : { state: 'err', error: (r && r.error) || 'liste boş' };
      }, e => ({ state: 'err', error: String(e && e.message || e) }))
      .then(s => { modelState[k] = s; rerender(); });
  }

  // Üst çubuktaki düğme: çeviri ayarları + "Bu sayfayı çevir" açılır penceresi.
  const pop = h('div', { id: 'aitr-pop', class: 'hidden' });
  document.body.append(pop);
  pop.addEventListener('keydown', e => { if (e.key === 'Escape') { e.stopPropagation(); closePop(); } });
  let popErr = '';
  const mask = v => v.length > 12 ? `${v.slice(0, v.startsWith('sk-ant-') ? 7 : 4)}…${v.slice(-4)}` : '…' + v.slice(-2);
  function form(rerender, inPop) {
    const c = cfg(), p = c.provider, P = PROVIDERS[p];
    const row = (label, ...ctl) => h('div', { class: 'row' }, h('label', {}, label), h('div', { class: 'ctl' }, ctl));
    const mk = (text, isOn, fn) => h('button', { class: isOn ? 'on' : '', onclick: fn }, text);
    // Yalnızca yayılmayı durdur: varsayılan davranış (⌘V, ⌘A, sağ tık, yapıştırma) serbest kalsın.
    const input = (attrs, onchange) => { const i = h('input', { class: 'aitr-in', spellcheck: 'false', autocomplete: 'off', ...attrs }); i.addEventListener('keydown', e => { if (e.key !== 'Escape') e.stopPropagation(); }); if (onchange) i.addEventListener('change', () => onchange(i.value.trim())); return i; };
    const set = patch => { setCfg(patch); popErr = ''; rerender(); };
    const out = [row('Servis', ...Object.entries(PROVIDERS).map(([id, x]) => mk(x.name, id === p, () => set({ provider: id }))))];
    const cur = modelOf(c, p), ms = modelState[mkey(p, c)];
    loadModels(p, false, rerender);
    if (keys[p] && ms && ms.state === 'ok') {
      const list = ms.models.some(m => m.id === cur) || !cur ? ms.models : [{ id: cur, name: cur + ' (listede yok)' }, ...ms.models];
      const sel = h('select', { class: 'aitr-sel', title: 'Model' }, ...list.map(m => h('option', { value: m.id }, m.name && m.name !== m.id ? `${m.name} — ${m.id}` : m.id)));
      sel.value = cur;
      sel.addEventListener('keydown', e => e.stopPropagation());
      sel.addEventListener('change', () => set({ models: { ...c.models, [p]: sel.value } }));
      out.push(row('Model', sel, mk('Listeyi yenile', false, () => { loadModels(p, true, rerender); rerender(); })));
    } else {
      const note = !keys[p] ? 'Anahtarı kaydedince model listesi servisten alınır.'
        : ms && ms.state === 'loading' ? 'Model listesi alınıyor…'
        : 'Model listesi alınamadı; model adını kendin yazabilirsin.';
      out.push(row('Model', ...(P.models || []).map(([id, label]) => mk(label, cur === id, () => set({ models: { ...c.models, [p]: id } }))),
        input({ type: 'text', value: cur, placeholder: 'model adı' }, v => set({ models: { ...c.models, [p]: v } })),
        ...(keys[p] && ms && ms.state === 'err' ? [mk('Listeyi yenile', false, () => { loadModels(p, true, rerender); rerender(); })] : []),
        h('p', { class: 'aitr-hint' }, note)));
    }
    if (p === 'other') out.push(row('Servis adresi', input({ type: 'text', value: c.baseURL, placeholder: 'https://…/v1' }, v => set({ baseURL: v }))));
    const key = input({ type: 'password', placeholder: keys[p] ? (masks[p] ? `Kayıtlı: ${masks[p]} (değiştirmek için yenisini yaz)` : 'Anahtar kayıtlı ✓ (değiştirmek için yenisini yaz)') : P.keyHint });
    const saveKey = async () => {
      const v = key.value.trim();
      if (!v) return false;
      await App.api('aiSetKey', { provider: p, key: v });
      masks[p] = mask(v);
      key.value = '';
      delete modelState[mkey(p, cfg())];
      await loadKeys();
      return true;
    };
    const doSave = async () => { if (await saveKey()) { popErr = ''; App.toast('API anahtarı kaydedildi'); rerender(); } };
    key.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); doSave(); } });
    out.push(row('API anahtarı', key,
      mk('Kaydet', false, doSave),
      ...(keys[p] ? [mk('Sil', false, async () => { await App.api('aiSetKey', { provider: p, key: '' }); delete masks[p]; delete modelState[mkey(p, cfg())]; await loadKeys(); App.toast('API anahtarı silindi'); rerender(); })] : []),
      ...(keys[p] ? [h('p', { class: 'aitr-hint' }, masks[p] ? `Kayıtlı anahtar: ${masks[p]}` : 'Bu servis için anahtar kayıtlı.')] : [])));
    // Diller: yazınca süzülen liste (datalist); listede olmayan bir ad yazılırsa ("Diğer") olduğu gibi gönderilir.
    const src = input({ type: 'text', class: 'aitr-in lang', list: 'aitr-langs-src', value: c.source || '', placeholder: AUTO, title: 'Kaynak dil (boş = kitabın dili)' },
      v => set({ source: !v || fold(v) === fold(AUTO) || /^otomatik/i.test(v) ? '' : (langOf(v) ? langOf(v)[0] : v) }));
    const tgt = input({ type: 'text', class: 'aitr-in lang', list: 'aitr-langs', value: c.target, placeholder: 'Türkçe', title: 'Hedef dil' },
      v => set({ target: v ? (langOf(v) ? langOf(v)[0] : v) : 'Türkçe' }));
    for (const i of [src, tgt]) i.addEventListener('focus', () => i.select());
    const swap = mk('⇄', false, () => {
      const b = LANGS.find(x => x[2] === bookCode());
      set({ source: c.target, target: c.source || (b ? b[0] : 'İngilizce') });
    });
    swap.title = 'Kaynak ve hedef dili yer değiştir';
    swap.classList.add('aitr-swap');
    out.push(row('Kaynak dil → hedef dil', src, swap, tgt,
      h('p', { class: 'aitr-hint' }, 'Yazınca liste süzülür; listede olmayan bir dili de yazabilirsin (Diğer). Kaynak boşsa kitabın dili kullanılır.')));
    out.push(row('Sayfa çevirince', mk('Ben isteyince çevir', !c.auto, () => set({ auto: false })), mk('Her sayfayı kendiliğinden çevir', !!c.auto, () => set({ auto: true }))));
    if (!inPop) {
      const ctx = c.ctx === true;   // varsayılan kapalı: her kelime ücretli bir istek olur
      out.push(row('Seçilen kelimeye bağlamına göre anlam ver (yapay zekâ)', mk('Açık', ctx, () => set({ ctx: true })), mk('Kapalı', !ctx, () => set({ ctx: false })),
        h('p', { class: 'aitr-hint' }, 'Açıkken kelimeye her çift tıklayışta seçili servise kısa bir istek gider ve anahtarından ücret düşer. Sözlük anlamı ücretsizdir ve her zaman görünür.')));
    }
    if (inPop) {
      if (popErr) out.push(h('p', { class: 'aitr-err' }, popErr));
      out.push(h('div', { class: 'aitr-go' },
        mk('Bu sayfayı çevir', true, async () => {
          await saveKey();   // alana yazılıp kaydedilmemiş anahtarı da al
          if (!keys[cfg().provider]) { popErr = NOKEY; rerender(); return; }
          if (!modelOf(cfg(), cfg().provider)) { popErr = 'Model adı boş.'; rerender(); return; }
          if (cfg().source && fold(langEn(cfg().source)) === fold(langEn(cfg().target))) { popErr = 'Kaynak dil ile hedef dil aynı. Birini değiştir.'; rerender(); return; }
          closePop(); show(true);
        }),
        ...(on ? [mk('Özgün metne dön', false, () => { closePop(); show(false); })] : [])));
      if (App.cur && !App.cur.pdf) out.push(bookBox());
    } else if (App.cur && !App.cur.pdf) {
      // WKWebView'de confirm() yok: ikinci tıklamayla onay.
      let armed = false;
      const del = mk('Bu kitabın çevirilerini sil ve yeniden çevir', false, () => {
        if (!armed) {
          armed = true; del.textContent = 'Emin misin? Tekrar bas (yeniden çeviri ücret yazar)';
          setTimeout(() => { if (armed) { armed = false; del.textContent = 'Bu kitabın çevirilerini sil ve yeniden çevir'; } }, 3000);
          return;
        }
        armed = false; del.textContent = 'Bu kitabın çevirilerini sil ve yeniden çevir'; clearBook();
      });
      out.push(row('Bu kitabın çevirileri', del));
    }
    out.push(h('p', { class: 'hint' }, 'Sayfa, seçtiğin servise gönderilir; ücreti servis senin anahtarından alır. Çevrilen paragraflar bu kitapla birlikte saklanır; yazı boyutu ya da model değişse de aynı paragraf ikinci kez ücret yazmaz. Anahtar yalnızca bu bilgisayarda durur.' + (keyNote ? ' ' + keyNote : '')));
    return out;
  }
  const renderPop = () => pop.replaceChildren(h('h2', {}, 'Sayfa çevirisi'), ...form(renderPop, true));
  function closePop() { pop.classList.add('hidden'); }
  function openPop() { popErr = ''; bookShare(); return loadKeys().then(() => { renderPop(); pop.classList.remove('hidden'); }); }
  // Kitabın ne kadarının (seçili dil çiftinde) çevrildiği; kitap okunur, sonuç kitap+dil başına saklanır.
  const shareCache = {};
  let share = null;
  async function bookShare() {
    const cur = App.cur;
    if (!cur || cur.pdf) { share = null; return; }
    const c = cfg(), k = cur.entry.id + '|' + pkey(c, '');
    await loadStore(cur.entry.id);
    const all = shareCache[k] || (shareCache[k] = await bookBlocks(cur, c));
    if (App.cur !== cur) return;
    const done = all.filter(b => store.map[b.key]).length;
    share = { done, total: all.length };
    if (!pop.classList.contains('hidden') && job.state !== 'running') renderPop();
  }
  document.addEventListener('mousedown', e => { if (!pop.classList.contains('hidden') && !pop.contains(e.target) && !e.target.closest('#btn-aitr')) closePop(); });
  const btn = App.addToolButton({
    id: 'btn-aitr', title: 'Sayfayı çevir (yapay zekâ, kendi API anahtarınla)',
    icon: '<svg viewBox="0 0 20 20" width="20" height="20" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M2.5 5h8M6.5 3v2M4 5c.4 3 2.6 5.4 5.5 6.5M9 5c-.5 3.2-2.8 5.8-6 6.8M10.5 17l3.5-9 3.5 9M11.7 14h4.6"/></svg>',
    onclick: () => { if (pop.classList.contains('hidden')) openPop(); else closePop(); },
  });
  let pageT = 0;
  App.on('page', () => { if (on) { clearTimeout(pageT); pageT = setTimeout(() => translatePage(false), 350); } markPage(); });
  // Özgün metni okurken bu sayfanın çevirisi kayıtlıysa sağ üstte "文 Çevrildi" görünür; basınca ücretsiz açılır.
  const mark = h('button', { id: 'aitr-mark', class: 'hidden', title: 'Bu sayfanın çevirisi kayıtlı; göstermek ücretsizdir', onclick: () => show(true) });
  $('#stage').append(mark);
  let markT = 0;
  function markPage() {
    clearTimeout(markT);
    markT = setTimeout(async () => {
      const cur = App.cur;
      if (!cur || cur.pdf || on) return mark.classList.add('hidden');
      await loadStore(cur.entry.id);
      if (App.cur !== cur || on) return;
      const c = cfg(), blocks = pageBlocks();
      const n = blocks.filter(b => store.map[pkey(c, b.text)]).length;
      mark.textContent = !n ? '' : n === blocks.length ? '文 Çevrildi' : innerWidth < 700 ? `文 ${n}/${blocks.length}` : `文 Kısmen çevrildi (${n}/${blocks.length})`;
      mark.classList.toggle('hidden', !n);
    }, 250);
  }
  App.on('close', () => mark.classList.add('hidden'));   // hızlı sayfa çevirirken her sayfa için istek atma
  App.on('close', () => { closePop(); if (on) show(false); flush(); });
  App.on('open', () => {
    btn.classList.toggle('na', !!(App.cur && App.cur.pdf));
    if (App.cur && !App.cur.pdf) loadStore(App.cur.entry.id);
    else if (on) show(false);
  });
  App.on('frameclick', () => closePop());
  // Esc önce çeviriyi kapatır (üst çubuk ya da panel açıksa önce onlar kapanır), sonra kitap rafına döner.
  App.on('key', e => {
    if (e.key !== 'Escape' || !on || App.panelOpen() || App.reader.classList.contains('bar') || !pop.classList.contains('hidden')) return false;
    show(false);
    return true;
  });

  // ---------- ayarlar ----------
  let prefsBox = null;
  const renderPrefsBox = () => { if (prefsBox && prefsBox.isConnected) prefsBox.replaceChildren(...form(renderPrefsBox, false)); };
  App.on('prefs', el => {
    prefsBox = h('div', { id: 'aitr-prefs-box' });
    const anchor = [...el.children].find(n => n.tagName === 'H2' && /Sesli okuma/i.test(n.textContent));
    el.insertBefore(h('h2', { id: 'aitr-prefs', style: 'margin-top:26px' }, 'Yapay zekâ ile sayfa çevirisi'), anchor || null);
    el.insertBefore(prefsBox, anchor || null);
    renderPrefsBox();
  });
  // ---------- seçilen kelimenin bağlamdaki anlamı (alt şerit, translate.js kullanır) ----------
  const ctxOn = () => { const c = cfg(); return c.ctx === true && !!keys[c.provider]; };
  function sameLang(lang, target) {
    const l = String(lang || '').toLowerCase().split(/[-_]/)[0], t = fold(target);
    if (!l || !t) return false;
    if (codeOf(target)) return codeOf(target) === l;
    try { return fold(new Intl.DisplayNames(['tr'], { type: 'language' }).of(l)) === t || fold(new Intl.DisplayNames(['en'], { type: 'language' }).of(l)) === t; } catch (e) { return false; }
  }
  // Kullanılabilir mi? (ayar açık, anahtar var, kitap dili hedef dilden farklı)
  function ctxReady() {
    const cur = App.cur, c = cfg();
    return !!(cur && !cur.pdf && ctxOn() && keys[c.provider] && modelOf(c, c.provider) && !sameLang(cur.lang, c.target));
  }
  // → {text} | {error} | null (kullanılamıyor)
  async function contextMeaning(word, sentence) {
    if (!ctxReady()) return null;
    const cur = App.cur, c = cfg(), model = modelOf(c, c.provider), id = cur.entry.id, tgt = langEn(c.target);
    await loadStore(id);
    const k = 'w:' + hash(fold(tgt) + '|' + word + '|' + sentence);
    if (store.id === id && typeof store.map[k] === 'string') return { text: store.map[k], cached: true };
    const system = `You explain one word or short phrase as it is used in the given sentence. Reply in ${tgt} with one short line: the meaning in this context (a word or short phrase), then ' — ' and, only if useful, a very short note (part of speech or nuance). No preamble.`;
    const r = await App.api('aiTranslate', { provider: c.provider, model, baseURL: c.baseURL, target: tgt, text: `Sentence: «${sentence}»\nWord: «${word}»`, system, maxTokens: 200 })
      .catch(e => ({ error: String(e && e.message || e) }));
    if (r && r.text) {
      const t = String(r.text).trim().split('\n').map(s => s.trim()).filter(Boolean)[0] || '';
      if (!t) return { error: 'Servis boş yanıt döndürdü.' };
      const out = t.length > 240 ? t.slice(0, 240) + '…' : t;
      remember(id, { [k]: out });
      return { text: out };
    }
    return { error: (r && r.error) === 'nokey' ? 'API anahtarı yok.' : String((r && r.error) || 'Bilinmeyen hata.') };
  }

  const targetCode = () => codeOf(cfg().target) || '';
  // Ücretsiz çeviri (MyMemory) için dil kodları
  const langCodes = () => { const c = cfg(); return { from: (c.source && codeOf(c.source)) || bookCode() || 'en', to: codeOf(c.target) || 'tr' }; };
  const hasKey = () => !!keys[cfg().provider];
  // Seçilen cümle/paragraf çevirisi → {text, cached?} | {error} | null (anahtar yok)
  async function translateText(text) {
    const cur = App.cur;
    if (!cur) return null;   // PDF'te de: seçim metin katmanından gelir
    if (!keys[cfg().provider]) await loadKeys();
    const c = cfg(), model = modelOf(c, c.provider);
    if (!keys[c.provider]) return null;
    if (!model) return { error: 'Model adı boş (çeviri ayarları).' };
    const src = sourceEn(c), tgt = langEn(c.target), id = cur.entry.id;
    await loadStore(id);
    const k = 's:' + hash(fold(tgt) + '|' + (c.source ? fold(langEn(c.source)) : 'auto') + '|' + text);
    if (store.id === id && store.map[k]) return { text: store.map[k], cached: true };
    const req = { provider: c.provider, model, baseURL: c.baseURL, target: tgt, text, maxTokens: 1500,
      system: `You are a literary translator. Translate the user's text${src ? ' from ' + src : ''} into ${tgt}. It is a passage selected from a book and may be an incomplete sentence; translate it as it is. Output only the translation, with no preface, notes or quotation marks.` };
    if (src) req.source = src;
    const r = await App.api('aiTranslate', req).catch(e => ({ error: String(e && e.message || e) }));
    if (r && r.text) { const t = String(r.text).trim(); remember(id, { [k]: t }); return { text: t }; }
    if (r && r.error === 'nokey') return null;
    return { error: String((r && r.error) || 'Bilinmeyen hata.') };
  }
  window.Aitr = { contextMeaning, ctxReady, targetCode, langCodes, hasKey, translateText, LANGS, loadKeys, show, openPop, paint, get on() { return on; }, cfg, pageBlocks, splitMarked, get store() { return store; }, clearBook, modelState };
})();
