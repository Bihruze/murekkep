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

## Dosyalar

| Dosya | İçerik |
|---|---|
| `index.js` | Kayıt ve seçim (`MurekkepConvert.register/find/convert/exts/handles/extOf`) |
| `_epub.js` (`MurekkepEpub`) | mobi.js ve fb2.js'in yardımcıları: metin çözme, hoşgörülü HTML/XML ağacı, XHTML yazıcı, EPUB kurucu |
| `_epub2.js` (`MurekkepEpub2`) | cbz/docx/odt/html/rtf'nin yardımcıları: aynı işlerin ayrı yazılmış bir sürümü + sabit sayfa (FXL) EPUB kurucu |
| `mobi.js` | MOBI, AZW3 (KF8), AZW, PRC, PDB (PalmDoc) — DRM'liler reddedilir |
| `fb2.js` | FB2, FB2.ZIP, FBZ |
| `cbz.js` | CBZ, CBT → sabit sayfalı EPUB (`rendition:layout pre-paginated`, ComicInfo.xml'den sağdan sola/seri); CBR/CB7 açık iletiyle reddedilir |
| `docx.js`, `odt.js`, `html.js`, `rtf.js` | DOCX (DOCM/DOTX), ODT (FODT/OTT), HTML/XHTML/HTMLZ, RTF |

Yükleme sırası: `index.js`, yardımcılar (`_*.js`), sonra dönüştürücüler; dönüştürücüler yardımcıları `globalThis`'ten ya da `require` ile bulur.
İki yardımcı dosya bilinçli olarak ayrı tutuldu: API'leri farklı (ağaç biçimi, kodlama adları, EPUB kurucunun girdisi) ve
birleştirmek iki test takımının bayt bayt aynı çıktısını riske atardı. Ortak bir modüle taşımak ayrı bir iş.

## Seçim (dispatch)

- EPUB, PDF, TXT, MD hiçbir zaman dönüştürücüye girmez (`find` → `null`, `convert` hata verir); platformlar bunları kendi yolundan açar.
- `.doc` (eski Word) ve `.kfx` açık bir Türkçe iletiyle reddedilir (`exts({all: true})` bunları da verir; seçme pencereleri `exts()` kullanır).
- **Zip kapları** (`PK`): önce uzantı adayı belirlenir, sonra zip bir kez açılıp içindeki işaret dosyalarına bakılır
  (`word/document.xml` → docx, `mimetype` = `application/vnd.oasis.opendocument.text` → odt, `*.fb2` → fb2, HTML → html,
  çoğunluk resim → cbz). Uzantının dönüştürücüsü işaretle uyuşuyorsa o, uyuşmuyorsa işareti tutan dönüştürücü seçilir
  (ör. adı `.docx` olan bir ODT, `kitap.zip` içindeki FB2). Zip açma sonucu önbelleğe alınır: dönüştürücü aynı baytlar
  için `unzip`'i yeniden çağırırsa arşiv ikinci kez açılmaz. Hiçbir işaret tutmazsa: "Bu zip dosyasının içinde tanınan bir kitap bulunamadı".
- Diğer dosyalar: önce içerik imzası (`BOOKMOBI`, `<FictionBook`, `{\rtf`…), sonra uzantı.

## Platformlar

| | Mac (`ext/Convert.swift`) | Windows/Linux (`windows/handlers/_convert.js`) |
|---|---|---|
| Çalışma yeri | JavaScriptCore, içe aktarma kuyruğunda (ana iş parçacığı dışında) | `worker_threads` iş parçacığı |
| Süre sınırı | 60 sn (`JSContextGroupSetExecutionTimeLimit`) | 60 sn (`worker.terminate()`) |
| `unzip` | `extractArchive` (ditto → bsdtar; sıkıştırma bombası sınırı), adlar NFC; en çok 1 GB / 20.000 dosya | yauzl, bellekte, aynı sınırlar |
| En büyük girdi | 512 MB | 512 MB |
| Paket | `build.sh` → `Contents/Resources/convert/*.js` | `extraResources` → `resources/convert/*.js` |

Sonuç ağacı kitap klasörünün `content/`'ine yazılır (yollar denetlenir: `..`, mutlak yol, boş bileşen atlanır) ve kitap
rafa `format: "epub"`, `source: "<özgün biçim>"` olarak girer; okuyucu onu sıradan bir EPUB gibi açar. Sabit sayfalı
sonuçlar (çizgi roman) okuyucunun sabit sayfa görünümüyle gösterilir (bkz. `FEATURES.md`).

## Testler

```sh
node convert/test/run.js <çıktı> dosya…     # MOBI/AZW3/FB2: dönüştür, .epub yaz, katı XML + manifest denetimi
node convert/test/run-docs.js [çıktı]       # CBZ/CBT/CBR, DOCX, ODT, HTML/HTMLZ, RTF örneklerini üretip denetler
node convert/test/dispatch.js               # biçim seçimi
swift convert/test/jsc.swift convert dosya… # aynı dönüştürücüler JavaScriptCore'da
```
