// Yapay zekâ ile sayfa çevirisi — ext/Aitr.swift'in birebir karşılığı.
// Komutlar: aiSetKey, aiKeys, aiTranslate, aiModels, aiCacheGet, aiCachePut.
// Kullanıcının kendi API anahtarıyla Anthropic, Gemini, OpenAI ya da OpenAI uyumlu başka bir servise ANA SÜREÇTEN
// (Electron net.fetch) istek atılır. Anahtar renderere hiç verilmez (aiKeys yalnızca true değerli bir harita döndürür).
//
// Anahtar saklama: Mac'te supportDir/ai-keys.json (0600, düz metin). Burada Electron safeStorage (Windows'ta DPAPI)
// ile şifrelenip supportDir/ai-keys.enc'e yazılır. safeStorage kullanılamıyorsa (ya da macOS'ta geliştirme/test
// sırasında — Anahtar Zinciri'ne öğe eklememek için) Mac'teki gibi düz ai-keys.json (0600) kullanılır.
// Mac'ten taşınan düz ai-keys.json, şifreleme varsa ilk okumada ai-keys.enc'e aktarılıp silinir.
// Linux: şifreleme yalnızca gerçek bir anahtar deposu (libsecret/KWallet) varsa; 'basic_text' düz sayılır. Depo bir
// oturumda yoksa ai-keys.enc silinmez, çözülemeyen ai-keys.enc üstüne yazılmadan ai-keys.enc.bad-<zaman> olarak saklanır.
'use strict';
const fs = require('fs');
const path = require('path');

let safeStorage = null, net = null;
try { ({ safeStorage, net } = require('electron')); } catch {}
// İstekler Chromium ağ yığınıyla (net.fetch): Mac'teki URLSession gibi sistemin vekil sunucu (proxy) ayarlarını ve
// Windows sertifika deposunu kullanır. Node'un fetch'i ikisini de görmez; şirket ağında ya da HTTPS tarayan
// virüs programlarıyla "self-signed certificate" / bağlantı hatası verirdi. Electron dışında (test) Node fetch.
const doFetch = (url, opts) => (net && typeof net.fetch === 'function' ? net.fetch(url, opts) : fetch(url, opts));

const WS = /^[\t\p{Zs}]+|[\t\p{Zs}]+$/gu;                                         // Swift .whitespaces
const WSNL = /^[\s\p{Zs}\u0085]+|[\s\p{Zs}\u0085]+$/gu;                           // Swift .whitespacesAndNewlines
const trimWS = s => s.replace(WS, '');
const trimWSNL = s => s.replace(WSNL, '');
const str = (v, d = '') => (typeof v === 'string' ? v : d);
const isDict = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const strMap = o => {   // Swift: compactMapValues { $0 as? String }
  const m = {};
  if (isDict(o)) for (const [k, v] of Object.entries(o)) if (typeof v === 'string') m[k] = v;
  return m;
};

module.exports = (reg, ctx) => {
  const { supportDir, booksDir, isValidId } = ctx;

  // ---------- anahtarlar ----------
  const plainURL = path.join(supportDir, 'ai-keys.json');
  const encURL = path.join(supportDir, 'ai-keys.enc');

  /** Linux'ta safeStorage'ın seçtiği anahtar deposu ('gnome_libsecret', 'kwallet5', 'basic_text'…) ya da ''. */
  function backend() {
    try { return typeof safeStorage.getSelectedStorageBackend === 'function' ? String(safeStorage.getSelectedStorageBackend()) : ''; } catch { return ''; }
  }

  /** Şifreleme kullanılabilir mi (Windows: DPAPI; Linux'ta yalnızca gerçek bir anahtar deposu varsa). */
  function canEncrypt() {
    if (!safeStorage || process.platform === 'darwin') return false;
    try {
      if (!safeStorage.isEncryptionAvailable()) return false;
      // 'basic_text': sabit anahtarla karıştırma, gerçek şifreleme değil; 'unknown': depo henüz seçilmedi.
      if (process.platform === 'linux' && ['basic_text', 'unknown'].includes(backend())) return false;
      return true;
    } catch { return false; }
  }

  // Düz dosyada '' değeri "silindi" işaretidir: şifreleme kullanılamazken silinen anahtar, şifreli dosya
  // (o an okunamıyor) geri gelince birleştirmede dirilmesin. Dışarıya hiç verilmez (loadKeys süzer).
  function readPlain() {
    try { return strMap(JSON.parse(fs.readFileSync(plainURL, 'utf8'))); } catch { return null; }
  }
  /** Şifreli anahtarlar; dosya yoksa / şifreleme yoksa null. Dosya var ama çözülemiyorsa (anahtar deposu değişti:
   *  KWallet ↔ GNOME Anahtarlık, başka bilgisayara taşınan profil) 'bad'. */
  function readEnc() {
    if (!canEncrypt()) return null;
    let raw;
    try { raw = fs.readFileSync(encURL); } catch { return null; }
    try { return strMap(JSON.parse(safeStorage.decryptString(raw))); } catch { return 'bad'; }
  }
  function writeFileAtomic(file, data, mode) {
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    try {
      fs.writeFileSync(tmp, data, { mode });
      try { fs.chmodSync(tmp, mode); } catch {}
      fs.renameSync(tmp, file);
    } catch (e) {
      try { fs.unlinkSync(tmp); } catch {}
      throw e;
    }
  }

  function saveKeys(k) {
    const json = JSON.stringify(k);
    try {
      if (canEncrypt()) {
        // Çözülemeyen eski şifreli dosyanın üstüne yazma: eski anahtar deposu geri gelirse (ör. KDE oturumu) elle
        // kurtarılabilsin diye kenara al.
        if (readEnc() === 'bad') { try { fs.renameSync(encURL, `${encURL}.bad-${Math.floor(Date.now() / 1000)}`); } catch {} }
        const clean = {};
        for (const [p, v] of Object.entries(k)) if (v !== '') clean[p] = v;
        writeFileAtomic(encURL, safeStorage.encryptString(JSON.stringify(clean)), 0o600);
        try { fs.unlinkSync(plainURL); } catch {}
      } else {
        writeFileAtomic(plainURL, json, 0o600);
        try { fs.chmodSync(plainURL, 0o600); } catch {}
        // Şifreli dosya silinmez: şifreleme yalnızca bu oturumda kullanılamıyor olabilir (Linux anahtar deposu açılmadı vb.);
        // geri gelince loadKeys ikisini birleştirir, düz dosyadaki (daha yeni) değerler kazanır.
      }
    } catch (e) {
      console.error('aitr: anahtar dosyası yazılamadı:', e.message);   // Swift: try? (sessiz)
    }
  }

  /** Silinme işaretleri ('') dahil. */
  function loadKeysRaw() {
    let enc = readEnc();
    if (enc === 'bad') enc = null;
    const plain = readPlain();
    if (plain && canEncrypt()) {
      // Mac'ten taşınmış ya da şifrelemesiz yazılmış düz dosya: şifreli dosyaya aktar. Düz dosya ancak şifreleme
      // kullanılamazken yazılır (yazılınca şifreli olan zaten siler), yani daha yenidir: o kazanır.
      const merged = { ...(enc || {}), ...plain };
      saveKeys(merged);
      return merged;
    }
    return { ...(enc || {}), ...(plain || {}) };
  }
  function loadKeys() {
    const k = loadKeysRaw();
    for (const p of Object.keys(k)) if (k[p] === '') delete k[p];
    return k;
  }

  // ---------- yardımcılar ----------
  /** OpenAI uyumlu servis adresi: https zorunlu; yalnızca yerel sunucu (localhost/127.0.0.1) için http. */
  function openAIURL(provider, base, p) {
    const root = provider === 'openai' || base === '' ? 'https://api.openai.com/v1' : base;
    let u;
    try { u = new URL(root.endsWith('/') ? root + p : root + '/' + p); } catch { return null; }
    const scheme = u.protocol.replace(/:$/, '').toLowerCase();
    const local = u.hostname === 'localhost' || u.hostname === '127.0.0.1';
    return scheme === 'https' || (scheme === 'http' && local) ? u.href : null;
  }

  /** Swift addingPercentEncoding(withAllowedCharacters: .urlPathAllowed). */
  const pathEncode = s => Array.from(s).map(ch =>
    /^[A-Za-z0-9\-._~!$&'()*+,;=:@/]$/.test(ch) ? ch
      : Array.from(Buffer.from(ch, 'utf8')).map(b => '%' + b.toString(16).toUpperCase().padStart(2, '0')).join('')).join('');

  /** HTTP hata yanıtından Türkçe ipuçlu kısa ileti. */
  function httpError(status, obj, data) {
    const e = obj.error;
    let msg = (isDict(e) && typeof e.message === 'string' ? e.message : null) ?? (typeof e === 'string' ? e : null) ?? '';
    if (msg === '' && data && data.length) {
      try { msg = new TextDecoder('utf-8', { fatal: true }).decode(data.subarray(0, 300)); } catch {}
    }
    const hint = status === 401 || status === 403 || (status === 400 && msg.toLowerCase().includes('api key')) ? 'API anahtarı kabul edilmedi. '
      : status === 429 ? 'İstek sınırı ya da bakiye doldu. '
      : status === 404 ? 'Model ya da adres bulunamadı. ' : '';
    return `${hint}(HTTP ${status}) ${Array.from(msg).slice(0, 260).join('')}`;
  }

  /** fetch + gövde; {status, data(Buffer), obj(sözlük ya da {})} ya da {err: 'Bağlantı hatası: …'} */
  async function request(url, { method = 'GET', headers = {}, body, timeout }) {
    let res, data;
    try {
      res = await doFetch(url, { method, headers, body, redirect: 'follow', cache: 'no-store', credentials: 'omit', signal: AbortSignal.timeout(timeout) });
      data = Buffer.from(await res.arrayBuffer());
    } catch (e) {
      const timedOut = e && (e.name === 'TimeoutError' || e.name === 'AbortError');
      const raw = (e && e.cause && e.cause.message) || (e && e.message) || String(e);
      const why = timedOut ? 'İstek zaman aşımına uğradı.'
        : /ERR_INTERNET_DISCONNECTED|ERR_NETWORK_CHANGED|ENOTFOUND|ERR_NAME_NOT_RESOLVED/.test(raw) ? `İnternet bağlantısı yok ya da sunucu bulunamadı (${raw}).`
        : /ERR_CONNECTION_REFUSED|ECONNREFUSED/.test(raw) ? `Sunucu bağlantıyı reddetti (${raw}).`
        : /CERT|certificate/i.test(raw) ? `Güvenli bağlantı kurulamadı; sertifika doğrulanamadı (${raw}).`
        : raw;
      return { err: `Bağlantı hatası: ${why}` };
    }
    let obj = {};
    try { const o = JSON.parse(data.toString('utf8')); if (isDict(o)) obj = o; } catch {}
    return { status: res.status, data, obj };
  }

  // ---------- çeviri belleği: translations/<id>.json (seri kuyruk) ----------
  const cacheDir = path.join(supportDir, 'translations');
  const cacheURL = id => path.join(cacheDir, `${id}.json`);
  const legacyCacheURL = id => path.join(booksDir, id, 'translations.json');
  let queue = Promise.resolve();
  const enqueue = fn => { const p = queue.then(fn); queue = p.catch(() => {}); return p; };

  async function readMap(file) {
    try { return strMap(JSON.parse(await fs.promises.readFile(file, 'utf8'))); } catch { return {}; }
  }
  async function writeCache(id, m) {
    await fs.promises.mkdir(cacheDir, { recursive: true });
    const file = cacheURL(id);
    const tmp = `${file}.tmp-${process.pid}-${Date.now()}`;
    try {
      await fs.promises.writeFile(tmp, JSON.stringify(m));
      await fs.promises.rename(tmp, file);
    } catch (e) {
      await fs.promises.unlink(tmp).catch(() => {});
      throw e;
    }
  }
  /** Yeni yerdeki bellek; eski yerde (books/<id>/translations.json) dosya varsa birleştirip taşır. */
  async function readCache(id) {
    const m = await readMap(cacheURL(id));
    const old = legacyCacheURL(id);
    if (fs.existsSync(old)) {
      const merged = { ...(await readMap(old)), ...m };   // çakışmada yeni yerdeki kazanır
      try { await writeCache(id, merged); await fs.promises.rm(old, { force: true, recursive: true }); } catch {}
      return merged;
    }
    return m;
  }

  reg('aiCacheGet', async body => {
    const id = body.id;
    if (typeof id !== 'string' || !isValidId(id)) return { map: {} };
    return enqueue(async () => ({ map: await readCache(id) }));
  });

  reg('aiCachePut', async body => {
    const id = body.id;
    if (typeof id !== 'string' || !isValidId(id)) return { ok: false, error: 'Geçersiz kitap.' };
    const entries = strMap(body.entries);
    const clear = body.clear === true;
    return enqueue(async () => {
      if (!fs.existsSync(path.join(booksDir, id))) return { ok: false, error: 'Kitap bulunamadı.' };
      let m = clear ? {} : await readCache(id);
      m = { ...m, ...entries };
      for (const k of Object.keys(m)) if (m[k] === '') delete m[k];   // boş değer = silinmiş kayıt
      try {
        await writeCache(id, m);
        return { ok: true, count: Object.keys(m).length };
      } catch (e) {
        return { ok: false, error: `Çeviri belleği yazılamadı: ${e.message}` };
      }
    });
  });

  // ---------- model listesi ----------
  reg('aiModels', async body => {
    const provider = str(body.provider, 'anthropic');
    const base = trimWS(str(body.baseURL));
    const key = loadKeys()[provider];
    if (!key) return { error: 'nokey' };
    let url; const headers = {};
    switch (provider) {
      case 'anthropic':
        url = 'https://api.anthropic.com/v1/models?limit=100';
        headers['x-api-key'] = key;
        headers['anthropic-version'] = '2026-10-21';
        break;
      case 'gemini':
        url = 'https://generativelanguage.googleapis.com/v1beta/models?pageSize=200';
        headers['x-goog-api-key'] = key;
        break;
      default:
        url = openAIURL(provider, base, 'models');
        if (!url) return { error: 'Servis adresi geçersiz (https olmalı).' };
        headers.Authorization = `Bearer ${key}`;
    }
    const r = await request(url, { headers, timeout: 30000 });
    if (r.err) return { error: r.err };
    const { status, obj, data } = r;
    if (status < 200 || status >= 300) return { error: httpError(status, obj, data) };
    const models = [];
    const arr = v => (Array.isArray(v) ? v.filter(isDict) : []);
    switch (provider) {
      case 'anthropic':
        for (const m of arr(obj.data)) {
          if (typeof m.id !== 'string') continue;
          models.push({ id: m.id, name: str(m.display_name, m.id) });
        }
        break;
      case 'gemini':
        for (const m of arr(obj.models)) {
          const n = m.name;
          const methods = Array.isArray(m.supportedGenerationMethods) ? m.supportedGenerationMethods : [];
          if (typeof n !== 'string' || !methods.includes('generateContent')) continue;
          const id = n.startsWith('models/') ? n.slice(7) : n;
          models.push({ id, name: str(m.displayName, id) });
        }
        break;
      default:
        for (const m of arr(obj.data)) if (typeof m.id === 'string') models.push({ id: m.id, name: m.id });
    }
    return models.length ? { models } : { error: 'Servis model listesi döndürmedi.' };
  });

  // ---------- anahtarlar ----------
  reg('aiSetKey', async body => {
    const p = body.provider;
    if (typeof p !== 'string' || p === '') return false;
    const k = loadKeysRaw();
    const key = trimWSNL(str(body.key));
    // Şifreleme şu an yokken şifreli dosya duruyorsa silmeyi işaretle (yukarıda readPlain notu).
    if (key === '') { if (process.platform === 'linux' && !canEncrypt() && fs.existsSync(encURL)) k[p] = ''; else delete k[p]; } else k[p] = key;
    saveKeys(k);
    return true;
  });

  // Anahtar nasıl saklanıyor? Ayar panelindeki not için. Mac (Swift) bu komutu tanımaz; arayüz o zaman bir şey göstermez.
  // {encrypted, backend, note}: note yalnızca Linux'ta dolu (Windows/Mac'te arayüz metni değişmesin).
  reg('aiKeyStorage', async () => {
    const enc = canEncrypt();
    let note = '';
    if (ctx.platform === 'linux') {
      note = enc
        ? 'Anahtar, sistemin anahtar deposuyla (GNOME Anahtarlık / KWallet) şifrelenerek saklanır.'
        : 'Bu oturumda kullanılabilir bir anahtar deposu (GNOME Anahtarlık / KWallet) bulunamadı: anahtar şifrelenmeden, yalnızca senin kullanıcının okuyabildiği bir dosyada (ai-keys.json) saklanır.';
      if (!enc && fs.existsSync(encURL)) note += ' Daha önce şifrelenerek kaydedilmiş anahtarlar, anahtar deposu açılınca yeniden görünür.';
    }
    return { encrypted: enc, backend: process.platform === 'linux' ? backend() : '', note };
  });

  reg('aiKeys', async () => {
    const out = {};
    for (const p of Object.keys(loadKeys())) out[p] = true;   // yalnızca hangi sağlayıcıda anahtar olduğu
    return out;
  });

  // ---------- çeviri ----------
  reg('aiTranslate', async body => {
    const provider = str(body.provider, 'anthropic');
    const model = trimWS(str(body.model));
    const text = str(body.text);
    const target = str(body.target, 'Türkçe');
    const base = trimWS(str(body.baseURL));
    const key = loadKeys()[provider];
    if (!key) return { error: 'nokey' };
    if (text === '' || model === '') return { error: 'Metin ya da model boş.' };
    const customSystem = trimWSNL(str(body.system));
    // İsteğe bağlı çıktı sınırı: varsayılan 16000, 64...16000 arasına sıkıştırılır.
    let maxTokens = 16000;
    const mt = body.maxTokens;
    if (typeof mt === 'number' || typeof mt === 'boolean') {
      const d = Number(mt);
      maxTokens = Number.isFinite(d) ? Math.max(64, Math.min(16000, Math.trunc(d))) : 16000;
    }
    const source = trimWSNL(str(body.source));
    const from = source === '' || source.toLowerCase() === 'auto' ? '' : ` from ${source}`;
    const system = customSystem !== '' ? customSystem
      : `You are a literary translator. Translate the user's text${from} into ${target}. The text is one page of a book and may begin or end mid-sentence; translate it as it is. Keep the paragraph breaks. Output only the translation, with no preface, notes or quotation marks around it.`;

    let url, payload;
    const headers = {};
    switch (provider) {
      case 'anthropic':
        url = 'https://api.anthropic.com/v1/messages';
        headers['x-api-key'] = key;
        headers['anthropic-version'] = '2026-10-21';
        payload = { model, max_tokens: maxTokens, system, messages: [{ role: 'user', content: text }] };
        // Çeviri için derin düşünmeye gerek yok; düşük çaba maliyeti ve süreyi azaltır.
        payload.output_config = { effort: 'low' };
        if (model.startsWith('claude-opus-5') || model.startsWith('claude-sonnet-5-5') || model.startsWith('claude-fable-5')) {
          // Güvenlik sınıflandırıcısı reddederse istek aynı çağrıda yedek modelde yeniden çalışır.
          headers['anthropic-beta'] = 'server-side-fallback-2026-07-01';
          payload.fallbacks = 'default';
        }
        break;
      case 'gemini': {
        try { url = new URL(`https://generativelanguage.googleapis.com/v1beta/models/${pathEncode(model)}:generateContent`).href; }
        catch { return { error: 'Model adı geçersiz.' }; }
        headers['x-goog-api-key'] = key;
        payload = { systemInstruction: { parts: [{ text: system }] }, contents: [{ role: 'user', parts: [{ text }] }] };
        payload.generationConfig = { maxOutputTokens: maxTokens };
        break;
      }
      default:   // openai ve OpenAI uyumlu servisler
        url = openAIURL(provider, base, 'chat/completions');
        if (!url) return { error: 'Servis adresi geçersiz (https olmalı).' };
        headers.Authorization = `Bearer ${key}`;
        payload = { model, messages: [{ role: 'system', content: system }, { role: 'user', content: text }] };
        payload.max_completion_tokens = maxTokens;
    }
    headers['Content-Type'] = 'application/json';

    const send = async (p, retried) => {
      const r = await request(url, { method: 'POST', headers, body: JSON.stringify(p), timeout: 120000 });
      if (r.err) return { error: r.err };
      const { status, obj, data } = r;
      // Bazı OpenAI uyumlu servisler max_completion_tokens'ı tanımıyor: bir kez max_tokens ile yeniden dene.
      if (status === 400 && !retried && 'max_completion_tokens' in payload) {
        const p2 = { ...payload };
        p2.max_tokens = p2.max_completion_tokens;
        delete p2.max_completion_tokens;
        return send(p2, true);
      }
      if (status < 200 || status >= 300) return { error: httpError(status, obj, data) };
      let out = '';
      switch (provider) {
        case 'anthropic':
          if (obj.stop_reason === 'refusal') return { error: 'Model bu sayfayı çevirmeyi reddetti.' };
          for (const b of Array.isArray(obj.content) ? obj.content : []) {
            if (isDict(b) && b.type === 'text') out += str(b.text);
          }
          break;
        case 'gemini': {
          const c = Array.isArray(obj.candidates) && isDict(obj.candidates[0]) ? obj.candidates[0] : null;
          const parts = c && isDict(c.content) && Array.isArray(c.content.parts) ? c.content.parts : [];
          for (const pt of parts) if (isDict(pt)) out += str(pt.text);
          break;
        }
        default: {
          const ch = Array.isArray(obj.choices) && isDict(obj.choices[0]) ? obj.choices[0] : null;
          out = ch && isDict(ch.message) ? str(ch.message.content) : '';
        }
      }
      out = trimWSNL(out);
      return out === '' ? { error: 'Servis boş yanıt döndürdü.' } : { text: out, model: str(obj.model, model) };
    };
    return send(payload, false);
  });
};
