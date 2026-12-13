import Cocoa

/// Yapay zekâ ile sayfa çevirisi: kullanıcının kendi API anahtarıyla Anthropic, Gemini, OpenAI
/// ya da OpenAI uyumlu başka bir servise istek atar. Anahtar yalnızca bu Mac'te, 0600 izinli bir dosyada durur
/// ve JS tarafına hiç verilmez.
enum AitrExt {
    static var keysURL: URL { supportDir.appendingPathComponent("ai-keys.json") }

    static func loadKeys() -> [String: String] {
        guard let d = try? Data(contentsOf: keysURL), let o = try? JSONSerialization.jsonObject(with: d) as? [String: String] else { return [:] }
        return o
    }
    /// OpenAI uyumlu servis adresi: https zorunlu; yalnızca yerel sunucu (localhost/127.0.0.1) için http.
    static func openAIURL(_ provider: String, _ base: String, _ path: String) -> URL? {
        let root = provider == "openai" || base.isEmpty ? "https://api.openai.com/v1" : base
        guard let u = URL(string: root.hasSuffix("/") ? root + path : root + "/" + path) else { return nil }
        let scheme = u.scheme?.lowercased() ?? ""
        let local = u.host == "localhost" || u.host == "127.0.0.1"
        return scheme == "https" || (scheme == "http" && local) ? u : nil
    }

    /// HTTP hata yanıtından Türkçe ipuçlu kısa ileti.
    /// Sunucu iletisi arayüze gider: anahtarı yankılayan servislerde (ör. "Incorrect API key: sk-…") anahtarı gizle.
    static func httpError(_ status: Int, _ obj: [String: Any], _ data: Data?, key: String) -> String {
        var msg = ((obj["error"] as? [String: Any])?["message"] as? String) ?? (obj["error"] as? String) ?? ""
        if msg.isEmpty, let d = data { msg = String(decoding: d.prefix(300), as: UTF8.self) }
        if key.count >= 4 { msg = msg.replacingOccurrences(of: key, with: "•••") }
        let hint = status == 401 || status == 403 || (status == 400 && msg.lowercased().contains("api key")) ? "API anahtarı kabul edilmedi. " : status == 429 ? "İstek sınırı ya da bakiye doldu. " : status == 404 ? "Model ya da adres bulunamadı. " : ""
        return "\(hint)(HTTP \(status)) \(msg.prefix(260))"
    }

    // Çeviri belleği: translations/<id>.json. Kitap raftan kaldırılsa da kalır; kimlik içerikten (SHA256)
    // türediği için aynı kitap yeniden eklenince çevirileri geri gelir. Okuma/yazma bu sıralı kuyrukta.
    static let cacheQueue = DispatchQueue(label: "murekkep.aitr.cache", qos: .utility)
    static var cacheDir: URL { supportDir.appendingPathComponent("translations") }
    static func cacheURL(_ id: String) -> URL { cacheDir.appendingPathComponent("\(id).json") }
    static func legacyCacheURL(_ id: String) -> URL { booksDir.appendingPathComponent(id).appendingPathComponent("translations.json") }
    static func readMap(_ url: URL) -> [String: String] {
        guard let d = try? Data(contentsOf: url), let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else { return [:] }
        return o.compactMapValues { $0 as? String }
    }
    static func writeCache(_ id: String, _ m: [String: String]) throws {
        try fm.createDirectory(at: cacheDir, withIntermediateDirectories: true)
        try JSONSerialization.data(withJSONObject: m).write(to: cacheURL(id), options: .atomic)
    }
    /// Yeni yerdeki bellek; eski yerde (books/<id>/translations.json) dosya varsa birleştirip taşır.
    static func readCache(_ id: String) -> [String: String] {
        var m = readMap(cacheURL(id))
        let old = legacyCacheURL(id)
        if fm.fileExists(atPath: old.path) {
            m.merge(readMap(old)) { new, _ in new }   // çakışmada yeni yerdeki kazanır
            if (try? writeCache(id, m)) != nil { try? fm.removeItem(at: old) }
        }
        return m
    }

    /// Geçici dosya baştan 0600 açılır, sonra yerine taşınır: anahtar hiçbir an başkalarınca okunabilir durmaz.
    @discardableResult
    static func saveKeys(_ k: [String: String]) -> Bool {
        guard let d = try? JSONSerialization.data(withJSONObject: k) else { return false }
        let tmp = supportDir.appendingPathComponent(".ai-keys.\(UUID().uuidString).tmp")
        let fd = open(tmp.path, O_WRONLY | O_CREAT | O_EXCL, 0o600)
        guard fd >= 0 else { return false }
        let n = d.withUnsafeBytes { write(fd, $0.baseAddress, $0.count) }
        let ok = n == d.count && fsync(fd) == 0
        close(fd)
        guard ok, rename(tmp.path, keysURL.path) == 0 else { unlink(tmp.path); return false }
        return true
    }

    static func register() {
        Ext.handlers["aiCacheGet"] = { _, body, reply in
            guard let id = body["id"] as? String, isValidId(id) else { reply(["map": [String: String]()], nil); return }
            cacheQueue.async {
                let m = readCache(id)
                DispatchQueue.main.async { reply(["map": m], nil) }
            }
        }
        Ext.handlers["aiCachePut"] = { _, body, reply in
            guard let id = body["id"] as? String, isValidId(id) else { reply(["ok": false, "error": "Geçersiz kitap."], nil); return }
            let entries = (body["entries"] as? [String: Any] ?? [:]).compactMapValues { $0 as? String }
            cacheQueue.async {
                var r: [String: Any]
                if !fm.fileExists(atPath: booksDir.appendingPathComponent(id).path) {
                    r = ["ok": false, "error": "Kitap bulunamadı."]
                } else {
                    var m = (body["clear"] as? Bool ?? false) ? [:] : readCache(id)
                    m.merge(entries) { _, new in new }
                    m = m.filter { !$0.value.isEmpty }   // boş değer = silinmiş kayıt
                    do {
                        try writeCache(id, m)
                        r = ["ok": true, "count": m.count]
                    } catch {
                        r = ["ok": false, "error": "Çeviri belleği yazılamadı: \(error.localizedDescription)"]
                    }
                }
                DispatchQueue.main.async { reply(r, nil) }
            }
        }
        Ext.handlers["aiModels"] = { _, body, reply in
            let provider = body["provider"] as? String ?? "anthropic"
            let base = (body["baseURL"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            guard let key = loadKeys()[provider], !key.isEmpty else { reply(["error": "nokey"], nil); return }
            var req: URLRequest
            switch provider {
            case "anthropic":
                req = URLRequest(url: URL(string: "https://api.anthropic.com/v1/models?limit=100")!)
                req.setValue(key, forHTTPHeaderField: "x-api-key")
                req.setValue("2026-10-21", forHTTPHeaderField: "anthropic-version")
            case "gemini":
                req = URLRequest(url: URL(string: "https://generativelanguage.googleapis.com/v1beta/models?pageSize=200")!)
                req.setValue(key, forHTTPHeaderField: "x-goog-api-key")
            default:
                guard let u = openAIURL(provider, base, "models") else { reply(["error": "Servis adresi geçersiz (https olmalı)."], nil); return }
                req = URLRequest(url: u)
                req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
            }
            req.timeoutInterval = 30
            URLSession.shared.dataTask(with: req) { data, resp, err in
                func done(_ r: [String: Any]) { DispatchQueue.main.async { reply(r, nil) } }
                if let err = err { done(["error": "Bağlantı hatası: \(err.localizedDescription)"]); return }
                let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let obj = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any] ?? [:]
                if status < 200 || status >= 300 { done(["error": httpError(status, obj, data, key: key)]); return }
                var models: [[String: String]] = []
                switch provider {
                case "anthropic":
                    for m in obj["data"] as? [[String: Any]] ?? [] {
                        guard let id = m["id"] as? String else { continue }
                        models.append(["id": id, "name": m["display_name"] as? String ?? id])
                    }
                case "gemini":
                    for m in obj["models"] as? [[String: Any]] ?? [] {
                        guard let n = m["name"] as? String,
                              (m["supportedGenerationMethods"] as? [String] ?? []).contains("generateContent") else { continue }
                        let id = n.hasPrefix("models/") ? String(n.dropFirst(7)) : n
                        models.append(["id": id, "name": m["displayName"] as? String ?? id])
                    }
                default:
                    for m in obj["data"] as? [[String: Any]] ?? [] {
                        if let id = m["id"] as? String { models.append(["id": id, "name": id]) }
                    }
                }
                done(models.isEmpty ? ["error": "Servis model listesi döndürmedi."] : ["models": models])
            }.resume()
        }
        Ext.handlers["aiSetKey"] = { _, body, reply in
            guard let p = body["provider"] as? String, !p.isEmpty else { reply(false, nil); return }
            var k = loadKeys()
            let key = (body["key"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if key.isEmpty { k.removeValue(forKey: p) } else { k[p] = key }
            reply(saveKeys(k), nil)
        }
        Ext.handlers["aiKeys"] = { _, _, reply in
            reply(loadKeys().mapValues { _ in true }, nil)   // yalnızca hangi sağlayıcıda anahtar olduğu
        }
        Ext.handlers["aiTranslate"] = { _, body, reply in
            let provider = body["provider"] as? String ?? "anthropic"
            let model = (body["model"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            let text = body["text"] as? String ?? ""
            let target = body["target"] as? String ?? "Türkçe"
            let base = (body["baseURL"] as? String ?? "").trimmingCharacters(in: .whitespaces)
            guard let key = loadKeys()[provider], !key.isEmpty else { reply(["error": "nokey"], nil); return }
            guard !text.isEmpty, !model.isEmpty else { reply(["error": "Metin ya da model boş."], nil); return }
            let customSystem = (body["system"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            // İsteğe bağlı çıktı sınırı: varsayılan 16000, 64...16000 arasına sıkıştırılır.
            // (Önce Double'da sıkıştır: Int(1e300) Swift'te çalışma anında çöker.)
            let maxTokens = (body["maxTokens"] as? NSNumber).map { $0.doubleValue.isFinite ? Int(max(64, min(16000, $0.doubleValue))) : 16000 } ?? 16000
            let source = (body["source"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let from = source.isEmpty || source.lowercased() == "auto" ? "" : " from \(source)"
            let system = !customSystem.isEmpty ? customSystem : "You are a literary translator. Translate the user's text\(from) into \(target). The text is one page of a book and may begin or end mid-sentence; translate it as it is. Keep the paragraph breaks. Output only the translation, with no preface, notes or quotation marks around it."

            var req: URLRequest
            var payload: [String: Any]
            switch provider {
            case "anthropic":
                req = URLRequest(url: URL(string: "https://api.anthropic.com/v1/messages")!)
                req.setValue(key, forHTTPHeaderField: "x-api-key")
                req.setValue("2026-10-21", forHTTPHeaderField: "anthropic-version")
                payload = ["model": model, "max_tokens": maxTokens, "system": system,
                           "messages": [["role": "user", "content": text]]]
                // Çeviri için derin düşünmeye gerek yok; düşük çaba maliyeti ve süreyi azaltır.
                payload["output_config"] = ["effort": "low"]
                if model.hasPrefix("claude-opus-5") || model.hasPrefix("claude-sonnet-5-5") || model.hasPrefix("claude-fable-5") {
                    // Güvenlik sınıflandırıcısı reddederse istek aynı çağrıda yedek modelde yeniden çalışır.
                    req.setValue("server-side-fallback-2026-07-01", forHTTPHeaderField: "anthropic-beta")
                    payload["fallbacks"] = "default"
                }
            case "gemini":
                guard let m = model.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed),
                      let u = URL(string: "https://generativelanguage.googleapis.com/v1beta/models/\(m):generateContent") else { reply(["error": "Model adı geçersiz."], nil); return }
                req = URLRequest(url: u)
                req.setValue(key, forHTTPHeaderField: "x-goog-api-key")
                payload = ["systemInstruction": ["parts": [["text": system]]],
                           "contents": [["role": "user", "parts": [["text": text]]]]]
                payload["generationConfig"] = ["maxOutputTokens": maxTokens]
            default:   // openai ve OpenAI uyumlu servisler
                guard let u = openAIURL(provider, base, "chat/completions") else { reply(["error": "Servis adresi geçersiz (https olmalı)."], nil); return }
                req = URLRequest(url: u)
                req.setValue("Bearer \(key)", forHTTPHeaderField: "Authorization")
                payload = ["model": model, "messages": [["role": "system", "content": system], ["role": "user", "content": text]]]
                payload["max_completion_tokens"] = maxTokens
            }
            req.httpMethod = "POST"
            req.timeoutInterval = 120
            req.setValue("application/json", forHTTPHeaderField: "Content-Type")
            req.httpBody = try? JSONSerialization.data(withJSONObject: payload)

            func send(_ req: URLRequest, retried: Bool) {
              URLSession.shared.dataTask(with: req) { data, resp, err in
                func done(_ r: [String: Any]) { DispatchQueue.main.async { reply(r, nil) } }
                if let err = err { done(["error": "Bağlantı hatası: \(err.localizedDescription)"]); return }
                let status = (resp as? HTTPURLResponse)?.statusCode ?? 0
                let obj = (data.flatMap { try? JSONSerialization.jsonObject(with: $0) }) as? [String: Any] ?? [:]
                // Bazı OpenAI uyumlu servisler max_completion_tokens'ı tanımıyor: bir kez max_tokens ile yeniden dene.
                if status == 400, !retried, payload["max_completion_tokens"] != nil {
                    var p2 = payload
                    p2["max_tokens"] = p2.removeValue(forKey: "max_completion_tokens")
                    var r2 = req
                    r2.httpBody = try? JSONSerialization.data(withJSONObject: p2)
                    send(r2, retried: true); return
                }
                if status < 200 || status >= 300 { done(["error": httpError(status, obj, data, key: key)]); return }
                var out = ""
                switch provider {
                case "anthropic":
                    if obj["stop_reason"] as? String == "refusal" { done(["error": "Model bu sayfayı çevirmeyi reddetti."]); return }
                    for b in obj["content"] as? [[String: Any]] ?? [] where b["type"] as? String == "text" { out += b["text"] as? String ?? "" }
                case "gemini":
                    let c = (obj["candidates"] as? [[String: Any]])?.first
                    for p in (c?["content"] as? [String: Any])?["parts"] as? [[String: Any]] ?? [] { out += p["text"] as? String ?? "" }
                default:
                    out = (((obj["choices"] as? [[String: Any]])?.first?["message"] as? [String: Any])?["content"] as? String) ?? ""
                }
                out = out.trimmingCharacters(in: .whitespacesAndNewlines)
                done(out.isEmpty ? ["error": "Servis boş yanıt döndürdü."] : ["text": out, "model": obj["model"] as? String ?? model])
              }.resume()
            }
            send(req, retried: false)
        }
    }
}
