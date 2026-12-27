import NessieUI
import SwiftUI

/// Counted copy. The catalogue keeps one entry per plural form (`key_one`, `key_few`, `key_other`).
enum OrgWords {
  static func adminPlural(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
    let bound = values.merging(["count": String(count)]) { given, _ in given }
    for candidate in [key + "_" + form(count), key + "_other"] {
      let found = adminText(candidate, bound)
      if found != candidate { return found }
    }
    return adminText(key, bound)
  }

  private static func form(_ count: Int) -> String {
    switch chatLocale().language.languageCode?.identifier {
    case "cs": return count == 1 ? "one" : (2...4).contains(count) ? "few" : "other"
    case "fr": return count == 0 || count == 1 ? "one" : "other"
    default: return count == 1 ? "one" : "other"
    }
  }

  /// A word that exists only for some codes; nil when the catalogue has none for this one.
  static func optional(_ key: String, _ found: String) -> String? {
    found == key ? nil : found
  }
}

/// Dates, sizes and amounts in the person's language.
enum OrgFormat {
  static func date(_ raw: String) -> Date? {
    let precise = ISO8601DateFormatter()
    precise.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return precise.date(from: raw) ?? ISO8601DateFormatter().date(from: raw)
  }

  static func moment(_ raw: String) -> String {
    styled(raw, date: .medium, time: .short)
  }

  /// A day of the billing calendar, which is kept in UTC.
  static func utcDay(_ raw: String) -> String {
    styled(raw, date: .medium, time: .none, zone: TimeZone(identifier: "UTC"))
  }

  static func day(_ raw: String) -> String {
    styled(raw, date: .medium, time: .none)
  }

  private static func styled(
    _ raw: String, date: DateFormatter.Style, time: DateFormatter.Style, zone: TimeZone? = nil
  ) -> String {
    guard let value = self.date(raw) else { return raw }
    let formatter = DateFormatter()
    formatter.locale = chatLocale()
    formatter.dateStyle = date
    formatter.timeStyle = time
    if let zone { formatter.timeZone = zone }
    return formatter.string(from: value)
  }

  static func number(_ value: Double, digits: Int = 0) -> String {
    let formatter = NumberFormatter()
    formatter.locale = chatLocale()
    formatter.numberStyle = .decimal
    formatter.maximumFractionDigits = digits
    return formatter.string(from: NSNumber(value: value)) ?? String(value)
  }

  /// An exact decimal with the locale's grouping. No digit is added, dropped or rounded.
  static func decimal(_ raw: String, minimumDigits: Int = 0) -> String {
    let negative = raw.hasPrefix("-")
    let parts = raw.drop(while: { $0 == "-" }).split(separator: ".", omittingEmptySubsequences: false)
    let digits = String(parts.first ?? "0")
    guard !digits.isEmpty, digits.allSatisfy(\.isNumber) else { return raw }
    let locale = chatLocale()
    var grouped = ""
    for (index, digit) in digits.enumerated() {
      if index > 0, (digits.count - index) % 3 == 0 { grouped += locale.groupingSeparator ?? "," }
      grouped.append(digit)
    }
    var fraction = parts.count > 1 ? String(parts[1]) : ""
    while fraction.count < minimumDigits { fraction += "0" }
    let end = fraction.isEmpty ? "" : (locale.decimalSeparator ?? ".") + fraction
    return (negative ? "-" : "") + grouped + end
  }

  /// An exact amount with its currency where the locale puts it.
  static func money(_ amount: String, _ currency: String) -> String {
    let formatter = NumberFormatter()
    formatter.locale = chatLocale()
    formatter.numberStyle = .currency
    formatter.currencyCode = currency
    formatter.minimumFractionDigits = 0
    formatter.maximumFractionDigits = 0
    let sample = formatter.string(from: 0) ?? currency + " 0"
    return sample.replacingOccurrences(of: "0", with: decimal(amount, minimumDigits: 2))
  }

  static func timeZone(_ name: String) -> String {
    name.replacingOccurrences(of: "_", with: " ")
  }

  /// `current` leads the list when this phone does not know it.
  static func timeZones(_ current: String) -> [String] {
    let known = TimeZone.knownTimeZoneIdentifiers
    return current.isEmpty || known.contains(current) ? known : [current] + known
  }
}

extension ChatValue {
  /// A number, or nil when the field is absent or null.
  var orgNumber: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  /// The value as the JSON text that writes it again.
  var orgJSON: Any {
    switch self {
    case .object(let fields): return fields.mapValues(\.orgJSON)
    case .array(let entries): return entries.map(\.orgJSON)
    case .string(let text): return text
    case .number(let number):
      return Int(exactly: number).map { $0 as Any } ?? number
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }
}

/// Encodes a query value, `+`, `&` and `=` included.
func orgQuery(_ value: String) -> String {
  value.addingPercentEncoding(withAllowedCharacters: .alphanumerics.union(CharacterSet(charactersIn: "-._~"))) ?? value
}

/// The language billing copy is asked for in.
func orgBillingLocale() -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  if language == "en" { return chatLocale().region?.identifier == "US" ? "en-US" : "en-GB" }
  return ["cs", "de", "es", "fr", "it"].contains(language) ? language : "en-GB"
}

/// An organisation screen. Pulling down reads everything on it again.
struct OrgScreen<Content: View>: View {
  let session: AdminSession
  let title: String
  var refreshes = true
  @ViewBuilder let content: () -> Content
  @State private var attempt = 0

  var body: some View {
    if refreshes {
      AdminScreen(title: title, path: session.route.path, onRefresh: { await refresh() }, content: { page })
    } else {
      AdminScreen(title: title, path: session.route.path) { page }
    }
  }

  private var page: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) { content() }.id(attempt)
  }

  @MainActor private func refresh() async { attempt += 1 }
}

/// Mounts `content` only once the server says this person administers the organisation.
struct OrgGate<Content: View>: View {
  let session: AdminSession
  @ViewBuilder let content: (ChatValue, @escaping () -> Void) -> Content

  var body: some View {
    OrgLoaded(
      session: session, path: "/api/v1/identity/organizations/current",
      failure: adminText("settings.organization.accessLoadFailed")
    ) { answer, reload in
      let organization = answer["data"]
      switch organization["administration"]["status"].text {
      case "allowed": content(organization, reload)
      case "unavailable": NessieEmptyState(adminText("settings.organization.accessCheckFailed"), icon: .lock)
      default: NessieEmptyState(adminText("settings.organization.adminOnlyPage"), icon: .lock)
      }
    }
  }
}

/// One read of a page: a spinner, then what `content` makes of the answer, or the reason and Retry.
/// `content` gets the whole envelope and a way to read it again without blanking what is on screen.
struct OrgLoaded<Content: View>: View {
  let session: AdminSession
  let path: String
  var failure: String?
  /// Pages that edit access must lose their controls when a refresh fails.
  var discardOnFailure = false
  /// Seconds until the next silent read, for an answer that is still moving.
  var poll: (ChatValue) -> Double? = { _ in nil }
  /// Copy for a refusal this page explains itself.
  var refusal: (ChatFailure) -> String? = { _ in nil }
  @ViewBuilder let content: (ChatValue, @escaping () -> Void) -> Content
  @State private var answer: (path: String, value: ChatValue)?
  @State private var problem: String?
  @State private var attempt = 0

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let answer, answer.path == path {
        if let problem { NessieErrorState(problem, layout: .inline) { attempt += 1 } }
        content(answer.value) { attempt += 1 }
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSpinner().frame(maxWidth: .infinity)
      }
    }
    .task(id: "\(path)|\(attempt)|\(session.api.credentialRevision)") { await read() }
  }

  @MainActor private func read() async {
    problem = nil
    while !Task.isCancelled {
      do {
        let value = try await session.page(path)
        guard !Task.isCancelled else { return }
        answer = (path, value)
        problem = nil
        guard let pause = poll(value) else { return }
        try await Task.sleep(nanoseconds: UInt64(pause * 1_000_000_000))
      } catch is CancellationError {
        return
      } catch {
        guard !Task.isCancelled else { return }
        if discardOnFailure { answer = nil }
        problem = (error as? ChatFailure).flatMap(refusal) ?? failure ?? session.errorMessage(error)
        return
      }
    }
  }
}

/// The one write a screen has in flight, and what became of it.
@MainActor final class OrgAction: ObservableObject {
  @Published private(set) var running: String?
  @Published private(set) var state = NessieSaveState.idle
  @Published var error: String?
  @Published private(set) var failure: ChatFailure?
  private var again: (() -> Void)?
  private var next: (() -> Void)?

  var busy: Bool { running != nil }

  func reset() {
    guard !busy else { return }
    state = .idle
    error = nil
    failure = nil
  }

  func retry() { again?() }

  /// While a write runs another is dropped, unless it `queues`: then the latest one follows.
  func run(
    _ id: String = "save", queues: Bool = false, message: @escaping (Error) -> String,
    _ work: @escaping @MainActor () async throws -> Void
  ) {
    let whole: () -> Void = { [weak self] in self?.run(id, queues: queues, message: message, work) }
    guard running == nil else {
      if queues { next = whole }
      return
    }
    again = whole
    running = id
    state = .saving
    error = nil
    failure = nil
    Task {
      defer { advance() }
      do {
        try await work()
        state = .saved
      } catch is CancellationError {
        state = .idle
      } catch {
        state = .failed
        failure = error as? ChatFailure
        self.error = message(error)
      }
    }
  }

  private func advance() {
    running = nil
    let following = next
    next = nil
    following?()
  }
}

/// A write's refusal, where the control that caused it stands.
struct OrgProblem: View {
  @ObservedObject var action: OrgAction
  var retries = false

  var body: some View {
    if let error = action.error {
      NessieNotice(error, tone: .danger) {
        if retries {
          NessieButton(adminText("common.retry"), variant: .plain, size: .compact) { action.retry() }
        }
      }
      .nessiePageMargin()
    }
  }
}

/// A full-width action of a screen or a sheet.
struct OrgButton: View {
  let title: String
  var primary = false
  var destructive = false
  var loading = false
  var disabled = false
  let run: () -> Void

  var body: some View {
    NessieButton(
      title, variant: primary ? .primary : .secondary, destructive: destructive, fullWidth: true,
      isLoading: loading, action: run
    )
    .disabled(disabled || loading)
    .nessiePageMargin()
  }
}

struct OrgNote: View {
  let text: String
  var tone = NessieTone.info

  init(_ text: String, tone: NessieTone = .info) {
    self.text = text
    self.tone = tone
  }

  var body: some View { NessieNotice(text, tone: tone).nessiePageMargin() }
}

/// A labelled text field at the page margin.
struct OrgField: View {
  let label: String
  @Binding var text: String
  var required = false
  var help: String?
  var error: String?
  var secure = false
  var placeholder: String?
  var limit: Int?

  var body: some View {
    NessieFormField(label, isRequired: required, help: help, error: error) {
      NessieTextField(placeholder ?? label, text: $text, isSecure: secure, hasError: error != nil)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
    .nessiePageMargin()
    .onChange(of: text) { _, value in
      if let limit, value.count > limit { text = String(value.prefix(limit)) }
    }
  }
}

/// A labelled choice at the page margin that answers at once.
struct OrgSelect: View {
  let label: String
  let value: String
  let options: [NessieOption<String>]
  var help: String?
  let choose: (String) -> Void

  var body: some View {
    NessieFormField(label, help: help) {
      NessieSelect(label, selection: Binding(get: { value }, set: { if $0 != value { choose($0) } }), options: options)
    }
    .nessiePageMargin()
  }
}

/// A value to copy to another service, with Copy under it.
struct OrgCode: View {
  let label: String
  let value: String
  @State private var copied = false

  var body: some View {
    NessieFormField(label) {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        NessieCodeBlock(value)
        NessieButton(
          copied ? adminText("common.copied") : adminText("common.copy"), icon: .copy, size: .compact
        ) {
          UIPasteboard.general.string = value
          copied = true
        }
      }
    }
    .nessiePageMargin()
  }
}

/// A picture behind the session, drawn as an avatar of `name` until it arrives.
struct OrgPicture: View {
  let session: AdminSession
  let name: String
  /// Tried in order until one answers.
  let paths: [String]
  var size = NessieAvatarSize.md
  var shape = NessieAvatarShape.circle
  @State private var image: Image?

  var body: some View {
    NessieAvatar(name: name, image: image, size: size, shape: shape)
      .task(id: paths) {
        image = nil
        for path in paths {
          let data = try? await session.api.bytes(path)
          guard !Task.isCancelled else { return }
          if let data, let picture = ChatAvatarImages.downsample(data, maxPixelSize: 384) {
            image = Image(uiImage: picture)
            return
          }
        }
      }
  }
}

/// A row led by a picture behind the session.
struct OrgFaceRow: View {
  let session: AdminSession
  let title: String
  var subtitle: String?
  var meta: String?
  let paths: [String]
  var shape = NessieAvatarShape.circle
  var action: (() -> Void)?
  @State private var image: Image?

  var body: some View {
    NessieListRow(
      title, subtitle: subtitle, meta: meta,
      leading: .avatar(NessieAvatar(name: title, image: image, shape: shape)),
      accessory: action == nil ? .none : .chevron, subtitleLines: 3, action: action
    )
    .task(id: paths) {
      image = nil
      for path in paths {
        let data = try? await session.api.bytes(path)
        guard !Task.isCancelled else { return }
        if let data, let picture = ChatAvatarImages.downsample(data, maxPixelSize: 160) {
          image = Image(uiImage: picture)
          return
        }
      }
    }
  }
}

/// One page of rows the phone already holds.
struct OrgPaged<Row: Hashable, Content: View>: View {
  let rows: [Row]
  @ViewBuilder let content: ([Row]) -> Content
  @State private var page = 1
  @State private var size = 25

  var body: some View {
    let count = max(1, (rows.count + size - 1) / size)
    let shown = min(page, count)
    content(Array(rows.dropFirst((shown - 1) * size).prefix(size)))
    AdminPager(page: shown, pageCount: count, total: rows.count, pageSize: size, onPage: { page = $0 }) {
      size = $0
      page = 1
    }
  }
}
