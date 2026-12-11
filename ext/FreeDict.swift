// Ücretsiz, anahtarsız sözlük/çeviri: Vikisözlük (en.wiktionary REST) + MyMemory.
// Ayrıca Mac'te etkin sözlüklerin ve Apple çeviri dil paketlerinin durumu. JS tarafı: web/features/freedict.js
import Cocoa
import CoreServices
import Translation

enum FreeDictExt {
    private static let ua = "Murekkep/1.0 (ebook reader)"
    private static var cache: [String: [String: Any]] = [:]   // yalnızca ana iş parçacığında
    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.timeoutIntervalForRequest = 8
        c.timeoutIntervalForResource = 8
        c.httpAdditionalHeaders = ["User-Agent": ua]
        return URLSession(configuration: c)
    }()

    static func register() {
        // {word, lang} → {source:'Vikisözlük', word, lang, defs:[{pos, text}]} | {error}
        Ext.handlers["freeLookup"] = { _, body, reply in
            let word = (body["word"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let lang = baseLang(body["lang"] as? String ?? "en")
            guard !word.isEmpty, word.count <= 80 else { reply(["error": "Kelime boş ya da çok uzun."], nil); return }
            let key = "L|\(lang)|\(word)"
            if let c = cache[key] { reply(c, nil); return }
            lookup(word, lang: lang) { r in
                DispatchQueue.main.async {
                    if r["error"] == nil || r["notFound"] as? Bool == true { cache[key] = r }
                    reply(r, nil)
                }
            }
        }
        // {text, from, to} → {text, source:'MyMemory'} | {error}
        Ext.handlers["freeTranslate"] = { _, body, reply in
            let text = (body["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let from = baseLang(body["from"] as? String ?? "en"), to = baseLang(body["to"] as? String ?? "tr")
            guard !text.isEmpty else { reply(["error": "Metin boş."], nil); return }
            guard text.count <= 500 else { reply(["error": "Ücretsiz çeviri en fazla 500 karakter alır."], nil); return }
            if from == to { reply(["text": text, "source": "MyMemory", "same": true], nil); return }
            let key = "T|\(from)|\(to)|\(text)"
            if let c = cache[key] { reply(c, nil); return }
            translate(text, from: from, to: to) { r in
                DispatchQueue.main.async {
                    if r["error"] == nil { cache[key] = r }
                    reply(r, nil)
                }
            }
        }
        // {} → {dicts:[{name, langs:[{index, desc}], pairs:[String]}], apple:{available, target, langs:[{lang, name, state}]}}
        Ext.handlers["dictSources"] = { _, _, reply in
            let dicts = macDictionaries()
            appleStatus { apple in
                DispatchQueue.main.async { reply(["dicts": dicts, "apple": apple], nil) }
            }
        }
        Ext.handlers["openDictSettings"] = { _, _, reply in
            let ok = NSWorkspace.shared.open(URL(fileURLWithPath: "/System/Applications/Dictionary.app"))
            reply(["ok": ok], nil)
        }
        Ext.handlers["openTranslateSettings"] = { _, _, reply in
            var ok = false
            if let u = URL(string: "x-apple.systempreferences:com.apple.Localization-Settings.extension") { ok = NSWorkspace.shared.open(u) }
            reply(["ok": ok], nil)
        }
    }

    private static func baseLang(_ lang: String) -> String {
        let b = lang.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? ""
        return b.isEmpty ? "en" : b
    }

    private static func get(_ url: URL, done: @escaping (Data?, Int, Error?) -> Void) {
        var req = URLRequest(url: url, timeoutInterval: 8)
        req.setValue(ua, forHTTPHeaderField: "User-Agent")
        req.setValue("application/json", forHTTPHeaderField: "Accept")
        session.dataTask(with: req) { data, resp, err in
            done(data, (resp as? HTTPURLResponse)?.statusCode ?? 0, err)
        }.resume()
    }

    private static func netError(_ err: Error?) -> String {
        if let e = err as? URLError {
            switch e.code {
            case .timedOut: return "Sözlük servisi 8 saniyede yanıt vermedi."
            case .notConnectedToInternet, .networkConnectionLost: return "İnternet bağlantısı yok."
            default: break
            }
        }
        return "Bağlantı kurulamadı."
    }

    // MARK: Vikisözlük

    private static func lookup(_ word: String, lang: String, done: @escaping ([String: Any]) -> Void) {
        // Vikisözlük başlıkları büyük/küçük harfe duyarlı: olduğu gibi, küçük harfle, baş harfi büyük (Almanca adlar).
        let loc = Locale(identifier: lang)
        let lower = word.lowercased(with: loc)
        let cap = lower.prefix(1).uppercased(with: loc) + lower.dropFirst()
        var cands: [String] = []
        for c in [word, lower, cap] where !cands.contains(c) { cands.append(c) }
        var lastErr: String? = nil
        var fallback: [String: Any]? = nil   // yalnızca özel ad bulunduysa (cümle başındaki "Maison" gibi) diğer yazılışları da dene
        func next(_ i: Int) {
            guard i < cands.count else {
                done(fallback ?? lastErr.map { ["error": $0] } ?? ["error": "Vikisözlükte bulunamadı.", "notFound": true, "source": "Vikisözlük"])
                return
            }
            let term = cands[i]
            var allowed = CharacterSet.urlPathAllowed; allowed.remove("/"); allowed.remove("?"); allowed.remove("#")
            guard let enc = term.replacingOccurrences(of: " ", with: "_").addingPercentEncoding(withAllowedCharacters: allowed),
                  let url = URL(string: "https://en.wiktionary.org/api/rest_v1/page/definition/\(enc)") else { next(i + 1); return }
            get(url) { data, code, err in
                if err != nil || code == 0 { lastErr = netError(err); done(["error": lastErr!]); return }
                if code == 429 { done(["error": "Vikisözlük şu an çok fazla istek alıyor; biraz sonra yeniden dene."]); return }
                guard code == 200, let data = data,
                      let json = try? JSONSerialization.jsonObject(with: data) as? [String: Any] else { next(i + 1); return }
                let defs = pick(json, lang: lang)
                if defs.isEmpty { next(i + 1); return }
                let r: [String: Any] = ["source": "Vikisözlük", "word": term, "lang": lang, "defs": defs,
                                        "url": "https://en.wiktionary.org/wiki/\(enc)"]
                if defs.allSatisfy({ ($0["pos"] as? String) == "özel ad" }) && i + 1 < cands.count {
                    if fallback == nil { fallback = r }
                    next(i + 1); return
                }
                done(r)
            }
        }
        next(0)
    }

    /// İstenen dilin bölümü: kelime türü + en fazla 4 kısa tanım (toplamda).
    private static func pick(_ json: [String: Any], lang: String) -> [[String: Any]] {
        guard let sections = json[lang] as? [[String: Any]] else { return [] }
        var out: [[String: Any]] = []
        for s in sections {
            let pos = trPos(s["partOfSpeech"] as? String ?? "")
            for d in (s["definitions"] as? [[String: Any]]) ?? [] {
                var t = clean(d["definition"] as? String ?? "")
                if t.isEmpty { continue }
                if t.count > 220 { t = String(t.prefix(220)).replacingOccurrences(of: "\\s+\\S*$", with: "", options: .regularExpression) + "…" }
                out.append(["pos": pos, "text": t])
                if out.count == 4 { return out }
            }
        }
        return out
    }

    private static func clean(_ html: String) -> String {
        var s = html.replacingOccurrences(of: "(?is)<(style|script)\\b[^>]*>.*?</\\1>", with: "", options: .regularExpression)   // Vikisözlük tanımlarına karışan CSS
        s = s.replacingOccurrences(of: "<[^>]*>", with: "", options: .regularExpression)
        let ents = ["&amp;": "&", "&lt;": "<", "&gt;": ">", "&quot;": "\"", "&#39;": "'", "&#039;": "'", "&nbsp;": " ", "&#160;": " "]
        for (k, v) in ents { s = s.replacingOccurrences(of: k, with: v) }
        s = s.replacingOccurrences(of: "&#(\\d+);", with: "", options: .regularExpression)
        s = s.replacingOccurrences(of: "\\s+", with: " ", options: .regularExpression).trimmingCharacters(in: .whitespaces)
        return s
    }

    private static func trPos(_ p: String) -> String {
        let m = ["noun": "ad", "proper noun": "özel ad", "verb": "fiil", "adjective": "sıfat", "adverb": "zarf",
                 "pronoun": "zamir", "preposition": "edat", "postposition": "edat", "conjunction": "bağlaç",
                 "interjection": "ünlem", "article": "tanımlık", "determiner": "belirleyici", "numeral": "sayı",
                 "particle": "edat", "phrase": "deyim", "idiom": "deyim", "prefix": "önek", "suffix": "sonek",
                 "contraction": "kısaltma", "abbreviation": "kısaltma", "participle": "ortaç"]
        return m[p.lowercased()] ?? p.lowercased()
    }

    // MARK: MyMemory

    private static func translate(_ text: String, from: String, to: String, done: @escaping ([String: Any]) -> Void) {
        var c = URLComponents(string: "https://api.mymemory.translated.net/get")!
        c.queryItems = [URLQueryItem(name: "q", value: text), URLQueryItem(name: "langpair", value: "\(from)|\(to)")]
        // "+" sorgu dizgesinde boşluk sayılır; açıkça kodla
        c.percentEncodedQuery = c.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = c.url else { done(["error": "Geçersiz istek."]); return }
        get(url) { data, code, err in
            if err != nil || code == 0 { done(["error": netError(err)]); return }
            let json = data.flatMap { try? JSONSerialization.jsonObject(with: $0) as? [String: Any] } ?? [:]
            let rd = json["responseData"] as? [String: Any]
            let out = (rd?["translatedText"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let status = (json["responseStatus"] as? Int) ?? Int("\(json["responseStatus"] ?? "")") ?? code
            let details = json["responseDetails"] as? String ?? ""
            if code == 429 || status == 429 || json["quotaFinished"] as? Bool == true || out.uppercased().contains("MYMEMORY WARNING") {
                done(["error": "MyMemory'nin bugünkü ücretsiz çeviri sınırı doldu; yarın yeniden açılır. Bu arada Mac sözlüğü ve Vikisözlük çalışır."]); return
            }
            if status != 200 || out.isEmpty {
                let d = details.uppercased().contains("INVALID") ? "Bu dil çifti desteklenmiyor (\(from)→\(to))." : "Çeviri alınamadı."
                done(["error": d]); return
            }
            done(["text": clean(out), "source": "MyMemory", "match": (rd?["match"] as? Double) ?? 0])
        }
    }

    // MARK: Mac sözlükleri

    private typealias ActiveFn = @convention(c) () -> Unmanaged<CFArray>?
    private typealias NameFn = @convention(c) (DCSDictionary) -> Unmanaged<CFString>?
    private typealias URLFn = @convention(c) (DCSDictionary) -> Unmanaged<CFURL>?
    private static let rtld = UnsafeMutableRawPointer(bitPattern: -2)
    private static let activeFn: ActiveFn? = dlsym(rtld, "DCSGetActiveDictionaries").map { unsafeBitCast($0, to: ActiveFn.self) }
    private static let nameFn: NameFn? = dlsym(rtld, "DCSDictionaryGetName").map { unsafeBitCast($0, to: NameFn.self) }
    private static let urlFn: URLFn? = dlsym(rtld, "DCSDictionaryGetURL").map { unsafeBitCast($0, to: URLFn.self) }

    private static func langName(_ code: String) -> String {
        Locale(identifier: "tr").localizedString(forLanguageCode: code) ?? code
    }

    private static func macDictionaries() -> [[String: Any]] {
        guard let fn = activeFn, let arr = fn()?.takeUnretainedValue() as? [DCSDictionary] else { return [] }
        var out: [[String: Any]] = []
        for d in arr {
            let name = nameFn.flatMap { $0(d)?.takeUnretainedValue() as String? } ?? ""
            var langs: [[String: String]] = [], pairs: [String] = []
            if let u = urlFn?(d)?.takeUnretainedValue() as URL?, let b = Bundle(url: u),
               let ls = b.infoDictionary?["DCSDictionaryLanguages"] as? [[String: Any]] {
                for l in ls {
                    let i = l["DCSDictionaryIndexLanguage"] as? String ?? "", de = l["DCSDictionaryDescriptionLanguage"] as? String ?? ""
                    guard !i.isEmpty else { continue }
                    langs.append(["index": i, "desc": de])
                    for c in [i, de] where !c.isEmpty && !pairs.contains(c) { pairs.append(c) }
                }
            }
            pairs = pairs.isEmpty ? [] : [pairs.map(langName).joined(separator: " ↔ ")]   // "Türkçe ↔ İngilizce"

            out.append(["name": name, "langs": langs, "pairs": pairs])
        }
        return out
    }

    // MARK: Apple çevirisi (dictTranslate ile aynı mantık: kaynak → Türkçe)

    private static let appleLangs = ["en", "de", "fr", "es", "it", "pt", "ru", "ja", "zh", "ko", "ar", "nl", "pl"]

    private static func appleStatus(_ done: @escaping ([String: Any]) -> Void) {
        if #available(macOS 26.0, *) {
            Task.detached {
                let avail = LanguageAvailability()
                var list: [[String: Any]] = []
                let to = Locale.Language(identifier: "tr")
                for l in appleLangs {
                    let st = await avail.status(from: Locale.Language(identifier: l), to: to)
                    let s: String
                    switch st {
                    case .installed: s = "installed"
                    case .supported: s = "notInstalled"
                    case .unsupported: s = "unsupported"
                    @unknown default: s = "unknown"
                    }
                    list.append(["lang": l, "name": langName(l), "state": s])
                }
                done(["available": true, "target": "tr", "langs": list])
            }
        } else {
            done(["available": false, "target": "tr", "langs": [Any]()])
        }
    }
}
