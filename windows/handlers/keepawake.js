'use strict';
// Okurken ekranı açık tut (Swift: ext/KeepAwake.swift). web/features/keepawake.js yalnızca durum
// değişince App.api('keepAwake', {on}) çağırır. Pencere küçültülünce engel bırakılır, geri gelince
// (hâlâ isteniyorsa) yeniden başlatılır; çıkışta bırakılır.
const { powerSaveBlocker } = require('electron');

module.exports = (reg, ctx) => {
  let wanted = false, id = null;
  const held = () => id !== null && powerSaveBlocker.isStarted(id);
  const sync = () => {
    const win = ctx.win;
    const want = wanted && !(win && win.isMinimized());
    if (want && !held()) id = powerSaveBlocker.start('prevent-display-sleep');
    else if (!want && id !== null) { if (powerSaveBlocker.isStarted(id)) powerSaveBlocker.stop(id); id = null; }
    if (ctx.testing) ctx.log('KEEPAWAKE:', held());
  };
  reg('keepAwake', async args => {
    wanted = !!args.on;
    sync();
    return { supported: true, held: held() };
  });
  ctx.onLaunch(ctx => {
    const win = ctx.win;
    if (!win) return;
    win.on('minimize', sync);
    win.on('restore', sync);
  });
  ctx.onQuit(() => { wanted = false; sync(); });
};
