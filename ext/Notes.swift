import Cocoa
import UniformTypeIdentifiers

// Notlar: Markdown dışa aktarma (kaydetme penceresi) ve panoya kopyalama.
enum NotesExt {
    static func register() {
        // JS: App.api('notesExport', {name, text, path?}) → {ok, path} | {ok:false, cancelled|error}
        // `path` verilirse pencere açılmadan doğrudan oraya yazar — yalnızca başsız test kipinde (--snapshot);
        // yoksa sayfaya sızan bir betik diskte istediği dosyanın üstüne yazabilirdi.
        Ext.handlers["notesExport"] = { app, body, reply in
            let text = body["text"] as? String ?? ""
            func write(_ url: URL) {
                do {
                    try text.write(to: url, atomically: true, encoding: .utf8)
                    reply(["ok": true, "path": url.path], nil)
                } catch {
                    reply(["ok": false, "error": error.localizedDescription], nil)
                }
            }
            if testMode, let p = body["path"] as? String, !p.isEmpty {
                write(URL(fileURLWithPath: (p as NSString).expandingTildeInPath))
                return
            }
            var name = (body["name"] as? String ?? "").trimmingCharacters(in: .whitespacesAndNewlines)
            for bad in ["/", ":", "\n", "\r", "\0"] { name = name.replacingOccurrences(of: bad, with: " ") }
            if name.isEmpty { name = "notlar.md" }
            if !name.lowercased().hasSuffix(".md") { name += ".md" }

            let panel = NSSavePanel()
            panel.title = "Notları dışa aktar"
            panel.prompt = "Kaydet"
            panel.nameFieldStringValue = name
            panel.canCreateDirectories = true
            panel.isExtensionHidden = false
            if let md = UTType(filenameExtension: "md") { panel.allowedContentTypes = [md] }
            panel.beginSheetModal(for: app.window) { r in
                if r == .OK, let url = panel.url { write(url) } else { reply(["ok": false, "cancelled": true], nil) }
            }
        }

        // JS: App.api('notesCopy', {text}) → {ok}
        Ext.handlers["notesCopy"] = { _, body, reply in
            let pb = NSPasteboard.general
            pb.clearContents()
            reply(["ok": pb.setString(body["text"] as? String ?? "", forType: .string)], nil)
        }
    }
}
