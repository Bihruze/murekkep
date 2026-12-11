// Sözlük ve çeviri: macOS sistem sözlükleri (DictionaryServices) + aygıt içi çeviri (Translation).
// Ağ erişimi yok; her şey yerel. JS tarafı: web/features/dict.js
import Cocoa
import CoreServices
import NaturalLanguage
import Translation

enum DictExt {
    private static let queue = DispatchQueue(label: "murekkep.dict")   // DictionaryServices çağrıları sırayla
    private static let maxDef = 1800

    static func register() {
        // {text, lang} → {defs: [{dict, term, text}]}
        Ext.handlers["dictLookup"] = { _, body, reply in
            let text = (body["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let lang = body["lang"] as? String ?? "tr"
            guard !text.isEmpty else { reply(["defs": [Any]()], nil); return }
            queue.async {
                let defs = lookup(String(text.prefix(200)), lang: lang)
                DispatchQueue.main.async { reply(["defs": defs], nil) }
            }
        }
        // {text, lang} → {state: ok|same|notInstalled|unsupported|unavailable|error, text?, source?}
        Ext.handlers["dictTranslate"] = { _, body, reply in
            let text = (body["text"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            let lang = body["lang"] as? String ?? "tr"
            translate(String(text.prefix(1000)), bookLang: lang) { r in
                DispatchQueue.main.async { reply(r, nil) }
            }
        }
        // {text} → panoya düz metin
        Ext.handlers["dictCopy"] = { _, body, reply in
            let pb = NSPasteboard.general
            pb.clearContents()
            pb.setString(body["text"] as? String ?? "", forType: .string)
            reply(true, nil)
        }
    }

    // MARK: Sözlük

    private typealias ActiveFn = @convention(c) () -> Unmanaged<CFArray>?
    private typealias NameFn = @convention(c) (DCSDictionary) -> Unmanaged<CFString>?
    private static let rtldDefault = UnsafeMutableRawPointer(bitPattern: -2)
    private static let activeFn: ActiveFn? = dlsym(rtldDefault, "DCSGetActiveDictionaries").map { unsafeBitCast($0, to: ActiveFn.self) }
    private static let nameFn: NameFn? = dlsym(rtldDefault, "DCSDictionaryGetName").map { unsafeBitCast($0, to: NameFn.self) }

    /// Sözlük uygulamasında etkin olan sözlükler (ad, sözlük). Bulunamazsa tek bir "varsayılan" girdi.
    private static let dictionaries: [(name: String, dict: DCSDictionary?)] = {
        var out: [(name: String, dict: DCSDictionary?)] = []
        if let fn = activeFn, let arr = fn()?.takeUnretainedValue() as? [DCSDictionary] {
            for d in arr {
                let n = nameFn.flatMap { $0(d)?.takeUnretainedValue() as String? } ?? ""
                out.append((n, d))
            }
        }
        if out.isEmpty { out.append(("", nil)) }
        return out
    }()

    private static func define(_ term: String, in dict: DCSDictionary?) -> String? {
        let ns = term as NSString
        guard ns.length > 0, let u = DCSCopyTextDefinition(dict, ns, CFRangeMake(0, ns.length)) else { return nil }
        let s = (u.takeRetainedValue() as String)
            .components(separatedBy: .whitespacesAndNewlines).filter { !$0.isEmpty }.joined(separator: " ")
        if s.isEmpty { return nil }
        return s.count > maxDef ? String(s.prefix(maxDef)) + "…" : s
    }

    private static func defineAll(_ term: String) -> [[String: Any]] {
        var out: [[String: Any]] = []
        for d in dictionaries {
            if let t = define(term, in: d.dict) { out.append(["dict": d.name, "term": term, "text": t]) }
            if out.count == 2 { break }
        }
        if out.isEmpty, dictionaries.first?.dict != nil, let t = define(term, in: nil) {
            out.append(["dict": "", "term": term, "text": t])
        }
        return out
    }

    /// Sözcüğü olduğu gibi, sonra kökünü (lemma), en son da ekleri kırparak arar (Türkçe sondan eklemeli).
    private static func lookup(_ text: String, lang: String) -> [[String: Any]] {
        var tried = Set<String>()
        func attempt(_ c: String) -> [[String: Any]]? {
            guard c.count >= 2, tried.insert(c).inserted else { return nil }
            let r = defineAll(c)
            return r.isEmpty ? nil : r
        }
        if let r = attempt(text) { return r }
        let single = text.rangeOfCharacter(from: .whitespacesAndNewlines) == nil
        guard single else { return [] }

        let code = baseLang(lang)
        let locale = Locale(identifier: code)
        let lower = text.lowercased(with: locale)
        if let r = attempt(lower) { return r }
        // Kesme işaretinden önceki kısım: "Ankara'ya" → "Ankara"
        var word = lower
        let isApos: (Character) -> Bool = { $0 == "'" || $0 == "’" }
        if lower.contains(where: isApos) {
            if let head = text.split(whereSeparator: isApos).first, let r = attempt(String(head)) { return r }
            word = lower.split(whereSeparator: isApos).first.map(String.init) ?? lower
            if let r = attempt(word) { return r }
        }
        // Kök (lemma)
        let tagger = NLTagger(tagSchemes: [.lemma])
        tagger.string = word
        tagger.setLanguage(NLLanguage(rawValue: code), range: word.startIndex..<word.endIndex)
        if let lemma = tagger.tag(at: word.startIndex, unit: .word, scheme: .lemma).0?.rawValue, !lemma.isEmpty,
           let r = attempt(lemma.lowercased(with: locale)) { return r }
        // Ekleri sondan kırp; ünsüz yumuşamasını geri al (kitab → kitap)
        let hard: [Character: Character] = ["b": "p", "c": "ç", "d": "t", "ğ": "k", "g": "k"]
        var chars = Array(word)
        var steps = 0
        while chars.count > 2 && steps < 12 {
            chars.removeLast(); steps += 1
            let cand = String(chars)
            if let last = chars.last, let h = hard[last], let r = attempt(String(chars.dropLast()) + String(h)) { return r }
            if let r = attempt(cand) { return r }
        }
        return []
    }

    private static func baseLang(_ lang: String) -> String {
        let b = lang.lowercased().split(whereSeparator: { $0 == "-" || $0 == "_" }).first.map(String.init) ?? "tr"
        return b.isEmpty ? "tr" : b
    }

    // MARK: Çeviri (aygıt içi)

    private static func translate(_ text: String, bookLang: String, done: @escaping ([String: Any]) -> Void) {
        guard !text.isEmpty else { done(["state": "error"]); return }
        var source = baseLang(bookLang)
        let words = text.split(whereSeparator: { $0 == " " || $0 == "\n" || $0 == "\t" }).count
        if words >= 3 {   // yeterince uzun metinde dili metnin kendisinden tanı; kitabın dili ipucu
            let rec = NLLanguageRecognizer()
            rec.languageHints = [NLLanguage(rawValue: source): 0.6]
            rec.processString(text)
            if let d = rec.dominantLanguage, d != .undetermined { source = baseLang(d.rawValue) }
        }
        if source == "tr" { done(["state": "same", "source": source]); return }

        if #available(macOS 26.0, *) {
            let src = source
            Task.detached {
                let from = Locale.Language(identifier: src), to = Locale.Language(identifier: "tr")
                let status = await LanguageAvailability().status(from: from, to: to)
                switch status {
                case .installed:
                    do {
                        let session = TranslationSession(installedSource: from, target: to)
                        let r = try await session.translate(text)
                        done(["state": "ok", "text": r.targetText, "source": src])
                    } catch {
                        let d = String(describing: error)
                        done(["state": d.contains("notInstalled") ? "notInstalled" : "error", "source": src])
                    }
                case .supported:
                    done(["state": "notInstalled", "source": src])
                case .unsupported:
                    done(["state": "unsupported", "source": src])
                @unknown default:
                    done(["state": "error", "source": src])
                }
            }
        } else {
            done(["state": "unavailable", "source": source])
        }
    }
}
