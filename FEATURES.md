# Mürekkep — özellik (eklenti) geliştirme kılavuzu

Mürekkep, e-ink görünümlü bir macOS kitap okuyucudur (EPUB, PDF, TXT, MD; MOBI/AZW3, FB2, DOCX, ODT, RTF, HTML/HTMLZ ve CBZ/CBT içe aktarılırken EPUB'a dönüştürülür). Kullanıcı Türkçe konuşur; tüm arayüz metinleri Türkçedir.

## Yapı

- `main.swift` — AppKit penceresi, tek bir WKWebView, `ink://app/...` dosya sunucusu, JS köprüsü, menü.
- `ext/Registry.swift` + `ext/<Ad>.swift` — özelliklerin Swift tarafı (her özellik kendi dosyasında).
- `web/index.html`, `web/app.css`, `web/app.js` — çekirdek arayüz (kitap rafı + okuyucu).
- `web/features/<ad>.js` ve `.css` — özelliklerin arayüz tarafı; `index.html` hepsini `app.js`'ten sonra yükler.
- `convert/*.js` — EPUB dışı biçimlerin saf JavaScript dönüştürücüleri (sözleşme: `convert/README.md`); Mac'te `ext/Convert.swift` bunları içe aktarma kuyruğunda JavaScriptCore'da çalıştırır, `build.sh` `Contents/Resources/convert`'e kopyalar (testler hariç).
- `build.sh [hedef]` — `Mürekkep.app` üretir. Xcode yok; yalnızca `swiftc` (Command Line Tools).
- Veri: `~/Library/Application Support/Murekkep` (testte `MUREKKEP_HOME` ile başka klasöre alınır).

Okuyucu şöyle çalışır: kabuk sayfa (`index.html`) içinde bir `<iframe id="frame">` vardır; EPUB/TXT bölümü oraya yüklenir, `layout()` iframe belgesine `#ink-style` adında bir `<style>` yazar ve gövdeyi CSS sütunlarıyla sayfalara böler; sayfa değişimi `body` üzerinde `translateX` ile yapılır (`cur.offset`, `cur.vw`, `cur.page`, `cur.pages`). Kitap belgelerinde CSP betik çalıştırmayı engeller, ama kabuk sayfadan iframe DOM'una erişim ve olay dinleme serbesttir. Bölüm belgeleri XHTML olabilir: iframe içinde `innerHTML` kullanma, DOM API'siyle (`createElementNS('http://www.w3.org/1999/xhtml', ...)`) kur. PDF sayfaları `#pdf` içinde `<img>` olarak gösterilir (`cur.pdf = {count, page, zoom}`). Metni olan PDF sayfalarının üstüne aynı boyutta saydam bir **metin katmanı** iframe'i (`iframe.pdf-text`, `srcdoc`, `script-src 'none'`) konur: `pdfWords` köprü komutunun sözcük kutularıyla görünmez yazı dizilir; böylece çift tıklama, seçim, kopyalama ve sağ tık sözlüğü PDF'te de çalışır. Bu belgeler için de `doc` olayı gelir (çift sayfada iki kez); belgede `documentElement[data-ink-pdf]` sayfa numarasını taşır. Konum hesabında `App.frame` yerine belgenin kendi iframe'ini kullan: `App.frameOf(doc)`. Taranmış (metinsiz) sayfada katman yoktur. PDF'te altını çizme yoktur.

**Sabit sayfa düzeni** (`rendition:layout` = `pre-paginated`, ya da eski `<meta name="fixed-layout" content="true">`; çizgi romanlar, resimli kitaplar): `loadEPUB` bunu görünce (`cur.fxl = {rtl, spread}`) kitap PDF görünümüyle açılır: `cur.pdf = {count, page, zoom, tok, fxl}` — her omurga öğesi bir sayfadır (`cur.pdf.page` = omurga sırası), `#pdf.fxl` içinde sayfanın `meta viewport` boyutunda, betiksiz (`sandbox`) bir iframe'de dizilip ekrana sığacak biçimde ölçeklenir (sütun yok). İki sayfa kipinde `rendition:spread` (`none` → hep tek; `landscape` → yalnızca yatay pencerede) ve `page-spread-left/right/center` dikkate alınır; ilk sayfa (kapak) tek durur. `page-progression-direction="rtl"`: açılış sağdan sola dizilir, ← / sol kenar tıklaması / yatay kaydırma ileri çevirir, kâğıt çevirme yaprağı ters yönde döner. Sayfa numarası, ilerleme, yer imi (`{page}`), konum (`pos.page`) PDF'teki gibidir; `⌘+/⌘−` yakınlaştırır; yazı ayarları gizlenir. Eklentiler `cur.pdf` doluyken metin özelliklerini kapatır (PDF ile aynı); `cur.pdf.fxl` ile sabit sayfa kitabı ayırt edilir. Arama ve sesli okuma sayfaların XHTML metnini kullanır. Akışkan EPUB davranışı değişmez.

**Dönüştürülmüş kitaplar**: kayıtta `format: "epub"` ve `source: "MOBI" | "AZW3" | "FB2" | "DOCX" | "ODT" | "RTF" | "HTML" | "HTMLZ" | "CBZ" | "CBT" …` bulunur; kitaplık kartı `source || format` gösterir (`fmtLabel`). `reextract` (Repair) bu kitaplarda çalışmaz (özgün dosya EPUB arşivi değil).

Türkçe heceleme açıkken metin düğümlerinde görünmez tire (U+00AD) bulunur; metni okurken `App.clean(s)` ile temizle.

## JS eklenti API'si (`window.App`)

Olaylar — `App.on(ad, fn)`:

| Olay | Argümanlar | Ne zaman |
|---|---|---|
| `doc` | `(doc)` | Bir bölüm iframe'e yüklenip hazırlandığında (her bölümde yeniden); PDF'te her sayfanın metin katmanı hazırlandığında |
| `page` | — | Sayfa değiştiğinde (EPUB ve PDF) |
| `open` | `(entry)` | Kitap açılıp ilk sayfa gösterildiğinde |
| `close` | `(entry)` | Kitaplığa dönülürken |
| `library` | — | Kitap rafı yeniden çizildikten sonra |
| `bookcard` | `(el, entry)` | Raftaki her kitap kartı oluşturulduğunda |
| `key` | `(event)` | Her tuşta, çekirdekten önce; `true` döndürürsen çekirdek işlemez |
| `frameclick` | `(event)` | iframe içi tıklamada, çekirdekten önce; `true` = tüket |
| `layoutcss` | — | iframe stiline eklenecek CSS metnini döndür (her `layout()`'ta çağrılır) |
| `prefs` | `(el, {row, btn, stepper, toggle})` | Ayarlar paneli çizildikten sonra; `el`'e satır ekle |
| `settings` | `(patch)` | `App.setS` her çağrıldığında |
| `cmd` | `(ad)` | Menü komutu; `true` = işlendi |
| `native` | `(msg)` | Swift'ten gelen, çekirdeğin tanımadığı mesaj (`delegate.toJS(["type": ...])`) |

Durum (salt okunur getter'lar): `App.S` (ayarlar), `App.cur` (açık kitap ya da `null`), `App.books`, `App.colors` (`{paper, ink, mid}`).
`App.cur` alanları: `entry` (kitaplık kaydı: `id, format, source?, title, author, progress, pos, marks, hl, ...`), `spine`, `toc`, `idx`, `page`, `pages`, `vw`, `offset`, `padH`, `nodes` (bölümün metin düğümleri), `lang`, `pdf`.

İşlevler:
- `App.api(komut, {..})` → Promise; Swift köprüsü. Çekirdek komutları: `state, update {id, fields}, settings, kvGet, kvSet, external {url}, log {msg}` vb.
- `App.kv.get(anahtar)` / `App.kv.set(anahtar, değer)` — kalıcı JSON deposu (anahtarını özellik adınla öne ekle: `stats.days` gibi).
- `App.setS({anahtar: değer})` — ayarı kaydeder, yeniden yerleştirir. Kendi ayar anahtarlarını ekleyebilirsin (`App.S.focus` gibi); varsayılanı kendin ele al (`App.S.x ?? varsayılan`).
- `App.h(tag, attrs, ...çocuklar)` — kabuk DOM kurucu (`class`, `on<olay>` destekler). `App.$(sel)`.
- `App.registerPanel({id, side: 'left'|'right', icon: '<svg…>', title, render(el)})` — yan panel + üst çubuk düğmesi. `App.addToolButton({id, icon, title, onclick})`. `App.togglePanel('#id')`, `App.closePanels()`, `App.panelOpen()`.
- `App.toast(metin)`, `App.log(metin)`, `App.clean(s)`, `App.clamp`.
- Gezinme: `App.next()`, `App.prev()`, `App.gotoPage(n)`, `App.showChapter(idx, hedef)`, `App.goTo(idx, frag, hatırla)`, `App.showPDF(n)`, `App.gotoHighlight(x)`, `App.relayout()`.
- Kitaplık: `App.libFilters.push(liste => liste)` (rafı süz/sırala), `App.renderLibrary()`, `App.openBook(entry)`, `App.showLibrary()`, `App.coverEl(entry)`. Kabukta boş kaplar: `#lib-tools` (rafın üstünde), `#lib-extra` (rafın altında), `.head-btns` (sağ üst düğmeler).
- Altı çizilenler: `App.cur.entry.hl` = `[{idx, sn, so, en, eo, text, label, pct}]`; `App.hlRange(x)` → Range, `App.applyHighlights()`.
- Diğer: `App.pageText()`, `App.progress()`, `App.currentLabel()`, `App.speechLang()`, `App.frame`, `App.frameOf(doc)` (belgenin iframe'i: bölüm ya da PDF metin katmanı), `App.reader`, `App.BASE`.

Üst çubuk simgeleri: 20×20, `fill="none" stroke="currentColor" stroke-width="1.5"` SVG.

## Swift eklenti API'si (`ext/<Ad>.swift`)

```swift
enum DictExt {
    static func register() {
        Ext.handlers["dictLookup"] = { app, body, reply in reply(["ok": true], nil) }   // JS: App.api('dictLookup', {...})
        Ext.launch.append { app in /* pencere hazır */ }
        Ext.menu.append((title: "…", cmd: "dict", key: "k"))   // Araçlar menüsü → JS 'cmd' olayı
    }
}
```
`app` bir `AppDelegate`: `app.window`, `app.web`, `app.store` (`settings`, `books`, `kv`, `save()`), `app.toJS([...])`, `app.importFiles([URL])`, `app.openFiles([URL])`. Genel yardımcılar: `booksDir`, `supportDir`, `fm`, `isValidId`. Yanıt değerleri yalnızca JSON türleri olabilir.

## Kurallar

1. **Yalnızca kendi kopyanda çalış.** `~/murekkep`'e, `~/Applications`'a, çalışan uygulamaya ve `~/Library/Application Support/Murekkep`'e dokunma.
2. **Yalnızca sana verilen dosyaları değiştir.** Çekirdekte (app.js / app.css / index.html / main.swift) bir kanca eksikse mümkün olan en küçük eklemeyi yap ve raporunda tam olarak ne eklediğini (önce/sonra satırlarıyla) yaz.
3. Tasarım dili: e-ink. Renk yok (yalnızca `var(--paper)`, `var(--ink)`, `var(--mid)`), köşe yuvarlama yok, parlak gölge yok, okuyucuda gereksiz animasyon yok. Koyu modda (`body.dark`) da düzgün görünmeli. Yazı tipi `var(--ui)`.
4. Kullanılan kısayollar (çakışma): ⌘O L W C A Q H , + − T F B U R D 2 E, ⌃⌘F, ⌘←/→; okuyucuda oklar, boşluk, Home/End, Esc. Arayüz metninde kısayolu ⌘ ile yaz: `h()` `title`ı ve `App.toast` Windows'ta kendiliğinden "Ctrl+…" gösterir; düz metinde `App.keyText('⌘U')` kullan. Tuş denetiminde ⌘ için `App.isMac ? e.metaKey : e.ctrlKey`.
5. Ağ erişimi, ücretli servis, yeni bağımlılık yok. Git yok.
6. Mevcut davranışı bozma: bittiğinde temel akışı (kitap aç, sayfa çevir, raf) yeniden dene.

## Test

```sh
./build.sh "$OUT"          # $OUT/Mürekkep.app üretir
MUREKKEP_HOME="$HOME_DIR" "$OUT/Mürekkep.app/Contents/MacOS/Murekkep" \
  --open kitap.epub --snapshot out.png --delay 3 --width 1100 --js "App.next(); 1"
```
- `--snapshot` verilince uygulama test modundadır: `--delay` saniye bekler, `--js` kodunu çalıştırır, 1,2 sn sonra `App.debug()` çıktısını `DEBUG: {...}` olarak basar (`errors` dizisi boş olmalı), web görünümünün PNG'sini yazar ve kapanır. `--js` ifadesi ilkel bir değerle bitmeli (`; 1`). `--open` olmadan kitap rafı açılır.
- JS'ten `App.api('log', {msg})` → stdout'ta `JS: ...`.
- PNG'yi görüntüleyerek tasarımı kendin doğrula. Yerel katmanlar (sayfa çevirme animasyonu gibi) PNG'de görünmez; testlerde `App.setS({turn:'none'})` kullan.
- Test penceresi kullanıcının ekranında kısa süre görünür; gereksiz yere çok sayıda çalıştırma yapma, her çalıştırma 5 saniyeyi geçmesin.
- Dönüştürücüler: `node convert/test/run.js <çıktı> dosya…` (MOBI/AZW3/FB2), `node convert/test/run-docs.js` (CBZ/DOCX/ODT/HTML/RTF örneklerini üretip doğrular), `node convert/test/dispatch.js` (biçim seçimi: zip kaplarında iç işaret dosyaları, EPUB/PDF asla dönüştürücüye girmez). Uygulamada: `--open kitap.mobi` (ya da .fb2, .docx, .cbz…) — dönüştürücü günlüğü test modunda stdout'a `convert: …` olarak düşer.
- Test için kendi EPUB / TXT / PDF dosyalarını kullan; kullanıcı kitaplığına değil, ayrı bir `MUREKKEP_HOME` klasörüne aktar.
