// Mürekkep — e-ink görünümlü kitap okuyucu (EPUB, PDF, TXT, MD; MOBI/AZW3, FB2, DOCX, ODT, RTF, HTML, CBZ dönüştürülerek)
import Cocoa
import WebKit
import PDFKit
import AVFoundation
import CryptoKit
import UniformTypeIdentifiers

setvbuf(stdout, nil, _IONBF, 0)

let fm = FileManager.default
let supportDir: URL = {
    let base: URL
    if let home = ProcessInfo.processInfo.environment["MUREKKEP_HOME"] {
        base = URL(fileURLWithPath: home)
    } else {
        base = fm.urls(for: .applicationSupportDirectory, in: .userDomainMask)[0].appendingPathComponent("Murekkep")
    }
    try? fm.createDirectory(at: base.appendingPathComponent("books"), withIntermediateDirectories: true)
    return base
}()
let booksDir = supportDir.appendingPathComponent("books")
let stateURL = supportDir.appendingPathComponent("state.json")

func isValidId(_ id: String) -> Bool { !id.isEmpty && id.allSatisfy { $0.isHexDigit } }

/// JSONSerialization NaN/sonsuz sayıda Swift hatası değil NSException fırlatır (uygulama çöker): bunları null yap.
func jsonSafe(_ v: Any) -> Any {
    if let d = v as? [String: Any] { return d.mapValues(jsonSafe) }
    if let a = v as? [Any] { return a.map(jsonSafe) }
    if let n = v as? NSNumber, CFGetTypeID(n) != CFBooleanGetTypeID(), !n.doubleValue.isFinite { return NSNull() }
    return v
}

func jsonString(_ obj: Any) -> String {
    guard let d = try? JSONSerialization.data(withJSONObject: jsonSafe(obj), options: [.fragmentsAllowed]),
          let s = String(data: d, encoding: .utf8) else { return "null" }
    return s
}

/// Seçme penceresinde gösterilen türler: EPUB, PDF, TXT, MD ve dönüştürücülerin açtıkları.
var bookContentTypes: [UTType] {
    (["epub", "pdf", "txt", "md"] + Converters.pickerExts).compactMap { UTType(filenameExtension: $0) }
}

// MARK: - Kalıcı durum

final class Store {
    var settings: [String: Any] = [:]
    var books: [[String: Any]] = []
    var kv: [String: Any] = [:]   // eklentilerin serbest anahtar-değer deposu

    init() {
        guard let d = try? Data(contentsOf: stateURL) else { return }
        guard let o = try? JSONSerialization.jsonObject(with: d) as? [String: Any] else {
            // Bozuk dosyayı ilk kayıtta ezmeden önce kenara al (kitaplık elle kurtarılabilsin).
            let bad = supportDir.appendingPathComponent("state.bad-\(Int(Date().timeIntervalSince1970)).json")
            try? fm.copyItem(at: stateURL, to: bad)
            return
        }
        settings = o["settings"] as? [String: Any] ?? [:]
        books = o["books"] as? [[String: Any]] ?? []
        kv = o["kv"] as? [String: Any] ?? [:]
    }

    func save() {
        // isValidJSONObject NaN/sonsuz sayıları yakalamaz; yazarken ObjC istisnası uygulamayı çökertir — her zaman temizle
        let o: Any = jsonSafe(["settings": settings, "books": books, "kv": kv])
        if let d = try? JSONSerialization.data(withJSONObject: o, options: [.prettyPrinted]) {
            try? d.write(to: stateURL, options: .atomic)
        }
    }

    func index(_ id: String) -> Int? { books.firstIndex { ($0["id"] as? String) == id } }

    var sorted: [[String: Any]] {
        books.sorted { ($0["opened"] as? Double ?? 0) > ($1["opened"] as? Double ?? 0) }
    }
}

// MARK: - İçe aktarma

struct ImportError: Error { let message: String }

func htmlEscape(_ s: String) -> String {
    s.replacingOccurrences(of: "&", with: "&amp;")
        .replacingOccurrences(of: "<", with: "&lt;")
        .replacingOccurrences(of: ">", with: "&gt;")
}

func decodeText(_ data: Data) -> String {
    if let s = String(data: data, encoding: .utf8) { return s }
    if data.starts(with: [0xFF, 0xFE]) || data.starts(with: [0xFE, 0xFF]),
       let s = String(data: data, encoding: .utf16) { return s }
    if let s = String(data: data, encoding: .windowsCP1254) { return s }
    return String(decoding: data, as: UTF8.self)
}

/// Düz metnin üst verisi (Gutenberg "Title:" / "Author:" satırlarından).
struct TextMeta { var title: String?; var author: String? }

/// Tek başına duran bölüm başlığı satırı mı? ("CHAPTER I.", "Chapter 12", "BÖLÜM 3", "BOOK II", "PART ONE"; sonda "]" olabilir)
private let chapterRegex = try! NSRegularExpression(pattern:
    "^(chapter|book|part|bölüm|BÖLÜM|kısım|KISIM|kitap|KİTAP)\\s+([ivxlcdm]+|\\d{1,4}|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|thirteen|fourteen|fifteen|sixteen|seventeen|eighteen|nineteen|twenty|first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|last)[.:]?\\]?$",
    options: [.caseInsensitive])
func isChapterHeading(_ s: String) -> Bool {
    s.count <= 40 && chapterRegex.firstMatch(in: s, range: NSRange(s.startIndex..., in: s)) != nil
}

/// `_italik_` → <i>italik</i> (metin önceden kaçırılmış olmalı).
private let italicRegex = try! NSRegularExpression(pattern: "(?<![\\p{L}\\p{N}_])_([^_\\n]+?)_(?![\\p{L}\\p{N}_])")
func italicize(_ s: String) -> String {
    guard s.contains("_") else { return s }
    return italicRegex.stringByReplacingMatches(in: s, range: NSRange(s.startIndex..., in: s), withTemplate: "<i>$1</i>")
}

func convertText(_ src: URL, to content: URL, markdown: Bool) throws -> TextMeta {
    let text = decodeText(try Data(contentsOf: src))
        .replacingOccurrences(of: "\r\n", with: "\n")
        .replacingOccurrences(of: "\r", with: "\n")
    var lines = text.components(separatedBy: "\n")
    var meta = TextMeta()
    for l in lines.prefix(80) {
        let t = l.trimmingCharacters(in: .whitespaces)
        if meta.title == nil, t.hasPrefix("Title:") { meta.title = String(t.dropFirst(6)).trimmingCharacters(in: .whitespaces) }
        if meta.author == nil, t.hasPrefix("Author:") { meta.author = String(t.dropFirst(7)).trimmingCharacters(in: .whitespaces) }
    }
    if meta.title?.isEmpty == true { meta.title = nil }
    if meta.author?.isEmpty == true { meta.author = nil }

    // Project Gutenberg: "*** START OF ..." öncesi ve "*** END OF ..." sonrası lisans metni; kitabın sonuna ayrı bölüm olur.
    var license: [String] = []
    let gut = { (l: String, w: String) -> Bool in
        let u = l.uppercased(); return u.hasPrefix("*** \(w) OF") && u.contains("PROJECT GUTENBERG")
    }
    if let s = lines.firstIndex(where: { gut($0, "START") }) {
        let e = lines[(s + 1)...].firstIndex(where: { gut($0, "END") }) ?? lines.count
        license = Array(lines[..<s]) + [""] + Array(lines[e...])
        lines = Array(lines[(s + 1)..<e])
    }

    // Paragraflar: (metin, bölüm başlığı mı)
    func paragraphs(_ lines: [String], headings: Bool) -> [(String, Bool)] {
        var paras: [(String, Bool)] = []
        let trimmed = lines.map { $0.trimmingCharacters(in: .whitespaces) }
        let blank = trimmed.filter { $0.isEmpty }.count
        func standalone(_ i: Int) -> Bool {
            (i == 0 || trimmed[i - 1].isEmpty) && (i + 1 >= trimmed.count || trimmed[i + 1].isEmpty)
        }
        if blank * 12 >= trimmed.count {
            var cur: [String] = []
            for (i, t) in trimmed.enumerated() {
                if t.isEmpty {
                    if !cur.isEmpty { paras.append((cur.joined(separator: " "), false)); cur = [] }
                } else if headings && standalone(i) && isChapterHeading(t) {
                    if !cur.isEmpty { paras.append((cur.joined(separator: " "), false)); cur = [] }
                    paras.append((t, true))
                } else if markdown && t.hasPrefix("#") {
                    if !cur.isEmpty { paras.append((cur.joined(separator: " "), false)); cur = [] }
                    paras.append((t, false))
                } else {
                    cur.append(t)
                }
            }
            if !cur.isEmpty { paras.append((cur.joined(separator: " "), false)) }
        } else {
            paras = trimmed.filter { !$0.isEmpty }.map { ($0, headings && isChapterHeading($0)) }
        }
        return paras
    }
    let paras = paragraphs(lines, headings: !markdown)
    if paras.isEmpty { throw ImportError(message: "Dosya boş görünüyor.") }
    let chapters = paras.contains { $0.1 }

    var spine: [String] = []
    var toc: [[String: Any]] = []
    var chunk = ""
    var count = 0
    var hasBody = false   // parçada başlık dışında metin var mı
    func flush() throws {
        guard !chunk.isEmpty else { return }
        let name = String(format: "c%04d.html", spine.count)
        let html = "<!DOCTYPE html><html><head><meta charset=\"utf-8\"><title></title></head><body>\n\(chunk)</body></html>"
        try html.write(to: content.appendingPathComponent(name), atomically: true, encoding: .utf8)
        spine.append(name)
        chunk = ""
        count = 0
        hasBody = false
    }
    func body(_ p: String) -> String { "<p>\(italicize(htmlEscape(p)))</p>\n" }
    for (p, isHead) in paras {
        if isHead {
            // Her bölüm ayrı dosya; art arda gelen başlıklar ("BOOK II" + "CHAPTER I") aynı dosyada kalır.
            if spine.isEmpty && toc.isEmpty && hasBody { toc.append(["label": "Başlangıç", "idx": 0]) }   // ilk bölümden önceki metin
            if hasBody { try flush() }
            let label = p.hasSuffix("]") ? String(p.dropLast()) : p
            toc.append(["label": label, "idx": spine.count])
            chunk += "<h2>\(htmlEscape(label))</h2>\n"
            continue
        }
        var level = 0
        if markdown { level = min(6, p.prefix { $0 == "#" }.count) }
        if level > 0 {
            if count > 4000 { try flush() }
            let t = p.drop { $0 == "#" }.trimmingCharacters(in: .whitespaces)
            if level <= 2 { toc.append(["label": t, "idx": spine.count]) }
            chunk += "<h\(level)>\(htmlEscape(t))</h\(level)>\n"
        } else {
            if !chapters && !markdown && chunk.isEmpty { toc.append(["label": "Kısım \(spine.count + 1)", "idx": spine.count]) }
            chunk += body(p)
            hasBody = true
        }
        count += p.count
        if count > (chapters ? 60000 : 24000) { try flush() }   // çok uzun bölüm: devamı ayrı dosya (içindekilerde yok)
    }
    try flush()
    if markdown && toc.isEmpty { toc = spine.indices.map { ["label": "Kısım \($0 + 1)", "idx": $0] } }
    let lic = paragraphs(license, headings: false)
    if !lic.isEmpty {
        toc.append(["label": "Lisans", "idx": spine.count])
        chunk = "<h2>Lisans</h2>\n" + lic.map { body($0.0) }.joined()
        try flush()
    }
    var info: [String: Any] = ["spine": spine, "toc": toc]
    if let t = meta.title { info["title"] = t }
    if let a = meta.author { info["author"] = a }
    let data = try JSONSerialization.data(withJSONObject: info)
    try data.write(to: content.appendingPathComponent("book.json"))
    return meta
}

/// Test kipi (--snapshot): yalnızca başsız testlerin kullandığı kestirmeler bu kipte açılır.
let testMode = CommandLine.arguments.contains("--snapshot")

/// İçe aktarmanın ağır kısmı (okuma, özet, arşiv açma) bu sıralı kuyrukta, ana iş parçacığının dışında çalışır.
let importQueue = DispatchQueue(label: "murekkep.import", qos: .userInitiated)

enum ExtractResult { case ok, failed, tooBig }

/// Arşivi `dst` klasörüne açar. Sıkıştırma bombasına karşı açıcının yazdığı bayt (ve süre) izlenir; sınır aşılırsa
/// süreç öldürülür. Sonra arşivden çıkan sembolik bağlar silinir (kitap klasörünün dışını göstermesinler).
/// Uzun sürebilir: ana iş parçacığında çağırma.
func extractArchive(_ src: URL, to dst: URL) -> ExtractResult {
    let size = ((try? fm.attributesOfItem(atPath: src.path))?[.size] as? NSNumber)?.uint64Value ?? 0
    let maxBytes = min(UInt64(8) << 30, max(UInt64(1) << 30, size &* 20))   // en az 1 GB, en çok 8 GB
    func run(_ tool: String, _ args: [String]) -> ExtractResult {
        let p = Process()
        p.executableURL = URL(fileURLWithPath: tool)
        p.arguments = args
        p.standardInput = FileHandle.nullDevice
        p.standardOutput = FileHandle.nullDevice
        p.standardError = FileHandle.nullDevice
        do { try p.run() } catch { return .failed }
        let t0 = Date()
        var over = false
        while p.isRunning {
            var info = rusage_info_v4()
            let rc = withUnsafeMutablePointer(to: &info) {
                $0.withMemoryRebound(to: rusage_info_t?.self, capacity: 1) { proc_pid_rusage(p.processIdentifier, RUSAGE_INFO_V4, $0) }
            }
            if (rc == 0 && info.ri_logical_writes > maxBytes) || Date().timeIntervalSince(t0) > 300 {
                over = true
                p.terminate()
                break
            }
            usleep(50_000)
        }
        p.waitUntilExit()
        if over { return .tooBig }
        return p.terminationStatus == 0 ? .ok : .failed
    }
    // Önce ditto: dosya adlarında bozuk karakter olan arşivlerde unzip yarıda kesiliyor.
    var r = run("/usr/bin/ditto", ["-x", "-k", src.path, dst.path])
    if r == .failed { r = run("/usr/bin/bsdtar", ["-xf", src.path, "-C", dst.path]) }
    if r == .failed { r = run("/usr/bin/unzip", ["-o", "-qq", src.path, "-d", dst.path]) }
    if let en = fm.enumerator(at: dst, includingPropertiesForKeys: [.isSymbolicLinkKey]) {
        for case let u as URL in en where (try? u.resourceValues(forKeys: [.isSymbolicLinkKey]))?.isSymbolicLink == true {
            try? fm.removeItem(at: u)
        }
    }
    return r
}

/// Ana iş parçacığı dışında hazırlanmış (çıkarılmış/dönüştürülmüş) kitap; rafa `commitBook` ekler.
struct PreparedBook {
    let id: String, format: String, path: String
    var title: String, author: String
    let reused: Bool   // zaten raftaydı ve klasörü yerinde: hiçbir şey çıkarılmadı
    var source: String? = nil   // dönüştürülmüş kitabın özgün biçimi ("MOBI", "DOCX"…); kitap EPUB olarak açılır
}

/// İçe aktarmanın ağır kısmı. Store'a dokunmaz; `known` raftaki kitap kimliklerinin anlık kopyası.
func prepareBook(_ url: URL, known: Set<String>) throws -> PreparedBook {
    let ext = url.pathExtension.lowercased()
    let format: String
    switch ext {
    case "epub": format = "epub"
    case "pdf": format = "pdf"
    case "txt", "text": format = "txt"
    case "md", "markdown": format = "md"
    default:
        guard Converters.handles(url) else {
            throw ImportError(message: "Bu dosya türü desteklenmiyor: .\(ext) (EPUB, PDF, TXT, MD, MOBI/AZW3, FB2, DOCX, ODT, RTF, HTML, CBZ açılır)")
        }
        format = "convert"   // rafa EPUB olarak girer (source: özgün biçim)
    }
    guard let data = try? Data(contentsOf: url, options: .mappedIfSafe) else {
        throw ImportError(message: "Dosya okunamadı: \(url.lastPathComponent)")
    }
    let id = SHA256.hash(data: data).prefix(8).map { String(format: "%02x", $0) }.joined()
    let dir = booksDir.appendingPathComponent(id)
    let title = url.deletingPathExtension().lastPathComponent
    if known.contains(id), fm.fileExists(atPath: dir.path) {
        return PreparedBook(id: id, format: format == "convert" ? "epub" : format, path: url.path, title: title, author: "", reused: true)
    }
    if (format == "txt" || format == "md") && data.count > 200 << 20 {
        throw ImportError(message: "Metin dosyası çok büyük (en çok 200 MB): \(url.lastPathComponent)")
    }

    try? fm.removeItem(at: dir)
    let content = dir.appendingPathComponent("content")
    var textMeta = TextMeta()
    var converted: Converters.Result?
    do {
        try fm.createDirectory(at: content, withIntermediateDirectories: true)
        switch format {
        case "epub":
            if extractArchive(url, to: content) == .tooBig {
                throw ImportError(message: "Kitap açılınca çok büyüyor (bozuk ya da zararlı arşiv olabilir): \(url.lastPathComponent)")
            }
            guard fm.fileExists(atPath: content.appendingPathComponent("META-INF/container.xml").path) else {
                throw ImportError(message: "Geçerli bir EPUB değil (ya da DRM korumalı): \(url.lastPathComponent)")
            }
        case "pdf":
            try fm.copyItem(at: url, to: dir.appendingPathComponent("book.pdf"))
            guard PDFDocument(url: dir.appendingPathComponent("book.pdf")) != nil else {
                throw ImportError(message: "PDF açılamadı: \(url.lastPathComponent)")
            }
        case "convert":
            converted = try Converters.convert(url, data: data, into: content)
        default:
            textMeta = try convertText(url, to: content, markdown: format == "md")
        }
    } catch {
        try? fm.removeItem(at: dir)
        throw error
    }
    if let c = converted {
        return PreparedBook(id: id, format: "epub", path: url.path, title: c.title.isEmpty ? title : c.title,
                            author: c.author, reused: false, source: c.source)
    }
    return PreparedBook(id: id, format: format, path: url.path,
                        title: textMeta.title ?? title, author: textMeta.author ?? "", reused: false)
}

/// Hazırlanmış kitabı rafa ekler (ana iş parçacığında).
func commitBook(_ p: PreparedBook, store: Store) throws -> [String: Any] {
    let now = Date().timeIntervalSince1970
    if let i = store.index(p.id) {
        if p.reused {
            store.books[i]["opened"] = now
            store.save()
            return store.books[i]
        }
    } else if p.reused {
        throw ImportError(message: "Kitap bu arada raftan kaldırıldı; yeniden ekleyin.")
    }
    var entry: [String: Any] = [
        "id": p.id, "format": p.format, "title": p.title, "author": p.author, "path": p.path,
        "added": now, "opened": now, "progress": 0,
    ]
    if let s = p.source { entry["source"] = s }
    if let i = store.index(p.id) { store.books[i] = entry } else { store.books.append(entry) }
    store.save()
    return entry
}

// MARK: - ink:// dosya sunucusu

final class InkScheme: NSObject, WKURLSchemeHandler {
    let webRoot: URL = (Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")).appendingPathComponent("web")
    private var live = Set<ObjectIdentifier>()
    private let pdfQueue = DispatchQueue(label: "murekkep.pdf", qos: .userInitiated)
    private var pdfDocs: [String: PDFDocument] = [:]

    private static let mimes: [String: String] = [
        "xhtml": "application/xhtml+xml", "xht": "application/xhtml+xml",
        "html": "text/html", "htm": "text/html",
        "css": "text/css", "js": "text/javascript", "json": "application/json",
        "svg": "image/svg+xml", "ncx": "application/xml", "opf": "application/xml", "xml": "application/xml",
        "png": "image/png", "jpg": "image/jpeg", "jpeg": "image/jpeg", "gif": "image/gif", "webp": "image/webp",
        "ttf": "font/ttf", "otf": "font/otf", "woff": "font/woff", "woff2": "font/woff2",
    ]

    func webView(_ webView: WKWebView, start task: any WKURLSchemeTask) {
        live.insert(ObjectIdentifier(task))
        guard let url = task.request.url else { finish(task, 400, Data(), "text/plain"); return }
        let comps = url.path.split(separator: "/").map(String.init)

        if comps.first == "pdf", comps.count == 3, isValidId(comps[1]), let n = Int(comps[2]) {
            let q = URLComponents(url: url, resolvingAgainstBaseURL: false)?.queryItems
            let hq = Double(q?.first { $0.name == "h" }?.value ?? "") ?? 1400
            let h = hq.isFinite ? hq : 1400   // "nan"/"inf" Double'a çevrilir; min/max NaN'ı elemez
            let id = comps[1]
            pdfQueue.async {
                let data = self.render(id: id, page: n, height: CGFloat(max(100, min(h, 4400))))
                DispatchQueue.main.async {
                    self.finish(task, data == nil ? 404 : 200, data ?? Data(), "image/png")
                }
            }
            return
        }

        let root: URL
        let file: URL
        var isBook = false
        if comps.first == "book", comps.count >= 3, isValidId(comps[1]) {
            root = booksDir.appendingPathComponent(comps[1]).appendingPathComponent("content")
            file = root.appendingPathComponent(comps[2...].joined(separator: "/"))
            isBook = true
        } else {
            root = webRoot
            file = root.appendingPathComponent(comps.isEmpty ? "index.html" : comps.joined(separator: "/"))
        }
        // Sembolik bağları çöz: EPUB içindeki bir bağ (ör. "x -> /etc/hosts") kökün dışına çıkamasın.
        let std = file.standardizedFileURL.resolvingSymlinksInPath()
        guard std.path.hasPrefix(root.standardizedFileURL.resolvingSymlinksInPath().path + "/"), let data = try? Data(contentsOf: std) else {
            finish(task, 404, Data(), "text/plain")
            return
        }
        let ext = std.pathExtension.lowercased()
        var mime = InkScheme.mimes[ext] ?? UTType(filenameExtension: ext)?.preferredMIMEType ?? "application/octet-stream"
        if !isBook, mime.hasPrefix("text/") { mime += "; charset=utf-8" }
        // EPUB'larda .html uzantılı ama XHTML olan bölümler (Gutenberg EPUB2): text/html sunulursa
        // `<a id="x"/>` kapanmamış bağlantı sayılır. İçerik XHTML ve iyi biçimliyse XHTML olarak sun.
        if isBook, ext == "html" || ext == "htm", InkScheme.looksXHTML(data) { mime = "application/xhtml+xml" }
        finish(task, 200, data, mime, book: isBook)
    }

    static func looksXHTML(_ data: Data) -> Bool {
        let head = String(decoding: data.prefix(1024), as: UTF8.self)
        guard head.hasPrefix("<?xml") || head.contains("xmlns=\"http://www.w3.org/1999/xhtml\"") else { return false }
        return XMLParser(data: data).parse()   // iyi biçimli değilse XML ayrıştırıcısı sayfayı göstermez: HTML kalsın
    }

    func webView(_ webView: WKWebView, stop task: any WKURLSchemeTask) {
        live.remove(ObjectIdentifier(task))
    }

    private func finish(_ task: any WKURLSchemeTask, _ status: Int, _ data: Data, _ mime: String, book: Bool = false) {
        guard live.remove(ObjectIdentifier(task)) != nil, let url = task.request.url else { return }
        var headers = ["Content-Type": mime, "Content-Length": "\(data.count)", "Cache-Control": "no-store"]
        if book {
            // Kitap içeriği: betik çalıştırma ve dış ağ erişimi kapalı.
            headers["Content-Security-Policy"] = "default-src ink: data: blob: 'unsafe-inline'; script-src 'none'; object-src 'none'"
        }
        guard let resp = HTTPURLResponse(url: url, statusCode: status, httpVersion: "HTTP/1.1", headerFields: headers) else { return }
        task.didReceive(resp)
        task.didReceive(data)
        task.didFinish()
    }

    private func render(id: String, page: Int, height: CGFloat) -> Data? {
        let doc: PDFDocument
        if let d = pdfDocs[id] { doc = d } else {
            guard let d = PDFDocument(url: booksDir.appendingPathComponent(id).appendingPathComponent("book.pdf")) else { return nil }
            pdfDocs = [id: d]   // yalnızca son PDF bellekte kalsın (her açılan kitap birikmesin)
            doc = d
        }
        guard page >= 0, page < doc.pageCount, let p = doc.page(at: page) else { return nil }
        var size = p.bounds(for: .cropBox).size
        if p.rotation % 180 != 0 { size = CGSize(width: size.height, height: size.width) }
        guard size.width > 0, size.height > 0, size.width.isFinite, size.height.isFinite else { return nil }
        // Aşırı en/boy oranlı sayfa (ör. 200000×10 pt) dev bir bit eşlem istemesin: en çok 6000 px, 40 MP.
        var scale = min(height / size.height, 6000 / size.width, 6000 / size.height)
        scale = min(scale, (40_000_000 / (size.width * size.height)).squareRoot())
        let w = max(1, Int((size.width * scale).rounded())), h = max(1, Int((size.height * scale).rounded()))
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0,
                                  space: CGColorSpaceCreateDeviceGray(), bitmapInfo: CGImageAlphaInfo.none.rawValue) else { return nil }
        ctx.setFillColor(gray: 1, alpha: 1)
        ctx.fill(CGRect(x: 0, y: 0, width: w, height: h))
        ctx.interpolationQuality = .high
        ctx.scaleBy(x: scale, y: scale)
        p.draw(with: .cropBox, to: ctx)
        guard let img = ctx.makeImage() else { return nil }
        let out = NSMutableData()
        guard let dest = CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil) else { return nil }
        CGImageDestinationAddImage(dest, img, nil)
        guard CGImageDestinationFinalize(dest) else { return nil }
        return out as Data
    }
}

// MARK: - Pencere

final class DropWebView: WKWebView {
    var onDrop: (([URL]) -> Void)?
    private func fileURLs(_ sender: NSDraggingInfo) -> [URL] {
        sender.draggingPasteboard.readObjects(forClasses: [NSURL.self], options: [.urlReadingFileURLsOnly: true]) as? [URL] ?? []
    }
    override func draggingEntered(_ sender: NSDraggingInfo) -> NSDragOperation { fileURLs(sender).isEmpty ? [] : .copy }
    override func draggingUpdated(_ sender: NSDraggingInfo) -> NSDragOperation { fileURLs(sender).isEmpty ? [] : .copy }
    override func prepareForDragOperation(_ sender: NSDraggingInfo) -> Bool { true }
    override func performDragOperation(_ sender: NSDraggingInfo) -> Bool {
        let urls = fileURLs(sender)
        if !urls.isEmpty { onDrop?(urls) }
        return !urls.isEmpty
    }
}

// MARK: - Gerçekçi sayfa çevirme
// Eski sayfanın görüntüsü web görünümünün üstüne konur; kat çizgisi (f) kayarken
// sayfanın arka yüzü ve gölgeleri Core Animation ile çizilir. Yeni sayfa altta hazır bekler.

final class PageFlip {
    private var overlay: NSView?
    private var mask = CALayer(), leaf = CAGradientLayer(), fold = CAGradientLayer(), edge = CAGradientLayer()
    private var forward = true, spread = false
    private var W: CGFloat = 0
    private var token = 0

    func cancel() {
        token += 1
        overlay?.removeFromSuperview()
        overlay = nil
    }

    func prepare(on host: NSView, image: CGImage, forward: Bool, spread: Bool, paper: NSColor, dark: Bool) {
        cancel()
        self.forward = forward
        self.spread = spread
        let b = host.bounds
        W = b.width
        let H = b.height
        let v = NSView(frame: b)
        v.wantsLayer = true
        v.autoresizingMask = [.width, .height]
        guard let root = v.layer else { return }
        root.masksToBounds = true

        let snap = CALayer()
        snap.frame = CGRect(x: 0, y: 0, width: W, height: H)
        snap.contents = image
        snap.contentsGravity = .resize
        mask = CALayer()
        mask.backgroundColor = NSColor.black.cgColor
        mask.anchorPoint = CGPoint(x: forward ? 1 : 0, y: 0)
        mask.bounds = CGRect(x: 0, y: 0, width: W, height: H)
        snap.mask = mask
        root.addSublayer(snap)

        func shade(_ k: CGFloat) -> CGColor {
            let c = paper.usingColorSpace(.deviceRGB) ?? paper
            let lift: CGFloat = dark ? 0.07 : 0
            return NSColor(red: min(1, (c.redComponent + lift) * k), green: min(1, (c.greenComponent + lift) * k),
                           blue: min(1, (c.blueComponent + lift) * k), alpha: 1).cgColor
        }
        func black(_ a: CGFloat) -> CGColor { NSColor(white: 0, alpha: a).cgColor }

        edge = CAGradientLayer()   // dönen yaprağın serbest kenarının alttaki sayfaya düşürdüğü gölge
        edge.startPoint = CGPoint(x: 0, y: 0.5); edge.endPoint = CGPoint(x: 1, y: 0.5)
        edge.colors = [black(0), black(dark ? 0.5 : 0.22)]
        edge.anchorPoint = CGPoint(x: 1, y: 0)
        edge.bounds = CGRect(x: 0, y: 0, width: 46, height: H)
        root.addSublayer(edge)

        fold = CAGradientLayer()   // kat çizgisinin yeni sayfaya düşürdüğü gölge
        fold.startPoint = CGPoint(x: 0, y: 0.5); fold.endPoint = CGPoint(x: 1, y: 0.5)
        fold.colors = [black(dark ? 0.55 : 0.26), black(0.08), black(0)]
        fold.locations = [0, 0.35, 1]
        fold.anchorPoint = CGPoint(x: 0, y: 0)
        fold.bounds = CGRect(x: 0, y: 0, width: 90, height: H)
        root.addSublayer(fold)

        leaf = CAGradientLayer()   // sayfanın arka yüzü
        leaf.startPoint = CGPoint(x: 0, y: 0.5); leaf.endPoint = CGPoint(x: 1, y: 0.5)
        leaf.colors = [shade(0.90), shade(1.02), shade(0.97), shade(0.78)]
        leaf.locations = [0, 0.22, 0.82, 1]
        leaf.anchorPoint = CGPoint(x: 0, y: 0)
        root.addSublayer(leaf)

        CATransaction.begin()
        CATransaction.setDisableActions(true)
        apply(forward ? W : (spread ? W / 2 : 0))
        CATransaction.commit()
        host.addSubview(v)
        overlay = v

        let t = token
        DispatchQueue.main.asyncAfter(deadline: .now() + 3) { [weak self] in if self?.token == t { self?.cancel() } }
    }

    func apply(_ f: CGFloat) {
        let H = mask.bounds.height
        mask.position = CGPoint(x: forward ? 2 * f - W : f, y: 0)
        leaf.position = CGPoint(x: 2 * f - W, y: 0)
        leaf.bounds = CGRect(x: 0, y: 0, width: W - f, height: H)
        fold.position = CGPoint(x: f, y: 0)
        edge.position = CGPoint(x: 2 * f - W, y: 0)
    }

    func go() {
        guard let v = overlay else { return }
        token += 1
        let t = token
        let end: CGFloat = forward ? (spread ? W / 2 : 0) : W
        CATransaction.begin()
        CATransaction.setAnimationDuration(spread ? 0.5 : 0.62)
        CATransaction.setAnimationTimingFunction(CAMediaTimingFunction(controlPoints: 0.45, 0.05, 0.35, 1))
        CATransaction.setCompletionBlock { [weak self] in
            guard let self, self.token == t else { return }
            if self.forward && self.spread {
                NSAnimationContext.runAnimationGroup({ c in c.duration = 0.14; v.animator().alphaValue = 0 }) {
                    if self.token == t { self.cancel() }
                }
            } else {
                self.cancel()
            }
        }
        apply(end)
        CATransaction.commit()
    }

    // Test: yarıda durmuş bir çevirmenin görüntüsünü üretir.
    func debugImage(at ratio: CGFloat, base: CGImage) -> NSBitmapImageRep? {
        guard let layer = overlay?.layer else { return nil }
        CATransaction.begin(); CATransaction.setDisableActions(true); apply(W * ratio); CATransaction.commit()
        let w = base.width, h = base.height
        guard let ctx = CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(),
                                  bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue) else { return nil }
        ctx.draw(base, in: CGRect(x: 0, y: 0, width: w, height: h))
        ctx.scaleBy(x: CGFloat(w) / W, y: CGFloat(w) / W)
        layer.render(in: ctx)
        return ctx.makeImage().map { NSBitmapImageRep(cgImage: $0) }
    }
}

final class AppDelegate: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKScriptMessageHandlerWithReply, AVSpeechSynthesizerDelegate {
    var window: NSWindow!
    var web: DropWebView!
    let store = Store()
    let scheme = InkScheme()
    var pending: [URL] = []
    var ready = false
    let synth = AVSpeechSynthesizer()
    let flip = PageFlip()

    func applicationDidFinishLaunching(_ note: Notification) {
        let args = CommandLine.arguments
        func arg(_ name: String) -> String? {
            guard let i = args.firstIndex(of: name), i + 1 < args.count else { return nil }
            return args[i + 1]
        }
        if let p = arg("--open") { pending.append(URL(fileURLWithPath: p)) }

        registerExtensions()
        buildMenu()
        synth.delegate = self
        let testing = args.contains("--snapshot")

        let cfg = WKWebViewConfiguration()
        cfg.setURLSchemeHandler(scheme, forURLScheme: "ink")
        cfg.userContentController.addScriptMessageHandler(self, contentWorld: .page, name: "app")
        cfg.preferences.setValue(true, forKey: "developerExtrasEnabled")

        let screen = NSScreen.main?.visibleFrame ?? NSRect(x: 0, y: 0, width: 1280, height: 800)
        let h = min(980, screen.height - 40), w = min(760, screen.width - 40)
        window = NSWindow(contentRect: NSRect(x: screen.midX - w / 2, y: screen.midY - h / 2, width: w, height: h),
                          styleMask: [.titled, .closable, .miniaturizable, .resizable, .fullSizeContentView],
                          backing: .buffered, defer: false)
        window.title = "Mürekkep"
        window.titlebarAppearsTransparent = true
        window.titleVisibility = .hidden
        window.minSize = NSSize(width: 420, height: 480)
        window.backgroundColor = NSColor(red: 0.894, green: 0.886, blue: 0.855, alpha: 1)
        window.isReleasedWhenClosed = false
        window.setFrameAutosaveName("MurekkepMain")
        if let tw = Double(arg("--width") ?? "") { window.setFrame(NSRect(x: screen.minX + 20, y: screen.minY + 20, width: tw, height: h), display: false) }

        web = DropWebView(frame: window.contentLayoutRect, configuration: cfg)
        web.navigationDelegate = self
        web.setValue(false, forKey: "drawsBackground")
        web.allowsMagnification = false
        web.onDrop = { [weak self] urls in self?.openFiles(urls) }
        window.contentView = web
        web.load(URLRequest(url: URL(string: "ink://app/index.html")!))

        if testing {
            window.orderBack(nil)   // test modunda odağı çalma
        } else {
            window.makeKeyAndOrderFront(nil)
            NSApp.activate(ignoringOtherApps: true)
        }

        Ext.launch.forEach { $0(self) }

        if let snap = arg("--snapshot") {
            runSnapshot(path: snap, delay: Double(arg("--delay") ?? "") ?? 3, js: arg("--js"))
        }
    }

    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

    func application(_ application: NSApplication, open urls: [URL]) {
        if ready { openFiles(urls) } else { pending += urls }
    }

    /// Dosyaları kitaplığa ekler. Okuma/çıkarma arka planda (büyük kitaplar arayüzü dondurmasın), rafa ekleme
    /// ana iş parçacığında; bitince sonuncu başarılı kitap ve başarılı dosya sayısıyla `done` çağrılır.
    func importFilesAsync(_ urls: [URL], done: @escaping (_ last: [String: Any]?, _ count: Int) -> Void) {
        let known = Set(store.books.compactMap { $0["id"] as? String })
        var last: [String: Any]?
        var count = 0
        importQueue.async {
            for u in urls {
                let r = Result { try prepareBook(u, known: known) }
                DispatchQueue.main.async {
                    do { last = try commitBook(try r.get(), store: self.store); count += 1 } catch let e as ImportError {
                        self.toJS(["type": "error", "message": e.message])
                    } catch {
                        self.toJS(["type": "error", "message": "Açılamadı: \(u.lastPathComponent)"])
                    }
                }
            }
            DispatchQueue.main.async { done(last, count) }
        }
    }

    /// İçe aktarır; sonuncuyu okuyucuda açar (birden çoksa rafı yeniler).
    func openFiles(_ urls: [URL]) {
        importFilesAsync(urls) { last, count in
            if let b = last { self.toJS(count > 1 ? ["type": "added", "count": count] : ["type": "open", "book": b]) }
        }
        window.makeKeyAndOrderFront(nil)
    }

    // PDF araması: kendi kuyruğunda, kendi PDFDocument kopyasıyla (PDFKit belgeleri iş parçacıkları arasında paylaşılmaz).
    private let searchQueue = DispatchQueue(label: "murekkep.pdfsearch", qos: .userInitiated)
    private var searchDocs: [String: PDFDocument] = [:]   // yalnızca searchQueue'da
    private var searchGen = 0          // searchLock ile korunur
    private let searchLock = NSLock()
    private func nextSearchGen() -> Int { searchLock.lock(); defer { searchLock.unlock() }; searchGen += 1; return searchGen }
    /// Yeni arama başladıysa sırada bekleyen eskisini hiç yapma.
    private func currentSearchGen() -> Int { searchLock.lock(); defer { searchLock.unlock() }; return searchGen }
    private func searchDoc(_ id: String) -> PDFDocument? {
        if let d = searchDocs[id] { return d }
        let d = PDFDocument(url: booksDir.appendingPathComponent(id).appendingPathComponent("book.pdf"))
        searchDocs = [:]
        if let d { searchDocs[id] = d }
        return d
    }

    // PDF metin katmanı (pdfWords): kendi kuyruğunda, kendi PDFDocument kopyasıyla; arama uzun sürerken beklemesin.
    private let wordsQueue = DispatchQueue(label: "murekkep.pdfwords", qos: .userInitiated)
    private var wordsDocs: [String: PDFDocument] = [:]   // yalnızca wordsQueue'da
    private func wordsDoc(_ id: String) -> PDFDocument? {
        if let d = wordsDocs[id] { return d }
        let d = PDFDocument(url: booksDir.appendingPathComponent(id).appendingPathComponent("book.pdf"))
        wordsDocs = [:]
        if let d { wordsDocs[id] = d }
        return d
    }

    /// Sayfadaki sözcükler ve kutuları: {w, h, items:[{t, x, y, w, h}]}. Koordinatlar çizilen sayfa görüntüsüne göre
    /// 0…1 (cropBox + döndürme, sol üst köşe başlangıç; InkScheme.render ile aynı kutu). Döndürülmüş sayfada `r`
    /// (90/180/270): yazının görüntüdeki yönü. Metni olmayan sayfa: boş liste.
    static func pageWords(_ p: PDFPage) -> [String: Any] {
        var size = p.bounds(for: .cropBox).size
        if p.rotation % 180 != 0 { size = CGSize(width: size.height, height: size.width) }
        let W = size.width, H = size.height
        guard W > 0, H > 0, W.isFinite, H.isFinite else { return ["w": 0, "h": 0, "items": [[String: Any]]()] }
        let t = p.transform(for: .cropBox)   // sayfa uzayı → döndürülmüş, kırpılmış çizim uzayı (y yukarı)
        let rot = ((p.rotation % 360) + 360) % 360
        let s = (p.string ?? "") as NSString
        var items: [[String: Any]] = []
        let f = { (v: CGFloat) -> Double in (Double(v) * 10000).rounded() / 10000 }
        func add(_ text: String, _ b: CGRect) {
            let r = b.applying(t)
            guard !text.isEmpty, r.width.isFinite, r.height.isFinite, r.width > 0, r.height > 0 else { return }
            var item: [String: Any] = ["t": text, "x": f(r.minX / W), "y": f(1 - r.maxY / H), "w": f(r.width / W), "h": f(r.height / H)]
            if rot != 0 { item["r"] = rot }   // yazı yönü (saat yönünde derece): döndürülmüş sayfada sözcükler dikey
            items.append(item)
        }
        // Sözcük başına PDFSelection: characterBounds(at:) dizini page.string'le kayabiliyor (eklenen satır sonları),
        // seçim ise metinle tutarlı ve satır yüksekliğinde kutu verir. ~300 sözcüklük sayfa birkaç ms.
        let re = try? NSRegularExpression(pattern: "\\S+")
        let all = NSRange(location: 0, length: min(s.length, 60000))
        for m in re?.matches(in: s as String, range: all) ?? [] {
            if items.count >= 12000 { break }
            guard let sel = p.selection(for: m.range) else { continue }
            let lines = sel.selectionsByLine()
            if lines.count > 1 {   // satıra bölünmüş (boşluksuz satır sonu) sözcük: her satır parçası ayrı kutu
                for l in lines { add((l.string ?? "").trimmingCharacters(in: .whitespacesAndNewlines), l.bounds(for: p)) }
            } else {
                add(s.substring(with: m.range), sel.bounds(for: p))
            }
        }
        return ["w": Double(W), "h": Double(H), "items": items]
    }

    private var infoDocs: [String: PDFDocument] = [:]
    func pdfDoc(_ id: String) -> PDFDocument? {
        if let d = infoDocs[id] { return d }
        let d = PDFDocument(url: booksDir.appendingPathComponent(id).appendingPathComponent("book.pdf"))
        infoDocs = [:]   // yalnızca son açılan PDF bellekte kalsın
        if let d { infoDocs[id] = d }
        return d
    }

    /// Üst veri başlığı yoksa ilk sayfanın en büyük yazılı satırı (en çok 120 karakter).
    func pdfTitle(_ doc: PDFDocument, _ meta: String?) -> String {
        if let m = meta?.trimmingCharacters(in: .whitespacesAndNewlines), !m.isEmpty { return m }
        guard let a = doc.page(at: 0)?.attributedString, a.length > 0 else { return "" }
        let ns = a.string as NSString
        var best = "", size: CGFloat = 0
        ns.enumerateSubstrings(in: NSRange(location: 0, length: min(ns.length, 4000)), options: .byLines) { sub, r, _, _ in
            guard let sub else { return }
            let t = sub.split(whereSeparator: { $0.isWhitespace }).joined(separator: " ")
            guard t.filter({ $0.isLetter }).count >= 3, !t.lowercased().hasPrefix("arxiv:") else { return }   // arXiv kenar damgası
            var mx: CGFloat = 0
            a.enumerateAttribute(.font, in: r) { v, _, _ in if let f = v as? NSFont { mx = max(mx, f.pointSize) } }
            if best.isEmpty || mx > size + 0.5 { best = t; size = mx }
        }
        return best.count > 120 ? String(best.prefix(119)) + "…" : best
    }

    // Dile uygun sesler, en kaliteli olan başta; `preferred` varsa o en öne alınır.
    func voices(for lang: String, preferred: String?) -> [AVSpeechSynthesisVoice] {
        let p = String(lang.prefix(2)).lowercased()
        let all = AVSpeechSynthesisVoice.speechVoices().filter { $0.language.lowercased().hasPrefix(p) }
        var good = all.filter { v in !["super-compact", "speech.synthesis", "eloquence"].contains { v.identifier.contains($0) } }
        if good.isEmpty { good = all }
        good.sort { ($0.quality.rawValue, $0.language == lang ? 1 : 0) > ($1.quality.rawValue, $1.language == lang ? 1 : 0) }
        if let preferred, let i = good.firstIndex(where: { $0.identifier == preferred }) { good.insert(good.remove(at: i), at: 0) }
        return good
    }

    func speechSynthesizer(_ s: AVSpeechSynthesizer, didFinish utterance: AVSpeechUtterance) {
        toJS(["type": "spoken"])
    }

    func toJS(_ msg: [String: Any]) {
        guard Thread.isMainThread else { DispatchQueue.main.async { self.toJS(msg) }; return }
        web.evaluateJavaScript("App.native(\(jsonString(msg)))", completionHandler: nil)
    }

    // MARK: JS köprüsü

    func userContentController(_ c: WKUserContentController, didReceive message: WKScriptMessage,
                               replyHandler: @escaping (Any?, String?) -> Void) {
        guard message.frameInfo.isMainFrame,
              let body = message.body as? [String: Any], let cmd = body["cmd"] as? String else {
            replyHandler(nil, "bad message"); return
        }
        let id = body["id"] as? String ?? ""
        switch cmd {
        case "state":
            ready = true
            var reply: [String: Any] = ["settings": store.settings]
            if !pending.isEmpty {
                let urls = pending
                pending = []
                importFilesAsync(urls) { last, _ in
                    if let b = last { reply["pending"] = b }
                    reply["books"] = self.store.sorted
                    replyHandler(reply, nil)
                }
                return
            }
            reply["books"] = store.sorted
            replyHandler(reply, nil)
        case "pick":
            let p = NSOpenPanel()
            p.allowsMultipleSelection = true
            p.allowedContentTypes = bookContentTypes
            p.beginSheetModal(for: window) { r in
                if r == .OK { self.openFiles(p.urls) }
                replyHandler(true, nil)
            }
        case "update":
            if let i = store.index(id), let fields = body["fields"] as? [String: Any] {
                for (k, v) in fields where k != "id" { store.books[i][k] = v }
                store.save()
            }
            replyHandler(true, nil)
        case "remove":
            if isValidId(id), let i = store.index(id) {
                store.books.remove(at: i)
                try? fm.removeItem(at: booksDir.appendingPathComponent(id))
                store.save()
            }
            replyHandler(store.sorted, nil)
        case "settings":
            if let s = body["settings"] as? [String: Any] { store.settings = s; store.save() }
            replyHandler(true, nil)
        case "sizes":
            var out: [Int] = []
            if isValidId(id), let paths = body["paths"] as? [String] {
                let root = booksDir.appendingPathComponent(id).appendingPathComponent("content")
                let rootPath = root.standardizedFileURL.path + "/"
                for p in paths {
                    let f = root.appendingPathComponent(p).standardizedFileURL
                    let a = f.path.hasPrefix(rootPath) ? try? fm.attributesOfItem(atPath: f.path) : nil   // kitap klasörü dışı yok
                    out.append((a?[.size] as? NSNumber)?.intValue ?? 1)
                }
            }
            replyHandler(out, nil)
        case "pdfInfo":
            guard isValidId(id), let doc = pdfDoc(id) else {
                replyHandler(nil, "PDF açılamadı"); return
            }
            var outline: [[String: Any]] = []
            func walk(_ o: PDFOutline, _ level: Int) {
                for i in 0..<o.numberOfChildren {
                    guard let c = o.child(at: i) else { continue }
                    if let label = c.label, let pg = c.destination?.page {
                        outline.append(["label": label, "page": doc.index(for: pg), "level": level])
                    }
                    if outline.count < 3000 && level < 32 { walk(c, level + 1) }
                }
            }
            if let root = doc.outlineRoot { walk(root, 0) }
            let attrs = doc.documentAttributes ?? [:]
            replyHandler([
                "pages": doc.pageCount,
                "title": pdfTitle(doc, attrs[PDFDocumentAttribute.titleAttribute] as? String),
                "author": attrs[PDFDocumentAttribute.authorAttribute] as? String ?? "",
                "outline": outline,
            ], nil)
        case "pdfText":
            var text = ""
            if isValidId(id), let doc = pdfDoc(id) {
                for n in (body["pages"] as? [Int] ?? []).prefix(8) where n >= 0 && n < doc.pageCount {
                    text += (doc.page(at: n)?.string ?? "") + " "
                }
            }
            replyHandler(text, nil)
        case "pdfWords":
            // Sayfanın seçilebilir metin katmanı için sözcük kutuları (web/app.js pdfLayer). Ana iş parçacığını tutmasın.
            let page = body["page"] as? Int ?? -1
            guard isValidId(id) else { replyHandler(["w": 0, "h": 0, "items": [[String: Any]]()], nil); return }
            wordsQueue.async {
                var out: [String: Any] = ["w": 0, "h": 0, "items": [[String: Any]]()]
                if let doc = self.wordsDoc(id), page >= 0, page < doc.pageCount, let p = doc.page(at: page) {
                    out = AppDelegate.pageWords(p)
                }
                DispatchQueue.main.async { replyHandler(out, nil) }
            }
        case "pdfSearch":
            // Binlerce sayfalık PDF'te arama saniyeler sürebilir: kendi belge kopyasıyla arka planda ara.
            guard isValidId(id), let q = body["q"] as? String, !q.isEmpty else { replyHandler([[String: Any]](), nil); return }
            let gen = nextSearchGen()
            searchQueue.async {
                var hits: [[String: Any]] = []
                if gen == self.currentSearchGen(), let doc = self.searchDoc(id) {
                    for sel in doc.findString(q, withOptions: [.caseInsensitive, .diacriticInsensitive]).prefix(300) {
                        guard let pg = sel.pages.first else { continue }
                        let ctx = sel.copy() as? PDFSelection
                        ctx?.extend(atStart: 40)
                        ctx?.extend(atEnd: 50)
                        hits.append(["page": doc.index(for: pg), "hit": sel.string ?? q,
                                     "text": (ctx?.string ?? sel.string ?? q).replacingOccurrences(of: "\n", with: " ")])
                    }
                }
                DispatchQueue.main.async { replyHandler(hits, nil) }
            }
        case "external":
            if let s = body["url"] as? String, let u = URL(string: s),
               ["http", "https", "mailto"].contains(u.scheme?.lowercased() ?? "") {
                NSWorkspace.shared.open(u)
            }
            replyHandler(true, nil)
        case "theme":
            if let hex = body["paper"] as? String, hex.count == 7, let v = Int(hex.dropFirst(), radix: 16) {
                window.backgroundColor = NSColor(red: CGFloat((v >> 16) & 255) / 255, green: CGFloat((v >> 8) & 255) / 255,
                                                 blue: CGFloat(v & 255) / 255, alpha: 1)
                window.appearance = NSAppearance(named: (body["dark"] as? Bool ?? false) ? .darkAqua : .aqua)
            }
            replyHandler(true, nil)
        case "widen":
            if let vis = (window.screen ?? NSScreen.main)?.visibleFrame, window.frame.width < 1040,
               !window.styleMask.contains(.fullScreen) {
                var f = window.frame
                let w = min(1320, vis.width)
                f.origin.x = max(vis.minX, min(f.midX - w / 2, vis.maxX - w))
                f.size.width = w
                window.setFrame(f, display: true, animate: true)
            }
            replyHandler(true, nil)
        case "title":
            window.title = body["title"] as? String ?? "Mürekkep"
            replyHandler(true, nil)
        case "drag":
            if let e = NSApp.currentEvent, e.type == .leftMouseDown { window.performDrag(with: e) }
            replyHandler(true, nil)
        case "speak":
            synth.stopSpeaking(at: .immediate)
            let text = body["text"] as? String ?? ""
            if text.isEmpty { toJS(["type": "spoken"]) } else {
                let u = AVSpeechUtterance(string: text)
                u.voice = voices(for: body["lang"] as? String ?? "tr-TR", preferred: body["voice"] as? String).first
                    ?? AVSpeechSynthesisVoice(language: "tr-TR")
                let r = body["rate"] as? Double ?? 1
                let mult = r.isFinite ? max(0.6, min(1.6, r)) : 1
                u.rate = AVSpeechUtteranceDefaultSpeechRate * Float(mult)
                synth.speak(u)
            }
            replyHandler(true, nil)
        case "voices":
            replyHandler(voices(for: body["lang"] as? String ?? "tr-TR", preferred: nil).prefix(8).map {
                ["id": $0.identifier, "name": $0.name, "quality": $0.quality.rawValue, "lang": $0.language] as [String: Any]
            }, nil)
        case "stopSpeak":
            synth.stopSpeaking(at: .immediate)
            replyHandler(true, nil)
        case "flip":
            let cfg = WKSnapshotConfiguration()
            cfg.afterScreenUpdates = false
            let fwd = body["forward"] as? Bool ?? true, spread = body["spread"] as? Bool ?? false
            let dark = body["dark"] as? Bool ?? false
            let paper = window.backgroundColor ?? .white
            web.takeSnapshot(with: cfg) { img, _ in
                if let cg = img?.cgImage(forProposedRect: nil, context: nil, hints: nil) {
                    self.flip.prepare(on: self.web, image: cg, forward: fwd, spread: spread, paper: paper, dark: dark)
                }
                replyHandler(true, nil)
            }
        case "flipGo":
            flip.go()
            replyHandler(true, nil)
        case "log":
            print("JS:", body["msg"] as? String ?? "")
            replyHandler(true, nil)
        case "kvGet":
            replyHandler(store.kv[body["key"] as? String ?? ""] ?? NSNull(), nil)
        case "kvSet":
            if let k = body["key"] as? String {
                if let v = body["value"], !(v is NSNull) { store.kv[k] = v } else { store.kv.removeValue(forKey: k) }
                store.save()
            }
            replyHandler(true, nil)
        default:
            if let handler = Ext.handlers[cmd] { handler(self, body, replyHandler) } else { replyHandler(nil, "unknown command") }
        }
    }

    // Uygulama dışına çıkan gezinmeleri engelle; web bağlantılarını tarayıcıda aç.
    func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        guard let url = action.request.url else { decisionHandler(.cancel); return }
        let s = url.scheme?.lowercased() ?? ""
        if s == "ink" || s == "about" { decisionHandler(.allow); return }
        if action.navigationType == .linkActivated, ["http", "https", "mailto"].contains(s) {
            NSWorkspace.shared.open(url)
        }
        decisionHandler(.cancel)
    }

    // MARK: Menü

    @objc func menuCmd(_ sender: NSMenuItem) {
        guard let name = sender.representedObject as? String else { return }
        toJS(["type": "cmd", "name": name])
    }

    @objc func openDocument(_ sender: Any?) {
        let p = NSOpenPanel()
        p.allowsMultipleSelection = true
        p.allowedContentTypes = bookContentTypes
        p.beginSheetModal(for: window) { r in if r == .OK { self.openFiles(p.urls) } }
    }

    func buildMenu() {
        let main = NSMenu()
        func menu(_ title: String) -> NSMenu {
            let item = NSMenuItem()
            let m = NSMenu(title: title)
            item.submenu = m
            main.addItem(item)
            return m
        }
        func js(_ m: NSMenu, _ title: String, _ name: String, _ key: String, _ mods: NSEvent.ModifierFlags = .command) {
            let i = NSMenuItem(title: title, action: #selector(menuCmd(_:)), keyEquivalent: key)
            i.keyEquivalentModifierMask = mods
            i.representedObject = name
            i.target = self
            m.addItem(i)
        }
        let app = menu("Mürekkep")
        app.addItem(withTitle: "Mürekkep Hakkında", action: #selector(NSApplication.orderFrontStandardAboutPanel(_:)), keyEquivalent: "")
        app.addItem(.separator())
        js(app, "Okuma Ayarları…", "prefs", ",")
        app.addItem(.separator())
        app.addItem(withTitle: "Mürekkep'i Gizle", action: #selector(NSApplication.hide(_:)), keyEquivalent: "h")
        app.addItem(withTitle: "Çık", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")

        let file = menu("Dosya")
        let open = NSMenuItem(title: "Kitap Aç…", action: #selector(openDocument(_:)), keyEquivalent: "o")
        open.target = self
        file.addItem(open)
        js(file, "Kitaplık", "library", "l")
        file.addItem(.separator())
        file.addItem(withTitle: "Pencereyi Kapat", action: #selector(NSWindow.performClose(_:)), keyEquivalent: "w")

        let edit = menu("Düzen")
        edit.addItem(withTitle: "Geri Al", action: Selector(("undo:")), keyEquivalent: "z")
        edit.addItem(withTitle: "Yinele", action: Selector(("redo:")), keyEquivalent: "Z")
        edit.addItem(.separator())
        edit.addItem(withTitle: "Kes", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        edit.addItem(withTitle: "Kopyala", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        edit.addItem(withTitle: "Yapıştır", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        let plain = edit.addItem(withTitle: "Yapıştır ve Stili Eşle", action: #selector(NSTextView.pasteAsPlainText(_:)), keyEquivalent: "V")
        plain.keyEquivalentModifierMask = [.command, .option, .shift]
        edit.addItem(withTitle: "Tümünü Seç", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")

        let view = menu("Görünüm")
        js(view, "Yazıyı Büyüt", "bigger", "+")
        js(view, "Yazıyı Küçült", "smaller", "-")
        view.addItem(.separator())
        js(view, "İçindekiler ve Yer İmleri", "toc", "t")
        js(view, "Kitapta Ara", "search", "f")
        js(view, "Yer İmi Koy / Kaldır", "mark", "b")
        js(view, "Seçimin Altını Çiz", "highlight", "u")
        js(view, "Sesli Oku / Durdur", "speak", "r")
        view.addItem(.separator())
        js(view, "Koyu / Açık", "dark", "d")
        js(view, "İki Sayfa", "two", "2")
        js(view, "Sayfa Çevirme Animasyonu", "flash", "e")
        view.addItem(.separator())
        let fs = NSMenuItem(title: "Tam Ekran", action: #selector(NSWindow.toggleFullScreen(_:)), keyEquivalent: "f")
        fs.keyEquivalentModifierMask = [.command, .control]
        view.addItem(fs)

        if !Ext.menu.isEmpty {
            let tools = menu("Araçlar")
            for m in Ext.menu { js(tools, m.title, m.cmd, m.key) }
        }

        let go = menu("Git")
        js(go, "Sonraki Bölüm", "nextCh", String(UnicodeScalar(NSRightArrowFunctionKey)!))
        js(go, "Önceki Bölüm", "prevCh", String(UnicodeScalar(NSLeftArrowFunctionKey)!))

        NSApp.mainMenu = main
    }

    // MARK: Test yardımcıları (--snapshot)

    func runSnapshot(path: String, delay: Double, js: String?) {
        let a = CommandLine.arguments
        let flipDemo = a.firstIndex(of: "--flipdemo").flatMap { $0 + 1 < a.count ? Double(a[$0 + 1]) : nil }
        DispatchQueue.main.asyncAfter(deadline: .now() + delay) {
            let shoot = {
                self.web.evaluateJavaScript("App.debug()") { r, e in
                    print("DEBUG:", r ?? e ?? "nil")
                    self.web.takeSnapshot(with: nil) { img, _ in
                        if let r = flipDemo, let cg = img?.cgImage(forProposedRect: nil, context: nil, hints: nil),
                           let rep = self.flip.debugImage(at: CGFloat(r), base: cg),
                           let png = rep.representation(using: .png, properties: [:]) {
                            try? png.write(to: URL(fileURLWithPath: path))
                            NSApp.terminate(nil)
                            return
                        }
                        if let tiff = img?.tiffRepresentation, let rep = NSBitmapImageRep(data: tiff),
                           let png = rep.representation(using: .png, properties: [:]) {
                            try? png.write(to: URL(fileURLWithPath: path))
                        }
                        NSApp.terminate(nil)
                    }
                }
            }
            if let js {
                self.web.evaluateJavaScript(js) { _, e in
                    if let e { print("JSERR:", e.localizedDescription) }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 1.2, execute: shoot)
                }
            } else {
                shoot()
            }
        }
    }
}

let app = NSApplication.shared
let delegate = AppDelegate()
app.delegate = delegate
app.setActivationPolicy(CommandLine.arguments.contains("--snapshot") ? .accessory : .regular)   // testte klavye odağı alma
app.run()
