// Sesli okuma — main.swift'teki AVSpeechSynthesizer kullanımının karşılığı: speak, voices, stopSpeak;
// okuma kendiliğinden bitince toJS({type:'spoken'}).
//
// Yaklaşım: gizli, betiği olmayan (about:blank) ayrı bir BrowserWindow'da Web Speech API (speechSynthesis).
// Chromium Windows'ta SAPI seslerini (Microsoft Tolga vb.), Mac'te sistem seslerini verir; yerel npm bağımlılığı yok.
// Ana pencere (web/) ve kitap iframe'i (script-src 'none') hiç değişmez; ses ayrı bir rendererde çalışır.
'use strict';
const { BrowserWindow } = require('electron');

// Sayfaya bir kez kurulan yardımcı. __say bir Promise döndürür: 'end' (bitti), 'cancel' (kesildi), 'error:…'.
const PAGE_JS = `(() => {
  if (window.__say) return true;
  const ss = window.speechSynthesis;
  let gen = 0, keep = [], waited = false;
  // Ses listesi ilk kez boşsa 2 sn 'voiceschanged' beklenir; sonra beklenmez (Linux'ta hiç ses yoksa her okuma
  // denemesi saniyelerce gecikmesin — ses sonradan gelirse getVoices() zaten dolu döner).
  window.__voices = () => new Promise(res => {
    const now = ss.getVoices();
    if (now.length || waited) return res(dump(now));
    let done = false;
    const fin = () => { if (!done) { done = true; waited = true; res(dump(ss.getVoices())); } };
    ss.addEventListener('voiceschanged', fin, { once: true });
    setTimeout(fin, 2000);
  });
  const dump = vs => vs.map(v => ({ id: v.voiceURI, name: v.name, lang: v.lang, local: v.localService, def: v.default }));
  window.__stop = () => { gen++; keep = []; ss.cancel(); return true; };
  // startMs > 0: ilk parça bu sürede başlamazsa (Linux'ta speech-dispatcher yanıt vermiyor) 'error:no-start'.
  window.__say = (chunks, voiceURI, lang, rate, volume, startMs) => {
    const my = ++gen;
    ss.cancel();
    const voice = voiceURI ? ss.getVoices().find(v => v.voiceURI === voiceURI) : null;
    return new Promise(res => {
      let i = 0, started = !startMs;
      if (startMs) setTimeout(() => { if (!started && my === gen) { gen++; keep = []; ss.cancel(); res('error:no-start'); } }, startMs);
      const next = () => {
        if (my !== gen) return res('cancel');
        if (i >= chunks.length) return res('end');
        const u = new SpeechSynthesisUtterance(chunks[i++]);
        u.onstart = () => { started = true; };
        if (voice) u.voice = voice;
        u.lang = voice ? voice.lang : lang;
        u.rate = rate;
        u.volume = volume;
        u.onend = () => next();
        u.onerror = e => {
          if (my !== gen || e.error === 'interrupted' || e.error === 'canceled') res('cancel');
          else res('error:' + e.error);
        };
        keep = [u];   // çöp toplayıcı olayları yutmasın (Chromium hatası)
        ss.speak(u);
      };
      next();
    });
  };
  return true;
})()`;

// Swift: AVSpeechUtteranceDefaultSpeechRate (0,5) × çarpan (0,6–1,6) → AVSpeech hızı 0,30–0,80.
// AVSpeech ölçeği doğrusal değil; Yelda ile ölçüldü (aynı cümle): 0,3 → 0,70× · 0,5 → 1× · 0,8 → 2,72× hız.
// Web Speech rate'i doğrudan hız çarpanı (1 = normal; Windows'ta Chromium SAPI'ye 3× = +10 olarak eşler).
// Ölçüme oturan parçalı doğrusal eşleme:
function webRate(mult) {
  const m = Math.max(0.6, Math.min(1.6, Number.isFinite(mult) ? mult : 1));
  const av = 0.5 * m;
  return av <= 0.5 ? 1 - (0.5 - av) * 1.5 : 1 + (av - 0.5) * 5.73;   // 0,6× → 0,70 · 1× → 1 · 1,6× → 2,72
}

// Swift: quality.rawValue (1 varsayılan, 2 gelişmiş, 3 premium). Web Speech kaliteyi vermez; addan tahmin.
function quality(v) {
  const s = (v.name + ' ' + v.id).toLowerCase();
  if (/premium/.test(s)) return 3;
  if (/enhanced|gelişmiş|natural|neural|online/.test(s)) return 2;
  return 1;
}
// Swift'in elediği Mac yenilik/eski sesleri ("super-compact", "speech.synthesis", "eloquence").
const MAC_JUNK = /super-compact|speech\.synthesis|eloquence/i;
const MAC_NOVELTY = new Set(['albert', 'bad news', 'bahh', 'bells', 'boing', 'bubbles', 'cellos', 'good news', 'jester',
  'organ', 'superstar', 'trinoids', 'whisper', 'wobble', 'zarvox', 'fred', 'junior', 'kathy', 'ralph',
  'eddy', 'flo', 'grandma', 'grandpa', 'reed', 'rocko', 'sandy', 'shelley',
  'iyi haber', 'kötü haber', 'org']);   // Chromium Mac'te adlar sistem diline göre yerelleşiyor
const junk = v => MAC_JUNK.test(v.id) || MAC_NOVELTY.has(v.name.replace(/\s*\(.*\)$/, '').toLocaleLowerCase('tr-TR'));

// Uzun metni cümle sınırlarından parçala (Chromium/SAPI tek söyleyişte çok uzun metinde takılabiliyor).
function chunk(text, max = 2500) {
  const out = [];
  let rest = text;
  while (rest.length > max) {
    const part = rest.slice(0, max);
    let cut = Math.max(part.lastIndexOf('. '), part.lastIndexOf('! '), part.lastIndexOf('? '), part.lastIndexOf('… '));
    if (cut < max / 3) cut = part.lastIndexOf(' ');
    if (cut < max / 3) cut = max - 1;
    out.push(rest.slice(0, cut + 1));
    rest = rest.slice(cut + 1);
  }
  if (rest.trim()) out.push(rest);
  return out;
}

module.exports = (reg, ctx) => {
  let sw = null, ready = null;

  /** Gizli ses penceresi (ilk kullanımda kurulur). */
  function page() {
    if (sw && !sw.isDestroyed() && ready) return ready;
    sw = new BrowserWindow({
      show: false, width: 100, height: 100, skipTaskbar: true, focusable: false,
      webPreferences: { contextIsolation: true, sandbox: true, nodeIntegration: false, backgroundThrottling: false, spellcheck: false },
    });
    const w = sw;
    w.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    w.webContents.on('will-navigate', e => e.preventDefault());
    w.on('closed', () => { if (sw === w) { sw = null; ready = null; } });
    ready = w.webContents.loadURL('about:blank')
      .then(() => w.webContents.executeJavaScript(PAGE_JS, true))
      .then(() => w)
      .catch(e => { ready = null; try { w.destroy(); } catch {} throw e; });
    return ready;
  }

  /** Swift voices(for:preferred:): dile uyanlar, en kaliteli başta, tam dil eşleşmesi öne; preferred en başa. */
  async function voicesFor(lang, preferred) {
    const w = await page();
    const all0 = await w.webContents.executeJavaScript('window.__voices()', true);
    const p = String(lang).slice(0, 2).toLowerCase();
    const norm = l => String(l || '').replace('_', '-');
    const all = all0.filter(v => norm(v.lang).toLowerCase().startsWith(p))
      .map(v => ({ id: v.id, name: v.name, quality: quality(v), lang: norm(v.lang) }));
    let good = all.filter(v => !junk(v));
    if (!good.length) good = all;
    const key = v => v.quality * 2 + (v.lang === lang ? 1 : 0);
    good.sort((a, b) => key(b) - key(a));   // Array.sort kararlı: eşitlerde sistem sırası korunur
    if (preferred) {
      const i = good.findIndex(v => v.id === preferred);
      if (i > 0) good.unshift(good.splice(i, 1)[0]);
    }
    return good;
  }

  let gen = 0;   // her speak/stopSpeak bir öncekini geçersiz kılar
  const linux = ctx.platform === 'linux';
  const NO_VOICE = 'Sesli okuma başlatılamadı: bu dil için yüklü bir ses bulunamadı ya da ses motoru yanıt vermedi.'
    + (linux ? ' Linux’ta speech-dispatcher ve bir ses motoru (ör. espeak-ng) kurulu olmalı; kurduktan sonra uygulamayı yeniden başlat.' : '');
  // Okuma başlamadı: ileti + okuma düğmesi kapansın (web/app.js 'speakError'; takılı "okuyor" durumu kalmasın).
  const fail = () => ctx.toJS({ type: 'speakError', message: NO_VOICE });

  /** Herhangi bir dilde en az bir ses var mı? */
  async function anyVoice() {
    const w = await page();
    const all = await w.webContents.executeJavaScript('window.__voices()', true);
    return Array.isArray(all) && all.length > 0;
  }

  async function stop() {
    gen++;
    if (sw && !sw.isDestroyed() && ready) {
      try { const w = await ready; await w.webContents.executeJavaScript('window.__stop()', true); } catch {}
    }
  }

  reg('speak', async args => {
    const my = ++gen;
    const text = typeof args.text === 'string' ? args.text : '';
    if (!text) {   // Swift: boş metinde hemen 'spoken'
      await stop();
      ctx.toJS({ type: 'spoken' });
      return true;
    }
    const lang = typeof args.lang === 'string' && args.lang ? args.lang : 'tr-TR';
    const rate = webRate(typeof args.rate === 'number' ? args.rate : 1);
    let list = await voicesFor(lang, typeof args.voice === 'string' ? args.voice : null);
    let vlang = lang;
    if (!list.length) { list = await voicesFor('tr-TR', null); vlang = 'tr-TR'; }   // Swift: ?? AVSpeechSynthesisVoice("tr-TR")
    if (my !== gen) return true;   // bu arada yeni bir speak/stopSpeak geldi
    // Linux: speech-dispatcher yoksa hiç ses yoktur; Chromium sesi sessizce yutar (olay gelmez) → hemen söyle.
    if (linux && !list.length && !(await anyVoice())) { if (my === gen) fail(); return true; }
    const v = list[0];
    const w = await page();
    const call = `window.__say(${JSON.stringify(chunk(text))}, ${JSON.stringify(v ? v.id : null)}, ${JSON.stringify(v ? v.lang : vlang)}, ${rate}, ${ctx.testing ? 0.15 : 1}, ${linux ? 10000 : 0})`;   // testte kısık
    // Yanıtı beklemeden döner (Swift: synth.speak + replyHandler(true)); bitiş ayrıca bildirilir.
    w.webContents.executeJavaScript(call, true).then(r => {
      if (r === 'end' && my === gen) ctx.toJS({ type: 'spoken' });   // Swift: didFinish
      else if (typeof r === 'string' && r.startsWith('error:')) {
        // Ör. Windows'ta bu dil için SAPI sesi yok ("synthesis-failed"): sessizce takılı kalmasın, kullanıcıya söyle.
        console.error('speak:', r);
        if (my === gen) fail();
      }
    }, e => { if (my === gen) console.error('speak:', e); });
    return true;
  });

  reg('voices', async args => {
    const lang = typeof args.lang === 'string' && args.lang ? args.lang : 'tr-TR';
    return (await voicesFor(lang, null)).slice(0, 8).map(v => ({ id: v.id, name: v.name, quality: v.quality, lang: v.lang }));
  });

  reg('stopSpeak', async () => {
    await stop();
    return true;
  });

  // Gizli pencere açık kalırsa 'window-all-closed' gelmez ve uygulama kapanmaz: ana pencereyle birlikte kapat.
  const close = () => { gen++; if (sw && !sw.isDestroyed()) sw.destroy(); sw = null; ready = null; };
  ctx.onLaunch(c => {
    if (!c.win) return;
    c.win.on('closed', close);
    // Arayüz yeniden yüklenir ya da çökerse okuyan kitap yok: ses gizli pencerede konuşmaya devam etmesin.
    const wc = c.win.webContents;
    wc.on('did-navigate', () => { stop(); });
    wc.on('render-process-gone', () => { stop(); });
  });
  ctx.onQuit(close);
};
