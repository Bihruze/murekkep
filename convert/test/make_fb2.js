#!/usr/bin/env node
'use strict';
// Sınama için FB2 dosyaları üretir: node convert/test/make_fb2.js <klasör> [kapak.jpg]
// UTF-8 (Türkçe), windows-1251 ve KOI8-R (Rusça), windows-1254 (Türkçe), ayrıca .fb2.zip; notlar, resimler, şiirler, tablo.
const fs = require('fs'), path = require('path'), zlib = require('zlib'), cp = require('child_process');
const E = require('../_epub.js');
const [dir, coverPath] = process.argv.slice(2);
fs.mkdirSync(dir, { recursive: true });

function png(w, h) {   // gri tonlamalı küçük PNG
  const crcT = []; for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[n] = c >>> 0; }
  const crc = b => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
  const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
  const raw = Buffer.alloc((w + 1) * h); for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) raw[y * (w + 1) + 1 + x] = ((x ^ y) & 16) ? 40 : 200 - y;
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(w, 0); ihdr.writeUInt32BE(h, 4); ihdr[8] = 8; ihdr[9] = 0;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
const b64 = b => b.toString('base64').replace(/(.{76})/g, '$1\n');
const cover = coverPath ? fs.readFileSync(coverPath) : png(300, 450);

function book(t) {
  return `<?xml version="1.0" encoding="${t.enc}"?>
<FictionBook xmlns="http://www.gribuser.ru/xml/fictionbook/2.0" xmlns:l="http://www.w3.org/1999/xlink">
<description><title-info><genre>prose</genre>
<author><first-name>${t.first}</first-name><middle-name>${t.middle}</middle-name><last-name>${t.last}</last-name></author>
<book-title>${t.title}</book-title><annotation><p>${t.annot}</p></annotation><lang>${t.lang}</lang>
<coverpage><image l:href="#cover.jpg"/></coverpage></title-info>
<document-info><program-used>test</program-used></document-info></description>
<body><title><p>${t.title}</p><p>${t.last}</p></title>
<epigraph><p>${t.epi}</p><text-author>${t.epiAuthor}</text-author></epigraph>
<section id="ch1"><title><p>${t.ch} 1</p><p>${t.chSub}</p></title>
<p>${t.para}<a l:href="#n1" type="note">[1]</a> &amp; &lt;özel&gt; &#8212; <emphasis>${t.em}</emphasis>, <strong>${t.strong}</strong>, H<sub>2</sub>O, E=mc<sup>2</sup>, <strikethrough>sil</strikethrough>, <code>kod()</code>.</p>
<empty-line/>
<subtitle>* * *</subtitle>
<p>${t.para} <a l:href="#ch2">→ ${t.ch} 2</a>, <a l:href="https://example.org/">example.org</a>.</p>
<image l:href="#pic.png" title="${t.pic}"/>
<poem><title><p>${t.poemTitle}</p></title>
<stanza><v>${t.v1}</v><v>${t.v2}</v></stanza>
<stanza><title><p>II</p></title><v>${t.v3}</v><v>${t.v4}<a l:href="#n2" type="note">[2]</a></v></stanza>
<text-author>${t.epiAuthor}</text-author><date>1850</date></poem>
<cite><p>${t.cite}</p><text-author>${t.epiAuthor}</text-author></cite>
<section id="ch1-1"><title><p>1.1</p></title><p>${t.para}</p>
<section><title><p>1.1.1</p></title><p>${t.para} <image l:href="#pic.png"/></p></section></section>
</section>
<section id="ch2"><title><p>${t.ch} 2</p></title>
<p>${t.para}<a l:href="#n1" type="note">[1]</a></p>
<table><tr><th>A</th><th align="center">B</th></tr><tr><td>1</td><td colspan="1">${t.em}</td></tr></table>
<p>${(t.para + ' ').repeat(40)}</p>
</section>
<section><p>${t.para}</p></section>
</body>
<body name="notes"><title><p>${t.notes}</p></title>
<section id="n1"><title><p>1</p></title><p>${t.note1}</p></section>
<section id="n2"><title><p>2</p></title><p>${t.note2}</p><p><emphasis>${t.em}</emphasis></p></section>
</body>
<binary id="cover.jpg" content-type="image/jpeg">
${b64(cover)}
</binary>
<binary id="pic.png" content-type="image/png">${b64(png(120, 80))}</binary>
</FictionBook>
`;
}
const tr = { lang: 'tr', first: 'Ahmet', middle: 'Hamdi', last: 'Tanpınar', title: 'Sınama Kitabı: Çiçekli Güzel Şiirler', annot: 'Türkçe karakterler: ğüşıöç ĞÜŞİÖÇ.',
  epi: 'Ne içindeyim zamanın, ne de büsbütün dışında.', epiAuthor: 'A. H. Tanpınar', ch: 'Bölüm', chSub: 'Başlangıç', para: 'Bu bir sınama paragrafıdır; ılık şubat günü, öğleden sonra çay içildi.',
  em: 'vurgulu', strong: 'kalın', pic: 'Resim alt yazısı', poemTitle: 'Şiir', v1: 'Bir dalda iki kiraz,', v2: 'Biri ak biri kırmızı.', v3: 'Ağaçlar yeşil, gök mavi,', v4: 'Gönlüm şen.',
  cite: 'Alıntı: “Güzel şeyler düşünelim.”', notes: 'Notlar', note1: 'Birinci dipnot metni.', note2: 'İkinci dipnot; şiirden.' };
const ru = { lang: 'ru', first: 'Александр', middle: 'Сергеевич', last: 'Пушкин', title: 'Тестовая книга: Стихи', annot: 'Проверка кодировки ёЁ щЩ ъЪ.',
  epi: 'И жить торопится, и чувствовать спешит.', epiAuthor: 'П. А. Вяземский', ch: 'Глава', chSub: 'Начало', para: 'Мой дядя самых честных правил, когда не в шутку занемог.',
  em: 'курсив', strong: 'жирный', pic: 'Подпись к рисунку', poemTitle: 'Стихотворение', v1: 'Я помню чудное мгновенье:', v2: 'Передо мной явилась ты,', v3: 'Как мимолётное виденье,', v4: 'Как гений чистой красоты.',
  cite: '«Цитата» — с тире…', notes: 'Примечания', note1: 'Первое примечание.', note2: 'Второе примечание.' };
function encodeAs(s, enc) {
  const rev = new Map();
  for (let i = 0; i < 256; i++) { const c = E.decode(new Uint8Array([i]), enc); if (!rev.has(c)) rev.set(c, i); }
  const out = [];
  for (const ch of s) { if (rev.has(ch)) out.push(rev.get(ch)); else for (const b of Buffer.from('&#' + ch.codePointAt(0) + ';')) out.push(b); }
  return Buffer.from(out);
}
const trSafe = Object.fromEntries(Object.entries(tr).map(([k, v]) => [k, v.replace(/[“”]/g, '"')]));
fs.writeFileSync(path.join(dir, 'tr-utf8.fb2'), book({ ...tr, enc: 'utf-8' }));
fs.writeFileSync(path.join(dir, 'tr-1254.fb2'), encodeAs(book({ ...trSafe, enc: 'windows-1254' }), 'windows-1254'));
fs.writeFileSync(path.join(dir, 'ru-1251.fb2'), encodeAs(book({ ...ru, enc: 'windows-1251' }), 'windows-1251'));
fs.writeFileSync(path.join(dir, 'ru-koi8.fb2'), encodeAs(book({ ...ru, enc: 'KOI8-R' }), 'koi8-r'));
fs.copyFileSync(path.join(dir, 'ru-1251.fb2'), path.join(dir, 'kitap.fb2'));
fs.rmSync(path.join(dir, 'ru-1251.fb2.zip'), { force: true });
cp.execFileSync('zip', ['-qj', path.join(dir, 'ru-1251.fb2.zip'), path.join(dir, 'kitap.fb2')]);
fs.rmSync(path.join(dir, 'kitap.fb2'));
console.log('yazıldı:', fs.readdirSync(dir).join(', '));
