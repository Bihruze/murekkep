// Mürekkep — Windows (Electron) ana süreci. main.swift'in karşılığı: pencere, ink:// dosya sunucusu,
// JS köprüsü (komut kayıt sistemi), menü, test düzeneği (--snapshot). Sözleşme: WINDOWS.md
'use strict';
const { app, BrowserWindow, Menu, protocol, ipcMain, dialog, shell, screen, session } = require('electron');
// Çıktı borusu kapanmışsa (terminal kapandı, `| head`) console.log EPIPE fırlatır ve Electron bunu
// "Uncaught Exception" penceresiyle gösterir. Kapalı boruya yazmayı sessizce yok say.
for (const st of [process.stdout, process.stderr]) st && st.on && st.on('error', e => { if (!e || e.code !== 'EPIPE') throw e; });
const fs = require('fs');
const path = require('path');
const { fileURLToPath } = require('url');

// ---------- Komut satırı ----------
const argv = process.argv;
function arg(name) {
  const i = argv.indexOf(name);
  return i >= 0 && i + 1 < argv.length ? argv[i + 1] : null;
}
const VALUE_FLAGS = new Set(['--open', '--snapshot', '--delay', '--width', '--js', '--flipdemo', '--keys', '--js2', '--dblclick', '--drag', '--rclick', '--dbltap', '--longpress', '--click']);
const BOOK_EXTS = new Set(['.epub', '.pdf', '.txt', '.text', '.md', '.markdown']);
/** Komut satırındaki kitap dosyaları (Windows'ta "Birlikte aç" / dosya ilişkilendirme bu yoldan gelir). */
function bookArgs(list, cwd = process.cwd()) {
  const out = [];
  for (let i = 1; i < list.length; i++) {
    const a = list[i];
    if (typeof a !== 'string') continue;
    if (VALUE_FLAGS.has(a)) { i++; continue; }
    if (a.startsWith('-')) continue;
    // Linux masaüstü girdisi (Exec=… %U) dosyaları file:// adresi olarak verir ("file:///home/x/Kitap%20Ad%C4%B1.epub").
    let p = a;
    if (/^file:\/\//i.test(p)) { try { p = fileURLToPath(p); } catch { continue; } }
    // Göreli yol ikinci örneğin çalışma klasörüne göredir (ör. başka klasördeki bir komut isteminden "Murekkep kitap.epub").
    const f = path.resolve(cwd || process.cwd(), p);
    if ((BOOK_EXTS.has(path.extname(f).toLowerCase()) || require('./handlers/_convert').handles(f)) && fs.existsSync(f)) out.push(f);
  }
  return out;
}
const testing = argv.includes('--snapshot');
// Linux dalları. Yalnızca test (--snapshot --fakelinux): Mac'te çalışırken modüller Linux'taymış gibi davranır
// (ctx.platform; sayfa navigator.platform'u 'Linux x86_64' görür). Gerçek platform kodu process.platform'a bakar.
const platform = testing && argv.includes('--fakelinux') ? 'linux' : process.platform;

if (process.platform === 'linux') {
  // Chromium Linux'ta speechSynthesis'i speech-dispatcher'a ancak bu anahtarla bağlar; yoksa hiç ses çıkmaz
  // (getVoices() boş döner). speech-dispatcher kurulu değilse zararsız: ses listesi yine boş kalır.
  app.commandLine.appendSwitch('enable-speech-dispatcher');
  // Not: --no-sandbox burada bilerek EKLENMEZ. Wayland/X11 seçimi Electron 38+'da varsayılan olarak otomatiktir
  // (--ozone-platform-hint=auto); bu noktada değiştirilemez, gerekirse komut satırından verilir.
}

// ---------- Yollar ve durum ----------
const { supportDir, booksDir, isValidId, jsonSafe, writeAtomic, Store } = require('./lib/store');
const { buildMenu } = require('./lib/menu');

// Chromium'un kendi verisi (önbellek, localStorage…) de destek klasörüne gitsin; testte MUREKKEP_HOME'a.
app.setPath('userData', path.join(supportDir, 'electron'));

// Geliştirmede ../web, paketlenmiş uygulamada resources/web (electron-builder extraResources).
const webRoot = process.env.MUREKKEP_WEB
  ? path.resolve(process.env.MUREKKEP_WEB)
  : app.isPackaged ? path.join(process.resourcesPath, 'web') : path.join(__dirname, '..', 'web');

protocol.registerSchemesAsPrivileged([{
  scheme: 'ink',
  privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true },
}]);

if (!testing && !app.requestSingleInstanceLock()) {
  app.quit();
  process.exit(0);
}

// ---------- Bağlam (ctx) ----------
class ImportError extends Error {}

const store = new Store();
let win = null;
const handlers = new Map();     // ad → async (args, ctx) => sonuç
const fallbacks = new Map();    // yer tutucular: gerçek bir reg() aynı adı kaydederse onun yerini alır
const toolsMenu = [];           // Araçlar menüsü (Swift: Ext.menu)
const launchHooks = [];         // Swift: Ext.launch
const quitHooks = [];

const ctx = {
  app,
  get win() { return win; },
  supportDir, booksDir, store, webRoot, testing, platform,
  isValidId, jsonSafe, writeAtomic, ImportError, arg,
  log: (...a) => console.log(...a),

  /** yerel → JS: App.native(obj). Nesne JSON'a uygun hale getirilir (NaN → null). */
  toJS(obj) {
    if (win && !win.isDestroyed()) win.webContents.send('native', jsonSafe(obj));
  },

  /** Başka modüllerin doldurduğu kancalar (WINDOWS.md → "Kancalar"). */
  hooks: {
    /** (dosyaYolu, ctx) → kitaplık kaydı. Hata: throw new ctx.ImportError('Türkçe ileti'). */
    async importBook(file) {
      throw new ImportError(`İçe aktarma henüz hazır değil: ${path.basename(file)}`);
    },
    /** (id, sayfa0, yükseklikPx) → PNG Buffer | null  (ink://app/pdf/<id>/<n>?h=) */
    async pdfPage() { return null; },
  },

  /** Dosyaları kitaplığa ekler; son eklenen kaydı döndürür (Swift: importFiles). */
  async importFiles(paths) { return (await ctx.importFilesCounted(paths)).last; },

  /** Swift: importFilesCounted — son kayıt + başarılı içe aktarma sayısı. */
  async importFilesCounted(paths) {
    let last = null, count = 0;
    for (const p of paths) {
      try {
        const b = await ctx.hooks.importBook(p, ctx);
        if (b) { last = b; count++; }
      } catch (e) {
        if (e instanceof ImportError) ctx.toJS({ type: 'error', message: e.message });
        else { console.error('importBook:', p, e); ctx.toJS({ type: 'error', message: `Açılamadı: ${path.basename(p)}` }); }
      }
    }
    return { last, count };
  },

  /** Ekler ve sonuncuyu okuyucuda açar; birden çok dosyada "eklendi" bildirir (Swift: openFiles). */
  async openFiles(paths) {
    const { last: b, count: n } = await ctx.importFilesCounted(paths);
    if (b) ctx.toJS(n > 1 ? { type: 'added', count: n } : { type: 'open', book: b });
    if (win && !testing) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
  },

  /** Kitap seçme penceresi (çoklu seçim, epub/pdf/txt/md ve dönüştürülen biçimler); seçilenleri açar. */
  async openDocument() {
    const r = await dialog.showOpenDialog(win, {
      properties: ['openFile', 'multiSelections'],
      // Mac'te UTType("txt"/"md") .text ve .markdown'ı da kapsar; Windows süzgeci yalnızca yazılan uzantıları gösterir.
      // MOBI/AZW3, FB2, DOCX, ODT, RTF, HTML, CBZ… dönüştürücülerin listesinden (handlers/_convert.js).
      filters: [{ name: 'Kitaplar', extensions: ['epub', 'pdf', 'txt', 'text', 'md', 'markdown', ...require('./handlers/_convert').pickerExts()] }],
    });
    if (!r.canceled && r.filePaths.length) await ctx.openFiles(r.filePaths);
  },

  /** 'state' komutu ilk geldiğinde sayfa hazır sayılır; o ana kadar gelen dosyalar burada bekler. */
  ready: false,
  pending: [],

  addMenu(item) { toolsMenu.push({ title: String(item.title), cmd: String(item.cmd), key: item.key || '' }); },
  onLaunch(fn) { launchHooks.push(fn); },
  onQuit(fn) { quitHooks.push(fn); },
};

// ---------- Komut kayıt sistemi ----------
function reg(name, fn) {
  if (typeof name !== 'string' || typeof fn !== 'function') throw new TypeError('reg(ad, async (args, ctx) => sonuç)');
  if (handlers.has(name)) {
    console.error(`UYARI: '${name}' komutu ikinci kez kaydedilmek istendi (${reg.current}); ilk kayıt (${handlers.get(name).owner}) korunuyor.`);
    return;
  }
  fn.owner = reg.current;
  handlers.set(name, fn);
}
reg.fallback = (name, fn) => { fn.owner = reg.current; fallbacks.set(name, fn); };
reg.current = '';

function loadHandlers() {
  const dir = path.join(__dirname, 'handlers');
  const files = fs.readdirSync(dir).filter(f => f.endsWith('.js') && !f.startsWith('_')).sort((a, b) =>
    a === 'core.js' ? -1 : b === 'core.js' ? 1 : a.localeCompare(b));
  for (const f of files) {
    reg.current = f;
    try {
      const mod = require(path.join(dir, f));
      if (typeof mod !== 'function') { console.error(`UYARI: handlers/${f} bir işlev dışa aktarmıyor; atlandı.`); continue; }
      mod(reg, ctx);
    } catch (e) {
      console.error(`HATA: handlers/${f} yüklenemedi:`, e);
    }
  }
  reg.current = '';
}

// Çıkıştan önce bitmesi beklenen (diske yazan) komutlar; ağ istekleri (aiTranslate…) beklenmez.
const QUIT_WAIT = new Set(['aiCachePut', 'kvSet', 'update', 'settings', 'remove', 'notesExport']);
const inflight = new Set();

ipcMain.handle('api', async (event, msg) => {
  // Yalnızca ana çerçeveden (Swift: message.frameInfo.isMainFrame) ve {cmd: "..."} biçiminde.
  if (!win || event.sender !== win.webContents || !event.senderFrame || event.senderFrame.parent) return { err: 'bad message' };
  if (!msg || typeof msg !== 'object' || typeof msg.cmd !== 'string') return { err: 'bad message' };
  const fn = handlers.get(msg.cmd) || fallbacks.get(msg.cmd);
  if (!fn) return { err: 'unknown command' };   // Swift: replyHandler(nil, "unknown command")
  // Yazma komutları çıkışta yarım kalmasın (pagehide/beforeunload'da gönderilen çeviri belleği vb.): izlenir, 'will-quit' bekler.
  const p = Promise.resolve().then(() => fn(msg, ctx));
  if (QUIT_WAIT.has(msg.cmd)) { inflight.add(p); p.then(() => inflight.delete(p), () => inflight.delete(p)); }
  try {
    const v = await p;
    return { ok: v === undefined ? null : jsonSafe(v) };
  } catch (e) {
    const m = typeof e === 'string' ? e : (e && e.message) || String(e);
    if (!(e instanceof ImportError) && typeof e !== 'string') console.error(`api('${msg.cmd}') hatası:`, e);
    return { err: m };
  }
});

ipcMain.on('drop', (event, paths) => {
  if (!win || event.sender !== win.webContents || !Array.isArray(paths)) return;
  const files = paths.filter(p => typeof p === 'string' && p);
  if (files.length) ctx.openFiles(files);
});

// ---------- ink:// dosya sunucusu (Swift: InkScheme) ----------
const MIMES = {
  xhtml: 'application/xhtml+xml', xht: 'application/xhtml+xml',
  html: 'text/html', htm: 'text/html',
  css: 'text/css', js: 'text/javascript', json: 'application/json',
  svg: 'image/svg+xml', ncx: 'application/xml', opf: 'application/xml', xml: 'application/xml',
  png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp',
  ttf: 'font/ttf', otf: 'font/otf', woff: 'font/woff', woff2: 'font/woff2',
};
// Swift'te UTType'ın bulduğu yaygın diğer türler.
const MIMES_MORE = {
  txt: 'text/plain', text: 'text/plain', md: 'text/markdown', mjs: 'text/javascript', smil: 'application/smil+xml',
  bmp: 'image/bmp', ico: 'image/x-icon', tif: 'image/tiff', tiff: 'image/tiff', avif: 'image/avif',
  mp3: 'audio/mpeg', m4a: 'audio/mp4', wav: 'audio/wav', ogg: 'audio/ogg', mp4: 'video/mp4', webm: 'video/webm',
  pdf: 'application/pdf', eot: 'application/vnd.ms-fontobject',
};
const BOOK_CSP = "default-src ink: data: blob: 'unsafe-inline'; script-src 'none'; object-src 'none'";

function respond(status, data, mime, book = false) {
  const body = data || Buffer.alloc(0);
  const headers = { 'Content-Type': mime, 'Content-Length': String(body.length), 'Cache-Control': 'no-store' };
  if (book) headers['Content-Security-Policy'] = BOOK_CSP;   // kitap içeriği: betik ve dış ağ kapalı
  return new Response(status === 200 ? body : (body.length ? body : null), { status, headers });
}

const WIN_DEVICE = /^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)(\..*)?$/i;
const realRoot = p => { try { return fs.realpathSync(p); } catch { return null; } };

async function handleInk(req) {
  let url, comps;
  try {
    url = new URL(req.url);
    comps = decodeURIComponent(url.pathname).split('/').filter(Boolean);
  } catch { return respond(400, null, 'text/plain'); }
  if (comps.some(c => c.includes('\0'))) return respond(404, null, 'text/plain');
  // Windows aygıt adları (CON, NUL, COM1…; uzantılı da) her klasörde aygıta gider: bir kitap bağlantısı
  // "COM1"i okutup iş parçacığını kilitleyemesin. İçe aktarma bu adlarla dosya oluşturmaz.
  if (process.platform === 'win32' && comps.some(c => WIN_DEVICE.test(c))) return respond(404, null, 'text/plain');

  if (comps[0] === 'pdf' && comps.length === 3 && isValidId(comps[1]) && /^[+-]?\d+$/.test(comps[2])) {
    const hs = url.searchParams.get('h');
    let h = hs != null && hs.trim() !== '' ? Number(hs) : NaN;
    if (Number.isNaN(h)) h = 1400;
    h = Math.max(100, Math.min(h, 4400));
    let data = null;
    try { data = await ctx.hooks.pdfPage(comps[1], parseInt(comps[2], 10), h); } catch (e) { console.error('pdfPage:', e); }
    return data ? respond(200, Buffer.from(data), 'image/png') : respond(404, null, 'image/png');
  }

  let root, file, isBook = false;
  if (comps[0] === 'book' && comps.length >= 3 && isValidId(comps[1])) {
    root = path.join(booksDir, comps[1], 'content');
    file = path.join(root, ...comps.slice(2));
    isBook = true;
  } else {
    root = webRoot;
    file = path.join(root, ...(comps.length ? comps : ['index.html']));
  }
  // Sembolik bağları çöz: EPUB içindeki bir bağ (ör. "x -> /etc/hosts") ya da ../ kökün dışına çıkamasın.
  const r = realRoot(root);
  let f = realRoot(file);
  // Mac'te (APFS) dosya adları Unicode biçiminden bağımsızdır; NTFS'te değil: Mac'te sıkıştırılmış bir EPUB'da
  // "Bölüm.xhtml" ayrışık (NFD) kaydedilip OPF'te birleşik (NFC) yazılmış olabilir → öteki biçimi de dene.
  if (!f && isBook && /[^\x00-\x7f]/.test(file)) f = realRoot(file.normalize('NFC')) || realRoot(file.normalize('NFD'));
  // Linux'ta (ext4 vb.) dosya adları büyük/küçük harfe duyarlıdır; Mac ve Windows değil. OPF/bölümde "Images/Kapak.JPG"
  // yazıp arşive "images/kapak.jpg" koyan EPUB'lar orada sorunsuz açılır → bulunamazsa harf büyüklüğünden bağımsız ara.
  if (!f && isBook) f = foldedLookup(root, comps.slice(2));
  if (!r || !f || !f.startsWith(r + path.sep)) return respond(404, null, 'text/plain');
  let data;
  try { data = await fs.promises.readFile(f); } catch { return respond(404, null, 'text/plain'); }
  const ext = path.extname(f).slice(1).toLowerCase();
  let mime = MIMES[ext] || MIMES_MORE[ext] || 'application/octet-stream';
  if (!isBook && mime.startsWith('text/')) mime += '; charset=utf-8';
  // EPUB'larda .html uzantılı ama XHTML olan bölümler (Gutenberg EPUB2): text/html sunulursa
  // `<a id="x"/>` kapanmamış bağlantı sayılır. İçerik XHTML ve iyi biçimliyse XHTML olarak sun (Swift: looksXHTML).
  if (isBook && (ext === 'html' || ext === 'htm') && looksXHTML(data)) mime = 'application/xhtml+xml';
  return respond(200, data, mime, isBook);
}

/** root altında comps yolunu, her bileşende önce birebir, yoksa büyük/küçük harf ve Unicode biçiminden bağımsız
 *  (tek eşleşme) arar. Gerçek yol ya da null. Yalnızca birebir arama başarısız olunca çağrılır. */
function foldedLookup(root, comps) {
  const fold = s => s.normalize('NFC').toLocaleLowerCase('en-US');
  let dir = realRoot(root);
  if (!dir) return null;
  for (const c of comps) {
    if (c === '.' || c === '..') return null;
    let next = path.join(dir, c);
    if (!fs.existsSync(next)) {
      let names;
      try { names = fs.readdirSync(dir); } catch { return null; }
      const want = fold(c);
      const hits = names.filter(n => fold(n) === want);
      if (hits.length !== 1) return null;   // yok ya da belirsiz (ör. hem "a.png" hem "A.png")
      next = path.join(dir, hits[0]);
    }
    dir = next;
  }
  return realRoot(dir);
}

const PREDEFINED_ENTITIES = new Set(['amp', 'lt', 'gt', 'quot', 'apos']);
function looksXHTML(data) {
  const head = new TextDecoder('utf-8', { ignoreBOM: true }).decode(data.subarray(0, 1024));
  if (!(head.startsWith('<?xml') || head.includes('xmlns="http://www.w3.org/1999/xhtml"'))) return false;
  // NSXMLParser'ın iyi biçimlilik denetimi: iyi biçimli değilse XML ayrıştırıcısı sayfayı göstermez → HTML kalsın.
  let s;
  try { s = new TextDecoder('utf-8', { fatal: true }).decode(data); } catch { return false; }
  // Tanımsız adlı varlık (&nbsp; gibi) yalnızca dış DTD (PUBLIC/SYSTEM) bildirilmişse hoş görülür (libxml2 gibi).
  const doctype = /<!DOCTYPE[^>[]*?\b(PUBLIC|SYSTEM)\b/i.test(s);
  if (!doctype) {
    for (const m of s.matchAll(/&([A-Za-z_][\w.-]*);/g)) {
      if (!PREDEFINED_ENTITIES.has(m[1]) && !s.includes(`<!ENTITY ${m[1]} `)) return false;
    }
  }
  try { return require('fast-xml-parser').XMLValidator.validate(s) === true; } catch { return false; }
}

// ---------- Pencere ----------
const boundsFile = path.join(supportDir, 'window.json');   // Swift: setFrameAutosaveName

/** Pencere simgesi (PNG): paketlenmişse resources/icon.png, geliştirmede build/icon.png; yoksa null. */
function windowIcon() {
  if (windowIcon.v !== undefined) return windowIcon.v;
  const list = app.isPackaged ? [path.join(process.resourcesPath, 'icon.png')] : [];
  list.push(path.join(__dirname, 'build', 'icon.png'));
  windowIcon.v = list.find(f => { try { return fs.statSync(f).isFile(); } catch { return false; } }) || null;
  return windowIcon.v;
}

function createWindow() {
  const wa = screen.getPrimaryDisplay().workArea;
  const h = Math.min(980, wa.height - 40), w = Math.min(760, wa.width - 40);
  let bounds = { x: Math.round(wa.x + (wa.width - w) / 2), y: Math.round(wa.y + (wa.height - h) / 2), width: w, height: h };
  let maximize = false;
  if (!testing) {
    try {
      const j = JSON.parse(fs.readFileSync(boundsFile, 'utf8'));
      const b = { x: Math.round(j.x), y: Math.round(j.y), width: Math.round(j.width), height: Math.round(j.height) };
      if (Object.values(b).every(Number.isFinite)) {
        // Kayıtlı ekran artık yoksa (monitör söküldü / çözünürlük düştü) en yakın ekrana sığdır.
        const d = screen.getDisplayMatching(b).workArea;
        b.width = Math.min(b.width, d.width); b.height = Math.min(b.height, d.height);
        if (b.width >= 420 && b.height >= 480 && b.x < d.x + d.width - 50 && b.y < d.y + d.height - 50 && b.x + b.width > d.x + 50 && b.y >= d.y - 10) {
          b.y = Math.max(d.y, Math.min(b.y, d.y + d.height - b.height));   // başlık çubuğu ekranda kalsın
          bounds = b;
        }
      }
      maximize = j.maximized === true;
    } catch {}
  }
  const tw = Number(arg('--width'));
  if (arg('--width') && tw > 0) bounds = { x: wa.x + 20, y: wa.y + 20, width: Math.round(tw), height: h };

  win = new BrowserWindow({
    ...bounds,
    minWidth: 420, minHeight: 480,
    title: 'Mürekkep',
    // Linux'ta (X11) pencere/görev çubuğu simgesi buradan gelir; Windows'ta exe'nin, Mac'te paketin simgesi kullanılır.
    ...(process.platform === 'linux' && windowIcon() ? { icon: windowIcon() } : {}),
    backgroundColor: '#e4e2da',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      spellcheck: false,
      backgroundThrottling: !testing,   // test penceresi görünmez; zamanlayıcılar yavaşlamasın
      // Test: --fakewin → sayfa navigator.platform'u 'Win32' görür (Mac'te Windows kısayol yazımını denemek için; preload.js).
      // --fakelinux → 'Linux x86_64' (Linux yazı tipi listesi ve kısayol yazımı).
      additionalArguments: testing && argv.includes('--fakewin') ? ['--murekkep-fakewin']
        : testing && argv.includes('--fakelinux') ? ['--murekkep-fakelinux'] : [],
    },
  });
  const wc = win.webContents;
  win.on('page-title-updated', e => e.preventDefault());   // başlığı yalnızca 'title' komutu belirler
  // Swift: allowsMagnification = false (çerçeve hazır olmadan çağrılırsa söz reddedilir; her yüklemede yinele).
  wc.on('did-finish-load', () => { wc.setVisualZoomLevelLimits(1, 1).catch(() => {}); });

  // Uygulama dışına çıkan gezinmeleri engelle; ana çerçevedeki web bağlantılarını tarayıcıda aç.
  // (Kitap içindeki bağlantıları web/app.js zaten yakalayıp 'external' ile açıyor.)
  wc.on('will-frame-navigate', e => {
    const s = (e.url.split(':')[0] || '').toLowerCase();
    if (s === 'ink' || s === 'about') return;
    e.preventDefault();
    if (e.isMainFrame && ['http', 'https', 'mailto'].includes(s)) shell.openExternal(e.url).catch(err => console.error('openExternal:', err.message));
  });
  wc.setWindowOpenHandler(({ url }) => {
    const s = (url.split(':')[0] || '').toLowerCase();
    if (['http', 'https', 'mailto'].includes(s)) shell.openExternal(url).catch(err => console.error('openExternal:', err.message));
    return { action: 'deny' };
  });
  wc.on('will-attach-webview', e => e.preventDefault());
  // Sağ tık menüsü: Electron'da hiç yok (WKWebView'de sistem menüsü var). Yazı alanlarında (API anahtarı, arama,
  // not) Kes/Kopyala/Yapıştır, seçili kitap metninde Kopyala. Kelimeye sağ tık sözlüğü açar (dict.js; olay gelmez).
  wc.on('context-menu', (_e, p) => {
    const f = p.editFlags || {};
    const items = p.isEditable
      ? [{ label: 'Geri Al', role: 'undo', enabled: f.canUndo }, { type: 'separator' },
         { label: 'Kes', role: 'cut', enabled: f.canCut }, { label: 'Kopyala', role: 'copy', enabled: f.canCopy },
         { label: 'Yapıştır', role: 'paste', enabled: f.canPaste }, { type: 'separator' },
         { label: 'Tümünü Seç', role: 'selectAll', enabled: f.canSelectAll }]
      : p.selectionText && p.selectionText.trim() ? [{ label: 'Kopyala', role: 'copy' }] : [];
    if (!items.length) return;
    if (testing) { console.log('CONTEXTMENU: ' + items.filter(i => i.label).map(i => i.label + (i.enabled === false ? '(-)' : '')).join(', ')); return; }
    Menu.buildFromTemplate(items).popup({ window: win });
  });

  if (!testing) {
    win.once('ready-to-show', () => { if (maximize) win.maximize(); win.show(); });
    win.on('close', () => {
      // Büyütülmüş / simge durumundaki pencerede normal boyutlar (getNormalBounds) saklanır; büyütme ayrıca hatırlanır.
      try {
        if (!win.isFullScreen()) writeAtomic(boundsFile, JSON.stringify({ ...win.getNormalBounds(), maximized: win.isMaximized() }));
      } catch {}
    });
  }
  win.on('closed', () => { win = null; });
  wc.loadURL('ink://app/index.html').catch(e => console.error('loadURL:', e));
}

// ---------- Test düzeneği (Swift: runSnapshot) ----------
function out(line) { return new Promise(r => { try { process.stdout.write(line + '\n', () => r()); } catch (_) { r(); } }); }

// Yalnızca test (--snapshot): gerçek fare olayları. Sentetik dblclick yerel seçim oluşturmaz; bu yol oluşturur.
//   --dblclick x,y[,ara_ms]   sol tuşla çift tık (kelime seçimi; iki tık arası varsayılan 60 ms)
//   --drag x1,y1,x2,y2        sürükleyerek seçim      --rclick x,y   sağ tık (sözlük)
//   --click x,y               en sonda tek sol tık (ör. seçimin üstündeki düğme)
//   --dbltap x,y / --longpress x,y   dokunmatik çift dokunuş / uzun basma (CDP)
async function testMouse(wc) {
  const nums = a => { const v = (arg(a) || '').split(',').map(Number); return v.length >= 2 && v.every(Number.isFinite) ? v : null; };
  const wait = ms => new Promise(r => setTimeout(r, ms));
  const send = (type, x, y, button, clickCount) => wc.sendInputEvent({ type, x, y, button, clickCount });
  const d = nums('--dblclick'), g = nums('--drag'), r = nums('--rclick'), t = nums('--dbltap'), lp = nums('--longpress'), c = nums('--click');
  if (!d && !g && !r && !t && !lp && !c) return;
  if (t || lp) {   // dokunmatik ekran (CDP Input.synthesizeTapGesture)
    const [x, y] = t || lp;
    try {
      wc.debugger.attach('1.3');
      await wc.debugger.sendCommand('Input.synthesizeTapGesture', { x, y, tapCount: t ? 2 : 1, duration: t ? 50 : 900, gestureSourceType: 'touch' });
    } catch (e) { await out('TAP: ' + ((e && e.message) || e)); }
  }
  if (d) {
    const [x, y, gap = 60] = d;
    send('mouseMove', x, y);
    const jig = (dx, held) => wc.sendInputEvent({ type: 'mouseMove', x: x + dx, y, ...(held ? { button: 'left', modifiers: ['leftButtonDown'] } : {}) });
    send('mouseDown', x, y, 'left', 1); await wait(15); jig(1, true); await wait(15); send('mouseUp', x + 1, y, 'left', 1);
    jig(1); await wait(gap); jig(0);
    send('mouseDown', x, y, 'left', 2); await wait(15); jig(1, true); await wait(15); send('mouseUp', x + 1, y, 'left', 2); jig(1);
  }
  if (g) {
    const [x1, y1, x2, y2] = g;
    send('mouseMove', x1, y1); send('mouseDown', x1, y1, 'left', 1);
    for (let i = 1; i <= 8; i++) { await wait(20); wc.sendInputEvent({ type: 'mouseMove', x: x1 + (x2 - x1) * i / 8, y: y1 + (y2 - y1) * i / 8, button: 'left', modifiers: ['leftButtonDown'] }); }
    send('mouseUp', x2, y2, 'left', 1);
  }
  if (r) { const [x, y] = r; send('mouseMove', x, y); send('mouseDown', x, y, 'right', 1); await wait(30); send('mouseUp', x, y, 'right', 1); }
  if (c) { const [x, y] = c; await wait(700); send('mouseMove', x, y); send('mouseDown', x, y, 'left', 1); await wait(30); send('mouseUp', x, y, 'left', 1); }
  await wait(1200);
}

function runSnapshot(file, delay, js) {
  const wc = win.webContents;
  const watchdog = setTimeout(async () => { await out('SNAPSHOT: zaman aşımı'); app.exit(1); }, (delay + 30) * 1000);
  let started = false;
  wc.on('did-finish-load', () => {
    if (started) return;
    started = true;
    setTimeout(async () => {
      if (js) {
        try { await wc.executeJavaScript(js, true); } catch (e) { await out('JSERR: ' + ((e && e.message) || e)); }
        await new Promise(r => setTimeout(r, 1200));
      }
      await testMouse(wc);
      // --keys "Ctrl+R,Space,F11": gerçek tuş olayları (menü kısayolları, Chromium yakınlaştırma/yenileme denemeleri);
      // ardından --js2 çalışır (sonucu okumak için).
      const keys = arg('--keys');
      if (keys) {
        for (const spec of keys.split(',').filter(Boolean)) {
          const parts = spec.split('+'), mods = [];
          let key = parts.pop();
          if (key === '') key = 'Plus';
          for (const m of parts) mods.push({ Ctrl: 'control', Shift: 'shift', Alt: 'alt', Meta: 'meta', AltGr: 'altgraph' }[m] || m.toLowerCase());
          if (key === 'RightClick') {   // sağ tık (ortadaki noktaya ya da odaktaki öğeye)
            const r = await wc.executeJavaScript('(() => { const a = document.activeElement, b = a && a !== document.body ? a.getBoundingClientRect() : null; return b ? [b.x + 5, b.y + b.height / 2] : [innerWidth / 2, innerHeight / 2]; })()');
            for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: Math.round(r[0]), y: Math.round(r[1]), button: 'right', clickCount: 1 });
            await new Promise(r => setTimeout(r, 400));
            continue;
          }
          if (key === 'WheelUp' || key === 'WheelDown') {   // Ctrl+WheelUp: tekerlekle yakınlaştırma denemesi
            wc.sendInputEvent({ type: 'mouseWheel', x: 300, y: 300, deltaX: 0, deltaY: key === 'WheelUp' ? 120 : -120, modifiers: mods });
            await new Promise(r => setTimeout(r, 400));
            continue;
          }
          wc.sendInputEvent({ type: 'keyDown', keyCode: key, modifiers: mods });
          if (key.length === 1 || key === 'Space') wc.sendInputEvent({ type: 'char', keyCode: key === 'Space' ? ' ' : key, modifiers: mods });
          wc.sendInputEvent({ type: 'keyUp', keyCode: key, modifiers: mods });
          await new Promise(r => setTimeout(r, 400));
        }
        const js2 = arg('--js2');
        if (js2) { try { await wc.executeJavaScript(js2, true); } catch (e) { await out('JSERR: ' + ((e && e.message) || e)); } }
        await new Promise(r => setTimeout(r, 600));
      }
      let dbg;
      try { dbg = await wc.executeJavaScript('App.debug()'); } catch (e) { dbg = (e && e.message) || String(e); }
      await out('DEBUG: ' + (typeof dbg === 'string' ? dbg : JSON.stringify(dbg)));
      try {
        const img = await wc.capturePage();
        fs.writeFileSync(file, img.toPNG());
      } catch (e) { await out('SNAPSHOT: yazılamadı: ' + ((e && e.message) || e)); }
      clearTimeout(watchdog);
      await out('');
      app.quit();
    }, delay * 1000);
  });
}

// ---------- Uygulama yaşam döngüsü ----------
const first = arg('--open');
if (first) ctx.pending.push(path.resolve(first));
ctx.pending.push(...bookArgs(argv));

function openOrQueue(paths) {
  if (!paths.length) return;
  if (ctx.ready && win) ctx.openFiles(paths); else ctx.pending.push(...paths);
}
app.on('open-file', (e, p) => { e.preventDefault(); openOrQueue([p]); });   // macOS
app.on('second-instance', (_e, list, cwd) => {
  openOrQueue(bookArgs(Array.isArray(list) ? list : [], cwd));
  if (win) { if (win.isMinimized()) win.restore(); win.show(); win.focus(); }
});

if (testing && process.platform === 'darwin') app.setActivationPolicy('accessory');   // testte odağı çalma

app.whenReady().then(() => {
  protocol.handle('ink', handleInk);
  session.defaultSession.setPermissionRequestHandler((_wc, perm, cb) =>
    cb(['clipboard-sanitized-write', 'fullscreen'].includes(perm)));

  loadHandlers();
  buildMenu(ctx, toolsMenu);
  createWindow();
  for (const fn of launchHooks) { try { fn(ctx); } catch (e) { console.error('onLaunch:', e); } }

  const snap = arg('--snapshot');
  if (snap) {
    const d = Number(arg('--delay'));
    runSnapshot(path.resolve(snap), arg('--delay') && Number.isFinite(d) ? d : 3, arg('--js'));
  }
});

app.on('window-all-closed', () => app.quit());   // Swift: applicationShouldTerminateAfterLastWindowClosed
let quitWaited = false;
app.on('will-quit', e => {
  // Pencere kapanırken gönderilen yazmalar (ör. aitr.js flush → aiCachePut, async) bitmeden süreç ölmesin; en çok 5 sn.
  if (inflight.size && !quitWaited) {
    e.preventDefault();
    quitWaited = true;
    const cap = new Promise(r => setTimeout(r, 5000));
    Promise.race([Promise.allSettled([...inflight]), cap]).then(() => app.quit());
    return;
  }
  for (const fn of quitHooks) { try { fn(ctx); } catch (err) { console.error('onQuit:', err); } }
});
