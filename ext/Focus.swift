import Cocoa

// Odak modu: Araçlar menüsüne "Odak Modu" (⌘J) ekler; işi web/features/focus.js yapar ('cmd' olayı: "focus").
enum FocusExt {
    static func register() {
        Ext.menu.append((title: "Odak Modu", cmd: "focus", key: "j"))
    }
}
