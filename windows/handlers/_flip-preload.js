// Sayfa çevirme katmanı (handlers/flip.js session.registerPreloadScript ile ekler). main.swift PageFlip'in
// CALayer düzeninin CSS karşılığı: eski sayfanın görüntüsü (maskeli), serbest kenar gölgesi, kat gölgesi,
// sayfanın arka yüzü. Kat çizgisi f tüm katmanlarda doğrusal → her katman transform ile, aynı zamanlama
// eğrisiyle bileştiricide canlandırılır (ana iş parçacığı meşgulken de akıcı).
// sandbox: yalnızca electron'un ipcRenderer'ı kullanılabilir. Sayfa koduna hiçbir şey açılmaz.
'use strict';
const { ipcRenderer } = require('electron');

const EASE = 'cubic-bezier(0.45, 0.05, 0.35, 1)';   // Swift: CAMediaTimingFunction(0.45, 0.05, 0.35, 1)
let ov = null;        // {host, els, W, H, forward, spread}
let token = 0;
let timer = 0;

const ack = id => { if (id) ipcRenderer.send('flip:ack', id); };
const frames = n => new Promise(r => { const s = () => (--n <= 0 ? r() : requestAnimationFrame(s)); requestAnimationFrame(s); });

function cancel() {
  token++;
  clearTimeout(timer);
  if (ov) { ov.host.remove(); ov = null; }
}

/** f (kat çizgisinin x'i) için her katmanın transform'u — Swift apply(f) ile birebir. */
function transforms(o, f) {
  const { W, forward } = o;
  const mx = forward ? 2 * f - 2 * W : f;   // maske: ileri → sağ kenarı 2f−W'de, geri → sol kenarı f'de
  const lw = Math.max(0, W - f);
  return {
    clip: `translateX(${mx}px)`,
    snap: `translateX(${-mx}px)`,
    edge: `translateX(${2 * f - W - 46}px)`,           // sağ kenarı 2f−W'de (yaprağın serbest kenarı)
    fold: `translateX(${f}px)`,
    leaf: `translateX(${2 * f - W}px) scaleX(${W ? lw / W : 0})`,
  };
}

function apply(o, f) {
  const t = transforms(o, f);
  for (const k in t) o.els[k].style.transform = t[k];
}

function build(m) {
  const W = window.innerWidth, H = window.innerHeight;
  const [r, g, b] = Array.isArray(m.paper) && m.paper.length === 3 ? m.paper : [1, 1, 1];
  const lift = m.dark ? 0.07 : 0;
  const shade = k => `rgb(${[r, g, b].map(c => Math.round(Math.min(1, (c + lift) * k) * 255)).join(',')})`;
  const black = a => `rgba(0,0,0,${a})`;

  const host = document.createElement('murekkep-flip');
  host.setAttribute('style', 'all:initial !important; position:fixed !important; left:0 !important; top:0 !important;' +
    `width:${W}px !important; height:${H}px !important; z-index:2147483647 !important; pointer-events:none !important;` +
    'display:block !important; overflow:hidden !important; contain:strict !important;');
  const root = host.attachShadow({ mode: 'closed' });
  const abs = (w, extra = '') => `position:absolute;left:0;top:0;width:${w}px;height:${H}px;transform-origin:0 0;will-change:transform;${extra}`;

  const clip = document.createElement('div');
  clip.style.cssText = abs(W, 'overflow:hidden;');
  const snap = document.createElement('canvas');
  snap.width = m.width; snap.height = m.height;
  snap.style.cssText = abs(W);
  // BGRA → RGBA
  const src = m.bmp instanceof Uint8Array ? m.bmp : new Uint8Array(m.bmp);
  const n = m.width * m.height;
  const u = new Uint32Array(src.buffer.slice(src.byteOffset, src.byteOffset + n * 4));
  for (let i = 0; i < n; i++) { const p = u[i]; u[i] = (p & 0xff00ff00) | ((p >>> 16) & 0xff) | ((p & 0xff) << 16); }
  snap.getContext('2d').putImageData(new ImageData(new Uint8ClampedArray(u.buffer), m.width, m.height), 0, 0);
  clip.appendChild(snap);

  const edge = document.createElement('div');   // serbest kenarın alttaki sayfaya düşürdüğü gölge
  edge.style.cssText = abs(46, `background:linear-gradient(to right, ${black(0)}, ${black(m.dark ? 0.5 : 0.22)});`);
  const fold = document.createElement('div');    // kat çizgisinin yeni sayfaya düşürdüğü gölge
  fold.style.cssText = abs(90, `background:linear-gradient(to right, ${black(m.dark ? 0.55 : 0.26)} 0%, ${black(0.08)} 35%, ${black(0)} 100%);`);
  const leaf = document.createElement('div');    // sayfanın arka yüzü
  leaf.style.cssText = abs(W, `background:linear-gradient(to right, ${shade(0.90)} 0%, ${shade(1.02)} 22%, ${shade(0.97)} 82%, ${shade(0.78)} 100%);`);

  root.append(clip, edge, fold, leaf);   // Swift'teki katman sırası
  return { host, els: { clip, snap, edge, fold, leaf }, W, H, forward: !!m.forward, spread: !!m.spread };
}

async function prepare(m) {
  cancel();
  const t = token;
  let o;
  try { o = build(m); } catch (e) { console.error('flip:', e); return; }
  const demo = typeof m.demo === 'number' && Number.isFinite(m.demo) ? m.demo : null;
  apply(o, demo != null ? o.W * demo : o.forward ? o.W : (o.spread ? o.W / 2 : 0));
  (document.documentElement || document).appendChild(o.host);
  ov = o;
  o.demoHold = demo != null;   // test (--flipdemo): yarıda donmuş kare
  if (demo == null) timer = setTimeout(() => { if (token === t) cancel(); }, 3000);   // flipGo hiç gelmezse
  await frames(2);   // katman ekranda: artık alttaki içerik değişebilir
}

function go() {
  const o = ov;
  if (!o || o.demoHold) return;
  token++;
  clearTimeout(timer);
  const t = token;
  const { W, forward, spread } = o;
  const end = forward ? (spread ? W / 2 : 0) : W;
  const dur = spread ? 500 : 620;
  // Başlangıç: şu anki konum (prepare'deki), bitiş: end.
  const from = {};
  for (const k in o.els) from[k] = o.els[k].style.transform;
  const to = transforms(o, end);
  let last = null;
  for (const k in to) {
    o.els[k].style.transform = to[k];
    last = o.els[k].animate([{ transform: from[k] }, { transform: to[k] }], { duration: dur, easing: EASE });
  }
  const done = () => {
    if (token !== t || ov !== o) return;
    if (forward && spread) {
      // Swift: NSAnimationContext 0,14 sn alphaValue → 0
      o.host.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 140, easing: 'ease-in-out', fill: 'forwards' })
        .finished.then(() => { if (token === t) cancel(); }, () => { if (token === t) cancel(); });
    } else cancel();
  };
  last.finished.then(done, done);
  // Asılı kalma sigortası (pencere gizliyken animasyon zamanlayıcısı durabilir).
  timer = setTimeout(() => { if (token === t) cancel(); }, dur + 140 + 1500);
}

ipcRenderer.on('flip', async (_e, m) => {
  if (!m || typeof m !== 'object') return;
  try {
    if (m.op === 'clear') {
      const had = !!ov;
      cancel();
      if (had) await frames(2);   // katmansız kare bileştirilsin ki görüntüye girmesin
    } else if (m.op === 'prepare') {
      await prepare(m);
    } else if (m.op === 'go') {
      go();
    }
  } catch (e) { console.error('flip:', e); }
  ack(m.id);
});

// Boyut değişirse görüntü artık tutmaz (Swift katmanı esnetirdi; burada temizce kaldırılır).
window.addEventListener('resize', () => { if (ov && (window.innerWidth !== ov.W || window.innerHeight !== ov.H)) cancel(); });
