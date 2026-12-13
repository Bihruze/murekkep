// Klasör izleme: seçilen klasöre bırakılan kitaplar rafa kendiliğinden eklenir.  (Swift: ext/Watch.swift)
//
// kv["watch.path"]     izlenen klasörün yolu (yoksa izleme kapalı)
// kv["watch.seen"]     yol → {m: değişiklik zamanı (sn), s: boyut, id?: kitap kimliği, a?: bu taramayla eklendi, err?: içe aktarılamadı}
// kv["watch.lastScan"] son taramanın zamanı (epoch saniye)
//
// FSEvents yerine fs.watch (özyinelemeli) + yedek periyodik tarama: Windows'ta ağ sürücüsü / UNC / OneDrive
// klasörlerinde fs.watch olay kaçırabilir ya da sessizce durabilir. Klasör silinip geri gelirse izleyici yeniden kurulur.
// Kısmen yazılmış dosyalar: değişiklik zamanı yeniyse ya da güvenilmezse (gelecekte, ağ saati kaymış) boyut ve zamanın
// `settle` saniye boyunca değişmemesi beklenir. Dosya hâlâ kilitliyse (EBUSY…) kayda geçmez, sonra yeniden denenir.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { app, dialog } = require('electron');

const bookExts = new Set(['epub', 'pdf', 'txt', 'md']);
const partialExts = new Set(['download', 'crdownload', 'part', 'partial']);
const maxDepth = 3;            // alt klasör derinliği
const maxEntries = 100000;     // tek taramada bakılacak en çok öğe
const settle = 2.0;            // bu kadar saniyedir değişmeyen dosya "inmiş" sayılır
const debounce = 1.5;
const maxLinuxDirs = 2000;     // Linux: en çok bu kadar klasör izlenir (inotify)
const win32 = process.platform === 'win32';
const transientCodes = new Set(['EBUSY', 'EPERM', 'EACCES', 'EAGAIN', 'EMFILE', 'ENFILE', 'ETIMEDOUT', 'EIO', 'UNKNOWN']);

const extOf = p => path.extname(p).slice(1).toLowerCase();

module.exports = (reg, ctx) => {
  const { store } = ctx;

  let watcher = null;
  let root = '';               // izleyicinin kurulduğu (gerçek) kök yol
  let gen = 0;                 // klasör her değiştiğinde artar; eski taramalar kendini iptal eder
  let scanning = false;
  let again = false;
  let waiters = [];
  let pendingTimer = null;
  let firstEvent = null;
  let pollTimer = null;
  let quitting = false;
  let warnedNoImport = false;
  const obs = new Map();       // yol → {s, m, t}: boyut kararlılığı için son gözlem (yalnızca bellekte)

  // ---------- Durum ----------

  function curPath() {
    const p = store.kv['watch.path'];
    return typeof p === 'string' && p ? p : null;
  }

  /** Gerçek yol (sembolik bağlar / bağlantı noktaları çözülmüş). */
  function canonical(p) {
    try { return fs.realpathSync.native(p); } catch { return p; }
  }

  function seenMap() {
    const s = store.kv['watch.seen'];
    return s && typeof s === 'object' && !Array.isArray(s) ? s : {};
  }

  function isDirectory(p) {
    try { return fs.statSync(p).isDirectory(); } catch { return false; }
  }

  const withSep = p => (p.endsWith(path.sep) ? p : p + path.sep);

  /** Swift: abbreviatingWithTildeInPath (Windows'ta tam yol gösterilir). */
  function display(p) {
    if (win32) return p;
    const home = os.homedir();
    if (home && (p === home || p.startsWith(withSep(home)))) return '~' + p.slice(home.length);
    return p;
  }

  function status() {
    const p = curPath();
    if (!p) return { path: null, display: '', exists: false, count: 0, lastScan: null, scanning: false };
    const ids = new Set(store.books.map(b => b && b.id).filter(x => typeof x === 'string'));
    const prefix = withSep(p);
    const mine = new Set();
    for (const [file, rec] of Object.entries(seenMap())) {
      if (file.startsWith(prefix) && rec && rec.a === true && typeof rec.id === 'string' && ids.has(rec.id)) mine.add(rec.id);
    }
    const ls = store.kv['watch.lastScan'];
    return {
      path: p,
      display: display(p),
      exists: isDirectory(p),
      count: mine.size,
      lastScan: typeof ls === 'number' ? ls : null,
      scanning,
    };
  }

  function setPath(p) {
    gen += 1;
    stopWatcher();
    clearTimeout(pendingTimer); pendingTimer = null; firstEvent = null;
    obs.clear();
    if (p) {
      if (p !== curPath()) delete store.kv['watch.lastScan'];
      store.kv['watch.path'] = p;
      startWatcher(p);
    } else {
      delete store.kv['watch.path'];
      delete store.kv['watch.lastScan'];
    }
    store.save();
    startPoll();
  }

  // ---------- İzleme (fs.watch) ----------

  function startWatcher(p) {
    stopWatcher();
    root = canonical(p);
    if (!isDirectory(root)) return;            // klasör yok: periyodik tarama geri gelince kurar
    if (ctx.platform === 'linux') { watcher = linuxWatcher(root); return; }
    try {
      const w = fs.watch(root, { recursive: true, persistent: false }, (_type, name) => {
        if (name == null || relevant(path.join(root, String(name)))) schedule(debounce);
      });
      w.on('error', () => {                     // kök silindi / ağ bağlantısı koptu
        if (watcher === w) { stopWatcher(); schedule(debounce); }
      });
      watcher = w;
    } catch {
      watcher = null;                           // desteklenmiyor: yalnızca periyodik tarama
    }
  }

  /** Linux: Node'un özyinelemeli fs.watch'u (inotify) tüm ağacı derinlik sınırı olmadan, gizli klasörler (.git,
   *  .cache…) dahil açılışta eşzamanlı dolaşır ve her klasöre bir inotify izi koyar: ev klasörü gibi büyük bir seçimde
   *  arayüz donar ya da fs.inotify.max_user_watches dolar (ENOSPC). Burada yalnızca taranan klasörler (kök + maxDepth,
   *  gizliler ve kitap/uygulama klasörleri hariç; en çok maxLinuxDirs) özyinelemesiz izlenir; her taramadan sonra
   *  liste yenilenir (yeni alt klasörler eklenir). Kök izi koparsa (klasör silindi) periyodik tarama yeniden kurar. */
  function linuxWatcher(top) {
    const dirs = new Map();                     // klasör → FSWatcher
    let closed = false;
    const self = {
      close() { closed = true; for (const w of dirs.values()) { try { w.close(); } catch {} } dirs.clear(); },
      refresh() {
        if (closed) return;
        const want = new Set(), skip = canonical(ctx.supportDir);
        let n = 0;
        const walk = (dir, level) => {
          if (want.size >= maxLinuxDirs) return;
          want.add(dir);
          if (level >= maxDepth) return;
          let ents;
          try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
          for (const e of ents) {
            if (++n > maxEntries || want.size >= maxLinuxDirs) return;
            if (!e.isDirectory() || e.name.startsWith('.')) continue;
            const ext = extOf(e.name), full = path.join(dir, e.name);
            if (partialExts.has(ext) || bookExts.has(ext) || ext === 'app' || full === skip) continue;
            walk(full, level + 1);
          }
        };
        walk(top, 0);
        for (const [d, w] of dirs) if (!want.has(d)) { try { w.close(); } catch {} dirs.delete(d); }
        for (const d of want) {
          if (dirs.has(d)) continue;
          try {
            const w = fs.watch(d, { persistent: false }, (_type, name) => {
              if (name == null || relevant(path.join(d, String(name)))) schedule(debounce);
            });
            w.on('error', () => {
              try { w.close(); } catch {}
              if (dirs.get(d) === w) dirs.delete(d);
              if (d === top && watcher === self) { stopWatcher(); schedule(debounce); }   // kök gitti
              else schedule(debounce);
            });
            dirs.set(d, w);
          } catch (e) {
            if (d === top) { self.close(); if (watcher === self) watcher = null; return; }   // kök izlenemiyor: yalnızca tarama
            if (e && e.code === 'ENOSPC') break;   // inotify sınırı: kalanlar periyodik taramayla
          }
        }
      },
      get size() { return dirs.size; },
    };
    self.refresh();
    return dirs.size ? self : null;
  }

  function stopWatcher() {
    if (!watcher) return;
    try { watcher.close(); } catch {}
    watcher = null;
  }

  /** Olay, taranan derinlikte ve gizli olmayan bir yerde mi? (Büyük klasörlerde gereksiz taramayı önler.) */
  function relevant(p) {
    const full = p.length > 1 && p.endsWith(path.sep) ? p.slice(0, -1) : p;
    if (full === root) return true;
    if (!full.startsWith(root + path.sep)) return true;     // yol biçimi tutmadıysa güvenli taraf: tara
    const sup = canonical(ctx.supportDir);
    if (full === sup || full.startsWith(sup + path.sep)) return false;
    const parts = full.slice(root.length + 1).split(path.sep).filter(Boolean);
    if (parts.length > maxDepth + 1) return false;
    const last = parts[parts.length - 1];
    return !parts.some(c => c.startsWith('.') || (partialExts.has(extOf(c)) && c !== last));
  }

  /** fs.watch'a güvenilemeyen yerler: UNC ağ yolu, OneDrive / bulut klasörleri. */
  function unreliable(p) {
    if (!watcher) return true;
    if (win32 && (p.startsWith('\\\\') || /[\\/]OneDrive( - [^\\/]*)?([\\/]|$)/i.test(p))) return true;
    return /[\\/](Dropbox|Google Drive|iCloud Drive|Mobile Documents|CloudStorage)([\\/]|$)/i.test(p);
  }

  /** Yedek tarama: izleyici yoksa kurmayı dener; olay kaçabilecek yerlerde düzenli tarar. */
  function startPoll() {
    clearInterval(pollTimer); pollTimer = null;
    if (!curPath() || quitting) return;
    pollTimer = setInterval(() => {
      const p = curPath();
      if (!p) { clearInterval(pollTimer); pollTimer = null; return; }
      // Klasör silindiyse eski izleyiciyi bırak (macOS'ta hata vermeden silinmiş düğümü izlemeye devam eder;
      // klasör yeniden oluşturulunca hiç olay gelmezdi). Sonraki turda klasör geri geldiyse yeniden kurulur.
      if (watcher && !isDirectory(root)) stopWatcher();
      if (!watcher && isDirectory(p)) { startWatcher(p); schedule(debounce); return; }   // klasör geri geldi
      const ls = Number(store.kv['watch.lastScan']) || 0;
      const every = unreliable(p) ? 30 : win32 ? 120 : 600;
      if (Date.now() / 1000 - ls >= every) schedule(0.1);
    }, 10000);
    if (pollTimer.unref) pollTimer.unref();
  }

  /** Gecikmeli (birleştirilmiş) tarama. Sürekli olay gelse bile en geç ~10 sn'de bir çalışır. */
  function schedule(delay) {
    if (!curPath() || quitting) return;
    if (scanning) { again = true; return; }
    const now = Date.now();
    if (firstEvent == null) firstEvent = now;
    let d = delay;
    if (now - firstEvent > 10000) d = 0.1;
    clearTimeout(pendingTimer);
    pendingTimer = setTimeout(() => { pendingTimer = null; scan(null); }, d * 1000);
  }

  // ---------- Tarama ----------

  /** Klasörü dolaşır (Swift: FileManager.enumerator, gizliler ve sembolik bağlar atlanır). */
  async function enumerate(p, skipDir) {
    const found = [];               // {path, m, s, c}
    const present = new Set();
    let complete = true;
    let n = 0;
    async function walk(dir, level) {
      let d;
      try { d = await fs.promises.opendir(dir); } catch { return; }
      try {
        for await (const ent of d) {
          n += 1;
          if (n > maxEntries) { complete = false; return; }
          if (ent.name.startsWith('.')) continue;
          const full = path.join(dir, ent.name);
          const ext = extOf(ent.name);
          if (ent.isDirectory()) {
            if (level >= maxDepth || partialExts.has(ext) || bookExts.has(ext) || full === skipDir || ext === 'app') continue;
            await walk(full, level + 1);
            if (!complete) return;
            continue;
          }
          if (!ent.isFile() || !(bookExts.has(ext) || require('./_convert').watchable(ent.name))) continue;
          let st;
          try { st = await fs.promises.stat(full); } catch { continue; }
          present.add(full);
          found.push({ path: full, m: st.mtimeMs / 1000, s: st.size, c: Math.max(st.ctimeMs, st.birthtimeMs || 0) / 1000 });
        }
      } finally {
        try { await d.close(); } catch {}
      }
    }
    await walk(p, 0);
    return { found, present, complete };
  }

  function scan(done) {
    const p = curPath();
    if (!p) { if (done) done(status()); return; }
    if (done) waiters.push(done);
    if (scanning) { again = true; return; }
    scanning = true; again = false;
    clearTimeout(pendingTimer); pendingTimer = null; firstEvent = null;
    const g = gen;
    run(p, g).catch(e => {
      console.error('watch: tarama hatası:', e);
      finish(g, 0, 0, null);
    });
  }

  async function run(p, g) {
    const seen = seenMap();
    const skipDir = canonical(ctx.supportDir);
    const exists = isDirectory(p);
    let retry = null;
    const wait = s => { retry = Math.min(retry == null ? settle : retry, Math.max(0.2, s)); };
    const files = [];
    let present = new Set(), complete = true;
    if (exists) {
      const r = await enumerate(p, skipDir);
      present = r.present; complete = r.complete;
      const now = Date.now() / 1000;
      for (const f of r.found) {
        if (f.s === 0) continue;                                         // henüz yazılmamış
        const prev = seen[f.path];
        // Daha önce içe aktarılamamış (err) dosya, sonradan yazılmaya devam ettiyse (ctime değişti) yeniden denenir:
        // Windows Gezgini kopyalarken boyutu baştan ayırır, mtime'ı sonda koyar; yarım dosya bir kez 'bozuk' sayılmasın.
        const errRetry = prev && prev.err === true && typeof prev.c === 'number' && Math.abs(prev.c - f.c) >= 0.001;
        if (prev && !errRetry && typeof prev.m === 'number' && Math.abs(prev.m - f.m) < 0.001 && Number(prev.s) === f.s) { obs.delete(f.path); continue; }
        // Yazılıyor olabilir mi? (Windows Gezgini kopyalarken eski mtime'ı korur; ctime/oluşturma zamanı yenidir.)
        const age = now - Math.max(f.m, f.c);
        if (age < settle) {
          // Zaman yeni ya da gelecekte (ağ sürücüsünde saat kayması): boyut + zaman settle sn sabit kalsın.
          const o = obs.get(f.path);
          if (!o || o.s !== f.s || Math.abs(o.m - f.m) > 0.001 || Math.abs(o.c - f.c) > 0.001) { obs.set(f.path, { s: f.s, m: f.m, c: f.c, t: now }); wait(settle); continue; }
          if (now - o.t < settle) { wait(settle - (now - o.t)); continue; }
        }
        obs.delete(f.path);
        files.push(f);
      }
    }
    if (g !== gen) { finish(g, 0, 0, null); return; }
    // Klasörden silinen dosyaların kaydını at (depo büyümesin).
    if (exists && complete && present.size) {
      const s = seenMap();
      const prefix = withSep(p);
      const gone = Object.keys(s).filter(k => k.startsWith(prefix) && !present.has(k));
      if (gone.length) { for (const k of gone) delete s[k]; store.kv['watch.seen'] = s; }
      for (const k of obs.keys()) if (!present.has(k)) obs.delete(k);
    }
    await importAll(g, files, retry);
  }

  /** Sırayla içe aktarır; her 3 dosyada bir kaydeder. */
  async function importAll(g, files, retry) {
    let added = 0, failed = 0, dirty = 0;
    for (const f of files) {
      if (g !== gen || quitting) break;
      const rec = { m: f.m, s: f.s, c: f.c };
      const ids = new Map(store.books.filter(b => b && typeof b.id === 'string').map(b => [b.id, b.opened]));
      const imp = ctx.hooks.importBook;
      if (typeof imp !== 'function') { noImport(); failed += 1; continue; }
      let entry;
      try {
        // importFiles yerine doğrudan importBook: arka plan taramasında hata bildirimi (toast) gösterme.
        entry = await imp(f.path, ctx);
      } catch (e) {
        const msg = (e && e.message) || String(e);
        if (e instanceof ctx.ImportError && /henüz hazır değil/.test(msg)) { noImport(); failed += 1; continue; }   // kayda geçirme: modül gelince eklensin
        if (!(e instanceof ctx.ImportError) && e && transientCodes.has(e.code)) { failed += 1; retry = Math.min(retry == null ? 5 : retry, 5); continue; }   // dosya kilitli: sonra dene
        if (!(e instanceof ctx.ImportError)) console.error('watch: içe aktarılamadı:', f.path, msg);
        rec.err = true; failed += 1;
      }
      if (g !== gen) break;
      if (entry && typeof entry.id === 'string') {
        rec.id = entry.id;
        if (!ids.has(entry.id)) {
          if (store.index(entry.id) >= 0) { rec.a = true; added += 1; }
        } else {
          const k = store.index(entry.id);
          if (k >= 0 && ids.get(entry.id) !== undefined) store.books[k].opened = ids.get(entry.id);   // zaten raftaydı: sıralamasını bozma
        }
      }
      if (!rec.err) delete rec.c;   // ctime yalnızca yeniden deneme için gerekli
      const s = seenMap();
      s[f.path] = rec;
      store.kv['watch.seen'] = s;
      if (++dirty >= 3) { store.save(); dirty = 0; }
      await new Promise(r => setImmediate(r));
    }
    finish(g, added, failed, retry);
  }

  function noImport() {
    if (warnedNoImport) return;
    warnedNoImport = true;
    console.error('UYARI: watch: içe aktarma kancası (hooks.importBook) hazır değil; izlenen klasördeki kitaplar eklenemedi.');
    ctx.toJS({ type: 'error', message: 'İzlenen klasör: içe aktarma henüz hazır değil, kitaplar eklenemedi.' });
  }

  function finish(g, added, failed, retry) {
    scanning = false;
    if (watcher && typeof watcher.refresh === 'function') { try { watcher.refresh(); } catch {} }   // Linux: yeni alt klasörler
    const current = g === gen && curPath() != null;
    if (current) store.kv['watch.lastScan'] = Date.now() / 1000;
    store.save();
    const st = status();
    st.added = added;
    st.failed = failed;
    if (added > 0) ctx.toJS({ type: 'added', count: added });   // çekirdek rafı yeniler
    ctx.toJS({ ...st, type: 'watch' });
    const w = waiters; waiters = [];
    for (const fn of w) fn(st);
    if (curPath() != null && !quitting) {
      if (again || !current) { again = false; schedule(0.3); }
      else if (retry != null) schedule(retry + 0.2);
    }
    again = false;
  }

  const scanP = () => new Promise(r => scan(r));

  // ---------- Komutlar ----------

  reg('watchStatus', async () => status());

  reg('watchScan', async () => scanP());

  reg('watchSet', async args => {
    const p = String(args.path == null ? '' : args.path).trim();
    if (!p) { setPath(null); return status(); }
    let full = p;
    if (full === '~' || full.startsWith('~/') || full.startsWith('~\\')) full = path.join(os.homedir(), full.slice(1));
    full = path.resolve(full);
    if (!isDirectory(full)) throw `Klasör bulunamadı: ${p}`;
    setPath(canonical(full));
    return scanP();
  });

  reg('watchPick', async () => {
    const cur = curPath();
    const opts = {
      properties: ['openDirectory', 'createDirectory', 'promptToCreate'],
      buttonLabel: 'İzle',
      title: 'İzlenecek klasörü seç',
      message: 'İzlenecek klasörü seç: içine bırakılan kitaplar rafa eklenir.',
    };
    if (cur) opts.defaultPath = cur;
    const r = ctx.win ? await dialog.showOpenDialog(ctx.win, opts) : await dialog.showOpenDialog(opts);
    if (r.canceled || !r.filePaths || !r.filePaths[0]) return status();
    const chosen = r.filePaths[0];
    try { fs.mkdirSync(chosen, { recursive: true }); } catch {}   // promptToCreate (Windows): yeni klasör
    if (!isDirectory(chosen)) throw `Klasör bulunamadı: ${chosen}`;
    setPath(canonical(chosen));
    return scanP();
  });

  // Menü öğesi "İzlenen Klasör…" çekirdekte eklendi.

  ctx.onLaunch(() => {
    // Swift: didBecomeActiveNotification → uygulama öne gelince tara.
    app.on('browser-window-focus', () => { if (curPath()) schedule(debounce); });
    const p = curPath();
    if (p) {
      startWatcher(p);
      startPoll();
      schedule(0.8);   // arayüz yüklenirken ilk tarama
    }
  });

  ctx.onQuit(() => {
    quitting = true;
    gen += 1;
    clearTimeout(pendingTimer); pendingTimer = null;
    clearInterval(pollTimer); pollTimer = null;
    stopWatcher();
  });
};
