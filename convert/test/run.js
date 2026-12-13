#!/usr/bin/env node
'use strict';
// Dönüştürücü testi (Node): node convert/test/run.js <çıktı klasörü> dosya1 [dosya2 …]
// Her dosyayı dönüştürür, ağacı <çıktı>/<ad>/ altına yazar, .epub olarak paketler ve doğrular:
// gerekli dosyalar, her XHTML/OPF/NCX/SVG'nin katı XML denetimi (xmllint), manifest/spine tutarlılığı,
// başvurulan resim/CSS/bağlantı dosyalarının varlığı.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), cp = require('child_process');
const C = require('../index.js');
require('../_epub.js');
require('../mobi.js');
require('../fb2.js');

function unzip(bytes) {   // küçük zip okuyucu (merkezi dizin)
  const b = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.length), out = new Map();
  let e = b.length - 22;
  while (e >= 0 && b.readUInt32LE(e) !== 0x06054b50) e--;
  if (e < 0) throw new Error('zip değil');
  let p = b.readUInt32LE(e + 16);
  const n = b.readUInt16LE(e + 10);
  for (let i = 0; i < n; i++) {
    const method = b.readUInt16LE(p + 10), csize = b.readUInt32LE(p + 20), nl = b.readUInt16LE(p + 28), xl = b.readUInt16LE(p + 30), cl = b.readUInt16LE(p + 32), lo = b.readUInt32LE(p + 42);
    const name = b.toString('utf8', p + 46, p + 46 + nl);
    const ds = lo + 30 + b.readUInt16LE(lo + 26) + b.readUInt16LE(lo + 28);
    const raw = b.subarray(ds, ds + csize);
    if (!name.endsWith('/')) out.set(name, new Uint8Array(method === 8 ? zlib.inflateRawSync(raw) : raw));
    p += 46 + nl + xl + cl;
  }
  return Promise.resolve(out);
}

function check(dir, files) {
  const errs = [];
  const need = ['mimetype', 'META-INF/container.xml'];
  for (const f of need) if (!files.has(f)) errs.push('eksik: ' + f);
  if (files.get('mimetype') !== 'application/epub+zip') errs.push('mimetype yanlış');
  const cont = String(files.get('META-INF/container.xml'));
  const opfPath = (/full-path="([^"]+)"/.exec(cont) || [])[1];
  if (!opfPath || !files.has(opfPath)) { errs.push('OPF yok'); return errs; }
  const opf = String(files.get(opfPath)), opfDir = path.posix.dirname(opfPath);
  const items = {};
  for (const m of opf.matchAll(/<item\s([^>]*)\/>/g)) {
    const a = {}; for (const x of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) a[x[1]] = x[2].replace(/&amp;/g, '&');
    if (items[a.id]) errs.push('yinelenen manifest kimliği ' + a.id);
    items[a.id] = a;
    if (!files.has(path.posix.join(opfDir, a.href))) errs.push('manifestteki dosya yok: ' + a.href);
  }
  const spine = [...opf.matchAll(/<itemref idref="([^"]+)"/g)].map(m => m[1]);
  if (!spine.length) errs.push('boş spine');
  for (const s of spine) if (!items[s]) errs.push('spine kimliği manifestte yok: ' + s);
  if (!Object.values(items).some(i => /\bnav\b/.test(i.properties || ''))) errs.push('nav yok');
  const inManifest = new Set(Object.values(items).map(i => path.posix.join(opfDir, i.href)));
  for (const f of files.keys()) if (f.startsWith(opfDir + '/') && f !== opfPath && !inManifest.has(f)) errs.push('manifestte olmayan dosya: ' + f);
  // Başvurular
  const xmlFiles = [];
  for (const [f, v] of files) {
    if (!/\.(xhtml|opf|ncx|svg|xml)$/.test(f)) continue;
    xmlFiles.push(f);
    const s = String(v), d = path.posix.dirname(f);
    for (const m of s.matchAll(/\s(?:src|href|xlink:href)="([^"#]*)(#[^"]*)?"/g)) {
      const u = m[1].replace(/&amp;/g, '&');
      if (!u || /^[a-z]+:/i.test(u)) continue;
      const t = path.posix.normalize(path.posix.join(d, decodeURIComponent(u)));
      if (!files.has(t)) errs.push(f + ': başvurulan dosya yok: ' + u);
      if (m[2] && m[2].length > 1 && files.has(t) && /\.xhtml$/.test(t)) {
        const id = decodeURIComponent(m[2].slice(1));
        if (!String(files.get(t)).includes('id="' + id.replace(/&/g, '&amp;').replace(/"/g, '&quot;') + '"')) errs.push(f + ': bağlantı hedefi yok: ' + u + m[2]);
      }
    }
    if (/\.css$/.test(f)) continue;
  }
  for (const [f, v] of files) if (/\.css$/.test(f)) for (const m of String(v).matchAll(/url\("([^"]+)"\)/g)) {
    const t = path.posix.normalize(path.posix.join(path.posix.dirname(f), m[1]));
    if (!files.has(t)) errs.push(f + ': CSS url yok: ' + m[1]);
  }
  // Katı XML denetimi
  const r = cp.spawnSync('xmllint', ['--noout', '--nonet', ...xmlFiles.map(f => path.join(dir, f))], { encoding: 'utf8' });
  if (r.status !== 0 || /\S/.test(r.stderr || '')) errs.push('xmllint:\n' + (r.stderr || '').split('\n').slice(0, 30).join('\n'));
  return errs;
}

function writeTree(dir, files) {
  fs.rmSync(dir, { recursive: true, force: true });
  for (const [f, v] of files) {
    const p = path.join(dir, f);
    fs.mkdirSync(path.dirname(p), { recursive: true });
    fs.writeFileSync(p, typeof v === 'string' ? v : Buffer.from(v.buffer, v.byteOffset, v.length));
  }
}
function pack(dir, out) {
  fs.rmSync(out, { force: true });
  cp.execFileSync('zip', ['-X0q', out, 'mimetype'], { cwd: dir });
  cp.execFileSync('zip', ['-Xr9Dq', out, 'META-INF', 'OEBPS'], { cwd: dir });
}

(async () => {
  const [outArg, ...inputs] = process.argv.slice(2);
  const outRoot = outArg && path.resolve(outArg);
  if (!outRoot || !inputs.length) { console.error('kullanım: node run.js <çıktı> dosya…'); process.exit(2); }
  let fail = 0;
  for (const inp of inputs) {
    const name = path.basename(inp);
    const t0 = Date.now();
    try {
      const bytes = new Uint8Array(fs.readFileSync(inp));
      const res = await C.convert({ name, bytes, unzip, log: m => console.log('   log:', m) });
      const dir = path.join(outRoot, name.replace(/[^\w.-]/g, '_'));
      writeTree(dir, res.files);
      const errs = check(dir, res.files);
      const epub = dir + '.epub';
      pack(dir, epub);
      const nCh = [...res.files.keys()].filter(f => /text\/.*\.xhtml$/.test(f)).length;
      const nImg = [...res.files.keys()].filter(f => /\.(jpe?g|png|gif|svg)$/.test(f)).length;
      const nav = String(res.files.get('OEBPS/nav.xhtml') || '');
      console.log((errs.length ? 'HATA ' : 'OK   ') + name + ` [${res.format}] "${res.title}" / ${res.author} / ${res.language} — ${nCh} bölüm, ${nImg} resim, ${(nav.match(/<li>/g) || []).length} içindekiler, ${Date.now() - t0} ms → ${epub}`);
      for (const e of errs.slice(0, 40)) console.log('   ' + e);
      if (errs.length) fail++;
    } catch (e) {
      if (/drm/i.test(name) && /DRM ile korunuyor/.test(e && e.message)) { console.log('OK   ' + name + ': beklenen DRM hatası: ' + e.message); continue; }
      console.log('İSTİSNA ' + name + ': ' + (e && e.stack || e));
      fail++;
    }
  }
  process.exit(fail ? 1 : 0);
})();
