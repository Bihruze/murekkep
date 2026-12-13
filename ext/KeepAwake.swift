import Cocoa
import IOKit.pwr_mgt

// Okurken ekranı açık tut: web/features/keepawake.js, okuma sürerken App.api('keepAwake', {on: true}),
// bitince {on: false} gönderir (yalnızca durum değişince). Burada tek bir IOPM iddiası tutulur:
// PreventUserIdleDisplaySleep ekranın kararmasını, ekran koruyucuyu ve boşta kilitlenmeyi engeller.
// Pencere simge durumuna küçültülünce iddia bırakılır, geri açılınca (hâlâ isteniyorsa) yeniden alınır; çıkışta bırakılır.
enum KeepAwakeExt {
    static var wanted = false
    static var assertion: IOPMAssertionID = 0
    static var held: Bool { assertion != 0 }

    static func acquire() {
        guard !held else { return }
        var id: IOPMAssertionID = 0
        let r = IOPMAssertionCreateWithName(kIOPMAssertionTypePreventUserIdleDisplaySleep as CFString,
                                            IOPMAssertionLevel(kIOPMAssertionLevelOn), "Mürekkep: okuma" as CFString, &id)
        if r == kIOReturnSuccess { assertion = id }
    }

    static func release() {
        guard held else { return }
        IOPMAssertionRelease(assertion)
        assertion = 0
    }

    static func sync(_ app: AppDelegate) {
        if wanted && !(app.window?.isMiniaturized ?? false) { acquire() } else { release() }
    }

    static func register() {
        Ext.handlers["keepAwake"] = { app, body, reply in
            wanted = body["on"] as? Bool ?? false
            sync(app)
            reply(["supported": true, "held": held], nil)
        }
        Ext.launch.append { app in
            let nc = NotificationCenter.default
            nc.addObserver(forName: NSWindow.didMiniaturizeNotification, object: app.window, queue: .main) { _ in release() }
            nc.addObserver(forName: NSWindow.didDeminiaturizeNotification, object: app.window, queue: .main) { _ in sync(app) }
            nc.addObserver(forName: NSApplication.willTerminateNotification, object: nil, queue: .main) { _ in wanted = false; release() }
        }
    }
}
