import Foundation
import JavaScriptCore

/// EPUB dışı e-kitap/belge biçimleri (MOBI/AZW3, FB2, CBZ/CBT, DOCX, ODT, HTML/HTMLZ, RTF…) → açılmış EPUB ağacı.
/// Dönüştürücüler saf JavaScript'tir (convert/*.js, uygulamada Contents/Resources/convert) ve burada JavaScriptCore'da,
/// içe aktarma kuyruğunda (ana iş parçacığı dışında) çalışır. Zip açma yerel: `extractArchive` (sıkıştırma bombası
/// sınırı, sembolik bağ temizliği). Sonuç ağacı kitap klasörüne bir EPUB açılmış gibi yazılır; kitap EPUB olarak açılır.
enum Converters {
    static let maxInput = 512 << 20            // dönüştürülecek en büyük dosya
    static let maxUnzipped: UInt64 = 1 << 30   // zip içinden belleğe alınacak en çok bayt
    static let maxEntries = 20_000
    static let timeLimit: Double = 60          // saniye (JavaScript çalışma süresi)

    static var dir: URL { (Bundle.main.resourceURL ?? URL(fileURLWithPath: ".")).appendingPathComponent("convert") }

    /// Yükleme sırası: index.js, yardımcılar (_*.js), sonra dönüştürücüler.
    static var scripts: [URL] {
        let all = ((try? fm.contentsOfDirectory(at: dir, includingPropertiesForKeys: nil)) ?? [])
            .filter { $0.pathExtension == "js" }.sorted { $0.lastPathComponent < $1.lastPathComponent }
        let index = all.filter { $0.lastPathComponent == "index.js" }
        let helpers = all.filter { $0.lastPathComponent.hasPrefix("_") }
        return index + helpers + all.filter { $0.lastPathComponent != "index.js" && !$0.lastPathComponent.hasPrefix("_") }
    }

    private static func makeContext() -> JSContext? {
        guard let ctx = JSContext(virtualMachine: JSVirtualMachine()) else { return nil }
        for u in scripts {
            guard let src = try? String(contentsOf: u, encoding: .utf8) else { continue }
            ctx.evaluateScript(src, withSourceURL: u)
        }
        return ctx.evaluateScript("typeof MurekkepConvert === 'object'")?.toBool() == true ? ctx : nil
    }

    /// (uzantılar — içe aktarma yönlendirmesi için hepsi, açılabilenler — seçme penceresi/Finder için)
    private static let lists: (all: [String], open: [String]) = {
        guard let ctx = makeContext() else { return ([], []) }
        let all = ctx.evaluateScript("MurekkepConvert.exts({ all: true })")?.toArray() as? [String] ?? []
        let open = ctx.evaluateScript("MurekkepConvert.exts()")?.toArray() as? [String] ?? []
        return (all, open)
    }()
    /// Seçme penceresinde gösterilecek uzantılar (noktasız; ".fb2.zip" → "zip").
    static var pickerExts: [String] {
        Array(Set(lists.open.map { String($0.split(separator: ".").last ?? "") })).filter { !$0.isEmpty }.sorted()
    }
    /// Bu dosya dönüştürücü yoluna mı gider? (EPUB/PDF/TXT/MD hiçbir zaman.)
    static func handles(_ url: URL) -> Bool {
        let n = url.lastPathComponent.lowercased()
        if ["epub", "pdf", "txt", "text", "md", "markdown"].contains(url.pathExtension.lowercased()) { return false }
        return n.hasSuffix(".zip") || lists.all.contains { n.hasSuffix($0) }
    }
    /// İzlenen klasörde kendiliğinden eklenecekler: açılabilen biçimler (genel .zip ve RAR/7z çizgi romanlar hariç).
    static func watchable(_ url: URL) -> Bool {
        let n = url.lastPathComponent.lowercased()
        return lists.open.contains { $0 != ".cbr" && $0 != ".cb7" && n.hasSuffix($0) }
    }

    struct Result { let title: String, author: String, source: String }

    private static func typedBytes(_ ctx: JSContext, _ v: JSValue) -> UnsafeBufferPointer<UInt8>? {
        let g = ctx.jsGlobalContextRef, r = v.jsValueRef
        guard JSValueGetTypedArrayType(g, r, nil) == kJSTypedArrayTypeUint8Array,
              let base = JSObjectGetTypedArrayBytesPtr(g, r, nil) else { return nil }
        let off = JSObjectGetTypedArrayByteOffset(g, r, nil), n = JSObjectGetTypedArrayByteLength(g, r, nil)
        return UnsafeBufferPointer(start: base.assumingMemoryBound(to: UInt8.self) + off, count: n)
    }
    private static func makeBytes(_ ctx: JSContext, _ d: Data) -> JSValue? {
        let g = ctx.jsGlobalContextRef
        guard let obj = JSObjectMakeTypedArray(g, kJSTypedArrayTypeUint8Array, d.count, nil) else { return nil }
        if d.count > 0, let p = JSObjectGetTypedArrayBytesPtr(g, obj, nil) {
            d.copyBytes(to: p.assumingMemoryBound(to: UInt8.self), count: d.count)
        }
        return JSValue(jsValueRef: obj, in: ctx)
    }

    /// Zip baytlarını geçici bir klasöre açar, dosyaları `Map<yol, Uint8Array>` olarak döndürür (hatada JS istisnası).
    private static func unzip(_ ctx: JSContext, _ arg: JSValue, source: URL, sourceCount: Int) -> JSValue {
        let fail: (String) -> JSValue = { msg in
            ctx.exception = JSValue(newErrorFromMessage: msg, in: ctx)
            return JSValue(undefinedIn: ctx)
        }
        guard let buf = typedBytes(ctx, arg) else { return fail("unzip: Uint8Array bekleniyor") }
        let tmp = fm.temporaryDirectory.appendingPathComponent("murekkep-conv-" + UUID().uuidString)
        defer { try? fm.removeItem(at: tmp) }
        let out = tmp.appendingPathComponent("x")
        do { try fm.createDirectory(at: out, withIntermediateDirectories: true) } catch { return fail("unzip: geçici klasör açılamadı") }
        var zipURL = source
        if buf.count != sourceCount {   // dönüştürücü iç içe bir zip açıyor: baytları dosyaya yaz
            zipURL = tmp.appendingPathComponent("in.zip")
            guard (try? Data(buffer: buf).write(to: zipURL)) != nil else { return fail("unzip: yazılamadı") }
        }
        switch extractArchive(zipURL, to: out) {
        case .tooBig: return fail("Arşiv açılınca çok büyüyor (bozuk ya da zararlı bir dosya olabilir).")
        case .failed: if (try? fm.contentsOfDirectory(atPath: out.path))?.isEmpty ?? true { return fail("Zip arşivi açılamadı (bozuk dosya).") }
        case .ok: break
        }
        guard let map = ctx.evaluateScript("new Map()") else { return fail("unzip") }
        var total: UInt64 = 0, count = 0
        let rootPath = out.standardizedFileURL.resolvingSymlinksInPath().path + "/"
        guard let en = fm.enumerator(at: out, includingPropertiesForKeys: [.isRegularFileKey, .fileSizeKey]) else { return map }
        for case let u as URL in en {
            let v = try? u.resourceValues(forKeys: [.isRegularFileKey, .fileSizeKey])
            guard v?.isRegularFile == true else { continue }
            let full = u.standardizedFileURL.resolvingSymlinksInPath().path
            guard full.hasPrefix(rootPath) else { continue }
            count += 1
            total += UInt64(v?.fileSize ?? 0)
            if count > maxEntries { return fail("Arşivde çok fazla dosya var (en çok \(maxEntries)).") }
            if total > maxUnzipped { return fail("Arşiv açılınca çok büyüyor (en çok 1 GB).") }
            // ditto adları diske ayrışık (NFD) yazabilir; dönüştürücüler ve EPUB içi bağlantılar birleşik (NFC) bekler.
            let rel = String(full.dropFirst(rootPath.count)).precomposedStringWithCanonicalMapping
            guard let d = try? Data(contentsOf: u), let arr = makeBytes(ctx, d) else { continue }
            map.invokeMethod("set", withArguments: [rel, arr])
        }
        return map
    }

    /// Yolu kitap klasörü içinde güvenli bir göreli yola çevirir ("..", mutlak yol, boş bileşen → nil).
    static func safeRelative(_ p: String) -> String? {
        let comps = p.replacingOccurrences(of: "\\", with: "/").split(separator: "/", omittingEmptySubsequences: false).map(String.init)
        guard !comps.isEmpty, !comps.contains(where: { $0.isEmpty || $0 == "." || $0 == ".." || $0.contains("\0") }) else { return nil }
        return comps.joined(separator: "/").precomposedStringWithCanonicalMapping
    }

    /// `url` dosyasını dönüştürüp EPUB ağacını `content` klasörüne yazar. Hata: Türkçe ImportError.
    static func convert(_ url: URL, data: Data, into content: URL) throws -> Result {
        let name = url.lastPathComponent
        if data.count > maxInput {
            throw ImportError(message: "Dosya dönüştürmek için çok büyük (en çok \(maxInput >> 20) MB): \(name)")
        }
        guard let ctx = makeContext() else { throw ImportError(message: "Biçim dönüştürücüleri yüklenemedi: \(name)") }
        var jsError: String?
        ctx.exceptionHandler = { _, e in jsError = e?.toString() }
        if let sym = dlsym(UnsafeMutableRawPointer(bitPattern: -2), "JSContextGroupSetExecutionTimeLimit") {   // RTLD_DEFAULT
            typealias SetLimit = @convention(c) (JSContextGroupRef, Double, OpaquePointer?, UnsafeMutableRawPointer?) -> Void
            unsafeBitCast(sym, to: SetLimit.self)(JSContextGetGroup(ctx.jsGlobalContextRef), timeLimit, nil, nil)
        }
        guard let bytes = makeBytes(ctx, data) else { throw ImportError(message: "Dosya okunamadı: \(name)") }
        let count = data.count
        // JSContext.current(): bloğun bağlamı yakalaması (kendi globaline asılı) bir döngü oluşturup bağlamı sızdırırdı.
        let unzipBlock: @convention(block) (JSValue) -> JSValue = { arg in unzip(JSContext.current() ?? arg.context, arg, source: url, sourceCount: count) }
        let logBlock: @convention(block) (String) -> Void = { if testMode { print("convert:", $0) } }
        ctx.setObject(bytes, forKeyedSubscript: "__inBytes" as NSString)
        ctx.setObject(name, forKeyedSubscript: "__inName" as NSString)
        ctx.setObject(unzipBlock, forKeyedSubscript: "__unzip" as NSString)
        ctx.setObject(logBlock, forKeyedSubscript: "__log" as NSString)
        let t0 = Date()
        ctx.evaluateScript("""
          globalThis.__res = null; globalThis.__err = null;
          MurekkepConvert.convert({ name: __inName, bytes: __inBytes, log: m => __log(String(m)),
                                    unzip: b => new Promise((ok, no) => { try { ok(__unzip(b)); } catch (e) { no(e); } }) })
            .then(r => { __res = r; }, e => { __err = String((e && e.message) || e); });
        """)
        let res = ctx.objectForKeyedSubscript("__res")
        if res == nil || res!.isNull || res!.isUndefined {
            if let e = ctx.objectForKeyedSubscript("__err"), e.isString { throw ImportError(message: e.toString()) }
            if Date().timeIntervalSince(t0) >= timeLimit - 1 || (jsError ?? "").contains("terminated") {
                throw ImportError(message: "Dönüştürme çok uzun sürdü (\(Int(timeLimit)) sn), durduruldu: \(name)")
            }
            NSLog("convert %@: %@", name, jsError ?? "sonuç yok")
            throw ImportError(message: "Bu dosya dönüştürülemedi: \(name)")
        }
        let r = res!
        guard let files = r.objectForKeyedSubscript("files"),
              let keys = ctx.evaluateScript("[...__res.files.keys()]")?.toArray() as? [String] else {
            throw ImportError(message: "Bu dosya dönüştürülemedi: \(name)")
        }
        for k in keys {
            guard let rel = safeRelative(k), let v = files.invokeMethod("get", withArguments: [k]) else { continue }
            let dst = content.appendingPathComponent(rel)
            try fm.createDirectory(at: dst.deletingLastPathComponent(), withIntermediateDirectories: true)
            if v.isString {
                try Data((v.toString() ?? "").utf8).write(to: dst)
            } else if let b = typedBytes(ctx, v) {
                try Data(buffer: b).write(to: dst)
            }
        }
        guard fm.fileExists(atPath: content.appendingPathComponent("META-INF/container.xml").path) else {
            throw ImportError(message: "Bu dosya dönüştürülemedi: \(name)")
        }
        let str: (String) -> String = { r.objectForKeyedSubscript($0).flatMap { $0.isString ? $0.toString() : nil } ?? "" }
        let ext = ctx.evaluateScript("MurekkepConvert.extOf(__inName)")?.toString() ?? ""
        var source = ext.replacingOccurrences(of: ".zip", with: "").replacingOccurrences(of: ".", with: "").uppercased()
        if source.isEmpty || ext == ".zip" { source = str("format").uppercased() }
        if source == "FBZ" { source = "FB2" }
        return Result(title: str("title"), author: str("author"), source: source)
    }
}
