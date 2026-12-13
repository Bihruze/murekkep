# Mürekkep — Linux paketleri

Linux sürümü, Windows sürümüyle **aynı Electron uygulamasıdır** (`windows/`; mimari, köprü, komutlar ve test düzeneği için [WINDOWS.md](WINDOWS.md)). Bu dosya yalnızca Linux paketlemesini, CI'daki denemeyi ve Linux'a özgü notları anlatır.

## Paketler

GitHub Actions her push/PR'da x64 ve arm64 için üretir, `v*` etiketinde GitHub Release'e ekler. Dosya adlarında sürüm yok, böylece README'deki `releases/latest/download/<ad>` bağlantıları her sürümde çalışır:

| Dosya | Ne |
|---|---|
| `Murekkep-Linux-x86_64.AppImage`, `Murekkep-Linux-arm64.AppImage` | Tek dosya, kurulum yok; çoğu dağıtımda çalışır (ana indirme) |
| `murekkep_amd64.deb`, `murekkep_arm64.deb` | Ubuntu 22.04+ / Debian 12+ (ve türevleri): `sudo apt install ./murekkep_amd64.deb` |
| `Murekkep-Linux-x64.tar.gz`, `Murekkep-Linux-arm64.tar.gz` | Düz klasör (`Murekkep-Linux-<mimari>/murekkep`); masaüstü girdisi yok |

İmzalama yok: AppImage/deb imzasız, imzalı bir apt deposu da yok (Linux bunun için uyarı göstermez).

### Ne kurulur (.deb)

- Uygulama `/opt/Murekkep/` (ASCII; `ü` yok), komut `/usr/bin/murekkep` (update-alternatives).
- Masaüstü girdisi `/usr/share/applications/murekkep.desktop`: `Name=Mürekkep`, `Categories=Office;Viewer;Education;`, `MimeType=application/epub+zip;application/pdf;text/plain;text/markdown;text/x-markdown;` ("Birlikte aç" listesine girer; varsayılan yapmaz), `StartupWMClass=murekkep`, `Exec=/opt/Murekkep/murekkep %F` (dosya yolu verilir; `file://` adresi değil).
- Simgeler `/usr/share/icons/hicolor/{16,24,32,48,64,128,256,512}x…/apps/murekkep.png` (`build/icons/`).
- Bağımlılıklar (`package.json` → `build.deb.depends`; electron-builder'ın varsayılanları + Electron'un ihtiyacı olan `libgbm1`, `libasound2`, `libdrm2`, `libxkbcommon0`). Ubuntu 24.04'teki 64-bit time_t adları için seçenekli yazıldı: `libasound2 | libasound2t64`, `libgtk-3-0 | libgtk-3-0t64`, `libatspi2.0-0 | libatspi2.0-0t64`. Kaldırma: `sudo apt remove murekkep`.
- postinst: kullanıcı ad alanı varsa `chrome-sandbox` 0755, yoksa SUID 4755; Ubuntu 24.04+'da AppArmor profili `/etc/apparmor.d/murekkep` (yalnızca `userns` izni; Chromium sanal alanı açık kalır). Bunlar electron-builder'ın şablonları.

### Pencere sınıfı

`package.json`'daki `"desktopName": "murekkep.desktop"` Electron'a `CHROME_DESKTOP` olarak geçer; Electron 45 pencerenin X11 `WM_CLASS`'ını ve Wayland `app_id`'sini bundan alır (`murekkep`). Masaüstü girdisindeki `StartupWMClass=murekkep` buna uyar, böylece görev çubuğu/dock çalışan pencereyi doğru simgeyle eşler. (`desktopName` olmasa sınıf ürün adı "Mürekkep" olurdu; `StartupWMClass` ASCII dışı harfle güvenilir çalışmaz.) Windows ve macOS bu alanı yok sayar.

### Sanal alan (sandbox)

- **AppImage:** AppImage salt okunur bağlanır, `chrome-sandbox` SUID olamaz. electron-builder'ın AppRun betiği açılışta `unshare -Ur true` ile kullanıcı ad alanını dener; yoksa (ör. Ubuntu 24.04'ün AppArmor kısıtlaması, `kernel.apparmor_restrict_unprivileged_userns=1`) kendiliğinden `--no-sandbox` ekler. Gömülü masaüstü girdisi de `AppRun --no-sandbox %U` der. Yani AppImage bu sistemlerde Chromium sanal alanı **olmadan** açılır; Ubuntu/Debian'da sanal alanlı çalışma için `.deb` önerilir (AppArmor profili kurar).
- **.deb:** yukarıdaki postinst ile sanal alan açık.
- **Geliştirme (`npx electron .`) Ubuntu 24.04'te:** `node_modules/electron/dist/chrome-sandbox` root'a ait ve 4755 olmalı (`sudo chown root:root …/chrome-sandbox && sudo chmod 4755 …/chrome-sandbox`), yoksa Electron "The SUID sandbox helper binary was found, but is not configured correctly" deyip çıkar. Yalnızca tek seferlik deneme için `--no-sandbox` da olur.

### Veri

Kitaplar ve ayarlar `~/.config/Murekkep/` altında (`app.getPath('appData')` = `$XDG_CONFIG_HOME` ya da `~/.config`); kaldırınca silinmez. Biçim Mac/Windows ile aynı, klasör taşınabilir. Testte her zaman `MUREKKEP_HOME` ver.

## Derleme

```sh
cd windows
npm ci
npm run dist:linux:x64      # ya da dist:linux:arm64, dist:linux (ikisi), dist:linux:dir (yalnızca klasör)
```

- Linux yapılandırması `package.json` → `build.linux`, `build.appImage`, `build.deb`. Komutlar `--config linux.config.js` kullanır: bu dosya `package.json`'daki `build`'i alıp yalnızca iki şeyi değiştirir — `productName: "Murekkep"` (kurulum klasörü ve AppArmor profil yolu ASCII olsun; masaüstü adı yine "Mürekkep") ve `.deb` için zorunlu `homepage` (`extraMetadata`). Böylece Windows paketi hiç değişmez. `electron-builder --linux`'u `--config linux.config.js` olmadan çalıştırma: kurulum klasörü `/opt/Mürekkep` olur.
- **Bu Mac'te (Apple Silicon):** `.deb` ve `.tar.gz` (x64 ve arm64) üretilebilir (electron-builder darwin-arm64 fpm indirir); `--dir` de çalışır. **AppImage üretilemez**: `mksquashfs` aracı yalnızca x86_64 ve Rosetta kurulu değil (`spawn Unknown system error -86`). Linux paketleri bu Mac'te **çalıştırılmaz**; deneme CI'da.
- Simgeler: `build/icons/<n>x<n>.png`, `build/icon.png`'den (1024) üretildi: `for s in 16 24 32 48 64 128 256 512; do sips -s format png -z $s $s build/icon.png --out build/icons/${s}x${s}.png; done`.

## CI (`.github/workflows/build.yml` → `linux` işi)

- x64 `ubuntu-latest`, arm64 `ubuntu-24.04-arm` (GitHub'ın yerel arm64 koşucusu, açık depolarda ücretsiz) — çapraz derleme yok, arm64 paketleri de arm64'te denenir.
- Adımlar: `npm ci` → `electron-builder --linux --<arch> --config linux.config.js` → dosyalar var mı → `.deb`'i `apt install` ile kur (24.04'te bağımlılık çözümü; `desktop-file-validate`) → duman testleri → `.deb`'i Docker'da **Debian 12** ve **Ubuntu 22.04**'e kur, `ldd` ile eksik kütüphane yok mu bak → paketleri `Murekkep-linux-<arch>`, ekran görüntülerini/kayıtları `smoke-linux-<arch>` artefaktı olarak yükle. Sürüm işi yalnızca `Murekkep-*` artefaktlarını Release'e ekler.
- **Duman testi** (`tools/linux-smoke.sh`, test kitabı `tools/make-test-epub.py` — Alice Harikalar Diyarında'nın başı, kamu malı, 2 bölüm): `xvfb-run` altında, boş bir `MUREKKEP_HOME` ile
  `… --open test.epub --snapshot <ad>.png --delay 4 --width 1100 --js "App.next(); 1"`. Üç kez çalışır: geliştirme modu (`npx electron .`, SUID chrome-sandbox ile), AppImage (`--appimage-extract-and-run`, FUSE gerekmez; sanal alan kararını AppRun verir) ve kurulu `.deb` (`/usr/bin/murekkep`). İş şu durumlarda kırılır: çıkış kodu ≠ 0 / 120 sn zaman aşımı, çıktıda `JSERR:`, `HATA:` ya da `SNAPSHOT:` satırı, `DEBUG` satırında `view` ≠ `reader`, açık EPUB yok ya da `errors` dolu, PNG yok/bozuk/10 KB'tan küçük.
- Yerelde (Linux'ta) aynısı: `python3 tools/make-test-epub.py /tmp/t.epub && tools/linux-smoke.sh dev /tmp/t.epub /tmp/shots npx electron .`
