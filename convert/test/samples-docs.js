'use strict';
// run-docs.js için örnek dosyaları üretir (DOCX/ODT/RTF/HTML/HTMLZ/CBZ/CBT/CBR). Hepsi burada sıfırdan yazılır;
// macOS'ta textutil varsa onunla HTML'den DOCX/ODT/RTF de üretilir (biçemsiz, "gerçek dünya" çıktısı).
const fs = require('fs'), path = require('path'), zlib = require('zlib'), cp = require('child_process');
const { zip } = require('./zip-node.js');

// ------------------------------------------------------------ resimler
const crcT = []; for (let i = 0; i < 256; i++) { let c = i; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; crcT[i] = c >>> 0; }
const crc = b => { let c = 0xFFFFFFFF; for (const x of b) c = crcT[(c ^ x) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
const chunk = (t, d) => { const l = Buffer.alloc(4); l.writeUInt32BE(d.length); const td = Buffer.concat([Buffer.from(t), d]); const c = Buffer.alloc(4); c.writeUInt32BE(crc(td)); return Buffer.concat([l, td, c]); };
// 5x7 rakam yazı tipi (sayfa numarası resme çizilir)
const DIG = ['01110100011001110101110011000101110', '00100011000010000100001000010001110', '01110100010000100010001000100011111', '11111000100010000010000011000101110',
  '00010001100101010010111110001000010', '11111100001111000001000011000101110', '00110010001000011110100011000101110', '11111000010001000100010000100001000',
  '01110100011000101110100011000101110', '01110100011000101111000010001001100'];
/** Gri tonlu PNG: kenarlık, panel çizgileri ve büyük sayfa numarası. */
function png(w, h, label, opts) {
  opts = opts || {};
  const raw = Buffer.alloc((w * 3 + 1) * h);
  const s = String(label || '');
  const scale = Math.max(4, Math.floor(Math.min(w / (s.length * 7 + 2), h / 10) * 0.6));
  const tw = s.length * 6 * scale, x0 = Math.floor((w - tw) / 2), y0 = Math.floor(h * 0.42 - 3.5 * scale);
  for (let y = 0; y < h; y++) {
    raw[y * (w * 3 + 1)] = 0;
    for (let x = 0; x < w; x++) {
      let v = opts.bg || 238;
      if (x < 10 || y < 10 || x >= w - 10 || y >= h - 10) v = 20;
      else if (Math.abs(y - Math.floor(h / 3)) < 4 || Math.abs(y - Math.floor(h * 2 / 3)) < 4 || (opts.spread && Math.abs(x - w / 2) < 4)) v = 60;
      const gx = Math.floor((x - x0) / scale), gy = Math.floor((y - y0) / scale);
      if (gy >= 0 && gy < 7 && gx >= 0) { const ci = Math.floor(gx / 6), cx = gx % 6; if (ci < s.length && cx < 5 && /\d/.test(s[ci]) && DIG[+s[ci]][gy * 5 + cx] === '1') v = 0; }
      const o = y * (w * 3 + 1) + 1 + x * 3; raw[o] = raw[o + 1] = raw[o + 2] = v;
    }
  }
  const ih = Buffer.alloc(13); ih.writeUInt32BE(w, 0); ih.writeUInt32BE(h, 4); ih[8] = 8; ih[9] = 2;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ih), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}
function jpeg(dir, w, h, label) {   // sips ile PNG → JPEG (macOS); yoksa PNG döner
  const p = path.join(dir, '_tmp_' + label + '.png'); fs.writeFileSync(p, png(w, h, label));
  try { cp.execFileSync('sips', ['-s', 'format', 'jpeg', p, '--out', p + '.jpg'], { stdio: 'ignore' }); const b = fs.readFileSync(p + '.jpg'); fs.unlinkSync(p + '.jpg'); fs.unlinkSync(p); return { data: b, ext: 'jpg' }; }
  catch (_) { const b = fs.readFileSync(p); fs.unlinkSync(p); return { data: b, ext: 'png' }; }
}
const map = o => new Map(Object.entries(o));

// ------------------------------------------------------------ DOCX (elle)
function docx() {
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006"';
  const p = (style, runs, extra) => '<w:p><w:pPr>' + (style ? '<w:pStyle w:val="' + style + '"/>' : '') + (extra || '') + '</w:pPr>' + runs + '</w:p>';
  const r = (t, rpr) => '<w:r>' + (rpr ? '<w:rPr>' + rpr + '</w:rPr>' : '') + '<w:t xml:space="preserve">' + t + '</w:t></w:r>';
  const li = (num, lvl, t) => p('ListParagraph', r(t), '<w:numPr><w:ilvl w:val="' + lvl + '"/><w:numId w:val="' + num + '"/></w:numPr>');
  const img = (rid, cx, cy, d) => '<w:r><w:drawing><wp:inline><wp:extent cx="' + cx + '" cy="' + cy + '"/><wp:docPr id="1" name="Resim 1" descr="' + d + '"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:blipFill><a:blip r:embed="' + rid + '"/></pic:blipFill></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r>';
  const tc = (t, pr) => '<w:tc><w:tcPr>' + (pr || '') + '</w:tcPr>' + p('', r(t)) + '</w:tc>';
  const body = [
    p('TOC1', r('İçindekiler 1 (atlanmalı)')),
    p('Title', r('Gökyüzü ve Deniz')),
    p('Heading1', '<w:bookmarkStart w:id="0" w:name="_Toc1"/>' + r('Birinci Bölüm: Işık') + '<w:bookmarkEnd w:id="0"/>'),
    p('', r('Düz, ') + r('kalın', '<w:b/>') + r(', ') + r('eğik', '<w:i/>') + r(', ') + r('altı çizili', '<w:u w:val="single"/>') + r(', ') + r('üstü çizili', '<w:strike/>') +
      r(' ve H') + r('2', '<w:vertAlign w:val="subscript"/>') + r('O, x') + r('2', '<w:vertAlign w:val="superscript"/>') + r('. ') + r('gizli metin', '<w:vanish/>') +
      r('Kalın ', '<w:b/>') + r('kalın-eğik', '<w:b/><w:i/>') + r('.') + '<w:r><w:footnoteReference w:id="1"/></w:r>'),
    p('', r('Türkçe: ğüşıöç ĞÜŞİÖÇ. ') + '<w:hyperlink r:id="rIdLink"><w:r><w:rPr><w:rStyle w:val="Hyperlink"/></w:rPr><w:t>Dış bağlantı</w:t></w:r></w:hyperlink>' + r(', ') +
      '<w:hyperlink w:anchor="hedef"><w:r><w:t>iç bağlantı (ikinci bölüme)</w:t></w:r></w:hyperlink>' + r(', ') +
      '<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> HYPERLINK "https://example.com/alan" </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>' + r('alan bağlantısı') + '<w:r><w:fldChar w:fldCharType="end"/></w:r>' +
      r('. Sonnot burada') + '<w:r><w:endnoteReference w:id="2"/></w:r>' + r('.')),
    p('Heading2', r('Listeler')),
    li(1, 0, 'Elma'), li(1, 0, 'Armut'), li(1, 1, 'Ankara armudu'), li(1, 1, 'Deveci armudu'), li(1, 2, 'Üçüncü düzey'), li(1, 0, 'Şeftali'),
    li(2, 0, 'Birinci adım'), li(2, 0, 'İkinci adım'),
    p('', r('Araya giren paragraf.')),
    li(2, 0, 'Üçüncü adım (numara sürmeli: 3)'),
    p('Heading2', r('Tablo')),
    '<w:tbl><w:tblGrid><w:gridCol/><w:gridCol/><w:gridCol/></w:tblGrid>' +
      '<w:tr><w:trPr><w:tblHeader/></w:trPr>' + tc('Ad') + tc('Şehir') + tc('Not') + '</w:tr>' +
      '<w:tr>' + tc('Gül', '<w:vMerge w:val="restart"/>') + tc('İzmir') + tc('A') + '</w:tr>' +
      '<w:tr>' + tc('', '<w:vMerge/>') + tc('Muğla') + tc('B') + '</w:tr>' +
      '<w:tr>' + tc('İki sütunu kaplayan hücre', '<w:gridSpan w:val="2"/>') + tc('C') + '</w:tr></w:tbl>',
    p('', r('Bir resim (PNG, 300 piksel):')),
    p('', img('rIdImg', 300 * 9525, 180 * 9525, 'Şekil: deniz')),
    p('', img('rIdEmf', 100 * 9525, 100 * 9525, 'EMF atlanır') + r('EMF resmi atlandı.')),
    p('', r('Sayfa sonundan önce.') + '<w:r><w:br w:type="page"/></w:r>'),
    p('Heading1', '<w:bookmarkStart w:id="1" w:name="hedef"/>' + r('İkinci Bölüm: Deniz') + '<w:bookmarkEnd w:id="1"/>'),
    p('', r('Deniz kıyısında uzun bir yürüyüş. İkinci dipnot') + '<w:r><w:footnoteReference w:id="3"/></w:r>' + r('.')),
    p('Heading3', r('Alt başlık')),
    p('Quote', r('Bir alıntı paragrafı.')),
    p('', r('Ortalanmış son paragraf.'), '<w:jc w:val="center"/>'),
    '<w:sectPr/>',
  ].join('');
  const doc = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<w:document ' + W + '><w:body>' + body + '</w:body></w:document>';
  const style = (id, name, extra) => '<w:style w:type="paragraph" w:styleId="' + id + '"><w:name w:val="' + name + '"/>' + (extra || '') + '</w:style>';
  const styles = '<?xml version="1.0" encoding="UTF-8"?>\n<w:styles ' + W + '><w:docDefaults><w:rPrDefault><w:rPr><w:sz w:val="22"/><w:lang w:val="tr-TR"/></w:rPr></w:rPrDefault></w:docDefaults>' +
    style('Normal', 'Normal') + style('Title', 'Title', '<w:basedOn w:val="Normal"/>') +
    style('Heading1', 'heading 1', '<w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="0"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/></w:rPr>') +
    style('Heading2', 'heading 2', '<w:basedOn w:val="Normal"/><w:pPr><w:outlineLvl w:val="1"/></w:pPr>') +
    style('Heading3', 'heading 3', '<w:basedOn w:val="Normal"/>') + style('Quote', 'Quote') + style('ListParagraph', 'List Paragraph') + style('TOC1', 'toc 1') +
    '<w:style w:type="character" w:styleId="Hyperlink"><w:name w:val="Hyperlink"/><w:rPr><w:u w:val="single"/></w:rPr></w:style></w:styles>';
  const lvl = (i, fmt, text) => '<w:lvl w:ilvl="' + i + '"><w:start w:val="1"/><w:numFmt w:val="' + fmt + '"/><w:lvlText w:val="' + text + '"/></w:lvl>';
  const numbering = '<?xml version="1.0" encoding="UTF-8"?>\n<w:numbering ' + W + '>' +
    '<w:abstractNum w:abstractNumId="0">' + lvl(0, 'bullet', '•') + lvl(1, 'bullet', 'o') + lvl(2, 'bullet', '▪') + '</w:abstractNum>' +
    '<w:abstractNum w:abstractNumId="1">' + lvl(0, 'decimal', '%1.') + lvl(1, 'lowerLetter', '%2)') + '</w:abstractNum>' +
    '<w:num w:numId="1"><w:abstractNumId w:val="0"/></w:num><w:num w:numId="2"><w:abstractNumId w:val="1"/></w:num></w:numbering>';
  const note = (tag, id, t) => '<w:' + tag + ' w:id="' + id + '"><w:p><w:r><w:' + tag + 'Ref/></w:r>' + r(' ' + t) + '</w:p></w:' + tag + '>';
  const footnotes = '<?xml version="1.0" encoding="UTF-8"?>\n<w:footnotes ' + W + '><w:footnote w:type="separator" w:id="-1"><w:p><w:r><w:separator/></w:r></w:p></w:footnote>' +
    note('footnote', 1, 'Birinci dipnot: <w:r><w:t>açıklama</w:t></w:r>'.replace(/<[^>]+>/g, '')) + note('footnote', 3, 'İkinci dipnot metni.') + '</w:footnotes>';
  const endnotes = '<?xml version="1.0" encoding="UTF-8"?>\n<w:endnotes ' + W + '>' + note('endnote', 2, 'Sonnot metni (ğüş).') + '</w:endnotes>';
  const rel = (id, type, target, ext) => '<Relationship Id="' + id + '" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/' + type + '" Target="' + target + '"' + (ext ? ' TargetMode="External"' : '') + '/>';
  const R = '<?xml version="1.0" encoding="UTF-8"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">';
  return zip(map({
    '[Content_Types].xml': '<?xml version="1.0" encoding="UTF-8"?>\n<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="xml" ContentType="application/xml"/><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="png" ContentType="image/png"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/></Types>',
    '_rels/.rels': R + rel('rId1', 'officeDocument', 'word/document.xml') + '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>',
    'word/_rels/document.xml.rels': R + rel('rIdS', 'styles', 'styles.xml') + rel('rIdN', 'numbering', 'numbering.xml') + rel('rIdF', 'footnotes', 'footnotes.xml') + rel('rIdE', 'endnotes', 'endnotes.xml') +
      rel('rIdImg', 'image', 'media/image1.png') + rel('rIdEmf', 'image', 'media/image2.emf') + rel('rIdLink', 'hyperlink', 'https://example.org/dis?a=1&amp;b=2', true) + '</Relationships>',
    'word/document.xml': doc, 'word/styles.xml': styles, 'word/numbering.xml': numbering, 'word/footnotes.xml': footnotes, 'word/endnotes.xml': endnotes,
    'word/media/image1.png': png(300, 180, '1'), 'word/media/image2.emf': Buffer.from([1, 0, 0, 0, 0x6C, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0]),
    'docProps/core.xml': '<?xml version="1.0" encoding="UTF-8"?>\n<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>Gökyüzü ve Deniz (DOCX)</dc:title><dc:creator>Ayşe Öztürk</dc:creator><dc:language>tr-TR</dc:language></cp:coreProperties>',
  }));
}

// ------------------------------------------------------------ ODT (elle)
function odt() {
  const NS = 'xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" xmlns:xlink="http://www.w3.org/1999/xlink" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:meta="urn:oasis:names:tc:opendocument:xmlns:meta:1.0" xmlns:svg="urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0" office:version="1.3"';
  const content = '<?xml version="1.0" encoding="UTF-8"?>\n<office:document-content ' + NS + '><office:automatic-styles>' +
    '<style:style style:name="T1" style:family="text"><style:text-properties fo:font-weight="bold"/></style:style>' +
    '<style:style style:name="T2" style:family="text"><style:text-properties fo:font-style="italic"/></style:style>' +
    '<style:style style:name="T3" style:family="text"><style:text-properties style:text-underline-style="solid"/></style:style>' +
    '<style:style style:name="T4" style:family="text"><style:text-properties style:text-line-through-style="solid"/></style:style>' +
    '<style:style style:name="T5" style:family="text"><style:text-properties style:text-position="super 58%"/></style:style>' +
    '<style:style style:name="T6" style:family="text"><style:text-properties style:text-position="-33% 58%"/></style:style>' +
    '<style:style style:name="P1" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:text-align="center"/></style:style>' +
    '<style:style style:name="P2" style:family="paragraph" style:parent-style-name="Standard"><style:paragraph-properties fo:break-before="page"/></style:style>' +
    '<text:list-style style:name="L1"><text:list-level-style-bullet text:level="1" text:bullet-char="•"/><text:list-level-style-bullet text:level="2" text:bullet-char="◦"/></text:list-style>' +
    '<text:list-style style:name="L2"><text:list-level-style-number text:level="1" style:num-format="1"/><text:list-level-style-number text:level="2" style:num-format="a"/></text:list-style>' +
    '</office:automatic-styles><office:body><office:text>' +
    '<text:sequence-decls><text:sequence-decl text:display-outline-level="0" text:name="Illustration"/></text:sequence-decls>' +
    '<text:table-of-content text:name="İçindekiler"><text:index-body><text:p>İçindekiler — atlanmalı</text:p></text:index-body></text:table-of-content>' +
    '<text:p text:style-name="Title">Rüzgârın Kitabı</text:p>' +
    '<text:h text:style-name="Heading_20_1" text:outline-level="1"><text:bookmark text:name="bas"/>Birinci Bölüm: Çınar</text:h>' +
    '<text:p text:style-name="Standard">Düz, <text:span text:style-name="T1">kalın</text:span>, <text:span text:style-name="T2">eğik</text:span>, <text:span text:style-name="T3">altı çizili</text:span>, <text:span text:style-name="T4">üstü çizili</text:span>, x<text:span text:style-name="T5">2</text:span> ve H<text:span text:style-name="T6">2</text:span>O.<text:s text:c="3"/>Boşluklar.<text:tab/>Sekme.<text:line-break/>Yeni satır. Dipnot<text:note text:id="ftn1" text:note-class="footnote"><text:note-citation>1</text:note-citation><text:note-body><text:p text:style-name="Footnote">Birinci dipnot (ğüşıöç).</text:p></text:note-body></text:note>.</text:p>' +
    '<text:p text:style-name="Standard">Türkçe: ğüşıöç ĞÜŞİÖÇ. <text:a xlink:type="simple" xlink:href="https://example.org/odt">Dış bağlantı</text:a>, <text:a xlink:href="#hedef">iç bağlantı</text:a>, <text:bookmark-ref text:ref-name="bas" text:reference-format="text">başa dön</text:bookmark-ref>.<text:soft-page-break/></text:p>' +
    '<text:h text:outline-level="2">Listeler</text:h>' +
    '<text:list text:style-name="L1"><text:list-item><text:p>Elma</text:p></text:list-item><text:list-item><text:p>Armut</text:p><text:list><text:list-item><text:p>Ankara armudu</text:p></text:list-item></text:list></text:list-item><text:list-item><text:p>Şeftali</text:p></text:list-item></text:list>' +
    '<text:list text:style-name="L2"><text:list-item><text:p>Birinci adım</text:p></text:list-item><text:list-item><text:p>İkinci adım</text:p><text:list><text:list-item><text:p>alt adım</text:p></text:list-item></text:list></text:list-item></text:list>' +
    '<text:h text:outline-level="2">Tablo</text:h>' +
    '<table:table table:name="T"><table:table-column table:number-columns-repeated="3"/><table:table-header-rows><table:table-row><table:table-cell><text:p>Ad</text:p></table:table-cell><table:table-cell><text:p>Şehir</text:p></table:table-cell><table:table-cell><text:p>Not</text:p></table:table-cell></table:table-row></table:table-header-rows>' +
    '<table:table-row><table:table-cell table:number-rows-spanned="2"><text:p>Gül</text:p></table:table-cell><table:table-cell><text:p>İzmir</text:p></table:table-cell><table:table-cell><text:p>A</text:p></table:table-cell></table:table-row>' +
    '<table:table-row><table:covered-table-cell/><table:table-cell><text:p>Muğla</text:p></table:table-cell><table:table-cell><text:p>B</text:p></table:table-cell></table:table-row>' +
    '<table:table-row><table:table-cell table:number-columns-spanned="2"><text:p>İki sütun</text:p></table:table-cell><table:covered-table-cell/><table:table-cell><text:p>C</text:p></table:table-cell></table:table-row></table:table>' +
    '<text:p text:style-name="Standard"><draw:frame draw:name="Resim1" text:anchor-type="as-char" svg:width="7.94cm" svg:height="4.76cm"><draw:image xlink:href="Pictures/deniz.png" xlink:type="simple"/><svg:title>Deniz resmi</svg:title></draw:frame></text:p>' +
    '<text:p text:style-name="Standard"><draw:frame draw:name="Çerçeve1" text:anchor-type="paragraph" svg:width="6cm"><draw:text-box><text:p><draw:frame draw:name="Resim2" svg:width="4cm"><draw:image xlink:href="Pictures/deniz.png"/></draw:frame>Şekil 1: Altyazılı resim</text:p></draw:text-box></draw:frame></text:p>' +
    '<text:h text:outline-level="1" text:style-name="P2"><text:bookmark-start text:name="hedef"/>İkinci Bölüm: Dalga<text:bookmark-end text:name="hedef"/></text:h>' +
    '<text:p text:style-name="P1">Ortalanmış paragraf. Sonnot<text:note text:note-class="endnote"><text:note-citation>i</text:note-citation><text:note-body><text:p>Sonnot metni.</text:p></text:note-body></text:note>.</text:p>' +
    '<text:section text:name="Bölüm"><text:h text:outline-level="3">Alt başlık (bölüm içinde)</text:h><text:p text:style-name="Quotations">Bir alıntı.</text:p></text:section>' +
    '<office:annotation><text:p>Yorum — görünmemeli</text:p></office:annotation>' +
    '</office:text></office:body></office:document-content>';
  const styles = '<?xml version="1.0" encoding="UTF-8"?>\n<office:document-styles ' + NS + '><office:styles>' +
    '<style:default-style style:family="paragraph"><style:text-properties fo:font-size="12pt" fo:language="tr" fo:country="TR"/></style:default-style>' +
    '<style:style style:name="Standard" style:family="paragraph"/>' +
    '<style:style style:name="Title" style:display-name="Title" style:family="paragraph"><style:text-properties fo:font-size="28pt" fo:font-weight="bold"/></style:style>' +
    '<style:style style:name="Heading_20_1" style:display-name="Heading 1" style:family="paragraph" style:default-outline-level="1"/>' +
    '<style:style style:name="Quotations" style:family="paragraph"/>' +
    '</office:styles></office:document-styles>';
  const meta = '<?xml version="1.0" encoding="UTF-8"?>\n<office:document-meta ' + NS + '><office:meta><dc:title>Rüzgârın Kitabı (ODT)</dc:title><dc:creator>Mehmet Işıklı</dc:creator><dc:language>tr-TR</dc:language><meta:keyword>deneme</meta:keyword></office:meta></office:document-meta>';
  return zip(map({
    mimetype: 'application/vnd.oasis.opendocument.text', 'content.xml': content, 'styles.xml': styles, 'meta.xml': meta, 'Pictures/deniz.png': png(300, 180, '2'),
    'META-INF/manifest.xml': '<?xml version="1.0" encoding="UTF-8"?>\n<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/></manifest:manifest>',
  }));
}

// ------------------------------------------------------------ RTF (elle)
function rtf() {
  const hex = png(240, 120, '3').toString('hex').replace(/(.{128})/g, '$1\n');
  const s = '{\\rtf1\\ansi\\ansicpg1254\\deff0\\deflang1055{\\fonttbl{\\f0\\froman\\fcharset162 Times New Roman;}{\\f1\\fswiss\\fcharset204 Arial;}{\\f2\\fnil\\fcharset2 Symbol;}}\n' +
    '{\\colortbl;\\red0\\green0\\blue0;}\n{\\stylesheet{\\s0 Normal;}{\\s1\\outlinelevel0\\b\\fs36 heading 1;}{\\s2\\outlinelevel1\\b\\fs28 heading 2;}{\\*\\cs10 Default Paragraph Font;}}\n' +
    '{\\info{\\title RTF Deneme: \\\'c7\\\'fd\\\'f0}{\\author Zeynep \\\'deahin}{\\subject Konu}}\n' +
    '{\\*\\generator Elle yaz\\\'fdld\\\'fd;}\\viewkind4\\uc1\n' +
    '\\pard\\s1\\outlinelevel0\\b\\fs36 Birinci B\\\'f6l\\\'fcm: \\\'c7a\\\'f0lar\\b0\\fs24\\par\n' +
    '\\pard\\s0 Kod sayfas\\\'fd 1254: \\\'f0\\\'fc\\\'fe\\\'fd\\\'f6\\\'e7 \\\'d0\\\'dc\\\'de\\\'dd\\\'d6\\\'c7. Unicode: \\u351?\\u287?\\u305? ve \\uc2\\u8364??\\uc1  avro. {\\b kal\\\'fdn} {\\i e\\\'f0ik} {\\ul alt\\\'fd \\\'e7izili\\ulnone} {\\strike \\\'fcst\\\'fc \\\'e7izili} H{\\sub 2}O x{\\super 2}.\\par\n' +
    '{\\f1 \\\'cf\\\'f0\\\'e8\\\'e2\\\'e5\\\'f2 (Kiril 1251)}, sembol {\\f2\\\'b7} ve \\~kesintisiz\\~bo\\\'fe luk, tire\\_ve\\-yumu\\\'fea\\emdash k.\\line Yeni sat\\\'fdr.\\tab Sekme.\\par\n' +
    'Ba\\\'f0lant\\\'fd: {\\field{\\*\\fldinst{HYPERLINK "https://example.org/rtf"}}{\\fldrslt{\\ul Mürekkep sitesi}}} ve dipnot{\\super\\chftn}{\\footnote\\pard\\plain{\\super\\chftn} Dipnot metni: \\\'fe\\\'f0.}. {\\*\\bkmkstart son}Yer imi{\\*\\bkmkend son}.\\par\n' +
    '\\pard\\s2\\outlinelevel1\\b\\fs28 Liste ve tablo\\b0\\fs24\\par\n' +
    '\\pard\\ls1\\ilvl0{\\listtext\\\'95\\tab}Birinci madde\\par\n{\\listtext\\\'95\\tab}\\ls1\\ilvl1 \\\'ddkinci d\\\'fczey\\par\n\\pard\\ls2\\ilvl0{\\listtext 1.\\tab}Numaral\\\'fd bir\\par\n{\\listtext 2.\\tab}Numaral\\\'fd iki\\par\n' +
    '\\pard\\trowd\\cellx3000\\cellx6000\\intbl{\\b Ad}\\cell{\\b \\\'deehir}\\cell\\row\\trowd\\cellx3000\\cellx6000\\intbl G\\\'fcl\\cell \\\'ddzmir\\cell\\row\n' +
    '\\pard Resim: {\\*\\shppict{\\pict\\pngblip\\picw240\\pich120\\picwgoal3600\\pichgoal1800\n' + hex + '}}{\\nonshppict{\\pict\\wmetafile8 0102}}\\par\n' +
    '\\page\\pard\\s1\\outlinelevel0\\b\\fs36 \\\'ddkinci B\\\'f6l\\\'fcm\\b0\\fs24\\par\n\\pard Son paragraf. {\\field{\\*\\fldinst HYPERLINK \\\\l "son"}{\\fldrslt yer imine git}}.\\par\n}';
  return Buffer.from(s, 'latin1');
}

// ------------------------------------------------------------ HTML
function htmlDirty(fig) {
  const b64 = fig.toString('base64');
  return '<html lang=tr><head><title>Kirli &amp; Tehlikeli Sayfa</title><meta name="author" content="Deneme Yazarı">\n' +
    '<script>alert(1)</script><style>body{background:url(http://evil/x.png)}</style><link rel=stylesheet href="http://evil/a.css">\n' +
    '</head><body onload="steal()">\n<h1 id="bas">Giriş &mdash; çığ</h1>\n' +
    '<p onclick="x()">Paragraf <b>kalın <i>eğik</b> karışık</i> etiket<br>satır<p>İkinci &nbsp;paragraf &copy; 2024 &#287;&#x131; &ouml;&ccedil;\n' +
    '<p><img src="data:image/png;base64,' + b64 + '" alt="gömülü"> <img src="http://evil/track.gif" alt="uzak"> <img src="javascript:alert(1)">\n' +
    '<iframe src="http://evil"></iframe><object data="x.swf"></object><embed src="y">\n' +
    '<a href="javascript:alert(2)">kötü bağlantı</a> <a href="#son">sona git</a> <a href="https://ok.example/" onmouseover="bad()">iyi</a>\n' +
    '<form action="http://evil"><input name=q><button>Gönder</button></form>\n' +
    '<div><section><h2>Alt bölüm</h2><p>İçerik <span style="color:red">kırmızı</span> <font color=red>font</font>\n' +
    '<table><tr><td colspan=2 onmouseover=bad()>A<td>B</table></section></div>\n<ul><li>bir<li>iki<li>üç</ul>\n' +
    '<svg onload="evil()"><script>evil()</script><circle r=4/></svg><math><mi>x</mi></math>\n' +
    '<p>Bitiş <a name="son"></a>son. 3 < 5 & 6 > 2 <xml:foo>?</xml:foo><o:p></o:p>\n</body></html>\n';
}
function htmlLong() {
  let s = '<!DOCTYPE html><html><head><meta charset="windows-1254"><title>Uzun Kitap</title></head><body>\n';
  for (let i = 1; i <= 12; i++) {
    s += '<h1>Bölüm ' + i + '</h1>\n';
    for (let j = 0; j < 30; j++) s += '<p>Bölüm ' + i + ', paragraf ' + j + '. Çok uzun bir metin şöyle devam eder: ağaçların gölgesinde ışık oyunları. Kuşlar şarkı söyler, rüzgâr eser, dağların ardından güneş doğar.</p>\n';
  }
  return s + '</body></html>';
}

// ------------------------------------------------------------ hepsi
function make(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const out = {};
  const w = (n, b) => { const p = path.join(dir, n); fs.writeFileSync(p, b); out[n] = p; return p; };
  const fig = png(400, 240, '42');
  w('el-yapimi.docx', docx());
  w('el-yapimi.odt', odt());
  w('el-yapimi.rtf', rtf());
  w('kirli.html', htmlDirty(fig));
  // cp1254 kodlama: Türkçe harfleri tek bayta çevir
  const T = { 'ğ': 0xF0, 'Ğ': 0xD0, 'ı': 0xFD, 'İ': 0xDD, 'ş': 0xFE, 'Ş': 0xDE, 'ç': 0xE7, 'Ç': 0xC7, 'ö': 0xF6, 'Ö': 0xD6, 'ü': 0xFC, 'Ü': 0xDC, 'â': 0xE2 };
  w('uzun-1254.html', Buffer.from([...htmlLong()].map(ch => T[ch] || (ch.charCodeAt(0) < 128 ? ch.charCodeAt(0) : 63))));
  w('kitap.htmlz', zip(map({
    'index.html': '<html><head><title>HTMLZ</title><link rel="stylesheet" href="style.css"/></head><body><h1>HTMLZ Bölümü</h1><p>Resim: <img src="images/r%C3%BCzg%C3%A2r.png" alt="rüzgâr"/></p><p><a href="index.html#x">kendine</a> <a id="x" href="other.html">başka dosya</a></p></body></html>',
    'style.css': 'body{color:red}', 'images/rüzgâr.png': png(200, 120, '7'), 'cover.jpg': png(300, 450, '0'),
    'metadata.opf': '<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>HTMLZ Kitabı</dc:title><dc:creator>Calibre Kullanıcısı</dc:creator><dc:language>tr</dc:language></metadata><guide><reference type="cover" href="cover.jpg"/></guide></package>',
  })));
  // Çizgi romanlar
  const comic = {};
  const pages = [];
  for (let i = 1; i <= 12; i++) {
    const dirn = i <= 6 ? 'Bölüm 1/' : 'Bölüm 2/';
    if (i % 3 === 0) { const j = jpeg(dir, 600, 900, String(i)); comic[dirn + 'page' + i + '.' + j.ext] = j.data; }
    else comic[dirn + 'page' + i + '.png'] = png(600, 900, String(i));
    pages.push(i);
  }
  comic['Bölüm 2/page13-14.png'] = png(1200, 900, '1314', { spread: true });
  comic['__MACOSX/Bölüm 1/._page1.png'] = Buffer.from('xx');
  comic['Thumbs.db'] = Buffer.from('xx');
  comic['notlar.txt'] = 'resim değil';
  comic['ComicInfo.xml'] = '<?xml version="1.0"?><ComicInfo xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><Title>Deniz Fenerinin Sırrı</Title><Series>Kıyı Hikâyeleri</Series><Number>3</Number><Writer>Ali Veli, Ayşe Fatma</Writer><Penciller>Ayşe Fatma</Penciller><Summary>Bir fener bekçisinin öyküsü.</Summary><Year>2024</Year><Month>5</Month><LanguageISO>tr</LanguageISO><Manga>YesAndRightToLeft</Manga><Pages><Page Image="0" Type="FrontCover"/></Pages></ComicInfo>';
  w('manga-rtl.cbz', zip(map(comic)));
  const plain = {}; for (let i = 1; i <= 4; i++) plain['p' + i + '.png'] = png(500, 760, String(i * 10));
  w('duz.cbz', zip(map(plain)));
  // CBT (tar)
  const tdir = path.join(dir, '_tar'); fs.mkdirSync(tdir, { recursive: true });
  for (let i = 1; i <= 3; i++) fs.writeFileSync(path.join(tdir, 'sayfa' + i + '.png'), png(400, 600, String(i)));
  try { cp.execFileSync('tar', ['--format', 'ustar', '-cf', path.join(dir, 'kucuk.cbt'), '-C', tdir, 'sayfa1.png', 'sayfa2.png', 'sayfa3.png']); out['kucuk.cbt'] = path.join(dir, 'kucuk.cbt'); } catch (_) {}
  fs.rmSync(tdir, { recursive: true, force: true });
  // CBR (yalnızca RAR imzası) ve .cbz uzantılı RAR
  const rar = Buffer.concat([Buffer.from([0x52, 0x61, 0x72, 0x21, 0x1A, 0x07, 0x01, 0x00]), Buffer.alloc(64, 7)]);
  w('rar-arsivi.cbr', rar); w('aslinda-rar.cbz', rar);
  // textutil (macOS)
  const html = '<!DOCTYPE html><html lang="tr"><head><meta charset="utf-8"><title>Örnek Belge</title><meta name="author" content="Ayşe Öztürk"></head><body>' +
    '<h1>Birinci Bölüm: Ağaçlar</h1><p>Bu bir <b>kalın</b>, <i>eğik</i>, <u>altı çizili</u> ve <s>üstü çizili</s> metindir. Su H<sub>2</sub>O, alan m<sup>2</sup>.</p>' +
    '<p>Türkçe harfler: ğüşıöç ĞÜŞİÖÇ. <a href="https://example.org/kitap">Bir bağlantı</a>.</p><h2>Liste örnekleri</h2><ul><li>Elma</li><li>Armut<ul><li>Ankara armudu</li><li>Deveci</li></ul></li><li>Şeftali</li></ul>' +
    '<ol><li>Birinci adım</li><li>İkinci adım</li><li>Üçüncü adım</li></ol><h2>Tablo</h2><table border="1"><tr><th>Ad</th><th>Şehir</th></tr><tr><td>Gül</td><td>İzmir</td></tr><tr><td>Işık</td><td>Muğla</td></tr></table>' +
    '<h1>İkinci Bölüm: Deniz</h1><p>Deniz kıyısında uzun bir yürüyüş. Dalgaların sesi, martıların çığlıkları.</p><h3>Alt başlık</h3><p>Son paragraf.</p></body></html>';
  const hp = path.join(dir, '_textutil.html'); fs.writeFileSync(hp, html);
  for (const f of ['docx', 'odt', 'rtf']) {
    try { cp.execFileSync('textutil', ['-convert', f, hp, '-output', path.join(dir, 'textutil.' + f)], { stdio: 'ignore' }); out['textutil.' + f] = path.join(dir, 'textutil.' + f); } catch (_) {}
  }
  fs.unlinkSync(hp);
  return out;
}
module.exports = { make, png };
if (require.main === module) console.log(make(process.argv[2] || path.join(require('os').tmpdir(), 'murekkep-conv-samples')));
