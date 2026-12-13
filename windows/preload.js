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
if (process.argv.includes('--murekkep-fakewin')) {
  contextBridge.executeInMainWorld({ func: () => Object.defineProperty(Navigator.prototype, 'platform', { get: () => 'Win32' }) });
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
window.addEventListener('dragover', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  e.dataTransfer.dropEffect = 'copy';
});
window.addEventListener('drop', e => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  const paths = Array.from(e.dataTransfer.files).map(f => { try { return webUtils.getPathForFile(f); } catch { return ''; } }).filter(Boolean);
  if (paths.length) ipcRenderer.send('drop', paths);
});
