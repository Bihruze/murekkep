// Köprü: web/ kodu WKWebView'de çalışıyormuş gibi davranabilsin diye Swift köprüsünü taklit eder.
//   JS → yerel:  window.webkit.messageHandlers.app.postMessage({cmd, ...}) → Promise  (ipc 'api')
//   yerel → JS:  ana süreç 'native' kanalına nesne gönderir → App.native(obj)
// contextIsolation + sandbox açık: burada yalnızca electron'un sandbox modülleri kullanılabilir.
'use strict';
const { contextBridge, ipcRenderer, webUtils } = require('electron');

// ---- JS → yerel ----
// Ana süreç {ok: değer} ya da {err: ileti} döndürür; err varsa Promise reddedilir (Swift: replyHandler(nil, "ileti")).
function postMessage(msg) {
  let p;
  try { p = ipcRenderer.invoke('api', msg); } catch (e) { return Promise.reject(new Error('bad message')); }
  return p.then(r => {
    if (r && typeof r.err === 'string') throw new Error(r.err);
    return r && r.ok !== undefined ? r.ok : null;
  });
}
contextBridge.exposeInMainWorld('webkit', { messageHandlers: { app: { postMessage } } });
// Yalnızca test (main.js --snapshot --fakewin): Mac'te çalışırken sayfa kendini Windows'ta sansın.
// İşlev değer döndürmemeli: Navigator.prototype aktarılamaz ("Illegal invocation") ve preload'un geri kalanı
// (yerel → JS iletileri, sürükle-bırak) hiç kurulmazdı.
if (process.argv.includes('--murekkep-fakewin')) {
  contextBridge.executeInMainWorld({ func: () => { Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32' }); } });
}
// Yalnızca test (--snapshot --fakelinux): sayfa kendini Linux'ta sansın (yazı tipi listesi, kısayol yazımı).
if (process.argv.includes('--murekkep-fakelinux')) {
  contextBridge.executeInMainWorld({ func: () => { Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Linux x86_64' }); } });
}

// ---- yerel → JS ----
// Sayfa betikleri (App) yüklenmeden gelen iletiler kuyrukta bekler.
let queue = [];
const deliver = msg => contextBridge.executeInMainWorld({
  func: m => { if (window.App && typeof window.App.native === 'function') window.App.native(m); },
  args: [msg],
});
ipcRenderer.on('native', (_e, msg) => { if (queue) queue.push(msg); else deliver(msg); });
const flush = () => { const q = queue || []; queue = null; q.forEach(deliver); };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', flush, { once: true });
else flush();

// ---- Dosya sürükle-bırak (Swift: DropWebView.onDrop → openFiles) ----
const hasFiles = e => !!e.dataTransfer && Array.from(e.dataTransfer.types || []).includes('Files');
function onDragOver(e) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
}
function onDrop(e) {
  if (!hasFiles(e)) return;
  e.preventDefault();
  const paths = Array.from(e.dataTransfer.files).map(f => { try { return webUtils.getPathForFile(f); } catch { return ''; } }).filter(Boolean);
  if (paths.length) ipcRenderer.send('drop', paths);
}
function hookDrops(w) {
  w.addEventListener('dragover', onDragOver);
  w.addEventListener('drop', onDrop);
}
hookDrops(window);
// Kitap sayfası bir iframe'de (aynı köken, ink://app): oraya bırakılan dosya ana pencereye ulaşmaz ve
// Chromium çerçeveyi file:// adresine götürmeye çalışır (engellenir) → hiçbir şey olmazdı. Mac'te DropWebView
// bırakmayı görünüm düzeyinde yakaladığı için kitabın üstüne bırakmak da çalışır: her çerçeve yüklemesinde bağla
// (iframe'in load olayı window'a yayılmaz: document'ta, yakalama evresinde dinle).
document.addEventListener('load', e => {
  const t = e.target;
  if (t && t.tagName === 'IFRAME') { try { if (t.contentWindow) hookDrops(t.contentWindow); } catch {} }
}, true);
