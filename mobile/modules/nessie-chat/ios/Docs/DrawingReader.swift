import Foundation

/// Pages made elsewhere (a wireframe, an HTML file) are read by the app's JavaScript, which already holds the
/// wireframe engine: one request goes out and one answer comes back, and `NessieDrawnPage` draws it. Nothing in such
/// a page is run. `mobile/src/core/services/drawing/service.ts` is the other half.
@MainActor enum DrawingReader {
  enum Failure: Error { case unavailable }

  /// Hands one request to JavaScript. The module sets it while it is alive.
  static var send: (([String: Any]) -> Void)?
  private static var connected = false
  private static var waiting: [String: CheckedContinuation<String, Error>] = [:]

  static func connect(_ value: Bool) {
    connected = value
    guard !value else { return }
    let pending = waiting
    waiting.removeAll()
    for continuation in pending.values { continuation.resume(throwing: Failure.unavailable) }
  }

  nonisolated static func receive(_ id: String, _ json: String) {
    DispatchQueue.main.async {
      MainActor.assumeIsolated { waiting.removeValue(forKey: id)?.resume(returning: json) }
    }
  }

  private struct Envelope<Value: Decodable>: Decodable { let value: Value? }

  /// Nil when there is nothing to answer about. A page that could not be read throws.
  static func ask<Value: Decodable & Sendable>(_ request: [String: Any], for type: Value.Type) async throws -> Value? {
    let bytes = try JSONSerialization.data(withJSONObject: request)
    guard let words = String(bytes: bytes, encoding: .utf8) else { throw Failure.unavailable }
    return try await ask(json: words, for: type)
  }

  /// The same with a request that is JSON already: a large one is written away from the main thread.
  static func ask<Value: Decodable & Sendable>(json words: String, for type: Value.Type) async throws -> Value? {
    // A screen that a notification opens may be here before JavaScript is.
    for _ in 0..<100 where !connected { try await Task.sleep(for: .milliseconds(100)) }
    guard connected, let send else { throw Failure.unavailable }
    let id = UUID().uuidString
    let json = try await withCheckedThrowingContinuation { continuation in
      waiting[id] = continuation
      send(["id": id, "request": words])
      Task {
        try? await Task.sleep(for: .seconds(60))
        waiting.removeValue(forKey: id)?.resume(throwing: Failure.unavailable)
      }
    }
    guard json != "{}" else { throw Failure.unavailable }
    return try await Task.detached(priority: .userInitiated) {
      try JSONDecoder().decode(Envelope<Value>.self, from: Data(json.utf8)).value
    }.value
  }

  /// The screen is gone, and with it what JavaScript kept for it.
  static func leave(_ screen: String) {
    guard connected else { return }
    send?(["id": UUID().uuidString, "request": #"{"screen":"\#(screen)","action":"leave"}"#])
  }
}
