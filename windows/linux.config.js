// electron-builder settings for the Linux packages (AppImage, .deb, .tar.gz).
// The Linux targets live in package.json → "build.linux" / "appImage" / "deb"; this file only adds what
// must differ from the Windows build without touching it:
//  - productName "Murekkep" (ASCII) → install folder /opt/Murekkep and the AppArmor profile path have no "ü".
//    The window title, desktop entry Name and menus still say "Mürekkep" (linux.desktop.entry.Name, app package.json).
//  - homepage: required by the .deb metadata (fpm); kept out of package.json so the Windows installer stays as it is.
// Usage: npx electron-builder --linux --x64 --config linux.config.js   (npm run dist:linux)
'use strict';
const base = require('./package.json').build;

module.exports = {
  ...base,
  productName: 'Murekkep',
  extraMetadata: { homepage: 'https://github.com/Bihruze/murekkep' },
  // Linux pencere simgesi (X11): main.js paketli sürümde process.resourcesPath/icon.png dosyasını okur.
  extraResources: [...(base.extraResources || []), { from: 'build/icon.png', to: 'icon.png' }],
};
