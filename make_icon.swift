import Cocoa

let out = CommandLine.arguments[1]
let px = 1024
let rep = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: px, pixelsHigh: px, bitsPerSample: 8, samplesPerPixel: 4,
                           hasAlpha: true, isPlanar: false, colorSpaceName: .deviceRGB, bytesPerRow: 0, bitsPerPixel: 0)!
NSGraphicsContext.current = NSGraphicsContext(bitmapImageRep: rep)

let ink = NSColor(red: 0.09, green: 0.09, blue: 0.085, alpha: 1)
let paper = NSColor(red: 0.894, green: 0.886, blue: 0.855, alpha: 1)
let body = NSRect(x: 100, y: 100, width: 824, height: 824)
let shape = NSBezierPath(roundedRect: body, xRadius: 186, yRadius: 186)
ink.setFill()
shape.fill()
paper.setFill()
NSBezierPath(roundedRect: body.insetBy(dx: 26, dy: 26), xRadius: 162, yRadius: 162).fill()

let font = NSFont(name: "Charter-Bold", size: 520) ?? NSFont(name: "Georgia-Bold", size: 520)!
let str = NSAttributedString(string: "M", attributes: [.font: font, .foregroundColor: ink])
let size = str.size()
str.draw(at: NSPoint(x: 512 - size.width / 2, y: 560 - size.height / 2))
ink.setFill()
NSRect(x: 290, y: 270, width: 444, height: 16).fill()
NSRect(x: 290, y: 226, width: 300, height: 16).fill()

NSGraphicsContext.current = nil
try! rep.representation(using: .png, properties: [:])!.write(to: URL(fileURLWithPath: out))
