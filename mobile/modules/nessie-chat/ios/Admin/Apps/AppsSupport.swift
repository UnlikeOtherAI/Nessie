import NessieUI
import SwiftUI

extension ChatValue {
  var appsBool: Bool? {
    if case .flag(let value) = self { return value }
    return nil
  }
  var appsNumber: Double {
    if case .number(let value) = self { return value }
    return 0
  }
  var appsMissing: Bool { self == .null }
  var appsStrings: [String] { items.map(\.text).filter { !$0.isEmpty } }
  var appsText: String? { text.isEmpty ? nil : text }
  /// The value as JSON a request can carry.
  var appsJSON: Any {
    switch self {
    case .object(let fields): return fields.mapValues(\.appsJSON)
    case .array(let values): return values.map(\.appsJSON)
    case .string(let value): return value
    case .number(let value): return Int(exactly: value).map { $0 as Any } ?? value
    case .flag(let value): return value
    case .null: return NSNull()
    }
  }
}

/// Words and formats shared by the Apps, Connections and Email address screens.
enum AppsText {
  /// The plural form of a key, chosen as English chooses it.
  static func adminPlural(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
    var all = values
    all["count"] = String(count)
    return adminText(key + (count == 1 ? "_one" : "_other"), all)
  }

  static func join(_ parts: [String?]) -> String {
    parts.compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
  }

  /// The words everything connected is described in, and the tone they carry.
  static func connection(_ status: String) -> (label: String, sentence: String, tone: NessieTone) {
    let known = [
      "active", "connected", "connecting", "disabled", "disconnected", "error", "expired",
      "needs_reauthorization", "paused", "pending_setup",
    ]
    let value = known.contains(status) ? status : "error"
    let tones: [String: NessieTone] = [
      "active": .success, "connected": .success, "connecting": .accent, "pending_setup": .accent,
      "error": .danger, "expired": .warning, "needs_reauthorization": .warning,
    ]
    return (
      adminText("statusSentences.connection.\(value).label"),
      adminText("statusSentences.connection.\(value).sentence"), tones[value] ?? .neutral
    )
  }

  static func parsed(_ iso: String) -> Date? {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    if let date = formatter.date(from: iso) { return date }
    formatter.formatOptions = [.withInternetDateTime]
    return formatter.date(from: iso)
  }

  static func date(_ iso: String) -> String {
    guard let date = parsed(iso) else { return "" }
    return date.formatted(date: .abbreviated, time: .omitted)
  }

  static func dateTime(_ iso: String) -> String {
    guard let date = parsed(iso) else { return "" }
    return date.formatted(date: .abbreviated, time: .shortened)
  }

  static func relative(_ iso: String) -> String {
    guard let date = parsed(iso) else { return "" }
    return RelativeDateTimeFormatter().localizedString(for: date, relativeTo: Date())
  }
}

/// One read of the server, shown as it stands: the spinner, the failure with its retry, or the content.
/// The content gets a `reload` that reads again while the last answer stays on screen.
struct AppsRead<Content: View>: View {
  private let session: AdminSession
  private let key: String
  private let fallback: String?
  private let read: () async throws -> ChatValue
  private let content: (ChatValue, @escaping () -> Void) -> Content
  @State private var value: ChatValue?
  @State private var failure: String?
  @State private var turn = 0

  init(
    _ session: AdminSession, key: String, fallback: String? = nil,
    read: @escaping () async throws -> ChatValue,
    @ViewBuilder content: @escaping (ChatValue, @escaping () -> Void) -> Content
  ) {
    self.session = session
    self.key = key
    self.fallback = fallback
    self.read = read
    self.content = content
  }

  var body: some View {
    Group {
      if let value {
        content(value) { turn += 1 }
      } else if let failure {
        NessieErrorState(failure, layout: .inline) { turn += 1 }
      } else {
        NessieSpinner()
      }
    }
    .task(id: "\(key):\(turn)") {
      failure = nil
      do {
        let next = try await read()
        if !Task.isCancelled { value = next }
      } catch is CancellationError {
        return
      } catch {
        if !Task.isCancelled { failure = session.errorMessage(error, fallback: fallback) }
      }
    }
    .onChange(of: key) { _, _ in value = nil }
  }
}

/// One write at a time, with the sentence that says why it did not happen.
@MainActor
final class AppsWrite: ObservableObject {
  @Published private(set) var busy = false
  @Published var failure: String?

  func run(_ session: AdminSession, fallback: String? = nil, _ work: @escaping () async throws -> Void) {
    guard !busy else { return }
    busy = true
    failure = nil
    Task {
      do {
        try await work()
      } catch is CancellationError {
        busy = false
        return
      } catch {
        failure = session.errorMessage(error, fallback: fallback)
      }
      busy = false
    }
  }
}

/// The sentence of a refused write, on the page margin; nothing when there is none.
struct AppsFailure: View {
  let message: String?

  var body: some View {
    if let message, !message.isEmpty {
      NessieNotice(message, tone: .danger).nessiePageMargin()
    }
  }
}

/// A block of prose on the page margin.
struct AppsProse: View {
  let text: String
  var muted = true

  var body: some View {
    Text(text)
      .nessieText(.label, muted ? .inkMuted : .ink)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .nessiePageMargin()
  }
}

/// A full-width button on the page margin.
struct AppsAction: View {
  let title: String
  var variant: NessieButtonVariant = .secondary
  var destructive = false
  var disabled = false
  var loading = false
  let action: () -> Void

  var body: some View {
    NessieButton(
      title, variant: variant, destructive: destructive, fullWidth: true, isLoading: loading, action: action
    )
    .disabled(disabled)
    .nessiePageMargin()
  }
}
