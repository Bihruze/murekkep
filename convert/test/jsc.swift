// JavaScriptCore sınaması: swift convert/test/jsc.swift <convert klasörü> dosya…
// convert/index.js + _epub.js + mobi.js + fb2.js'i bir JSContext'te çalıştırır (DOM, TextDecoder, fetch yok).
import Foundation
import JavaScriptCore

let args = CommandLine.arguments
let dir = URL(fileURLWithPath: args[1])
let ctx = JSContext()!
ctx.exceptionHandler = { _, e in print("JS istisnası:", e?.toString() ?? "?") }
let log: @convention(block) (String) -> Void = { print("   log:", $0) }
ctx.setObject(log, forKeyedSubscript: "nativeLog" as NSString)
for f in ["index.js", "_epub.js", "mobi.js", "fb2.js", "test/digest.js"] {
    ctx.evaluateScript(try! String(contentsOf: dir.appendingPathComponent(f), encoding: .utf8), withSourceURL: dir.appendingPathComponent(f))
}
print("TextDecoder:", ctx.evaluateScript("typeof TextDecoder")!.toString()!, "· DOMParser:", ctx.evaluateScript("typeof DOMParser")!.toString()!,
      "· biçimler:", ctx.evaluateScript("MurekkepConvert.exts().join(' ')")!.toString()!)
for p in args.dropFirst(2) {
    let data = try! Data(contentsOf: URL(fileURLWithPath: p))
    let t0 = Date()
    // Baytları doğrudan bir Uint8Array'e kopyala
    let arr = ctx.evaluateScript("new Uint8Array(\(data.count))")!
    let ref = arr.jsValueRef
    let ptr = JSObjectGetTypedArrayBytesPtr(ctx.jsGlobalContextRef, ref, nil)!.assumingMemoryBound(to: UInt8.self)
    data.copyBytes(to: ptr, count: data.count)
    ctx.setObject(arr, forKeyedSubscript: "inBytes" as NSString)
    ctx.setObject((p as NSString).lastPathComponent, forKeyedSubscript: "inName" as NSString)
    ctx.evaluateScript("""
      globalThis.result = null;
      MurekkepConvert.convert({ name: inName, bytes: inBytes, unzip: () => Promise.reject(new Error('zip yok')), log: nativeLog })
        .then(r => { result = 'OK   ' + inName + ' [' + r.format + '] "' + r.title + '" / ' + r.author + ' — ' + murekkepDigest(r.files); },
              e => { result = 'HATA ' + inName + ': ' + e.message; });
    """)
    // Mikro görevler evaluateScript dönüşünde boşaltılır.
    print(ctx.evaluateScript("result")!.toString()!, String(format: "(%.0f ms)", Date().timeIntervalSince(t0) * 1000))
}
