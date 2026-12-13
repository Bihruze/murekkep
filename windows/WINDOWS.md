# Mürekkep — Windows sürümü (Electron)

macOS uygulamasının (`main.swift` + `ext/*.swift` + `web/`) Windows karşılığı. **`web/` klasörü hiç değişmeden** kullanılır: Electron, WKWebView'in sağladığı her şeyi (ink:// şeması, `window.webkit.messageHandlers.app`, `App.native`) taklit eder. Swift'in yaptığı yerel işler `windows/handlers/*.js` modüllerine taşınır.

Electron Mac'te de çalıştığı için geliştirme ve test bu Mac'te yapılır (`npx electron .`).

## Dosyalar

| Dosya | Görev | Swift karşılığı |
|---|---|---|
| `main.js` | Pencere, `ink://` sunucusu, komut kayıt sistemi + IPC, kancalar, açılış dosyaları, `--snapshot` test düzeneği | `AppDelegate`, `InkScheme`, `runSnapshot` |
| `preload.js` | `window.webkit.messageHandlers.app.postMessage` köprüsü, `App.native` iletimi (kuyruklu), dosya sürükle-bırak | `WKScriptMessageHandlerWithReply`, `toJS`, `DropWebView` |
| `lib/store.js` | `supportDir`, `booksDir`, `isValidId`, `jsonSafe`, `writeAtomic`, `Store` | `supportDir`, `Store`, `isValidId`, `jsonSafe` |
| `lib/menu.js` | Uygulama menüsü | `buildMenu()` |
| `handlers/core.js` | Çekirdek komutlar (aşağıdaki liste) + Araçlar menü öğeleri | `userContentController` switch'inin bir kısmı |
| `handlers/<modül>.js` | Diğer ajanların modülleri | `ext/*.swift` ve switch'in geri kalanı |
| `handlers/_convert.js` | Biçim dönüştürücüleri (MOBI/AZW3, FB2, CBZ/CBT, DOCX, ODT, HTML/HTMLZ, RTF): `../convert/*.js` bir `worker_threads` iş parçacığında çalışır (60 sn sınırı, aşılırsa `terminate`), `input.unzip` ana süreçte yauzl ile bellekte (en çok 1 GB açılmış veri, 20.000 dosya, adlar NFC); sonuç ağacı `content/`'e yazılır. `import.js`, `watch.js` ve `main.js` (`bookArgs`, seçme penceresi süzgeci) kullanır | `ext/Convert.swift` |

## Köprü (web kodu ↔ yerel)

- **JS → yerel:** web kodu `window.webkit.messageHandlers.app.postMessage({cmd, ...args})` çağırır (`App.api(cmd, args)`). `preload.js` bunu `ipcRenderer.invoke('api', msg)`'e çevirir. Ana süreç `{ok: değer}` ya da `{err: ileti}` döndürür; `err` varsa Promise `new Error(ileti)` ile **reddedilir** (Swift: `replyHandler(nil, "ileti")`). Yalnızca ana çerçeveden gelen ve `cmd` alanı metin olan iletiler kabul edilir; değilse `"bad message"`.
- **Bilinmeyen komut:** Swift'teki `default:` durumu gibi Promise `"unknown command"` iletisiyle reddedilir.
- **yerel → JS:** `ctx.toJS(obj)` → `webContents.send('native', obj)` → preload, sayfanın ana dünyasında `App.native(obj)` çağırır. Sayfa betikleri yüklenmeden (DOMContentLoaded öncesi) gelen iletiler kuyrukta bekler.
  Çekirdeğin tanıdığı türler: `{type:'open', book}`, `{type:'added', count}`, `{type:'cmd', name}`, `{type:'error', message}` (toast), `{type:'spoken'}`; diğerleri `App.on('native', fn)` olayına gider.
- Yanıt ve `toJS` değerleri JSON'a çevrilerek gönderilir (`NaN`/`Infinity` → `null`, `undefined` → `null`). Yalnızca JSON türleri döndür.

## Komut kayıt sözleşmesi

`main.js`, `windows/handlers/` içindeki tüm `*.js` dosyalarını yükler (`_` ile başlayanlar hariç — bunları modüller arası yardımcı dosyalar için kullan). Önce `core.js`, sonra alfabetik sıra.

```js
// windows/handlers/ornek.js
'use strict';
module.exports = (reg, ctx) => {
  // JS: App.api('ornekKomut', {id, x}) → Promise<sonuç>
  reg('ornekKomut', async (args, ctx) => {
    // args = web'den gelen nesnenin tamamı ({cmd:'ornekKomut', id, x, ...})
    if (!ctx.isValidId(args.id)) throw new Error('Geçersiz kitap.');   // → Promise reddedilir
    return { ok: true };                                                // → Promise çözülür (undefined → null)
  });
  ctx.addMenu({ title: 'Örnek…', cmd: 'ornek', key: 'k' });   // Araçlar menüsü → JS 'cmd' olayı ('ornek'), Ctrl+K
  ctx.onLaunch(ctx => { /* pencere kuruldu, sayfa yükleniyor */ });
  ctx.onQuit(ctx => { /* kapanırken temizlik (izleyiciyi kapat vb.) */ });
};
```

Kurallar:
- `reg(ad, async (args, ctx) => sonuç)` — aynı ad ikinci kez kaydedilirse **ilk kayıt korunur** ve stderr'e `UYARI:` basılır. Başka modülün komut adını kullanma.
- `reg.fallback(ad, fn)` — yer tutucu: aynı adla gerçek bir `reg()` varsa o kullanılır. Çekirdek `flip` / `flipGo` için yer tutucu kaydeder (bunlar reddedilirse `web/app.js` sayfayı hiç çevirmez); sayfa çevirme modülü bunları normal `reg('flip', ...)` ile geçersiz kılar.
- Hata: `throw new Error('ileti')` ya da `throw 'ileti'` → Promise reddedilir. Beklenmeyen hatalar stderr'e yazılır.
- Swift'te yanıtı `{ok:false, error:…}` gibi bir **değer** olan komutlar (ör. `notesExport`, `aiCachePut`) burada da değer döndürmeli, `throw` etmemeli; Swift `replyHandler(nil, "…")` kullanıyorsa `throw`. Web kodu Swift'in davranışına göre yazıldı: yanıt biçimini Swift kodundan birebir al.
- Modül dosyası bir işlev dışa aktarmazsa ya da yüklenirken hata verirse atlanır ve stderr'e `HATA:`/`UYARI:` basılır; uygulama yine açılır.
- Uzun işleri ana süreci kilitlemeden yap (`fs.promises`, `child_process.execFile`, gerekirse `worker_threads`).

### `ctx` alanları

| Alan | Açıklama |
|---|---|
| `ctx.win` | `BrowserWindow` (getter; pencere kapandıysa `null`). Diyaloglar için ebeveyn: `dialog.showOpenDialog(ctx.win, …)` |
| `ctx.toJS(obj)` | yerel → JS (`App.native(obj)`) |
| `ctx.supportDir` | Veri klasörü: `MUREKKEP_HOME` ya da `%APPDATA%\Murekkep` (Mac'te `~/Library/Application Support/Murekkep`) |
| `ctx.booksDir` | `supportDir/books` — her kitap `books/<id>/` (EPUB/TXT/MD içeriği `content/`, PDF `book.pdf`) |
| `ctx.store` | `Store`: `settings`, `books` (dizi), `kv` (nesne), `save()`, `index(id)` (yoksa **-1**), `sorted` (son açılana göre) |
| `ctx.app` | Electron `app` |
| `ctx.log(...)` | stdout'a yazar (test çıktısını kirletmemek için az kullan) |
| `ctx.isValidId(id)` | boş olmayan onaltılık dizi mi |
| `ctx.jsonSafe(v)` | JSON'a uygun derin kopya |
| `ctx.writeAtomic(dosya, veri)` | geçici dosya + rename |
| `ctx.ImportError` | Kullanıcıya gösterilecek içe aktarma hatası sınıfı |
| `ctx.hooks` | Modüllerin doldurduğu kancalar (aşağıda) |
| `ctx.importFiles(yollar)` | Her dosya için `hooks.importBook`; `ImportError` iletisini toast olarak gösterir, diğer hatalarda "Açılamadı: ad"; son kaydı (ya da `null`) döndürür (Swift: `importFiles`) |
| `ctx.openFiles(yollar)` | `importFiles` + tek dosyada `{type:'open'}`, çok dosyada `{type:'added', count}` + pencereyi öne getir (Swift: `openFiles`) |
| `ctx.openDocument()` | Kitap seçme penceresi (çoklu, epub/pdf/txt/md) → `openFiles` |
| `ctx.addMenu({title, cmd, key})`, `ctx.onLaunch(fn)`, `ctx.onQuit(fn)` | Swift: `Ext.menu`, `Ext.launch` |
| `ctx.ready`, `ctx.pending` | `state` komutu gelene kadar açılacak dosyalar `pending`'de bekler |
| `ctx.testing`, `ctx.arg(ad)` | `--snapshot` modunda mı; komut satırı bayrağının değeri |
| `ctx.webRoot` | `web/` klasörünün yolu |

### Kancalar (`ctx.hooks`)

| Kanca | İmza | Varsayılan | Kim yazar |
|---|---|---|---|
| `importBook` | `async (dosyaYolu, ctx) → kayıt` — Swift `importBook(url, store)`'un birebiri: SHA-256'nın ilk 8 baytı (16 hex) kimlik, aynı kitap varsa `opened` güncellenip mevcut kayıt döner, EPUB `content/`'e açılır (`META-INF/container.xml` şartı), PDF `book.pdf` olarak kopyalanır, TXT/MD `content/c0000.html…` + `book.json` ({spine}) üretilir; diğer biçimler (`_convert.js` `handles`) EPUB ağacına dönüştürülüp `content/`'e yazılır ve kayıt `format:'epub', source:'MOBI'…` olur (en çok 512 MB; hata iletileri dönüştürücünün Türkçe iletisi); kayıt `{id, format, title, author:'', path, added, opened, progress:0}`; `store.save()`. Kullanıcı hatası: `throw new ctx.ImportError('…')` | "İçe aktarma henüz hazır değil" hatası | içe aktarma modülü |
| `pdfPage` | `async (id, sayfa0, yükseklikPx) → Buffer(PNG) \| null` — `ink://app/pdf/<id>/<n>?h=` için; `h` 100–4400'e kırpılmış gelir (varsayılan 1400). Gri tonlama, beyaz zemin, cropBox, döndürme dikkate alınır. `null` → 404 | `null` | PDF modülü |

Kullanım: `ctx.hooks.importBook = async (file, ctx) => {...}`. Klasör izleme (`watch`) Swift'teki gibi `importFiles` yerine doğrudan `ctx.hooks.importBook` çağırmalı (arka planda toast gösterme).

## ink:// dosya sunucusu

`protocol.registerSchemesAsPrivileged` ile `ink` (standard, secure, supportFetchAPI, corsEnabled, stream), `protocol.handle('ink')` ile Swift `InkScheme`'in aynısı:

- `ink://app/<yol>` → `web/<yol>` (boşsa `index.html`). `text/*` türlerine `; charset=utf-8` eklenir.
- `ink://app/book/<id>/<göreli yol>` → `books/<id>/content/<yol>`, **CSP başlığıyla**: `default-src ink: data: blob: 'unsafe-inline'; script-src 'none'; object-src 'none'`.
- `ink://app/pdf/<id>/<n>?h=<yükseklik>` → `hooks.pdfPage` (PNG).
- Kitaptaki `.html`/`.htm` dosyası XHTML görünüyor ve iyi biçimliyse `application/xhtml+xml` sunulur (Swift `looksXHTML`; denetim `fast-xml-parser` + tanımsız varlık kuralı).
- Yol yüzde-kodu çözülür; `realpath` ile sembolik bağlar çözülür ve sonuç kökün içinde değilse (`../`, `%2e%2e`, `..%2F`, dışarı işaret eden bağ) **404**.
- Her yanıtta `Cache-Control: no-store`, `Content-Length`. MIME tablosu Swift'tekiyle aynı (+ UTType'ın bulacağı yaygın türler için küçük bir ek tablo).
- Gezinme koruması: `ink:` ve `about:` dışındaki gezinmeler engellenir; ana çerçevede http/https/mailto varsayılan tarayıcıda açılır. Kitap içi bağlantıları `web/app.js` zaten yakalayıp `external` komutuyla açar. `window.open` her zaman reddedilir (http/https/mailto dışarıda açılır).

## Pencere ve menü

- Pencere: ana ekranın çalışma alanında ortalı, `min(760, w-40) × min(980, h-40)`, en küçük 420×480, arka plan `#e4e2da`. Konum/boyut (büyütülmüşse normal boyut + `maximized`) `supportDir/window.json`'da saklanır (state.json'a dokunmaz; testte kullanılmaz); kayıtlı ekran artık yoksa en yakın ekrana sığdırılır. Windows'ta standart başlık çubuğu var, bu yüzden `drag` işlem yapmaz.
- Sayfanın `<title>`'ı pencere başlığını değiştirmez; yalnızca `title` komutu değiştirir (Swift gibi). Yakınlaştırma (pinch) kapalı.
- Menü (`lib/menu.js`): Mac'tekiyle aynı başlıklar ve JS komut adları — **Mürekkep** (Hakkında, Okuma Ayarları… Ctrl+, , Çık Ctrl+Q), **Dosya** (Kitap Aç… Ctrl+O, Kitaplık Ctrl+L, Pencereyi Kapat Ctrl+W), **Düzen** (Geri Al, Yinele, Kes, Kopyala, Yapıştır, Yapıştır ve Stili Eşle, Tümünü Seç — `role` ile), **Görünüm** (Ctrl+Plus/=, Ctrl+-, T, F, B, U, R, D, 2, E; Tam Ekran F11), **Araçlar** (`ctx.addMenu` öğeleri: Odak Modu Ctrl+J, İzlenen Klasör…), **Git** (Ctrl+→ / Ctrl+←). Gizli: Geliştirici Araçları Ctrl+Shift+I. Windows'ta üst menüler Alt+harfle açılır (&Mürekkep, &Dosya, Dü&zen, &Görünüm, &Araçlar, Gi&t). Ctrl+R sayfayı yenilemez (menüde reload rolü yok), Ctrl+Plus/tekerlek Chromium yakınlaştırması yapmaz.
- Sağ tık (`main.js` `context-menu`): yazı alanlarında Geri Al/Kes/Kopyala/Yapıştır/Tümünü Seç, seçili metinde Kopyala; kelimeye sağ tık sözlüğü açar (web). Testte menü açılmaz, `CONTEXTMENU: …` basılır.
- Kısayol yazımı (web): arayüz metinleri ⌘ ile yazılır; `App.keyText()` Windows'ta "Ctrl+F", ⌃⌘F → "F11" yapar (`h()` `title`ları, `toast`, index.html ipuçları kendiliğinden). Windows'ta Ctrl+Alt (AltGr: @ € ₺ { }) okuyucu kısayolu sayılmaz; yazı alanlarındaki tuşlar sayfa çevirmez.
- Dosya açma yolları: `--open <dosya>`, komut satırındaki kitap dosyaları (Windows dosya ilişkilendirmesi), ikinci örnek (`second-instance`, tek örnek kilidi), macOS `open-file`, pencereye sürükle-bırak (kabuk sayfası üzerine; kitap iframe'inin üstüne bırakılan dosya yok sayılır).

## Çekirdek komutlar (`handlers/core.js`)

`state`, `pick`, `update`, `remove`, `settings`, `sizes`, `external`, `theme`, `widen`, `title`, `drag`, `log`, `kvGet`, `kvSet` + yer tutucu `flip`, `flipGo`.

`state.json` biçimi Swift'teki `Store` ile aynıdır: `{"settings": {...}, "books": [...], "kv": {...}}`, atomik yazılır (geçici dosya + fsync + rename; Windows'ta kilitli hedefte rename birkaç kez yeniden denenir); her başarılı açılışta `state.prev.json` yedeği alınır, bozuk dosya `state.bad-<zaman>.json` olarak kenara alınıp yedekten dönülür. `update`/`settings`/`kvSet` değerleri girişte JSON'a çevrilir (NaN/Infinity → null, döngülü nesne reddedilir). Çıkışta bekleyen yazma komutları (`aiCachePut`, `kvSet`…) en çok 5 sn beklenir (`will-quit`). Böylece Mac ve Windows veri klasörleri birbirine taşınabilir.

## Tüm Swift komutları ve düşecekleri modüller

| Swift kaynağı | Komut(lar) | Windows modülü | Not |
|---|---|---|---|
| main.swift | `state`, `pick`, `update`, `remove`, `settings`, `sizes`, `external`, `theme`, `widen`, `title`, `drag`, `log`, `kvGet`, `kvSet` | `handlers/core.js` | **yapıldı** |
| main.swift `importBook`/`convertText` | (kanca) `hooks.importBook` | `handlers/import.js` | **yapıldı** — EPUB açma `yauzl` ile (ditto kuralları: geçersiz UTF-8 ad → MacRoman, `..`/baştaki `/` atılır, `__MACOSX/` ve AppleDouble `._` atlanır, oluşturulamayan adlar atlanır; ters bölü `\` ayırıcı sayılır; merkez dizini yok/bozuksa — yarım inmiş dosya — ditto gibi yerel başlıklardan çıkarılır), PDF doğrulama `_pdfutil.pdfMeta`, TXT/MD dönüştürme |
| main.swift `InkScheme.render`, `pdfInfo`, `pdfText`, `pdfSearch`, `pdfWords` | (kanca) `hooks.pdfPage`, `pdfInfo`, `pdfText`, `pdfSearch`, `pdfWords` | `handlers/pdf.js` | `pdfInfo` hata: `throw 'PDF açılamadı'`; `pdfWords {id, page}` → `{w, h, items:[{t, x, y, w, h, r?}]}` (0…1, görüntüye göre; pdf.js koşuları yazı tipi ölçüsüyle sözcüklere bölünür), hata/metinsiz → boş liste |
| main.swift | `speak`, `voices`, `stopSpeak` (+ bitince `toJS({type:'spoken'})`) | `handlers/speech.js` | |
| main.swift `PageFlip` | `flip`, `flipGo` | `handlers/flip.js` | şimdilik çekirdekte yer tutucu (true) |
| ext/Dict.swift | `dictLookup`, `dictTranslate`, `dictCopy` | `handlers/dict.js` | |
| ext/Notes.swift | `notesExport`, `notesCopy` | `handlers/notes.js` | |
| ext/Repair.swift | `reextract` | `handlers/import.js` | **yapıldı** |
| ext/Watch.swift | `watchStatus`, `watchScan`, `watchSet`, `watchPick` (+ `toJS` `added` ve durum iletisi) | `handlers/watch.js` | menü öğesi "İzlenen Klasör…" çekirdekte eklendi, tekrar ekleme |
| ext/Aitr.swift | `aiCacheGet`, `aiCachePut`, `aiModels`, `aiSetKey`, `aiKeys`, `aiTranslate` | `handlers/aitr.js` | |
| ext/Focus.swift | (yalnızca menü: Odak Modu ⌘J → `focus`) | — | çekirdekte eklendi |
| ext/KeepAwake.swift | `keepAwake {on}` → `{supported, held}` | `handlers/keepawake.js` | **yapıldı** — `powerSaveBlocker` `prevent-display-sleep`; küçültülünce bırakır, çıkışta durdurur; testte `KEEPAWAKE: true/false` basar |
| ext/Shelves.swift, ext/Stats.swift | (yerel komut yok) | — | tamamen `web/features/` |

## Test düzeneği

```sh
cd murekkep/windows
npm install            # ilk kez
MUREKKEP_HOME=/tmp/murekkep-test npx electron . \
  --open kitap.epub --snapshot out.png --delay 3 --width 1100 --js "App.next(); 1"
```

- `--snapshot <png>` test modunu açar: pencere **hiç gösterilmez** (odak çalmaz, Mac'te Dock simgesi de çıkmaz), arka plan kısma kapalı.
- Sayfa yüklenince (`did-finish-load`) `--delay` saniye (varsayılan 3) bekler, `--js` kodunu çalıştırır (hata → `JSERR: …`; kod Promise döndürürse beklenir), 1,2 sn sonra `App.debug()` sonucunu `DEBUG: {view, books, colors, book, status, errors}` olarak basar, `webContents.capturePage()` ile PNG yazar ve çıkar. `--js` yoksa hemen çeker.
- `App.api('log', {msg})` → stdout'ta `JS: …`. Modül yüklenme uyarıları stderr'e gider (`UYARI:` / `HATA:`).
- `--width <px>`: pencere genişliği. `--open` olmadan kitap rafı açılır.
- Gerçek fare/dokunma (yalnızca test; `--js` bittikten sonra, kabuk sayfası koordinatlarıyla): `--dblclick x,y[,ara_ms]` (çift tık; ilk tıkta 1 px kayma da var), `--drag x1,y1,x2,y2`, `--rclick x,y`, `--click x,y` (en sonda), `--dbltap x,y` / `--longpress x,y` (dokunmatik, CDP). JS'teki sentetik `dblclick` yerel seçim yapmaz; bunlar yapar. Windows'un düzenleme davranışını (çift tık sondaki boşluğu da seçer) Mac'te taklit etmek için: `--blink-settings=editingBehavior=1,selectTrailingWhitespaceEnabled=true`.
- 30 sn + delay içinde biterse sorun yok; bitmezse `SNAPSHOT: zaman aşımı` basıp 1 koduyla çıkar.
- Testte **her zaman** `MUREKKEP_HOME` ver: vermezsen Mac'te kullanıcının gerçek verisi (`~/Library/Application Support/Murekkep`) kullanılır. Chromium'un kendi verisi `supportDir/electron/` altına gider.
- `--keys "Ctrl+=,Space,Ctrl+Alt+-,RightClick,Ctrl+WheelUp"`: `--js`'ten sonra gerçek giriş olayları gönderir (`sendInputEvent`), ardından `--js2` kodu çalışır (sonucu okumak için). Mac'te menü kısayolları bu yoldan tetiklenmez (yalnızca sayfaya ulaşan tuşlar denenir).
- `--fakewin`: sayfa `navigator.platform`'u `Win32` görür (preload.js) — Mac'te Windows kısayol yazımını denemek için.
- `--fakelinux`: sayfa `navigator.platform`'u `Linux x86_64` görür ve `ctx.platform === 'linux'` olur (modüllerin Linux dalları: sesli okuma hata yolu, klasör izleme, API anahtarı notu). `process.platform`'a bağlı gerçek Linux kodu (Chromium anahtarları, pencere simgesi, safeStorage) Mac'te çalışmaz.
- Yerel olmayan bir köprü komutunu denemek için `--js "(async()=>{ App.api('log',{msg: JSON.stringify(await App.api('komut',{…}))}); return 1 })()"`.

## Paketleme

- Geliştirmede `web/` doğrudan `../web`'den okunur (`MUREKKEP_WEB` ortam değişkeniyle başka bir kök verilebilir).
- Dönüştürücüler: geliştirmede `../convert`, pakette `extraResources` ile `resources/convert` (yalnızca `*.js`, `test/` girmez; asar dışında, worker doğrudan okur). `MUREKKEP_CONVERT` ile başka bir klasör verilebilir (test).
- Paketlemede electron-builder `extraResources` ile `../web` → `resources/web` kopyalanır; `main.js` paketlenmişken `process.resourcesPath/web`'i kullanır. **`web/` klasörüne dosya kopyalama ya da değişiklik yapma.**
- `windows/resources/` altındaki her şey (ör. `resources/dict/…`) paketlenince `process.resourcesPath/`'e kopyalanır (`resources/dict/x` → `process.resourcesPath/dict/x`). Geliştirmede aynı dosya `path.join(__dirname, '..', 'resources', …)` (handlers içinden) yolundadır; ikisini `app.isPackaged` ile seç.
- Yapılandırma `package.json` → `"build"` (electron-builder 26). Hedefler: NSIS kurulum (Türkçe, kullanıcı başına, yönetici izni istemez, masaüstü + Başlat menüsü kısayolu, epub/pdf/txt/md ile mobi/azw3/azw/prc/fb2/fbz/cbz/cbt/docx/odt/fodt/rtf/htmlz ilişkilendirmesi; Linux `.desktop` `MimeType` listesi de bunları içerir), taşınabilir exe, zip; her biri x64 ve arm64 için **ayrı** dosya (`--x64` / `--arm64` ayrı çalıştırılır, yoksa NSIS iki mimariyi tek dev kurulumda birleştirir). Dosya adları ASCII: `Murekkep-Setup-<mimari>.exe`, `Murekkep-Portable-<mimari>.exe`, `Murekkep-Windows-<mimari>.zip`. Yalnızca `tr` ve `en-US` Chromium dil paketleri girer.
- Simge: `build/icon.ico` (256 PNG + 128/64/48/32/16 BMP) ve `build/icon.png` (1024) — Mac simgesiyle aynı (`make_icon.swift` → `.build/icon.png`). Yeniden üretmek: `magick ../.build/icon.png -define icon:auto-resize=256,128,64,48,32,16 build/icon.ico`.
- Uygulama kodu (`main.js`, `preload.js`, `lib/`, `handlers/`) ve çalışma zamanı bağımlılıkları asar'a girer; `*.node`, `*.dll`, `*.exe` asar dışına açılır (`asarUnpack`). Yerel (native) npm modülü eklemekten kaçın; gerekiyorsa Windows için önceden derlenmiş olanı seç ve burada belirt. `pdfjs-dist`'in isteğe bağlı bağımlılığı `@napi-rs/canvas` kullanılmıyor ve pakete alınmıyor (Mac'te kurulu olan darwin ikilisi Windows paketine girmesin diye).

## Derleme (geliştirici)

- **Bu Mac'te:** `npm run dist:zip` → `dist/Murekkep-<sürüm>-x64.zip` ve `-arm64.zip` (≈150 MB) çalışır; simge `resedit` ile wine'sız gömülür. **NSIS kurulum ve taşınabilir exe Mac'te üretilemez**: electron-builder'ın `makensis` ikilisi x86_64, Rosetta kurulu değil (wine da yok). Bunlar için GitHub Actions kullanılır.
- **GitHub Actions** (`.github/workflows/build.yml`, depo kökünde): `windows-latest` üzerinde x64 ve arm64 için ayrı ayrı `npm ci` + `electron-builder --win --<arch> --publish never`; exe/zip dosyaları iş artefaktı olarak yüklenir. `v*` etiketi itildiğinde (`git tag v1.0.1 && git push --tags`) sürüm etiketten alınır ve dosyalar GitHub Release'e eklenir. Elle başlatmak için Actions → build → Run workflow.
- Windows makinesinde yerel derleme: `cd windows && npm ci && npm run dist`.
- Kod imzalama yok (sertifika yok) → Windows SmartScreen ilk açılışta uyarır.
- **Linux** (AppImage, .deb, .tar.gz; x64 + arm64; CI'da xvfb duman testi): [LINUX.md](LINUX.md).

## Derleme ve kurulum (kullanıcı için)

1. GitHub'daki **Releases** sayfasından bilgisayarına uygun dosyayı indir: çoğu bilgisayar için `Murekkep-Setup-x64.exe`; Snapdragon/ARM dizüstüler için `…-arm64.exe`.
2. İndirdiğin dosyayı çift tıkla. Mavi **"Windows bilgisayarınızı korudu"** penceresi çıkarsa **"Ek bilgi"** → **"Yine de çalıştır"** de. (Uygulama imzalı olmadığı için bu uyarı çıkar; bir kez yeterli.)
3. Kurulum Türkçe açılır; yönetici izni istemez, yalnızca senin kullanıcın için kurar. Klasörü değiştirebilir ya da olduğu gibi **Kur**'a basabilirsin.
4. Masaüstündeki ve Başlat menüsündeki **Mürekkep** simgesiyle aç. EPUB/PDF/TXT/MD dosyalarına sağ tıklayıp **Birlikte aç → Mürekkep** diyebilir, istersen varsayılan uygulama yapabilirsin (Ayarlar → Uygulamalar → Varsayılan uygulamalar).
- Kurmadan kullanmak için `Murekkep-Portable-x64.exe` (tek dosya, çift tıkla çalışır) ya da `.zip`'i bir klasöre açıp `Murekkep.exe`'yi çalıştır.
- Kitapların ve ayarların `%APPDATA%\Murekkep` klasöründe durur; kaldırınca silinmez.
- Kaldırma: Ayarlar → Uygulamalar → Mürekkep → Kaldır.
- Yeni npm bağımlılığı `dependencies`'e girer (çalışma zamanı), yalnızca yaygın/güvenilir paketler.

## Linux (çalışma zamanı)

Aynı kod Linux'ta da çalışır; farklar:
- Veri: `~/.config/Murekkep` (`$XDG_CONFIG_HOME/Murekkep`); `MUREKKEP_HOME` yine geçerli.
- Dosya açma: masaüstü girdisi (`Exec=… %U` / `%F`) dosyaları yol ya da `file://` adresi olarak verir; ikisi de kabul edilir (ilk örnek ve `second-instance`). `open-file` olayı Linux'ta yok.
- `ink://`: Linux dosya sistemleri büyük/küçük harfe duyarlı. Birebir bulunamayan kitap dosyası harf büyüklüğü ve Unicode biçiminden bağımsız (tek eşleşme varsa) aranır. Windows aygıt adı engeli yalnızca Windows'ta.
- API anahtarları: `safeStorage` yalnızca gerçek bir anahtar deposu (libsecret / KWallet) seçildiyse kullanılır; `basic_text`/`unknown` → düz `ai-keys.json` (0600) ve ayar panelinde açık not (`aiKeyStorage` komutu; Mac/Windows'ta not boş). Depo bir oturumda yoksa `ai-keys.enc` silinmez; o sırada silinen anahtar düz dosyada `''` işaretiyle tutulur (birleştirmede dirilmez). Çözülemeyen `ai-keys.enc` (depo değişti) üstüne yazılmadan `ai-keys.enc.bad-<zaman>` olarak saklanır (bu her platformda).
- Sesli okuma: Chromium speech-dispatcher'ı yalnızca `--enable-speech-dispatcher` ile kullanır (main.js ekler). Hiç ses yoksa ya da ilk parça 10 sn'de başlamazsa `{type:'speakError'}` → toast + okuma düğmesi kapanır. Ses için `speech-dispatcher` ve bir motor (ör. `espeak-ng`) kurulu olmalı.
- Klasör izleme: Node'un özyinelemeli `fs.watch`'u Linux'ta tüm ağacı (gizliler dahil) eşzamanlı dolaşıp her klasöre inotify izi koyar; bunun yerine yalnızca taranan klasörler (kök + 3 düzey, en çok 2000) özyinelemesiz izlenir, her taramadan sonra yenilenir; periyodik tarama yine yedek.
- Yazı tipleri (web/app.js, yalnızca `IS_LINUX`): Charter/Iowan/New York/Georgia/Palatino/Avenir bu bilgisayarda (ya da özgür eşdeğeri: Bitstream Charter, Charis SIL, Gelasio, TeX Gyre Pagella, P052…) yoksa listeden kalkar; seçili yazı tipi kalktıysa Literata kullanılır (ayar değişmez). Arayüz yazısı Literata'ya düşer.
- Pencere simgesi: `icon:` paketlenmişse `resources/icon.png`, geliştirmede `build/icon.png` (paketleme bu dosyayı `resources/`'a koymalı).
- `--no-sandbox` kodda hiçbir zaman eklenmez. Wayland/X11 seçimi Electron 45'te varsayılan olarak otomatik; GPU sorunu olan makinede kullanıcı `--disable-gpu` verebilir.
- `shell.openExternal` başarısız olursa (xdg-open / varsayılan tarayıcı yok) toast gösterilir. Notları dışa aktarmada XDG Belgeler klasörü yoksa ev klasörü önerilir.

## Bilinen farklar / notlar

- Sürükle-bırak, kitap iframe'inin üstüne bırakılan dosyaları yakalamaz (preload yalnızca ana çerçevede çalışır); rafta ve okuyucunun kenarlarında çalışır.
- Kitap alt çerçevesindeki `meta refresh` gibi kendiliğinden gezinmeler dışarıda açılmaz, yalnızca engellenir (Swift yalnızca tıklanan bağlantıyı açar; Electron tıklama bilgisini vermediği için güvenli taraf seçildi).
- Chromium kaydırma çubukları Mac'teki gibi bindirmeli değildir (görünüm farkı; `web/`'e dokunulmadı).
- Windows'ta `stdout`, uygulama bir konsoldan başlatılınca görünür.
