import Foundation
import JavaScriptCore
import UIKit

/// Runs the bundled wireframe and HTML drawing engine (`DrawingRenderer.generated.js`) inside
/// Apple's system `JavaScriptCore` on demand, freeing the entire `JSContext` whenever no drawing
/// screens are open, after 60 seconds idle, on backgrounding, or under memory pressure.
enum DrawingOfflineRenderer {
  private static let queue = DispatchQueue(label: "com.unlikeotherai.nessie.drawing-jsc", qos: .userInitiated)
  private static var context: JSContext?
  private static var activeScreens: Set<String> = []
  private static var idleWorkItem: DispatchWorkItem?
  private static var observersInstalled = false

  @MainActor
  static func install() {
    installObserversIfNeeded()
    DrawingReader.send = { request in
      guard let id = request["id"] as? String, let payload = request["request"] as? String else { return }
      queue.async {
        let reply = evaluate(payload)
        DrawingReader.receive(id, reply)
      }
    }
    DrawingReader.connect(true)
  }

  static func releaseContext() {
    queue.async {
      releaseContextLocked()
    }
  }

  @MainActor
  private static func installObserversIfNeeded() {
    guard !observersInstalled else { return }
    observersInstalled = true
    let center = NotificationCenter.default
    _ = center.addObserver(forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main) { _ in
      releaseContext()
    }
    _ = center.addObserver(forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main) { _ in
      releaseContext()
    }
  }

  private static func releaseContextLocked() {
    idleWorkItem?.cancel()
    idleWorkItem = nil
    activeScreens.removeAll(keepingCapacity: false)
    context = nil
  }

  private static func scheduleIdleReleaseLocked() {
    idleWorkItem?.cancel()
    let item = DispatchWorkItem {
      if activeScreens.isEmpty { releaseContextLocked() }
    }
    idleWorkItem = item
    queue.asyncAfter(deadline: .now() + 60, execute: item)
  }

  private static func acquireContextLocked() -> JSContext? {
    if let existing = context { return existing }
    guard let ctx = JSContext(),
          let url = nativeStrings.url(forResource: "DrawingRenderer.generated", withExtension: "js"),
          let source = try? String(contentsOf: url, encoding: .utf8)
    else { return nil }
    let uuid: @convention(block) () -> String = { UUID().uuidString.lowercased() }
    let crypto = JSValue(newObjectIn: ctx)
    crypto?.setObject(uuid, forKeyedSubscript: "randomUUID" as NSString)
    ctx.setObject(crypto, forKeyedSubscript: "crypto" as NSString)
    ctx.evaluateScript("globalThis.structuredClone ??= value => JSON.parse(JSON.stringify(value))")
    ctx.evaluateScript(source, withSourceURL: url)
    guard ctx.exception == nil else { return nil }
    context = ctx
    return ctx
  }

  private static func evaluate(_ requestJSON: String) -> String {
    let parsed = (try? JSONSerialization.jsonObject(with: Data(requestJSON.utf8))) as? [String: Any]
    let action = parsed?["action"] as? String ?? ""
    let screen = parsed?["screen"] as? String ?? ""

    if action == "leave" {
      if !screen.isEmpty { activeScreens.remove(screen) }
      if activeScreens.isEmpty {
        releaseContextLocked()
        return #"{"value":null}"#
      }
      if let ctx = context {
        _ = ctx.objectForKeyedSubscript("DrawingRenderer")?.invokeMethod("run", withArguments: [requestJSON])
      }
      scheduleIdleReleaseLocked()
      return #"{"value":null}"#
    }

    if !screen.isEmpty && (action == "openWireframe" || action == "openHtml") {
      activeScreens.insert(screen)
    }

    guard let ctx = acquireContextLocked() else { return "{}" }
    defer { scheduleIdleReleaseLocked() }
    ctx.exception = nil
    guard let result = ctx.objectForKeyedSubscript("DrawingRenderer")?
            .invokeMethod("run", withArguments: [requestJSON]),
          ctx.exception == nil,
          let text = result.toString(),
          !result.isUndefined,
          !result.isNull
    else { return "{}" }
    return text
  }
}
