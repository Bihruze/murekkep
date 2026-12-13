// Biçim dönüştürücüleri (MOBI/AZW3, FB2, CBZ/CBT, DOCX, ODT, HTML/HTMLZ, RTF…) — ext/Convert.swift karşılığı.
// convert/*.js saf JavaScript'tir; burada her dönüştürme ayrı bir worker_threads iş parçacığında çalışır (ana süreç
// donmaz, 60 sn'yi aşan dönüştürme durdurulur). Zip açma ana süreçte yauzl ile, sınırlarla (en çok 1 GB / 20.000 dosya).
// Sonuç EPUB ağacı books/<id>/content/ içine yazılır; kitap rafa EPUB olarak girer (source: özgün biçim).
// Yardımcı modül ("_" önekli: komut kaydetmez); import.js, watch.js ve main.js kullanır. Dönüştürücülerin yeri: geliştirmede ../convert, pakette
// resources/convert (package.json → build.extraResources); MUREKKEP_CONVERT ile değiştirilebilir.
'use strict';
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const { Worker } = require('worker_threads');

const MAX_INPUT = 512 * 1024 * 1024;
const MAX_UNZIPPED = 1024 * 1024 * 1024;
const MAX_ENTRIES = 20000;
const TIME_LIMIT = 60 * 1000;

function convertDir() {
  if (process.env.MUREKKEP_CONVERT) return path.resolve(process.env.MUREKKEP_CONVERT);
  let packaged = false;
  try { packaged = require('electron').app.isPackaged; } catch {}
  return packaged ? path.join(process.resourcesPath, 'convert') : path.join(__dirname, '..', '..', 'convert');
}

/** Yükleme sırası: index.js, yardımcılar (_*.js), dönüştürücüler. */
function scripts(dir) {
  const all = fs.readdirSync(dir).filter(f => f.endsWith('.js')).sort();
  return ['index.js', ...all.filter(f => f.startsWith('_')), ...all.filter(f => f !== 'index.js' && !f.startsWith('_'))]
    .filter(f => all.includes(f)).map(f => path.join(dir, f));
}

// Uzantı listesi ve seçim için dönüştürücüler ana süreçte de yüklenir (yalnızca kayıt; dönüştürme worker'da).
let C = null;
function registry() {
  if (C) return C;
  try {
    const files = scripts(convertDir());
    C = require(files[0]);
    for (const f of files.slice(1)) require(f);
  } catch (e) {
    console.error('convert: dönüştürücüler yüklenemedi:', e.message);
    C = { exts: () => [], handles: () => false, extOf: n => path.extname(n).toLowerCase() };
  }
  return C;
}

const NATIVE = new Set(['.epub', '.pdf', '.txt', '.text', '.md', '.markdown']);
/** Dönüştürücü yoluna giden dosya mı? (EPUB/PDF/TXT/MD asla.) */
const handles = file => !NATIVE.has(path.extname(file).toLowerCase()) && registry().handles(path.basename(file));
/** Açılabilen uzantılar (seçme penceresi, dosya ilişkilendirme): noktasız, ".fb2.zip" → "zip". */
const pickerExts = () => [...new Set(registry().exts().map(e => e.split('.').pop()))].filter(Boolean).sort();
/** İzlenen klasörde kendiliğinden eklenecekler (genel .zip ve RAR/7z çizgi romanlar hariç). */
const watchable = name => { const n = name.toLowerCase(); return registry().exts().some(e => e !== '.cbr' && e !== '.cb7' && n.endsWith(e)); };

// ---------- Zip (yauzl, bellekte) ----------
function unzipBuffer(buf) {
  const yauzl = require('yauzl');
  const { decodeName } = require('./import');
  return new Promise((resolve, reject) => {
    yauzl.fromBuffer(buf, { lazyEntries: true, decodeStrings: false, validateEntrySizes: true, strictFileNames: false }, (err, zip) => {
      if (err) { reject(new Error('Zip arşivi açılamadı (bozuk dosya).')); return; }
      const out = [];
      let total = 0, count = 0, done = false;
      const fail = e => { if (!done) { done = true; try { zip.close(); } catch {} reject(e); } };
      zip.on('error', () => fail(new Error('Zip arşivi açılamadı (bozuk dosya).')));
      zip.on('end', () => { if (!done) { done = true; resolve(out); } });
      zip.on('entry', entry => {
        const name = decodeName(entry.fileName).replace(/\\/g, '/').normalize('NFC');
        const mode = (entry.externalFileAttributes >>> 16) & 0o170000;
        if (name.endsWith('/') || mode === 0o040000 || mode === 0o120000 || (entry.generalPurposeBitFlag & 1)) { zip.readEntry(); return; }
        if (++count > MAX_ENTRIES) return fail(new Error(`Arşivde çok fazla dosya var (en çok ${MAX_ENTRIES}).`));
        total += entry.uncompressedSize;
        if (total > MAX_UNZIPPED) return fail(new Error('Arşiv açılınca çok büyüyor (en çok 1 GB).'));
        zip.openReadStream(entry, async (e, st) => {
          if (e) { zip.readEntry(); return; }   // okunamayan girdi: atla
          try {
            const parts = [];
            for await (const c of st) parts.push(c);
            out.push([name, new Uint8Array(Buffer.concat(parts))]);
          } catch (x) {
            if (/too many|size/i.test(String(x && x.message))) return fail(new Error('Arşiv açılınca çok büyüyor (bozuk ya da zararlı bir dosya olabilir).'));
          }
          zip.readEntry();
        });
      });
      zip.readEntry();
    });
  });
}

// ---------- Worker ----------
const WORKER = `
'use strict';
const { parentPort, workerData } = require('worker_threads');
for (const f of workerData.scripts) require(f);
const C = globalThis.MurekkepConvert;
const bytes = new Uint8Array(workerData.bytes);
const waits = new Map(); let seq = 0;
parentPort.on('message', m => {
  const w = waits.get(m.id); if (!w) return; waits.delete(m.id);
  if (m.error) w.no(new Error(m.error)); else w.ok(new Map(m.entries));
});
const unzip = b => new Promise((ok, no) => {
  const id = ++seq; waits.set(id, { ok, no });
  parentPort.postMessage(b === bytes ? { type: 'unzip', id, same: true } : { type: 'unzip', id, bytes: b });
});
C.convert({ name: workerData.name, bytes, unzip, log: m => parentPort.postMessage({ type: 'log', msg: String(m) }) })
  .then(r => parentPort.postMessage({ type: 'done', result: { format: r.format, title: r.title || '', author: r.author || '', files: [...r.files] } }),
        e => parentPort.postMessage({ type: 'error', message: String((e && e.message) || e) }));
`;

/** Dönüştürür: { format, title, author, files: [[yol, string|Uint8Array]…] }. Hata: Türkçe iletili Error. */
function runWorker(name, buf, log) {
  return new Promise((resolve, reject) => {
    const w = new Worker(WORKER, { eval: true, workerData: { scripts: scripts(convertDir()), name, bytes: buf } });
    let settled = false;
    const end = (fn, v) => { if (settled) return; settled = true; clearTimeout(timer); w.terminate().catch(() => {}); fn(v); };
    const timer = setTimeout(() => end(reject, new Error(`Dönüştürme çok uzun sürdü (${TIME_LIMIT / 1000} sn), durduruldu: ${name}`)), TIME_LIMIT);
    w.on('message', async m => {
      if (m.type === 'log') { if (log) log(m.msg); return; }
      if (m.type === 'done') return end(resolve, m.result);
      if (m.type === 'error') return end(reject, new Error(m.message));
      if (m.type === 'unzip') {
        try {
          const entries = await unzipBuffer(m.same ? buf : Buffer.from(m.bytes.buffer, m.bytes.byteOffset, m.bytes.length));
          if (!settled) w.postMessage({ id: m.id, entries });
        } catch (e) { if (!settled) w.postMessage({ id: m.id, error: e.message }); }
      }
    });
    w.on('error', e => end(reject, new Error(`Bu dosya dönüştürülemedi: ${name}` + (e && e.message ? ` (${e.message})` : ''))));
    w.on('exit', code => end(reject, new Error(`Bu dosya dönüştürülemedi: ${name} (çıkış ${code})`)));
  });
}

/** Göreli yolu güvenli bileşenlere ayırır; "..", ".", boş bileşen, mutlak yol → null. */
function safeRel(p) {
  const comps = String(p).replace(/\\/g, '/').split('/');
  if (!comps.length || comps.some(c => c === '' || c === '.' || c === '..' || c.includes('\0'))) return null;
  if (process.platform === 'win32' && comps.some(c => /[<>:"|?*\x00-\x1f]|[. ]$/.test(c))) return null;
  return comps.map(c => c.normalize('NFC'));
}

/** file → EPUB ağacı content/ içine. Döner {title, author, source}. Hata: Error (Türkçe ileti). */
async function convertFile(file, content, opts = {}) {
  const name = path.basename(file);
  const st = await fsp.stat(file);
  if (st.size > MAX_INPUT) throw new Error(`Dosya dönüştürmek için çok büyük (en çok ${MAX_INPUT >> 20} MB): ${name}`);
  const buf = await fsp.readFile(file);
  const r = await runWorker(name, buf, opts.log);
  for (const [k, v] of r.files) {
    const comps = safeRel(k);
    if (!comps) continue;
    const dst = path.join(content, ...comps);
    await fsp.mkdir(path.dirname(dst), { recursive: true });
    await fsp.writeFile(dst, typeof v === 'string' ? Buffer.from(v, 'utf8') : Buffer.from(v.buffer, v.byteOffset, v.byteLength));
  }
  if (!fs.existsSync(path.join(content, 'META-INF', 'container.xml'))) throw new Error(`Bu dosya dönüştürülemedi: ${name}`);
  const ext = registry().extOf(name);
  let source = ext === '.zip' ? r.format : ext.replace(/\.zip$/, '').replace(/^\./, '');
  if (source === 'fbz') source = 'fb2';
  return { title: r.title, author: r.author, source: (source || r.format).toUpperCase() };
}

module.exports = { handles, pickerExts, watchable, convertFile, unzipBuffer, convertDir, MAX_INPUT };
