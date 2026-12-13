// node convert/test/digest-node.js dosya… — Node'daki özet (jsc.swift çıktısıyla karşılaştırmak için)
const fs = require('fs'), path = require('path');
const C = require('../index.js'); require('../_epub.js'); require('../mobi.js'); require('../fb2.js');
const digest = require('./digest.js');
(async () => { for (const p of process.argv.slice(2)) {
  try { const r = await C.convert({ name: path.basename(p), bytes: new Uint8Array(fs.readFileSync(p)), unzip: () => Promise.reject(new Error('zip yok')) });
    console.log('OK   ' + path.basename(p) + ' [' + r.format + '] "' + r.title + '" / ' + r.author + ' — ' + digest(r.files)); }
  catch (e) { console.log('HATA ' + path.basename(p) + ': ' + e.message); } } })();
