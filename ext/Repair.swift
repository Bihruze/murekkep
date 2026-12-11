import Cocoa

/// Eksik açılmış bir EPUB'ı özgün dosyasından yeniden çıkarır (JS: App.api('reextract', {id})).
enum RepairExt {
    static func register() {
        Ext.handlers["reextract"] = { app, body, reply in
            guard let id = body["id"] as? String, isValidId(id), let i = app.store.index(id),
                  let path = app.store.books[i]["path"] as? String, fm.fileExists(atPath: path) else { reply(false, nil); return }
            let content = booksDir.appendingPathComponent(id).appendingPathComponent("content")
            let p = Process()
            p.executableURL = URL(fileURLWithPath: "/usr/bin/ditto")
            p.arguments = ["-x", "-k", path, content.path]
            p.standardInput = FileHandle.nullDevice
            p.standardOutput = FileHandle.nullDevice
            p.standardError = FileHandle.nullDevice
            do { try p.run() } catch { reply(false, nil); return }
            p.waitUntilExit()
            reply(p.terminationStatus == 0, nil)
        }
    }
}
