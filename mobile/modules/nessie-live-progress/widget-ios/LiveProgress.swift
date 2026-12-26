import Foundation

/// How the work stands. A word this app does not know yet comes from a newer server, and the work is still going on.
enum LiveProgressState: String {
  case working, waiting, done, failed, stopped

  init(word: String) { self = LiveProgressState(rawValue: word) ?? .working }

  var isOver: Bool { self != .working && self != .waiting }

  var icon: NessieIconName {
    switch self {
    case .working: return .sparkles
    case .waiting: return .clock
    case .done: return .checkCircle
    case .failed: return .error
    case .stopped: return .minusCircle
    }
  }

  var tone: NessieTone {
    switch self {
    case .working: return .accent
    case .waiting, .stopped: return .neutral
    case .done: return .success
    case .failed: return .danger
    }
  }

  var role: NessieColorRole {
    switch self {
    case .working: return .accent
    case .waiting, .stopped: return .inkMuted
    case .done: return .success
    case .failed: return .danger
    }
  }
}

/// What the views say about one live progress. The words around the work are the phone's own language; the work's
/// title and step are the ones people and agents wrote.
struct LiveProgress {
  let agentName: String
  let state: LiveProgressState
  let headline: String
  let detail: String?
  /// `3/7`, or nil when there is nothing to count.
  let count: String?
  let countWords: String?
  let fraction: Double
  let changedAt: Date
  let address: URL?

  var stateWord: String { Self.word("state.\(state.rawValue)") }

  init(_ attributes: NessieLiveProgressAttributes, _ content: NessieLiveProgressAttributes.ContentState) {
    agentName = attributes.agentName
    let state = LiveProgressState(word: content.state)
    self.state = state
    let count = content.total > 0 ? "\(content.done)/\(content.total)" : nil
    let countWords = count.map { "\(Self.word(content.parts == "tickets" ? "tickets" : "steps")) \($0)" }
    self.count = count
    self.countWords = countWords
    headline = content.title ?? countWords ?? Self.word("state.\(state.rawValue)")
    let step = content.detailKey.map { Self.word("column.\($0)") } ?? content.detail
    let counted = content.stepDone.map { done in
      [content.stepTotal.map { "\(done)/\($0)" } ?? "\(done)", content.stepUnit]
        .compactMap { $0 }.joined(separator: " ")
    }
    let detail = [step, counted].compactMap { $0 }.joined(separator: " · ")
    self.detail = detail.isEmpty ? nil : detail
    fraction = min(max(content.fraction, 0), 1)
    changedAt = Date(timeIntervalSince1970: TimeInterval(content.changedAt))
    address = Self.address(attributes.path)
  }

  private static func word(_ key: String) -> String { Bundle.main.localizedString(forKey: key, value: nil, table: nil) }

  /// The app's own scheme, which its router reads as a page of the app (`mobile/src/core/links/classify.ts`).
  private static func address(_ path: String) -> URL? {
    guard let scheme = Bundle.main.object(forInfoDictionaryKey: "NessieAppScheme") as? String else { return nil }
    var parts = URLComponents()
    parts.scheme = scheme
    parts.host = "live-progress"
    parts.queryItems = [URLQueryItem(name: "path", value: path)]
    return parts.url
  }
}
