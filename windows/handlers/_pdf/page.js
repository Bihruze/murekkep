// Gizli PDF penceresinin betiği (handlers/_pdfutil.js yükler). pdf.js ile belge açar, sayfa çizer,
// metin çıkarır, arar. Ana süreç işlevleri executeJavaScript('PDFW.ad(...)') ile çağırır.
// Swift karşılıkları: InkScheme.render, pdfInfo/pdfTitle, pdfText, pdfSearch (main.swift).
import { getDocument, GlobalWorkerOptions, Util } from './pdfjs/build/pdf.mjs';

GlobalWorkerOptions.workerSrc = new URL('./pdfjs/build/pdf.worker.mjs', location.href).href;
const BASE = new URL('./pdfjs/', location.href).href;

// ---------- Belge önbelleği (en çok 3 belge) ----------
const docs = new Map();   // anahtar → Promise<PDFDocumentProxy>
const MAX_DOCS = 3;

function open(key) {
  let p = docs.get(key);
  if (p) { docs.delete(key); docs.set(key, p); return p; }   // en son kullanılan sona
  const task = getDocument({
    url: new URL('./doc/' + encodeURIComponent(key), location.href).href,
    cMapUrl: BASE + 'cmaps/', cMapPacked: true,
    standardFontDataUrl: BASE + 'standard_fonts/',
    wasmUrl: BASE + 'wasm/',
    iccUrl: BASE + 'iccs/',
    disableRange: true, disableStream: true,
    disableWorkerRendering: true,
    enableXfa: false,
    verbosity: 0,
  });
  p = task.promise;
  p.task = task;
  docs.set(key, p);
  p.catch(() => { if (docs.get(key) === p) docs.delete(key); });
  while (docs.size > MAX_DOCS) {
    const [k, old] = docs.entries().next().value;
    docs.delete(k);
    old.task.destroy().catch(() => {});
  }
  return p;
}

function forget(key) {
  const p = docs.get(key);
  if (p) { docs.delete(key); p.task.destroy().catch(() => {}); }
  return true;
}

async function page(doc, n) {
  if (!Number.isInteger(n) || n < 0 || n >= doc.numPages) return null;
  try { return await doc.getPage(n + 1); } catch { return null; }
}

// ---------- Metin ----------
// PDFKit'in page.string'ine yakın: parçalar art arda, satır sonlarında "\n".
async function lines(pg) {
  const tc = await pg.getTextContent();
  const out = [];
  let cur = '', size = 0;
  for (const it of tc.items) {
    if (typeof it.str !== 'string') continue;
    cur += it.str;
    if (it.str.trim()) {
      const t = it.transform || [];
      const s = Math.hypot(t[2] || 0, t[3] || 0) || it.height || 0;
      if (s > size) size = s;
    }
    if (it.hasEOL) { out.push({ text: cur, size }); cur = ''; size = 0; }
  }
  if (cur) out.push({ text: cur, size });
  return out;
}
const pageString = ls => ls.map(l => l.text).join('\n');

/** Swift pdfTitle: üst veri başlığı yoksa ilk sayfanın en büyük yazılı anlamlı satırı (en çok 120 karakter). */
async function titleOf(doc, meta) {
  const m = typeof meta === 'string' ? meta.trim() : '';
  if (m) return m;
  const pg = await page(doc, 0);
  if (!pg) return '';
  let ls;
  try { ls = await lines(pg); } catch { return ''; }
  let best = '', size = 0, used = 0;
  for (const l of ls) {
    if (used >= 4000) break;
    used += l.text.length + 1;
    const t = l.text.split(/\s+/).filter(Boolean).join(' ');
    if ((t.match(/\p{L}/gu) || []).length < 3 || t.toLowerCase().startsWith('arxiv:')) continue;   // arXiv kenar damgası
    if (!best || l.size > size + 0.5) { best = t; size = l.size; }
  }
  const chars = Array.from(best);
  return chars.length > 120 ? chars.slice(0, 119).join('') + '…' : best;
}

async function metaOf(doc) {
  let info = {};
  try { info = (await doc.getMetadata()).info || {}; } catch {}
  const str = v => (typeof v === 'string' ? v : '');
  return { info, title: await titleOf(doc, str(info.Title)), author: str(info.Author) };
}

// ---------- Komutlar ----------

/** pdfInfo: {pages, title, author, outline:[{label, page, level}]} */
async function info(key) {
  const doc = await open(key);
  const { title, author } = await metaOf(doc);
  const outline = [];
  let items = null;
  try { items = await doc.getOutline(); } catch {}
  const pageOf = async dest => {
    try {
      if (typeof dest === 'string') dest = await doc.getDestination(dest);
      if (!Array.isArray(dest) || dest.length === 0) return null;
      const ref = dest[0];
      if (Number.isInteger(ref)) return ref >= 0 && ref < doc.numPages ? ref : null;
      if (ref && typeof ref === 'object') return await doc.getPageIndex(ref);
    } catch {}
    return null;
  };
  const walk = async (list, level) => {
    for (const c of list || []) {
      if (typeof c.title === 'string' && c.dest != null) {
        const pg = await pageOf(c.dest);
        if (pg != null) outline.push({ label: c.title, page: pg, level });
      }
      if (outline.length < 3000 && c.items && c.items.length) await walk(c.items, level + 1);
    }
  };
  if (items) await walk(items, 0);
  return { pages: doc.numPages, title, author, outline };
}

/** İçe aktarma yardımcısı: {pages, title, author}; title üst veriden ya da ilk sayfadan ('' olabilir). */
async function meta(key) {
  const doc = await open(key);
  const { title, author } = await metaOf(doc);
  return { pages: doc.numPages, title, author };
}

/** pdfText: verilen sayfaların metni, her birinin ardından bir boşluk. */
async function text(key, pages) {
  const doc = await open(key);
  let out = '';
  for (const n of pages) {
    const pg = await page(doc, n);
    let s = '';
    if (pg) { try { s = pageString(await lines(pg)); } catch {} }
    out += s + ' ';
  }
  return out;
}

// Büyük/küçük harf ve aksan duyarsız eşleme için katlama: NFKD (ﬁ → fi), birleşik işaretler atılır,
// küçük harf, ı → i, boşluk dizileri tek boşluk. `map[i]` katlanmış i. karakterin özgün metindeki yeri.
function fold(s, withMap) {
  let out = '';
  const map = withMap ? [] : null, end = withMap ? [] : null;
  let i = 0, space = false;
  for (const ch of s) {
    const at = i;
    i += ch.length;
    if (/\s/.test(ch)) {
      if (!space && out) { out += ' '; if (map) { map.push(at); end.push(i); } }
      space = true;
      continue;
    }
    space = false;
    const f = ch.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/ı/g, 'i');
    for (let k = 0; k < f.length; k++) { out += f[k]; if (map) { map.push(at); end.push(i); } }
  }
  return { s: out, map, end };
}

/** pdfSearch: en çok 300 sonuç, [{page, hit, text}] — text: eşleşmenin 40 karakter öncesi + 50 karakter sonrası. */
async function search(key, q) {
  const doc = await open(key);
  const fq = fold(q, false).s.trim();
  const hits = [];
  if (!fq) return hits;
  for (let n = 0; n < doc.numPages && hits.length < 300; n++) {
    const pg = await page(doc, n);
    if (!pg) continue;
    let orig;
    try { orig = pageString(await lines(pg)); } catch { continue; }
    const f = fold(orig, true);
    let from = 0;
    while (hits.length < 300) {
      const k = f.s.indexOf(fq, from);
      if (k < 0) break;
      from = k + fq.length;
      const s = f.map[k], e = f.end[k + fq.length - 1];
      const nl = x => x.replace(/[\r\n]/g, ' ');
      hits.push({ page: n, hit: nl(orig.slice(s, e)), text: nl(orig.slice(Math.max(0, s - 40), Math.min(orig.length, e + 50))) });
    }
  }
  return hits;
}

/** pdfWords: sayfanın metin parçaları ve kutuları, çizilen görüntüye (cropBox + döndürme) göre 0…1, sol üst köşeden.
 *  {w, h, items:[{t, x, y, w, h, r?}]} (r: 90/180/270, yazı yönü) — pdf.js parçaları (çoğunlukla satır ya da yazı tipi değişene kadar bir koşu). */
async function words(key, n) {
  const doc = await open(key);
  const pg = await page(doc, n);
  const out = { w: 0, h: 0, items: [] };
  if (!pg) return out;
  const vp = pg.getViewport({ scale: 1 });
  const W = vp.width, H = vp.height;
  if (!(W > 0 && H > 0)) return out;
  out.w = W; out.h = H;
  let tc;
  try { tc = await pg.getTextContent(); } catch { return out; }
  const r4 = v => Math.round(v * 10000) / 10000;
  // Sözcük konumları için belgenin kendi yazı tipleri (pdf.js onları çizimde FontFace olarak yükler). Sayfa henüz
  // çizilmediyse yazı tipleri yoktur: küçük bir çizimle yüklet. Yine yoksa genel aile (serif/sans-serif) ile kestirilir.
  const names = [...new Set(tc.items.filter(i => i.str && i.str.trim()).map(i => i.fontName))];
  const loaded = nm => { try { return document.fonts.check(`10px "${nm}"`); } catch { return false; } };
  if (names.length && !names.every(loaded)) {
    try {
      const v = pg.getViewport({ scale: 24 / H }), cv = document.createElement('canvas');
      cv.width = Math.max(1, Math.ceil(v.width)); cv.height = Math.max(1, Math.ceil(v.height));
      await pg.render({ canvasContext: cv.getContext('2d'), canvas: cv, viewport: v }).promise;
    } catch {}
  }
  const mctx = document.createElement('canvas').getContext('2d');
  const measure = (str, it) => {
    const st = (tc.styles && tc.styles[it.fontName]) || {};
    mctx.font = loaded(it.fontName) ? `100px "${it.fontName}", ${st.fontFamily || 'sans-serif'}` : `100px ${st.fontFamily || 'sans-serif'}`;
    return mctx.measureText(str).width;
  };
  for (const it of tc.items) {
    if (typeof it.str !== 'string' || !it.str.trim() || out.items.length >= 12000) continue;
    const st = (tc.styles && tc.styles[it.fontName]) || {};
    const m = Util.transform(vp.transform, it.transform);
    const fh = Math.hypot(m[2], m[3]);   // yazı yüksekliği (görünüm birimi)
    if (!(fh > 0)) continue;
    const asc = st.ascent ? st.ascent : st.descent ? 1 + st.descent : 0.8;   // pdf.js metin katmanıyla aynı varsayım
    // Yazının yönü ve uzunluğu: yatay yazıda it.width (metin uzayı), dikeyde it.height.
    const len = (st.vertical ? it.height : it.width) * Math.hypot(vp.transform[0], vp.transform[1]);
    const ang = Math.atan2(m[1], m[0]);
    const c = Math.cos(ang), s = Math.sin(ang);
    // Taban çizgisi başı (m[4], m[5]); "yukarı" yönü (s, -c) çarpı yükseklik. Dört köşenin eksen hizalı kutusu.
    const ux = s * fh, uy = -c * fh;
    const x0 = m[4] + ux * asc, y0 = m[5] + uy * asc;                 // sol üst
    const xs = [x0, x0 + c * len, x0 - ux, x0 + c * len - ux], ys = [y0, y0 + s * len, y0 - uy, y0 + s * len - uy];
    const L = Math.min(...xs), T = Math.min(...ys), R = Math.max(...xs), B = Math.max(...ys);
    if (!(R - L > 0 && B - T > 0) || R < 0 || B < 0 || L > W || T > H) continue;
    const deg = ((Math.round(ang * 2 / Math.PI) % 4) + 4) % 4 * 90;   // yazı yönü, saat yönünde (y aşağı)
    const toks = it.str.match(/\S+|\s+/g) || [];
    if (deg || st.vertical || toks.length < 2) {
      const item = { t: it.str, x: r4(L / W), y: r4(T / H), w: r4((R - L) / W), h: r4((B - T) / H) };
      if (deg) item.r = deg;
      out.items.push(item);
      continue;
    }
    // Yatay koşuyu sözcüklere böl: sözcük genişlikleri yazı tipinden ölçülür, kalan uzunluk boşluklara paylaştırılır
    // (iki yana yaslı satırda aralıklar değişkendir). Tutmazsa her şey orantılı ölçeklenir.
    const ws = toks.map(t => measure(t, it));
    const sp = toks.map(t => /^\s/.test(t));
    const wordSum = ws.reduce((a, w, i) => a + (sp[i] ? 0 : w), 0), spaceN = toks.reduce((a, t, i) => a + (sp[i] ? t.length : 0), 0);
    const hs = Math.hypot(m[0], m[1]) / fh;   // yatay ölçek (Tz)
    let k = fh / 100 * hs, gap = spaceN ? (len - wordSum * k) / spaceN : 0;
    if (!loaded(it.fontName) || !(gap >= 0) || gap > fh * 3) { const tot = ws.reduce((a, b) => a + b, 0); k = tot > 0 ? len / tot : 0; gap = null; }
    let pos = L;
    toks.forEach((t, i) => {
      const w = sp[i] && gap != null ? gap * t.length : ws[i] * k;
      if (!sp[i] && w > 0 && out.items.length < 12000) out.items.push({ t, x: r4(pos / W), y: r4(T / H), w: r4(w / W), h: r4((B - T) / H) });
      pos += w;
    });
  }
  return out;
}

/** Sayfa görüntüsü: cropBox + döndürme, beyaz zemin, yüksekliği `height` px; gri tonlu bayt dizisi döner. */
async function render(key, n, height) {
  const doc = await open(key);
  const pg = await page(doc, n);
  if (!pg) return null;
  const v1 = pg.getViewport({ scale: 1 });   // view = cropBox; döndürme dahil
  if (!(v1.width > 0 && v1.height > 0)) return null;
  const scale = height / v1.height;
  const w = Math.round(v1.width * scale), h = Math.round(height);
  if (w < 1 || h < 1 || w > 20000) return null;
  const vp = pg.getViewport({ scale });
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const c2 = canvas.getContext('2d', { alpha: false, willReadFrequently: true });
  c2.fillStyle = '#ffffff';
  c2.fillRect(0, 0, w, h);
  // Yuvarlama yüzünden tuval görünümden bir piksel farklı olabilir: tam sığdır.
  const transform = [w / vp.width, 0, 0, h / vp.height, 0, 0];
  try {
    await pg.render({ canvasContext: c2, canvas, viewport: vp, transform, background: '#ffffff' }).promise;
  } finally { pg.cleanup(); }
  const rgba = c2.getImageData(0, 0, w, h).data;
  const gray = new Uint8Array(w * h);
  for (let i = 0, j = 0; j < gray.length; i += 4, j++) {
    gray[j] = (rgba[i] * 299 + rgba[i + 1] * 587 + rgba[i + 2] * 114 + 500) / 1000;
  }
  canvas.width = canvas.height = 0;
  return { w, h, gray };
}

window.PDFW = { info, meta, text, search, words, render, forget };
