// Klasör izleme: seçilen klasöre bırakılan kitaplar rafa kendiliğinden eklenir.
//
// kv["watch.path"]     izlenen klasörün yolu (yoksa izleme kapalı)
// kv["watch.seen"]     yol → {m: değişiklik zamanı, s: boyut, id?: kitap kimliği, a?: bu taramayla eklendi}
// kv["watch.lastScan"] son taramanın zamanı (epoch saniye)
import Cocoa
import CoreServices

enum WatchExt {
    static let bookExts: Set<String> = ["epub", "pdf", "txt", "md"]
    static let partialExts: Set<String> = ["download", "crdownload", "part", "partial"]
    static let maxDepth = 3            // alt klasör derinliği
    static let maxEntries = 100_000    // tek taramada bakılacak en çok öğe
    static let settle = 2.0            // bu kadar saniyedir değişmeyen dosya "inmiş" sayılır
    static let debounce = 1.5

    // Hepsi ana iş parçacığında kullanılır.
    static weak var app: AppDelegate?
    static var stream: FSEventStreamRef?
    static var root = ""               // FSEvents'in bildirdiği biçimde (gerçek) kök yol
    static var gen = 0                 // klasör her değiştiğinde artar; eski taramalar kendini iptal eder
    static var scanning = false
    static var again = false
    static var waiters: [ExtReply] = []
    static var pendingWork: DispatchWorkItem?
    static var firstEvent: Date?
    static let queue = DispatchQueue(label: "murekkep.watch", qos: .utility)

    static func register() {
        Ext.handlers["watchStatus"] = { app, _, reply in reply(status(app), nil) }
        Ext.handlers["watchScan"] = { app, _, reply in scan(app, reply) }
        Ext.handlers["watchSet"] = { app, body, reply in
            let p = (body["path"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            if p.isEmpty { setPath(app, nil); reply(status(app), nil); return }
            let url = URL(fileURLWithPath: (p as NSString).expandingTildeInPath).standardizedFileURL
            var isDir: ObjCBool = false
            guard fm.fileExists(atPath: url.path, isDirectory: &isDir), isDir.boolValue else {
                reply(nil, "Klasör bulunamadı: \(p)"); return
            }
            setPath(app, canonical(url.path))
            scan(app, reply)
        }
        Ext.handlers["watchPick"] = { app, _, reply in
            let p = NSOpenPanel()
            p.canChooseDirectories = true
            p.canChooseFiles = false
            p.allowsMultipleSelection = false
            p.canCreateDirectories = true
            p.prompt = "İzle"
            p.message = "İzlenecek klasörü seç: içine bırakılan kitaplar rafa eklenir."
            if let cur = path(app) { p.directoryURL = URL(fileURLWithPath: cur) }
            p.beginSheetModal(for: app.window) { r in
                guard r == .OK, let url = p.url else { reply(status(app), nil); return }
                setPath(app, canonical(url.path))
                scan(app, reply)
            }
        }
        Ext.menu.append((title: "İzlenen Klasör…", cmd: "watch", key: ""))
        Ext.launch.append { app in
            WatchExt.app = app
            NotificationCenter.default.addObserver(forName: NSApplication.didBecomeActiveNotification, object: nil, queue: .main) { _ in
                if WatchExt.app.flatMap({ path($0) }) != nil { schedule(debounce) }
            }
            if let p = path(app) {
                startStream(p)
                schedule(0.8)   // arayüz yüklenirken ilk tarama
            }
        }
    }

    // MARK: Durum

    static func path(_ app: AppDelegate) -> String? {
        guard let p = app.store.kv["watch.path"] as? String, !p.isEmpty else { return nil }
        return p
    }

    /// Gerçek yol (sembolik bağlar çözülmüş): dosya sistemi olayları ve dolaşım bu biçimi kullanır.
    static func canonical(_ p: String) -> String {
        guard let real = realpath(p, nil) else { return p }
        defer { free(real) }
        return String(cString: real)
    }

    static func seenMap(_ app: AppDelegate) -> [String: [String: Any]] {
        app.store.kv["watch.seen"] as? [String: [String: Any]] ?? [:]
    }

    static func isDirectory(_ path: String) -> Bool {
        var isDir: ObjCBool = false
        return FileManager.default.fileExists(atPath: path, isDirectory: &isDir) && isDir.boolValue
    }

    static func status(_ app: AppDelegate) -> [String: Any] {
        guard let p = path(app) else {
            return ["path": NSNull(), "display": "", "exists": false, "count": 0, "lastScan": NSNull(), "scanning": false]
        }
        let ids = Set(app.store.books.compactMap { $0["id"] as? String })
        let prefix = p.hasSuffix("/") ? p : p + "/"
        var mine = Set<String>()
        for (file, rec) in seenMap(app) where file.hasPrefix(prefix) {
            if rec["a"] as? Bool == true, let id = rec["id"] as? String, ids.contains(id) { mine.insert(id) }
        }
        return [
            "path": p,
            "display": (p as NSString).abbreviatingWithTildeInPath,
            "exists": isDirectory(p),
            "count": mine.count,
            "lastScan": app.store.kv["watch.lastScan"] as? Double ?? NSNull(),
            "scanning": scanning,
        ]
    }

    static func setPath(_ app: AppDelegate, _ p: String?) {
        WatchExt.app = app
        gen += 1
        stopStream()
        pendingWork?.cancel(); pendingWork = nil; firstEvent = nil
        if let p {
            if p != path(app) { app.store.kv.removeValue(forKey: "watch.lastScan") }
            app.store.kv["watch.path"] = p
            startStream(p)
        } else {
            app.store.kv.removeValue(forKey: "watch.path")
            app.store.kv.removeValue(forKey: "watch.lastScan")
        }
        app.store.save()
    }

    // MARK: İzleme (FSEvents)

    static func startStream(_ p: String) {
        stopStream()
        root = canonical(p)
        let cb: FSEventStreamCallback = { _, _, count, paths, flags, _ in
            let list = unsafeBitCast(paths, to: NSArray.self) as? [String] ?? []
            var hit = list.isEmpty
            for i in 0..<count where !hit {
                let f = Int(flags[i])
                if f & (kFSEventStreamEventFlagRootChanged | kFSEventStreamEventFlagMustScanSubDirs | kFSEventStreamEventFlagMount | kFSEventStreamEventFlagUnmount) != 0 { hit = true }
                else if i < list.count, WatchExt.relevant(list[i]) { hit = true }
            }
            if hit { WatchExt.schedule(WatchExt.debounce) }
        }
        let flags = UInt32(kFSEventStreamCreateFlagUseCFTypes | kFSEventStreamCreateFlagWatchRoot)
        guard let s = FSEventStreamCreate(nil, cb, nil, [p] as CFArray,
                                          FSEventStreamEventId(kFSEventStreamEventIdSinceNow), 0.3, flags) else { return }
        FSEventStreamSetDispatchQueue(s, DispatchQueue.main)
        if FSEventStreamStart(s) { stream = s } else { FSEventStreamInvalidate(s); FSEventStreamRelease(s) }
    }

    static func stopStream() {
        guard let s = stream else { return }
        FSEventStreamStop(s); FSEventStreamInvalidate(s); FSEventStreamRelease(s)
        stream = nil
    }

    /// Olay, taranan derinlikte ve gizli olmayan bir yerde mi? (Büyük klasörlerde gereksiz taramayı önler.)
    static func relevant(_ p: String) -> Bool {
        let path = p.hasSuffix("/") ? String(p.dropLast()) : p
        if path == root { return true }
        guard path.hasPrefix(root + "/") else { return true }   // yol biçimi tutmadıysa güvenli taraf: tara
        let sup = canonical(supportDir.path)
        if path == sup || path.hasPrefix(sup + "/") { return false }
        let parts = path.dropFirst(root.count + 1).split(separator: "/")
        if parts.count > maxDepth + 1 { return false }
        return !parts.contains { $0.hasPrefix(".") || partialExts.contains(($0 as NSString).pathExtension.lowercased()) && $0 != parts.last }
    }

    /// Gecikmeli (birleştirilmiş) tarama. Sürekli olay gelse bile en geç ~10 sn'de bir çalışır.
    static func schedule(_ delay: Double) {
        guard let app, path(app) != nil else { return }
        if scanning { again = true; return }
        let now = Date()
        if firstEvent == nil { firstEvent = now }
        var d = delay
        if let f = firstEvent, now.timeIntervalSince(f) > 10 { d = 0.1 }
        pendingWork?.cancel()
        let w = DispatchWorkItem {
            pendingWork = nil
            if let app = WatchExt.app { scan(app, nil) }
        }
        pendingWork = w
        DispatchQueue.main.asyncAfter(deadline: .now() + d, execute: w)
    }

    // MARK: Tarama

    struct Found { let path: String; let m: Double; let s: Int }

    static func scan(_ app: AppDelegate, _ done: ExtReply?) {
        WatchExt.app = app
        guard let p = path(app) else { done?(status(app), nil); return }
        if let done { waiters.append(done) }
        if scanning { again = true; return }
        scanning = true; again = false
        pendingWork?.cancel(); pendingWork = nil; firstEvent = nil
        let g = gen
        let seen = seenMap(app)
        let skipDir = canonical(supportDir.path)

        queue.async {
            let lfm = FileManager()
            let exists = isDirectory(p)
            var found: [Found] = []
            var present = Set<String>()
            var retry: Double?
            var complete = true
            if exists, let en = lfm.enumerator(at: URL(fileURLWithPath: p),
                    includingPropertiesForKeys: [.isRegularFileKey, .isDirectoryKey, .fileSizeKey, .contentModificationDateKey],
                    options: [.skipsHiddenFiles, .skipsPackageDescendants], errorHandler: { _, _ in true }) {
                var n = 0
                let now = Date().timeIntervalSince1970
                for case let url as URL in en {
                    n += 1
                    if n > maxEntries { complete = false; break }
                    let ext = url.pathExtension.lowercased()
                    let v = try? url.resourceValues(forKeys: [.isRegularFileKey, .isDirectoryKey, .fileSizeKey, .contentModificationDateKey])
                    if v?.isDirectory == true {
                        if en.level > maxDepth || partialExts.contains(ext) || bookExts.contains(ext) || url.path == skipDir { en.skipDescendants() }
                        continue
                    }
                    guard v?.isRegularFile == true, bookExts.contains(ext) || Converters.watchable(url) else { continue }
                    let path = url.path
                    present.insert(path)
                    let size = v?.fileSize ?? 0
                    if size == 0 { continue }                                   // henüz yazılmamış
                    let m = v?.contentModificationDate?.timeIntervalSince1970 ?? 0
                    let age = now - m
                    if age >= 0 && age < settle { retry = min(retry ?? settle, settle - age); continue }   // hâlâ iniyor olabilir
                    if let r = seen[path], let rm = r["m"] as? Double, abs(rm - m) < 0.001, (r["s"] as? NSNumber)?.intValue == size { continue }
                    found.append(Found(path: path, m: m, s: size))
                }
            }
            DispatchQueue.main.async {
                guard let app = WatchExt.app else { scanning = false; return }
                guard g == gen else { finish(app, g, added: 0, failed: 0, retry: nil); return }
                // Klasörden silinen dosyaların kaydını at (depo büyümesin).
                if exists && complete && !present.isEmpty {
                    var s = seenMap(app)
                    let prefix = p.hasSuffix("/") ? p : p + "/"
                    let gone = s.keys.filter { $0.hasPrefix(prefix) && !present.contains($0) }
                    if !gone.isEmpty { gone.forEach { s.removeValue(forKey: $0) }; app.store.kv["watch.seen"] = s }
                }
                importBatch(app, g, found, 0, added: 0, failed: 0, retry: retry)
            }
        }
    }

    /// Dosyaları sırayla içe aktarır: okuma/çıkarma içe aktarma kuyruğunda, rafa ekleme ana iş parçacığında (arayüz donmasın).
    static func importBatch(_ app: AppDelegate, _ g: Int, _ files: [Found], _ start: Int, added: Int, failed: Int, retry: Double?) {
        guard g == gen else { finish(app, g, added: added, failed: failed, retry: nil); return }
        guard start < files.count else { finish(app, g, added: added, failed: failed, retry: retry); return }
        let f = files[start]
        let known = Set(app.store.books.compactMap { $0["id"] as? String })
        importQueue.async {
            // importFiles yerine doğrudan prepare/commit: arka plan taramasında hata bildirimi (toast) gösterme.
            let prepared = Result { try prepareBook(URL(fileURLWithPath: f.path), known: known) }
            DispatchQueue.main.async {
                guard g == gen else {
                    // İzleme bu arada değişti/kapandı: rafa ekleme; yeni çıkarılmış klasörü artık bırakma.
                    if case .success(let pb) = prepared, !pb.reused, app.store.index(pb.id) == nil {
                        importQueue.async { try? fm.removeItem(at: booksDir.appendingPathComponent(pb.id)) }
                    }
                    finish(app, g, added: added, failed: failed, retry: nil)
                    return
                }
                var added = added, failed = failed
                var rec: [String: Any] = ["m": f.m, "s": f.s]
                let before = app.store.books.count
                let opened = Dictionary(app.store.books.compactMap { b -> (String, Any)? in
                    guard let id = b["id"] as? String, let o = b["opened"] else { return nil }
                    return (id, o)
                }, uniquingKeysWith: { a, _ in a })
                do {
                    let entry = try commitBook(try prepared.get(), store: app.store)
                    if let id = entry["id"] as? String {
                        rec["id"] = id
                        if app.store.books.count > before {
                            rec["a"] = true; added += 1
                        } else if let o = opened[id], let k = app.store.index(id) {
                            app.store.books[k]["opened"] = o   // zaten raftaydı: sıralamasını bozma
                        }
                    }
                } catch {
                    rec["err"] = true; failed += 1
                }
                var seen = seenMap(app)
                seen[f.path] = rec
                app.store.kv["watch.seen"] = seen
                app.store.save()
                importBatch(app, g, files, start + 1, added: added, failed: failed, retry: retry)
            }
        }
    }

    static func finish(_ app: AppDelegate, _ g: Int, added: Int, failed: Int, retry: Double?) {
        scanning = false
        let current = g == gen && path(app) != nil
        if current { app.store.kv["watch.lastScan"] = Date().timeIntervalSince1970 }
        app.store.save()
        var st = status(app)
        st["added"] = added
        st["failed"] = failed
        if added > 0 { app.toJS(["type": "added", "count": added]) }   // çekirdek rafı yeniler
        var msg = st; msg["type"] = "watch"
        app.toJS(msg)
        let w = waiters; waiters = []
        w.forEach { $0(st, nil) }
        if path(app) != nil {
            if again || !current { again = false; schedule(0.3) }
            else if let retry { schedule(retry + 0.2) }
        }
        again = false
    }
}
