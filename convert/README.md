# Biçim dönüştürücüleri (`convert/`)

Mürekkep'in iç biçimi açılmış EPUB'dur. EPUB dışındaki biçimler (MOBI/AZW3, FB2, CBZ, DOCX, HTML, RTF…) burada
**saf JavaScript** ile açılmış bir EPUB ağacına çevrilir. Aynı kod üç platformda çalışır:

- **Mac:** JavaScriptCore (`JSContext`) — DOM yok, `fetch` yok, `TextDecoder`/`CompressionStream` olmayabilir.
- **Windows/Linux:** Electron ana süreci (Node).
- **Web:** tarayıcı (sayfa ya da worker).

Bu yüzden dönüştürücüler yalnızca ES2020 + `Uint8Array` kullanır; metin çözme (UTF-8, cp1252, cp1251, cp1254, UTF-16)
kendi içlerinde yapılır; zip açma platformdan `input.unzip` ile gelir; XML/HTML ayrıştırma için DOM'a güvenilmez.

## Sözleşme

```js
MurekkepConvert.register({
  id: 'mobi', name: 'Kindle (MOBI/AZW3)', exts: ['.mobi', '.azw3', '.azw', '.prc'],
  sniff(bytes, ext) { /* içerik imzası */ },
  async convert({ name, bytes, unzip, log }) {
    return {
      title, author, language,              // bilinmiyorsa boş dize
      files: new Map([                      // tam bir EPUB ağacı
        ['mimetype', 'application/epub+zip'],
        ['META-INF/container.xml', '…'],
        ['OEBPS/content.opf', '…'], ['OEBPS/nav.xhtml', '…'], ['OEBPS/ch1.xhtml', '…'], ['OEBPS/img/1.jpg', Uint8Array], …
      ]),
    };
  },
});
```

- Değerler `string` (UTF-8 yazılır) ya da `Uint8Array`.
- Bölümler iyi biçimli XHTML olmalı (uygulama `application/xhtml+xml` olarak sunar). Betik, `<iframe>`, `<object>`, dış bağlantı yüklemesi yok.
- Kapak varsa OPF'te `properties="cover-image"` ile işaretlenir.
- DRM'li dosyalar (Kindle/Adobe) **açılmaz**: açık bir Türkçe hata fırlatılır ("Bu kitap DRM ile korunuyor…"). DRM kaldırma yapılmaz.
- Hata iletileri Türkçe ve kullanıcıya gösterilecek biçimde olur.
