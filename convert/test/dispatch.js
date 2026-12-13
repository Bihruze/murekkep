'use strict';
// Dönüştürücü seçimi (MurekkepConvert.find/convert) testi: node convert/test/dispatch.js
// Zip kaplarında yanlış uzantı ya da genel ".zip" adı içteki işaret dosyalarıyla doğru dönüştürücüye gitmeli;
// EPUB/PDF hiçbir zaman dönüştürücüye girmemeli; .doc ve .kfx açık bir Türkçe iletiyle reddedilmeli.
const fs = require('fs'), path = require('path'), os = require('os');
const dir = path.join(__dirname, '..');
const C = require(path.join(dir, 'index.js'));
for (const f of ['_epub', '_epub2', 'mobi', 'fb2', 'cbz', 'docx', 'odt', 'html', 'rtf']) require(path.join(dir, f + '.js'));
const { unzip, zip } = require('./zip-node.js');
const { make } = require('./samples-docs.js');

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murekkep-dispatch-'));
const s = make(path.join(tmp, 'ornekler'));
const read = n => new Uint8Array(fs.readFileSync(s[n]));
const fb2 = '<?xml version="1.0" encoding="utf-8"?><FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0"><description><title-info>' +
  '<book-title>Zip FB2</book-title><lang>tr</lang></title-info></description><body><section><p>Merhaba dünya.</p></section></body></FictionBook>';
const fb2zip = zip(new Map([['kitap.fb2', fb2]]));
const cases = [
  ['aslinda-odt.docx', read('el-yapimi.odt'), 'odt'],
  ['belge.zip', read('textutil.docx'), 'docx'],
  ['sayfa.zip', read('kitap.htmlz'), 'html'],
  ['resimler.zip', read('duz.cbz'), 'cbz'],
  ['MANGA.CBZ', read('manga-rtl.cbz'), 'cbz'],
  ['roman.fb2.zip', new Uint8Array(fb2zip), 'fb2'],
  ['roman.zip', new Uint8Array(fb2zip), 'fb2'],
  ['roman.fbz', new Uint8Array(fb2zip), 'fb2'],
  ['metin.rtf', read('textutil.rtf'), 'rtf'],
  ['eski.doc', read('textutil.docx'), /eski Word/],
  ['yeni.kfx', new Uint8Array(8), /KFX/],
  ['kitap.epub', read('duz.cbz'), /dönüştürülmeden/],
  ['belge.pdf', new Uint8Array(8), /dönüştürülmeden/],
  ['bos.zip', new Uint8Array(zip(new Map([['notlar.bin', 'x']]))), /tanınan bir kitap/],
];
let fail = 0;
(async () => {
  for (const [name, bytes, want] of cases) {
    let got;
    try { got = (await C.convert({ name, bytes, unzip })).format; } catch (e) { got = e.message; }
    const ok = want instanceof RegExp ? want.test(got) : got === want;
    if (!ok) fail++;
    console.log((ok ? '✓ ' : '✗ ') + name + ' → ' + String(got).slice(0, 90));
  }
  for (const n of ['a.epub', 'a.pdf', 'a.txt', 'a.md']) if (C.handles(n) || C.find(n, new Uint8Array([0x50, 0x4B, 3, 4]))) { fail++; console.log('✗ yerel biçim dönüştürücüye gidiyor: ' + n); }
  for (const n of ['a.mobi', 'a.AZW3', 'a.fb2.zip', 'a.docx', 'a.cbr', 'a.doc', 'a.zip']) if (!C.handles(n)) { fail++; console.log('✗ handles(' + n + ') yanlış'); }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(fail ? fail + ' hata' : 'Hepsi geçti.');
  process.exit(fail ? 1 : 0);
})();
