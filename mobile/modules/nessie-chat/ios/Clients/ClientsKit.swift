import SwiftUI

// Shared building blocks for native Clients screens. Use these before writing a new
// loading, empty, error, avatar or date treatment: one look for one state everywhere.
// Avatars are `ChatAvatar` (the app's one identity tile); do not draw another.

// MARK: - Loading

/// What a screen has read so far.
enum ClientsLoad<Value> {
  case loading
  case loaded(Value)
  case failed(String)

  var value: Value? {
    if case .loaded(let value) = self { return value }
    return nil
  }
}

/// Reads once per `id`, shows the system's loading, error and retry states around the
/// content, and reloads on pull-to-refresh. The content receives a `reload` to call after
/// a change it made.
struct ClientsAsyncContent<Value, Content: View>: View {
  let id: String
  let load: () async throws -> Value
  @ViewBuilder let content: (Value, _ reload: @escaping () async -> Void) -> Content
  @State private var state: ClientsLoad<Value> = .loading
  @State private var loadedID: String?

  init(
    id: String, load: @escaping () async throws -> Value,
    @ViewBuilder content: @escaping (Value, _ reload: @escaping () async -> Void) -> Content
  ) {
    self.id = id
    self.load = load
    self.content = content
  }

  var body: some View {
    Group {
      switch state {
      case .loading:
        ClientsLoadingView()
      case .failed(let message):
        ClientsErrorView(message: message) { Task { await reload() } }
      case .loaded(let value):
        content(value, reload)
      }
    }
    .task(id: id) {
      if loadedID != id { state = .loading }
      await reload()
    }
  }

  @MainActor private func reload() async {
    let requested = id
    do {
      let value = try await load()
      guard requested == id, !Task.isCancelled else { return }
      state = .loaded(value)
      loadedID = requested
    } catch is CancellationError {
    } catch {
      guard requested == id, !Task.isCancelled else { return }
      // A refresh that fails keeps what is already on screen and says so once.
      if case .loaded = state { ClientsToast.shared.show(ClientsFailure.message(error)) } else {
        state = .failed(ClientsFailure.message(error))
      }
    }
  }
}

struct ClientsLoadingView: View {
  var body: some View {
    ProgressView()
      .frame(maxWidth: .infinity, maxHeight: .infinity)
      .accessibilityIdentifier("nessie.native.clients.loading")
  }
}

struct ClientsErrorView: View {
  let message: String
  let retry: () -> Void

  var body: some View {
    ContentUnavailableView {
      Label(LC(.shared, "Couldn't load this page"), systemImage: "exclamationmark.triangle")
    } description: {
      Text(message)
    } actions: {
      Button(LC(.shared, "Try again"), action: retry).buttonStyle(.borderedProminent)
    }
    .accessibilityIdentifier("nessie.native.clients.error")
  }
}

/// Nothing to show yet: say what would appear here and, when there is one, the way to add it.
struct ClientsEmptyView: View {
  let symbol: String
  let title: String
  var message: String? = nil
  var actionTitle: String? = nil
  var action: (() -> Void)? = nil

  var body: some View {
    ContentUnavailableView {
      Label(title, systemImage: symbol)
    } description: {
      if let message { Text(message) }
    } actions: {
      if let actionTitle, let action {
        Button(actionTitle, action: action).buttonStyle(.borderedProminent)
      }
    }
    .accessibilityIdentifier("nessie.native.clients.empty")
  }
}

/// Drawn for an address this build cannot show. The shell never advertises such a
/// section, so a person reaches this only through a stale link.
struct ClientsUnavailableView: View {
  var body: some View {
    ClientsEmptyView(
      symbol: "iphone.slash", title: LC(.shared, "Not available in the app yet"),
      message: LC(.shared, "Open this page in Nessie on the web."))
  }
}

// MARK: - Failures and notices

enum ClientsFailure {
  /// A sentence a person can read: the server's own message when it gave one.
  static func message(_ error: Error) -> String {
    if let failure = error as? ChatFailure, !failure.message.isEmpty { return failure.message }
    if (error as? URLError)?.code == .notConnectedToInternet { return LC(.shared, "You're offline.") }
    return LC(.shared, "Something went wrong. Try again.")
  }
}

/// A short notice over the screen for the result of an action ("Saved", or why it failed).
@MainActor final class ClientsToast: ObservableObject {
  static let shared = ClientsToast()
  @Published private(set) var message: String?
  private var hide: Task<Void, Never>?

  func show(_ message: String) {
    self.message = message
    UIAccessibility.post(notification: .announcement, argument: message)
    hide?.cancel()
    hide = Task { [weak self] in
      try? await Task.sleep(for: .seconds(3))
      guard !Task.isCancelled else { return }
      self?.message = nil
    }
  }
}

private struct ClientsToastOverlay: ViewModifier {
  @EnvironmentObject private var palette: ChatPalette
  @ObservedObject private var toast = ClientsToast.shared

  func body(content: Content) -> some View {
    content.overlay(alignment: .bottom) {
      if let message = toast.message {
        Text(message)
          .font(.subheadline.weight(.medium))
          .foregroundStyle(palette.onAccent)
          .padding(.horizontal, 16).padding(.vertical, 10)
          .background(Capsule().fill(palette.accent))
          .padding(.bottom, 16)
          .transition(.move(edge: .bottom).combined(with: .opacity))
          .accessibilityIdentifier("nessie.native.clients.toast")
      }
    }
    .animation(.snappy, value: toast.message)
  }
}

extension View {
  /// Shows `ClientsToast` notices over this view. `ClientsPage` applies it to every screen.
  func clientsToasts() -> some View { modifier(ClientsToastOverlay()) }
}

/// Runs a change against the server, reports a failure as a notice and returns whether it
/// worked. Use it for every button that writes, so failures always say why.
@MainActor func clientsPerform(
  success: String? = nil, _ work: () async throws -> Void
) async -> Bool {
  do {
    try await work()
    if let success { ClientsToast.shared.show(success) }
    return true
  } catch is CancellationError {
    return false
  } catch {
    ClientsToast.shared.show(ClientsFailure.message(error))
    return false
  }
}

// MARK: - Small views

/// A short label with a tone, for a status or a stage.
struct ClientsChip: View {
  enum Tone { case neutral, accent, success, warning, danger }
  @EnvironmentObject private var palette: ChatPalette
  let text: String
  var tone: Tone = .neutral

  private var color: Color {
    switch tone {
    case .neutral: return palette.textMuted
    case .accent: return palette.contentAccent
    case .success: return Color(uiColor: .systemGreen)
    case .warning: return palette.warning
    case .danger: return palette.danger
    }
  }

  var body: some View {
    Text(text)
      .font(.caption.weight(.semibold))
      .foregroundStyle(color)
      .padding(.horizontal, 8).padding(.vertical, 3)
      .background(Capsule().fill(color.opacity(0.14)))
      .lineLimit(1)
  }
}

/// A list row's standard layout: avatar or symbol, a title, an optional subtitle, and
/// trailing detail such as a time or a count.
struct ClientsRow<Leading: View, Trailing: View>: View {
  @EnvironmentObject private var palette: ChatPalette
  let title: String
  var subtitle: String? = nil
  @ViewBuilder var leading: () -> Leading
  @ViewBuilder var trailing: () -> Trailing

  var body: some View {
    HStack(spacing: 12) {
      leading()
      VStack(alignment: .leading, spacing: 2) {
        Text(title).font(.body).foregroundStyle(palette.text).lineLimit(1)
        if let subtitle, !subtitle.isEmpty {
          Text(subtitle).font(.subheadline).foregroundStyle(palette.textMuted).lineLimit(2)
        }
      }
      Spacer(minLength: 8)
      trailing()
    }
    .contentShape(Rectangle())
  }
}

extension ClientsRow where Trailing == EmptyView {
  init(title: String, subtitle: String? = nil, @ViewBuilder leading: @escaping () -> Leading) {
    self.init(title: title, subtitle: subtitle, leading: leading, trailing: { EmptyView() })
  }
}

// MARK: - Dates and numbers

enum ClientsDate {
  private static let precise: ISO8601DateFormatter = {
    let formatter = ISO8601DateFormatter()
    formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return formatter
  }()
  private static let plain = ISO8601DateFormatter()

  /// A server timestamp (ISO 8601, with or without fractional seconds).
  static func parse(_ value: String) -> Date? {
    guard !value.isEmpty else { return nil }
    return precise.date(from: value) ?? plain.date(from: value)
  }

  /// "5 min ago", "yesterday": for recent activity in lists.
  static func relative(_ date: Date, now: Date = Date()) -> String {
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = chatLocale()
    formatter.unitsStyle = .short
    return formatter.localizedString(for: date, relativeTo: now)
  }

  /// "12 Mar 2026, 14:05" in the app's language: for exact times on detail screens.
  static func full(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened).locale(chatLocale()))
  }

  /// "12 Mar 2026": for days without a time.
  static func day(_ date: Date) -> String {
    date.formatted(Date.FormatStyle(date: .abbreviated, time: .omitted).locale(chatLocale()))
  }
}

enum ClientsNumber {
  static func count(_ value: Int) -> String {
    value.formatted(.number.locale(chatLocale()))
  }

  /// An amount in minor units (cents) of an ISO currency.
  static func money(minor: Int, currency: String) -> String {
    let major = Decimal(minor) / 100
    return major.formatted(.currency(code: currency.uppercased()).locale(chatLocale()))
  }

  static func percent(_ fraction: Double) -> String {
    fraction.formatted(.percent.precision(.fractionLength(0...1)).locale(chatLocale()))
  }
}

// MARK: - Paging

/// A list read a page at a time with the API's cursor (`meta.nextCursor`, `meta.hasMore`).
struct ClientsPaged<Item> {
  var items: [Item] = []
  var nextCursor: String?
  var hasMore: Bool { nextCursor != nil }

  /// Reads `data` and `meta` from a paged response (`api.page(...)`).
  static func read(_ page: ChatValue, item: (ChatValue) -> Item?) -> ClientsPaged<Item> {
    let meta = page["meta"]
    let cursor = meta["nextCursor"].text
    return ClientsPaged(
      items: page["data"].items.compactMap(item),
      nextCursor: meta["hasMore"].yes && !cursor.isEmpty ? cursor : nil)
  }
}
