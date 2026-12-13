# keepawake — web handler (for the `webapp/` branch)

`keepawake.js` is the browser side of "Okurken ekranı açık tut". Copy it to `webapp/handlers/keepawake.js`
and load it like the other handlers (after the `MurekkepWeb` registry, before the app starts).

- Command: `App.api('keepAwake', {on: true|false})` → `{supported, held}`. Sent by `web/features/keepawake.js`
  only when the wanted state changes (reading + active, or read-aloud speaking).
- Uses `navigator.wakeLock.request('screen')`; releases the sentinel on `{on:false}`; re-requests on
  `visibilitychange` when the page becomes visible again (browsers drop the lock when hidden).
- No Wake Lock API (iOS < 16.4, Firefox < 126, non-secure context) → `{supported:false}`; the settings row
  then shows "Bu tarayıcı ekranı açık tutmayı desteklemiyor." No silent-video fallback.
- Needs a secure context (https or localhost). Request failures (e.g. battery saver) are silent: `held:false`.
- Test: `node webapp-handlers/test-keepawake.js` (mocked `navigator.wakeLock` / `document`).
