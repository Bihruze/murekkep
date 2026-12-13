// Eklenti kayıt defteri: her özellik kendi ext/<Ad>.swift dosyasında yaşar ve buraya kaydolur.
import Cocoa

typealias ExtReply = (Any?, String?) -> Void
typealias ExtHandler = (AppDelegate, [String: Any], @escaping ExtReply) -> Void

enum Ext {
    /// JS'ten `api('komut', {...})` ile çağrılan yerel işleyiciler.
    static var handlers: [String: ExtHandler] = [:]
    /// Pencere kurulduktan sonra bir kez çalışır.
    static var launch: [(AppDelegate) -> Void] = []
    /// "Araçlar" menüsüne eklenir; seçilince JS tarafında 'cmd' olayı `cmd` adıyla tetiklenir.
    static var menu: [(title: String, cmd: String, key: String)] = []
}

func registerExtensions() {
    DictExt.register()
    NotesExt.register()
    FocusExt.register()
    ShelvesExt.register()
    StatsExt.register()
    WatchExt.register()
    RepairExt.register()
    AitrExt.register()
    FreeDictExt.register()
    KeepAwakeExt.register()
}
