'use strict';
// Belge/çizgi roman dönüştürücü testleri (Node). Kullanım:
//   node convert/test/run-docs.js [çıktı klasörü]
// Örnekleri üretir (samples-docs.js), dönüştürür ve doğrular: zorunlu dosyalar, her XHTML/OPF/NCX katı XML (xmllint varsa
// ayrıca xmllint ile), OPF manifest ↔ dosyalar ↔ spine tutarlılığı, resim ve iç bağlantı hedefleri, betik/olay özniteliği yok,
// biçime özgü beklentiler. Çıktı klasörüne her sonuç .epub olarak da yazılır (mimetype sıkıştırmasız ve ilk).
const fs = require('fs'), path = require('path'), os = require('os'), cp = require('child_process');
const dir = path.join(__dirname, '..');
const C = require(path.join(dir, 'index.js'));
for (const f of ['_epub2', 'cbz', 'docx', 'odt', 'html', 'rtf']) require(path.join(dir, f + '.js'));
const E = require(path.join(dir, '_epub2.js'));
const { unzip, zip } = require('./zip-node.js');
const { make } = require('./samples-docs.js');

const outDir = process.argv[2] || fs.mkdtempSync(path.join(os.tmpdir(), 'murekkep-conv-'));
const sampleDir = path.join(outDir, 'ornekler');
const samples = make(sampleDir);
const hasXmllint = (() => { try { cp.execFileSync('xmllint', ['--version'], { stdio: 'ignore' }); return true; } catch (_) { return false; } })();
let failures = 0;
const fail = (name, msg) => { failures++; console.log('  ✗ ' + name + ': ' + msg); };

/** Katı XML denetimi (kendi tokenlaştırıcımızdan bağımsız, basit yığın denetimi). */
function strictXml(s) {
  const re = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/?([A-Za-z_][\w:.-]*)((?:\s+[A-Za-z_][\w:.-]*\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>|<|&(?!(?:amp|lt|gt|quot|apos|#\d+|#x[0-9a-fA-F]+);)/g;
  const stack = []; let m; let root = 0;
  while ((m = re.exec(s))) {
    const t = m[0];
    if (t === '<') return 'çıplak < konum ' + m.index;
    if (t[0] === '&') return 'kaçışsız & konum ' + m.index;
    if (!m[1]) continue;
    const attrs = m[2] || ''; const names = [...attrs.matchAll(/([A-Za-z_][\w:.-]*)\s*=/g)].map(x => x[1]);
    if (new Set(names).size !== names.length) return 'yinelenen öznitelik <' + m[1] + '>';
    if (t[1] === '/') { if (stack.pop() !== m[1]) return 'eşleşmeyen </' + m[1] + '> konum ' + m.index; }
    else if (!m[3]) { if (!stack.length) root++; stack.push(m[1]); }
    else if (!stack.length) root++;
  }
  if (stack.length) return 'kapanmamış <' + stack[stack.length - 1] + '>';
  if (root !== 1) return 'kök öğe sayısı ' + root;
  return '';
}

function validate(name, out, tmp) {
  const files = out.files;
  const str = k => { const v = files.get(k); return typeof v === 'string' ? v : v ? E.utf8(v) : null; };
  if (str('mimetype') !== 'application/epub+zip') fail(name, 'mimetype');
  const cont = str('META-INF/container.xml'); if (!cont) return fail(name, 'container.xml yok');
  const opfPath = (/full-path="([^"]+)"/.exec(cont) || [])[1]; const opf = opfPath && str(opfPath);
  if (!opf) return fail(name, 'OPF yok');
  const base = opfPath.replace(/[^/]*$/, '');
  const items = {}; for (const m of opf.matchAll(/<item\s([^>]*)\/>/g)) { const a = {}; for (const x of m[1].matchAll(/([\w:-]+)="([^"]*)"/g)) a[x[1]] = x[2]; items[a.id] = a; }
  const hrefs = new Set();
  for (const it of Object.values(items)) { const p = base + decodeURIComponent(it.href); hrefs.add(p); if (!files.has(p)) fail(name, 'manifestte olan dosya yok: ' + p); }
  for (const k of files.keys()) if (k !== 'mimetype' && !k.startsWith('META-INF/') && k !== opfPath && !hrefs.has(k)) fail(name, 'manifestte olmayan dosya: ' + k);
  const spine = [...opf.matchAll(/<itemref\s+idref="([^"]+)"/g)].map(m => m[1]);
  if (!spine.length) fail(name, 'spine boş');
  for (const id of spine) if (!items[id] || items[id]['media-type'] !== 'application/xhtml+xml') fail(name, 'spine kimliği geçersiz: ' + id);
  if (!Object.values(items).some(i => /\bnav\b/.test(i.properties || ''))) fail(name, 'nav yok');
  for (const req of ['dc:identifier', 'dc:title', 'dc:language', 'dcterms:modified']) if (opf.indexOf(req) < 0) fail(name, 'OPF ' + req + ' yok');
  // XML denetimi + bağlantılar
  const xmlFiles = [...files.keys()].filter(k => /\.(xhtml|opf|ncx|xml)$/.test(k));
  const idsOf = {};
  for (const k of xmlFiles) {
    const s = str(k); const e = strictXml(s); if (e) fail(name, k + ': ' + e);
    idsOf[k] = new Set([...s.matchAll(/\sid="([^"]+)"/g)].map(m => m[1]));
  }
  for (const k of xmlFiles.filter(k => k.endsWith('.xhtml'))) {
    const s = str(k), d = k.replace(/[^/]*$/, '');
    if (/<script|<iframe|<object|<embed|\son[a-z]+\s*=|javascript:/i.test(s)) fail(name, k + ': güvenli olmayan içerik');
    if (/\ssrc="(https?:)?\/\//i.test(s)) fail(name, k + ': dış kaynak');
    for (const m of s.matchAll(/\ssrc="([^"]+)"/g)) { const p = E.resolvePath(k, decodeURIComponent(m[1])); if (!files.has(p)) fail(name, k + ': resim yok ' + m[1]); }
    for (const m of s.matchAll(/<a\b[^>]*\shref="([^"]+)"/g)) {
      const h = m[1]; if (/^(https?|mailto|ftp):/.test(h)) continue;
      const [f, frag] = h.split('#'); const p = f ? E.resolvePath(k, decodeURIComponent(f)) : k;
      if (!files.has(p)) fail(name, k + ': bağlantı hedefi yok ' + h);
      else if (frag && !(idsOf[p] && idsOf[p].has(frag))) fail(name, k + ': çapa yok ' + h);
    }
  }
  // xmllint (ikinci, bağımsız katı ayrıştırıcı)
  if (hasXmllint) {
    const td = path.join(tmp, name.replace(/[^\w.-]/g, '_'));
    for (const k of xmlFiles) { const p = path.join(td, k); fs.mkdirSync(path.dirname(p), { recursive: true }); fs.writeFileSync(p, str(k)); }
    try { cp.execFileSync('xmllint', ['--noout', '--nonet', ...xmlFiles.map(k => path.join(td, k))], { stdio: 'pipe' }); }
    catch (e) { fail(name, 'xmllint: ' + String(e.stderr || e.message).split('\n').slice(0, 4).join(' | ')); }
  }
  return { opf, str, items, spine };
}

const xhtmlText = (out) => [...out.files.entries()].filter(([k]) => k.endsWith('.xhtml') && !k.endsWith('nav.xhtml')).map(([, v]) => v).join('\n');
const expect = {
  'el-yapimi.docx'(out, v) {
    const t = xhtmlText(out);
    const ok = (c, m) => { if (!c) fail('el-yapimi.docx', m); };
    ok(out.title === 'Gökyüzü ve Deniz (DOCX)', 'başlık ' + out.title); ok(out.author === 'Ayşe Öztürk', 'yazar'); ok(out.language === 'tr-TR', 'dil ' + out.language);
    ok(!/İçindekiler 1/.test(t), 'TOC paragrafı atlanmadı'); ok(!/gizli metin/.test(t), 'gizli metin görünüyor');
    ok(/<b>kalın<\/b>/.test(t) && /<i>eğik<\/i>/.test(t) && /<u>altı çizili<\/u>/.test(t) && /<s>üstü çizili<\/s>/.test(t) && /<sub>2<\/sub>/.test(t) && /<sup>2<\/sup>/.test(t), 'biçimler');
    ok(/<b><i>kalın-eğik<\/i><\/b>/.test(t), 'iç içe biçim');
    ok(/href="https:\/\/example.org\/dis\?a=1&amp;b=2"/.test(t), 'dış bağlantı'); ok(/href="https:\/\/example.com\/alan"/.test(t), 'HYPERLINK alanı');
    ok(/href="bolum02\.xhtml#hedef"/.test(t), 'iç bağlantı (yer imi)');
    ok(/<ul><li>Elma<\/li><li>Armut<ul><li>Ankara armudu<\/li><li>Deveci armudu<ul><li>Üçüncü düzey<\/li><\/ul><\/li><\/ul><\/li><li>Şeftali<\/li><\/ul>/.test(t), 'iç içe madde listesi');
    ok(/<ol start="3"><li>Üçüncü adım/.test(t), 'numara sürmesi');
    ok(/<th>Ad<\/th>/.test(t) && /rowspan="2">Gül/.test(t) && /colspan="2">İki sütunu/.test(t), 'tablo birleştirme');
    ok(/<img src="\.\.\/img\/image1\.png" alt="Şekil: deniz" width="300"\/>/.test(t), 'resim');
    ok(!/emf/i.test([...out.files.keys()].join()), 'EMF kopyalandı');
    ok(/class="pagebreak"/.test(t), 'sayfa sonu');
    ok(out.files.has('OEBPS/text/notlar.xhtml') && (str => (str.match(/class="note"/g) || []).length === 3)(out.files.get('OEBPS/text/notlar.xhtml')), 'üç not');
    ok(/href="bolum01\.xhtml#nref1"/.test(out.files.get('OEBPS/text/notlar.xhtml')), 'not geri bağlantısı');
    ok(/<blockquote>/.test(t), 'alıntı'); ok(/<h1 id="[^"]+" class="title">Gökyüzü ve Deniz<\/h1>/.test(t), 'Konu Başlığı');
    ok(v.spine.length === 3, 'bölüm sayısı ' + v.spine.length);
  },
  'el-yapimi.odt'(out, v) {
    const t = xhtmlText(out); const ok = (c, m) => { if (!c) fail('el-yapimi.odt', m); };
    ok(out.title === 'Rüzgârın Kitabı (ODT)', 'başlık'); ok(out.author === 'Mehmet Işıklı', 'yazar'); ok(out.language === 'tr-TR', 'dil');
    ok(!/atlanmalı|Yorum/.test(t), 'içindekiler/yorum atlanmadı');
    ok(/<b>kalın<\/b>/.test(t) && /<i>eğik<\/i>/.test(t) && /<u>altı çizili<\/u>/.test(t) && /<s>üstü çizili<\/s>/.test(t) && /<sup>2<\/sup>/.test(t) && /<sub>2<\/sub>/.test(t), 'biçimler');
    ok(/<ul><li>Elma<\/li><li>Armut<ul><li>Ankara armudu<\/li><\/ul><\/li><li>Şeftali<\/li><\/ul>/.test(t), 'madde listesi');
    ok(/<ol><li>Birinci adım<\/li><li>İkinci adım<ol><li>alt adım<\/li><\/ol><\/li><\/ol>/.test(t), 'numaralı liste');
    ok(/rowspan="2">Gül/.test(t) && /colspan="2">İki sütun/.test(t) && /<th>Ad<\/th>/.test(t), 'tablo');
    ok(/<img src="\.\.\/img\/deniz\.png" alt="Deniz resmi" width="300"\/>/.test(t), 'resim');
    ok(/Şekil 1: Altyazılı resim/.test(t), 'metin kutusu altyazısı');
    ok(/href="bolum02\.xhtml#hedef"/.test(t) && /href="#bas"/.test(t), 'iç bağlantılar');
    ok(/class="pagebreak"/.test(t), 'sayfa sonu'); ok(/<blockquote>/.test(t), 'alıntı'); ok(/class="title"/.test(t), 'Konu Başlığı');
    ok((out.files.get('OEBPS/text/notlar.xhtml') || '').split('class="note"').length === 3, 'iki not');
    ok(/   Boşluklar/.test(t), 'text:s');
  },
  'el-yapimi.rtf'(out, v) {
    const t = xhtmlText(out); const ok = (c, m) => { if (!c) fail('el-yapimi.rtf', m); };
    ok(out.title === 'RTF Deneme: Çığ', 'başlık ' + out.title); ok(out.author === 'Zeynep Şahin', 'yazar ' + out.author); ok(out.language === 'tr', 'dil');
    ok(/ğüşıöç ĞÜŞİÖÇ/.test(t), 'cp1254'); ok(/Unicode: şğı ve € avro/.test(t), '\\u ve \\uc ' + (/Unicode:[^<]*/.exec(t) || [''])[0]);
    ok(/Привет/.test(t), 'cp1251'); ok(/sembol •/.test(t), 'Symbol yazı tipi');
    ok(/<b>kalın<\/b>/.test(t) && /<i>eğik<\/i>/.test(t) && /<u>altı çizili<\/u>/.test(t) && /<s>üstü çizili<\/s>/.test(t) && /<sub>2<\/sub>/.test(t) && /<sup>2<\/sup>/.test(t), 'biçimler');
    ok(/<h1 id="[^"]+">Birinci Bölüm: Çağlar<\/h1>/.test(t) && /<h2 id="[^"]+">Liste ve tablo<\/h2>/.test(t), 'başlıklar');
    ok(/href="https:\/\/example.org\/rtf"><u>Mürekkep sitesi<\/u><\/a>/.test(t), 'köprü');
    ok(/<ul><li>Birinci madde<ul><li>İkinci düzey<\/li><\/ul><\/li><\/ul><ol><li>Numaralı bir<\/li><li>Numaralı iki<\/li><\/ol>/.test(t), 'listeler');
    ok(/<table>\n<tr><td><b>Ad<\/b><\/td><td><b>Şehir<\/b><\/td><\/tr>\n<tr><td>Gül<\/td><td>İzmir<\/td><\/tr>/.test(t), 'tablo');
    ok(/<img src="\.\.\/img\/resim1\.png" alt="" width="240"\/>/.test(t), 'PNG resim');
    ok(/href="bolum01\.xhtml#son"/.test(t), 'yer imi bağlantısı');
    ok(/Dipnot metni: şğ/.test(out.files.get('OEBPS/text/notlar.xhtml') || ''), 'dipnot');
    ok(v.spine.length === 3, 'bölümler ' + v.spine.length);
    ok(/kesintisiz boş luk, tire‑ve­yumuşa—k/.test(t), 'özel karakterler');
  },
  'kirli.html'(out) {
    const t = xhtmlText(out); const ok = (c, m) => { if (!c) fail('kirli.html', m); };
    ok(out.title === 'Kirli & Tehlikeli Sayfa', 'başlık'); ok(out.author === 'Deneme Yazarı', 'yazar'); ok(out.language === 'tr', 'dil');
    ok(!/alert|evil|steal|Gönder|<circle|<form|<input/.test(t), 'arındırma');
    ok(/<img src="\.\.\/img\/resim\.png" alt="gömülü"\/>/.test(t), 'data: resmi'); ok(/\[uzak\]/.test(t), 'uzak resim alt metni');
    ok(/<a>kötü bağlantı<\/a>/.test(t) && /href="#son"/.test(t) && /href="https:\/\/ok.example\/"/.test(t), 'bağlantılar');
    ok(/ğı öç/.test(t), 'varlıklar');
  },
  'uzun-1254.html'(out, v) {
    const t = xhtmlText(out); const ok = (c, m) => { if (!c) fail('uzun-1254.html', m); };
    ok(v.spine.length === 12, 'h1 bölümleme ' + v.spine.length); ok(/ağaçların gölgesinde ışık/.test(t), 'cp1254 meta charset'); ok(out.title === 'Uzun Kitap', 'başlık');
  },
  'kitap.htmlz'(out, v) {
    const t = xhtmlText(out); const ok = (c, m) => { if (!c) fail('kitap.htmlz', m); };
    ok(out.title === 'HTMLZ Kitabı' && out.author === 'Calibre Kullanıcısı', 'metadata.opf'); ok(/properties="cover-image"/.test(v.opf), 'kapak');
    ok(/<img src="\.\.\/img\/r_zg_r\.png" alt="rüzgâr"\/>/.test(t), 'yerel resim'); ok(/href="#x"/.test(t) && /<a id="x">başka dosya<\/a>/.test(t), 'bağlantılar');
  },
  'manga-rtl.cbz'(out, v) {
    const ok = (c, m) => { if (!c) fail('manga-rtl.cbz', m); };
    ok(out.title === 'Kıyı Hikâyeleri #3: Deniz Fenerinin Sırrı', 'başlık ' + out.title); ok(out.author === 'Ali Veli, Ayşe Fatma', 'yazar ' + out.author); ok(out.language === 'tr', 'dil');
    ok(/page-progression-direction="rtl"/.test(v.opf), 'rtl'); ok(/rendition:layout">pre-paginated/.test(v.opf) && /rendition:spread">auto/.test(v.opf), 'sabit düzen');
    ok(v.spine.length === 13, 'sayfa sayısı ' + v.spine.length);
    const pages = v.spine.map(id => v.str('OEBPS/' + v.items[id].href));
    ok(/width=600, height=900/.test(pages[0]) && /width=1200, height=900/.test(pages[12]), 'viewport');
    ok(/rendition:page-spread-center/.test(v.opf), 'çift sayfa');
    ok(/id="cover-image" href="img\/s0001\.png"/.test(v.opf), 'kapak ilk resim');
    // doğal sıra: s0002 = page2, s0010 = page10 (resimdeki sayılar örnek üretiminde)
    const names = [...out.files.keys()].filter(k => /img\/s\d+/.test(k)); ok(names.length === 13, 'resim sayısı');
    ok(/belongs-to-collection" id="series">Kıyı Hikâyeleri</.test(v.opf) && /group-position">3</.test(v.opf), 'seri');
    ok(/Bölüm 2/.test(v.str('OEBPS/nav.xhtml')), 'klasör içindekiler');
  },
  'duz.cbz'(out, v) { if (v.spine.length !== 4 || /rtl/.test(v.opf) || out.title !== 'duz') fail('duz.cbz', 'düz cbz'); },
  'kucuk.cbt'(out, v) { if (v.spine.length !== 3) fail('kucuk.cbt', 'tar sayfaları ' + v.spine.length); },
  'textutil.docx'(out, v) { const t = xhtmlText(out); if (!/<h1 id="[^"]+">Birinci Bölüm: Ağaçlar<\/h1>/.test(t) || v.spine.length !== 2) fail('textutil.docx', 'boyuttan başlık/bölüm'); },
  'textutil.odt'(out, v) { const t = xhtmlText(out); if (!/<h1 id="[^"]+">Birinci Bölüm: Ağaçlar<\/h1>/.test(t) || !/<ul><li>Elma/.test(t) || !/<table>/.test(t)) fail('textutil.odt', 'başlık/liste/tablo'); },
  'textutil.rtf'(out, v) { const t = xhtmlText(out); if (!/<h1 id="[^"]+">Birinci Bölüm: Ağaçlar<\/h1>/.test(t) || !/<ul><li>Elma<\/li><li>Armut<ul>/.test(t) || !/<table>/.test(t) || !/href="https:\/\/example.org\/kitap"/.test(t)) fail('textutil.rtf', 'başlık/liste/tablo/bağlantı'); },
};
const expectError = { 'rar-arsivi.cbr': /RAR \(CBR\)/, 'aslinda-rar.cbz': /RAR \(CBR\)/ };

(async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'murekkep-xml-'));
  for (const [name, p] of Object.entries(samples)) {
    const bytes = new Uint8Array(fs.readFileSync(p));
    const before = failures;
    let out;
    try { out = await C.convert({ name, bytes, unzip }); }
    catch (e) {
      if (expectError[name] && expectError[name].test(e.message)) { console.log('✓ ' + name + ' → beklenen hata: ' + e.message.slice(0, 90) + '…'); continue; }
      fail(name, 'hata: ' + (e.stack || e)); continue;
    }
    if (expectError[name]) { fail(name, 'hata bekleniyordu'); continue; }
    const v = validate(name, out, tmp);
    if (v && expect[name]) expect[name](out, v);
    const epub = path.join(outDir, name.replace(/\.[^.]+$/, '') + '-' + out.format + '.epub');
    fs.writeFileSync(epub, zip(out.files));
    console.log((failures === before ? '✓ ' : '✗ ') + name + ' → ' + out.format + ' · "' + out.title + '" · ' + (out.author || '-') + ' · ' + (out.language || '-') + ' · ' + out.files.size + ' dosya · ' + path.basename(epub));
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  console.log(failures ? '\n' + failures + ' HATA' : '\nHepsi geçti. Çıktılar: ' + outDir);
  process.exit(failures ? 1 : 0);
})();
