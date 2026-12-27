import NessieUI
import SwiftUI

/// The plural form a count takes, as the web's catalogs name them.
func adminComputerForm(_ count: Int) -> String {
  if count == 1 { return "one" }
  if chatLocale().language.languageCode?.identifier == "cs", (2...4).contains(count) { return "few" }
  return "other"
}

/// The id of a computer that goes into an API path.
func adminComputerPath(_ id: String, _ tail: String = "") -> String {
  "/api/v1/executors/" + adminSegment(id) + tail
}

/// Words every Computers screen uses for the same facts.
enum AdminComputerWords {
  static func os(_ os: String) -> String {
    switch os {
    case "linux", "macos", "windows": return adminText("computersHome.os.\(os)")
    default: return adminText("computersHome.os.unknown")
    }
  }

  /// The list's presence of a computer record.
  static func presence(_ record: ChatValue) -> String {
    switch record["status"].text {
    case "online": return record["ownerPausedAt"].text.isEmpty ? "online" : "ownerPaused"
    case "paused": return "paused"
    case "error": return "error"
    case "revoked": return "disconnected"
    default: return "offline"
    }
  }

  static func presenceLabel(_ presence: String) -> String {
    adminText("computersHome.presence.\(presence).label")
  }

  static func presenceTitle(_ presence: String) -> String {
    adminText("computersHome.presence.\(presence).title")
  }

  static func presenceTone(_ presence: String) -> NessieTone {
    switch presence {
    case "online": return .success
    case "error": return .danger
    case "paused", "ownerPaused": return .warning
    default: return .neutral
    }
  }

  static func connected(_ presence: String) -> Bool { presence == "online" || presence == "ownerPaused" }

  static func ago(_ iso: String) -> String {
    guard !iso.isEmpty, let date = DevTime.date(iso) else { return adminText("computersHome.ago.never") }
    if abs(date.timeIntervalSinceNow) < 60 { return adminText("computersHome.ago.now") }
    let format = RelativeDateTimeFormatter()
    format.locale = chatLocale()
    format.dateTimeStyle = .named
    return format.localizedString(for: date, relativeTo: Date())
  }

  static func dateTime(_ iso: String) -> String {
    guard let date = DevTime.date(iso) else { return "" }
    return date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
  }

  static func unknownUser() -> String { adminText("common.unknownUser") }
}

/// Writes a screen makes: one at a time, with the web's sentence when one fails, and a read again after.
@MainActor final class AdminComputerActions: ObservableObject {
  @Published private(set) var busy: String?
  @Published var error: String?
  @Published private(set) var revision = 0

  func refresh() { revision += 1 }

  func run(
    _ id: String, _ session: AdminSession, failure: String,
    _ work: @escaping @MainActor () async throws -> Void
  ) {
    guard busy == nil, session.active else { return }
    busy = id
    error = nil
    Task { @MainActor in
      do {
        try await work()
      } catch is CancellationError {
      } catch {
        self.error = failure
      }
      busy = nil
      revision += 1
    }
  }
}

/// Reads something for part of a screen, keeps the last answer while reading again and says when it failed.
struct AdminComputerLoad<Value, Content: View>: View {
  let id: String
  var every: Duration?
  var failure: String = adminText("common.forms.actionFailed")
  var retainOnFailure = true
  let load: @MainActor () async throws -> Value
  @ViewBuilder let content: (Value) -> Content
  @State private var value: Value?
  @State private var failed = false
  @State private var attempt = 0
  @Environment(\.scenePhase) private var phase

  var body: some View {
    VStack(alignment: .leading, spacing: 0) {
      LoadStandIn()
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        if failed {
          NessieErrorState(failure, layout: .inline) { attempt += 1 }
        }
        if let value {
          content(value)
        } else if !failed {
          NessieSpinner()
        }
      }
    }
    .task(id: "\(id):\(attempt):\(phase == .active)") { await read() }
  }

  @MainActor private func read() async {
    guard phase == .active else { return }
    while !Task.isCancelled {
      do {
        let next = try await load()
        if Task.isCancelled { return }
        value = next
        failed = false
      } catch is CancellationError {
        return
      } catch {
        if Task.isCancelled { return }
        if !retainOnFailure { value = nil }
        failed = true
      }
      guard let every else { return }
      do { try await Task.sleep(for: every) } catch { return }
    }
  }
}

/// A sentence inside a screen's margin, quieter than its rows.
struct AdminComputerNote: View {
  let text: String

  init(_ text: String) { self.text = text }

  var body: some View {
    Text(text).font(.subheadline).foregroundStyle(.secondary)
      .fixedSize(horizontal: false, vertical: true)
      .frame(maxWidth: .infinity, alignment: .leading)
      .nessiePageMargin()
  }
}

/// The one button that finishes a step, full width inside the margin.
struct AdminComputerButton: View {
  let title: String
  var variant: NessieButtonVariant = .primary
  var destructive = false
  var busy = false
  let action: () -> Void

  var body: some View {
    NessieButton(
      title, variant: variant, destructive: destructive, fullWidth: true, isLoading: busy, action: action
    )
    .nessiePageMargin()
  }
}

/// Strips the web's inline markup from a sentence a phone draws as plain words.
func adminComputerPlain(_ text: String) -> String {
  text.replacingOccurrences(of: "<strong>", with: "").replacingOccurrences(of: "</strong>", with: "")
    .replacingOccurrences(of: "<code>", with: "").replacingOccurrences(of: "</code>", with: "")
}
