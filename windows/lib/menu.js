// Uygulama menüsü — main.swift buildMenu()'nün karşılığı. Başlıklar ve JS komut adları Mac ile aynı;
// kısayollar "CmdOrCtrl" ile yazılır (Windows'ta Ctrl, Mac'te ⌘).
'use strict';
const { Menu, app, dialog } = require('electron');

const isMac = process.platform === 'darwin';
// Windows'ta Alt+harf ile menü açılsın ("&" altı çizili harfi belirler; Mac'te kullanılmaz).
const mn = (label, amp) => (isMac ? label : amp);

/**
 * @param ctx      çekirdek bağlam (toJS, openDocument, win)
 * @param tools    Araçlar menüsü öğeleri: [{title, cmd, key}] (Swift: Ext.menu)
 */
function buildMenu(ctx, tools) {
  const js = (label, name, accelerator, extra = {}) =>
    ({ label, accelerator, click: () => ctx.toJS({ type: 'cmd', name }), ...extra });
  const sep = { type: 'separator' };

  const appMenu = {
    label: mn('Mürekkep', '&Mürekkep'),
    submenu: [
      isMac
        ? { label: 'Mürekkep Hakkında', role: 'about' }
        : {
            label: 'Mürekkep Hakkında',
            click: () => dialog.showMessageBox(ctx.win, {
              type: 'info', title: 'Mürekkep', message: 'Mürekkep',
              detail: `Sürüm ${app.getVersion()}\nE-ink görünümlü kitap okuyucu (EPUB, PDF, TXT, MD).`,
            }),
          },
      sep,
      js('Okuma Ayarları…', 'prefs', 'CmdOrCtrl+,'),
      sep,
      ...(isMac ? [{ label: "Mürekkep'i Gizle", role: 'hide' }] : []),
      { label: 'Çık', role: 'quit', accelerator: 'CmdOrCtrl+Q' },
    ],
  };

  const file = {
    label: mn('Dosya', '&Dosya'),
    submenu: [
      { label: 'Kitap Aç…', accelerator: 'CmdOrCtrl+O', click: () => ctx.openDocument() },
      js('Kitaplık', 'library', 'CmdOrCtrl+L'),
      sep,
      { label: 'Pencereyi Kapat', role: 'close', accelerator: 'CmdOrCtrl+W' },
    ],
  };

  const edit = {
    label: mn('Düzen', 'Dü&zen'),
    submenu: [
      { label: 'Geri Al', role: 'undo' },
      { label: 'Yinele', role: 'redo' },
      sep,
      { label: 'Kes', role: 'cut' },
      { label: 'Kopyala', role: 'copy' },
      { label: 'Yapıştır', role: 'paste' },
      { label: 'Yapıştır ve Stili Eşle', role: 'pasteAndMatchStyle' },
      { label: 'Tümünü Seç', role: 'selectAll' },
    ],
  };

  const view = {
    label: mn('Görünüm', '&Görünüm'),
    submenu: [
      js('Yazıyı Büyüt', 'bigger', 'CmdOrCtrl+Plus'),
      // Çoğu klavyede + için Shift gerekir; Shift'siz "=" de büyütsün (gizli öğe).
      js('Yazıyı Büyüt', 'bigger', 'CmdOrCtrl+=', { visible: false, acceleratorWorksWhenHidden: true }),
      js('Yazıyı Küçült', 'smaller', 'CmdOrCtrl+-'),
      sep,
      js('İçindekiler ve Yer İmleri', 'toc', 'CmdOrCtrl+T'),
      js('Kitapta Ara', 'search', 'CmdOrCtrl+F'),
      js('Yer İmi Koy / Kaldır', 'mark', 'CmdOrCtrl+B'),
      js('Seçimin Altını Çiz', 'highlight', 'CmdOrCtrl+U'),
      js('Sesli Oku / Durdur', 'speak', 'CmdOrCtrl+R'),
      sep,
      js('Koyu / Açık', 'dark', 'CmdOrCtrl+D'),
      js('İki Sayfa', 'two', 'CmdOrCtrl+2'),
      js('Sayfa Çevirme Animasyonu', 'flash', 'CmdOrCtrl+E'),
      sep,
      { label: 'Tam Ekran', role: 'togglefullscreen', accelerator: isMac ? 'Ctrl+Cmd+F' : 'F11' },
      // Swift'teki developerExtrasEnabled karşılığı (menüde görünmez).
      { label: 'Geliştirici Araçları', role: 'toggleDevTools', visible: false,
        accelerator: isMac ? 'Alt+Cmd+I' : 'Ctrl+Shift+I', acceleratorWorksWhenHidden: true },
    ],
  };

  const template = [appMenu, file, edit, view];
  if (tools.length) {
    template.push({
      label: mn('Araçlar', '&Araçlar'),
      submenu: tools.map(m => js(m.title, m.cmd, m.key ? `CmdOrCtrl+${m.key.toUpperCase()}` : undefined)),
    });
  }
  template.push({
    label: mn('Git', 'Gi&t'),
    submenu: [
      js('Sonraki Bölüm', 'nextCh', 'CmdOrCtrl+Right'),
      js('Önceki Bölüm', 'prevCh', 'CmdOrCtrl+Left'),
    ],
  });

  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

module.exports = { buildMenu };
