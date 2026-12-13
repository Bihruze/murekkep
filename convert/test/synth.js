#!/usr/bin/env node
'use strict';
// Sentetik Kindle sınama dosyaları: node convert/test/synth.js <mobi6.mobi> <kf8.azw3> <çıktı klasörü>
//  drm.mobi      — şifreleme alanı 2 (DRM hatası beklenir)
//  huff.mobi     — aynı metin HUFF/CDIC ile sıkıştırılmış (8 bitlik kodlar)
//  combined.mobi — MOBI6 + BOUNDARY + KF8 (EXTH 121) birleşik dosya
const fs = require('fs'), path = require('path');
require('../_epub.js');
const M = require('../mobi.js')._test;
const [m6Path, kf8Path, out] = process.argv.slice(2);
fs.mkdirSync(out, { recursive: true });
const m6 = new Uint8Array(fs.readFileSync(m6Path)), kf8 = new Uint8Array(fs.readFileSync(kf8Path));
const be32 = (b, o, v) => { b[o] = v >>> 24; b[o + 1] = (v >>> 16) & 255; b[o + 2] = (v >>> 8) & 255; b[o + 3] = v & 255; };
const be16 = (b, o, v) => { b[o] = v >>> 8; b[o + 1] = v & 255; };
const r32 = (b, o) => ((b[o] << 24) >>> 0) + (b[o + 1] << 16) + (b[o + 2] << 8) + b[o + 3];
function palm(name0, recs) {
  const hl = 78 + recs.length * 8 + 2;
  const total = hl + recs.reduce((a, r) => a + r.length, 0);
  const b = new Uint8Array(total);
  b.set(name0.subarray(0, 78));
  be16(b, 76, recs.length);
  let off = hl;
  recs.forEach((r, i) => { be32(b, 78 + i * 8, off); be32(b, 78 + i * 8 + 4, i * 2); b.set(r, off); off += r.length; });
  return b;
}
const recs6 = M.palmRecords(m6).map(r => new Uint8Array(r));
// DRM
{ const r = recs6.map(x => x.slice()); be16(r[0], 12, 2); fs.writeFileSync(path.join(out, 'drm.mobi'), palm(m6, r)); }
// HUFF/CDIC
{
  const h = M.parseHeader(recs6[0]);
  const r = recs6.map(x => x.slice());
  for (let i = 1; i <= h.textRecords; i++) r[i] = M.palmdoc(M.trimTrailing(recs6[i], h.extraFlags)).slice();
  const huff = new Uint8Array(24 + 1024 + 256);
  huff.set([72, 85, 70, 70]); be32(huff, 4, 0x18); be32(huff, 8, 24); be32(huff, 12, 24 + 1024);
  for (let i = 0; i < 256; i++) be32(huff, 24 + i * 4, (255 << 8) | 0x80 | 8);
  const cdic = new Uint8Array(16 + 512 + 256 * 3);
  cdic.set([67, 68, 73, 67]); be32(cdic, 4, 0x10); be32(cdic, 8, 256); be32(cdic, 12, 8);
  for (let k = 0; k < 256; k++) { const off = 512 + k * 3; be16(cdic, 16 + k * 2, off); be16(cdic, 16 + off, 0x8001); cdic[18 + off] = 255 - k; }
  const eof = r.pop();
  const hi = r.length;
  r.push(huff, cdic, eof);
  be16(r[0], 0, 17480); be32(r[0], 0x70, hi); be32(r[0], 0x74, 2); be16(r[0], 0xF2, 0);
  fs.writeFileSync(path.join(out, 'huff.mobi'), palm(m6, r));
}
// Birleşik
{
  const r = recs6.map(x => x.slice());
  const r0 = r[0], hlen = r32(r0, 20), ex = 16 + hlen;
  if (String.fromCharCode(...r0.subarray(ex, ex + 4)) !== 'EXTH') throw new Error('EXTH yok');
  const elen = r32(r0, ex + 4), cnt = r32(r0, ex + 8);
  const eof = r.pop();
  const boundary = r.length + 1;   // BOUNDARY kaydından sonraki kayıt KF8 başlığı
  const add = new Uint8Array(12); be32(add, 0, 121); be32(add, 4, 12); be32(add, 8, boundary);
  const n0 = new Uint8Array(r0.length + 12);
  n0.set(r0.subarray(0, ex + 12)); n0.set(add, ex + 12); n0.set(r0.subarray(ex + 12), ex + 24);
  be32(n0, ex + 4, elen + 12); be32(n0, ex + 8, cnt + 1);
  const fno = r32(n0, 0x54); if (fno > ex) be32(n0, 0x54, fno + 12);
  r[0] = n0;
  r.push(new Uint8Array([66, 79, 85, 78, 68, 65, 82, 89]));
  for (const k of M.palmRecords(kf8)) r.push(new Uint8Array(k));
  fs.writeFileSync(path.join(out, 'combined.mobi'), palm(m6, r));
}
console.log('yazıldı:', fs.readdirSync(out).join(', '));
