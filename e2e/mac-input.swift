import AppKit

let arguments = CommandLine.arguments
switch arguments.dropFirst().first {
case "move":
  let point = CGPoint(x: Double(arguments[2])!, y: Double(arguments[3])!)
  CGEvent(mouseEventSource: nil, mouseType: .mouseMoved, mouseCursorPosition: point, mouseButton: .left)!.post(tap: .cghidEventTap)
  usleep(120_000)
case "click":
  let point = CGPoint(x: Double(arguments[2])!, y: Double(arguments[3])!)
  for type in [CGEventType.mouseMoved, .leftMouseDown, .leftMouseUp] {
    CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)!.post(tap: .cghidEventTap)
    usleep(120_000)
  }
case "screenshot":
  for isDown in [true, false] {
    let key = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 20, keyDown: isDown)!
    key.flags = [.maskCommand, .maskShift]
    key.post(tap: .cghidEventTap)
    usleep(80_000)
  }
case "command-q":
  for isDown in [true, false] {
    let key = CGEvent(keyboardEventSource: CGEventSource(stateID: .hidSystemState), virtualKey: 12, keyDown: isDown)!
    key.flags = .maskCommand
    key.post(tap: .cghidEventTap)
    usleep(80_000)
  }
case "windows":
  let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly, .excludeDesktopElements], kCGNullWindowID) as! [[String: Any]]
  let rows = windows.map { window -> [String: Any] in
    ["pid": window[kCGWindowOwnerPID as String]!, "app": window[kCGWindowOwnerName as String] ?? "", "layer": window[kCGWindowLayer as String]!, "bounds": window[kCGWindowBounds as String]!]
  }
  print(String(data: try! JSONSerialization.data(withJSONObject: rows), encoding: .utf8)!)
default:
  print(NSWorkspace.shared.frontmostApplication?.localizedName ?? "")
}
