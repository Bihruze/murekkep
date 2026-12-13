import Cocoa

/// Eksik açılmış bir EPUB'ı özgün dosyasından yeniden çıkarır (JS: App.api('reextract', {id})).
/// Çıkarma içe aktarmayla aynı korumalarla (boyut/süre sınırı, sembolik bağ temizliği) ve arka planda yapılır.
enum RepairExt {
    static func register() {
        Ext.handlers["reextract"] = { app, body, reply in
            guard let id = body["id"] as? String, isValidId(id), let i = app.store.index(id),
                  app.store.books[i]["format"] as? String == "epub",
                  app.store.books[i]["source"] == nil,   // dönüştürülmüş kitap: özgün dosya zip/EPUB değil
                  let path = app.store.books[i]["path"] as? String, fm.fileExists(atPath: path) else { reply(false, nil); return }
            let content = booksDir.appendingPathComponent(id).appendingPathComponent("content")
            importQueue.async {
                let ok = extractArchive(URL(fileURLWithPath: path), to: content) == .ok
                DispatchQueue.main.async { reply(ok, nil) }
            }
        }
    }
}
