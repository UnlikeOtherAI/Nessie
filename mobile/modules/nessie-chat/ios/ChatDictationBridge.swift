import Foundation

/// The phone's own dictation (Local English dictation: the model download, the saved on/off choice, the recorder
/// and the recognizer) belongs to the app's JavaScript runtime and the `NessieDictation` module. The message box
/// asks it through this bridge instead of keeping a second engine: Swift sends a command (`status`, `setup`,
/// `start`, `stop`, `cancel`) and gets one reply; the transcript after a Stop, and anything that ends a recording by
/// itself, come back as an event. `mobile/src/lib/native-chat-dictation.ts` is the other half.
@MainActor enum ChatDictationBridge {
  enum Failure: Error { case unavailable }

  /// Hands one command to JavaScript. The module sets it while it is alive.
  static var send: (([String: Any]) -> Void)?
  /// JavaScript has installed its half and can answer. A build without it uses the team's voice model only.
  private static var connected = false
  /// Remembers support across listener restarts so a disconnect cannot change the audio destination.
  private(set) static var hasConnected = false
  /// The dictation that is recording on this phone: JavaScript's events belong to it.
  static weak var owner: ChatDictation?
  private static var waiting: [String: CheckedContinuation<ChatValue, Error>] = [:]

  static func connect(_ value: Bool) {
    connected = value
    if value {
      hasConnected = true
      return
    }
    let pending = waiting
    waiting.removeAll()
    for continuation in pending.values { continuation.resume(throwing: Failure.unavailable) }
    owner?.deviceLost()
  }

  /// One command and its reply. With a timeout a missing answer is `unavailable`; a Stop has none, because
  /// recognition has no overall time limit and ends only by Stop or Cancel.
  static func request(_ command: String, timeout: Duration? = .seconds(5)) async throws -> ChatValue {
    guard connected, let send else { throw Failure.unavailable }
    let id = UUID().uuidString
    return try await withCheckedThrowingContinuation { continuation in
      waiting[id] = continuation
      send(["id": id, "command": command])
      guard let timeout else { return }
      Task {
        try? await Task.sleep(for: timeout)
        resolve(id, .failure(Failure.unavailable))
      }
    }
  }

  static func reply(_ id: String, _ json: String) {
    guard let value = try? JSONDecoder().decode(ChatValue.self, from: Data(json.utf8)) else {
      resolve(id, .failure(Failure.unavailable))
      return
    }
    resolve(id, .success(value))
  }

  static func event(_ json: String) {
    guard let value = try? JSONDecoder().decode(ChatValue.self, from: Data(json.utf8)) else { return }
    owner?.deviceEvent(value)
  }

  private static func resolve(_ id: String, _ result: Result<ChatValue, Error>) {
    waiting.removeValue(forKey: id)?.resume(with: result)
  }
}
