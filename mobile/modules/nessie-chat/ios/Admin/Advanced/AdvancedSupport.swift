import NessieUI
import SwiftUI

/// Counted words, numbers and dates of the advanced Admin screens, in the language of the app.
enum AdvancedCopy {
  static func adminCount(_ key: String, _ count: Int, _ values: [String: String] = [:]) -> String {
    let form = key + "_" + pluralForm(count)
    let chosen = [form, key + "_other", key].first { localizedText($0, table: "Admin") != $0 } ?? key
    let shown = number(Double(count))
    var words = localizedText(chosen, table: "Admin").replacingOccurrences(of: "{{count, number}}", with: shown)
    var all = values
    if all["count"] == nil { all["count"] = shown }
    for (name, value) in all { words = words.replacingOccurrences(of: "{{\(name)}}", with: value) }
    return words
  }

  private static func pluralForm(_ count: Int) -> String {
    let language = chatLocale().language.languageCode?.identifier ?? "en"
    if count == 1 || (language == "fr" && count == 0) { return "one" }
    return language == "cs" && (2...4).contains(count) ? "few" : "other"
  }

  static func number(_ value: Double, digits: Int = 0) -> String {
    value.formatted(.number.precision(.fractionLength(0...max(0, digits))).locale(chatLocale()))
  }

  static func money(_ value: Double, currency: String = "USD", digits: ClosedRange<Int> = 2...2) -> String {
    value.formatted(.currency(code: currency).precision(.fractionLength(digits)).locale(chatLocale()))
  }

  static func percent(_ share: Double, digits: Int = 0) -> String {
    share.formatted(.percent.precision(.fractionLength(0...max(0, digits))).locale(chatLocale()))
  }

  /// A day, such as “12 December 2026”.
  static func day(_ raw: String) -> String {
    guard let date = chatDate(raw) else { return "" }
    return date.formatted(Date.FormatStyle(date: .long, time: .omitted, locale: chatLocale()))
  }

  static func dateTime(_ raw: String) -> String {
    guard let date = chatDate(raw) else { return "" }
    return date.formatted(Date.FormatStyle(date: .abbreviated, time: .shortened, locale: chatLocale()))
  }

  static func relative(_ date: Date) -> String {
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = chatLocale()
    return formatter.localizedString(for: date, relativeTo: Date())
  }

  static func list(_ words: [String], or: Bool = false) -> String {
    words.formatted(.list(type: or ? .or : .and).locale(chatLocale()))
  }
}

/// What a refused request says to a person. The server's own words are English, so they are never shown.
func advancedFailure(_ error: Error, _ fallback: String? = nil) -> String {
  let general = fallback ?? adminText("common.forms.actionFailed")
  guard let failure = error as? ChatFailure else { return general }
  switch failure.status {
  case 401: return adminText("common.forms.signInAgain")
  case 403: return adminText("common.forms.forbidden")
  case 503 where failure.code == "UOA_AUTHORIZATION_UNAVAILABLE":
    return adminText("common.forms.accessUnavailable")
  case 502, 503, 504: return adminText("common.forms.serviceUnavailable")
  default: return general
  }
}

extension ChatValue {
  /// The number, or nothing when the field is absent.
  var advancedNumber: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  var advancedIsNull: Bool { self == .null }

  var advancedFields: [String: ChatValue] {
    if case .object(let fields) = self { return fields }
    return [:]
  }

  /// The value as `JSONSerialization` wants it.
  var advancedJSON: Any {
    switch self {
    case .object(let fields): return fields.mapValues(\.advancedJSON)
    case .array(let items): return items.map(\.advancedJSON)
    case .string(let text): return text
    case .number(let value):
      if let whole = Int(exactly: value) { return whole }
      return value
    case .flag(let flag): return flag
    case .null: return NSNull()
    }
  }

  func advancedSetting(_ key: String, _ value: ChatValue) -> ChatValue {
    var fields = advancedFields
    fields[key] = value
    return .object(fields)
  }
}

extension String {
  var advancedTrimmed: String { trimmingCharacters(in: .whitespacesAndNewlines) }
  var advancedFilled: String? { isEmpty ? nil : self }
}

/// Query strings with every reserved character escaped. Empty values are left out.
func advancedPath(_ path: String, _ query: [(String, String?)]) -> String {
  var allowed = CharacterSet.alphanumerics
  allowed.insert(charactersIn: "-._~")
  let parts = query.compactMap { name, value -> String? in
    guard let value, !value.isEmpty else { return nil }
    return name + "=" + (value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value)
  }
  return parts.isEmpty ? path : path + "?" + parts.joined(separator: "&")
}

func advancedSegment(_ value: String) -> String {
  var allowed = CharacterSet.alphanumerics
  allowed.insert(charactersIn: "-._~")
  return value.addingPercentEncoding(withAllowedCharacters: allowed) ?? value
}

/// One write at a time, with what it is doing and why it was refused. A failed write is never repeated by itself.
@MainActor
final class AdvancedActions: ObservableObject {
  @Published private(set) var busy: String?
  @Published var error: String?
  @Published var notice: String?
  @Published private(set) var version = 0

  func refresh() { version += 1 }

  /// `saying` answers a refusal; `exactly` keeps those words whatever the refusal was.
  func run(
    _ id: String, saying: String? = nil, exactly: Bool = false,
    recover: (@MainActor (Error) -> String?)? = nil,
    work: @escaping @MainActor () async throws -> Void
  ) {
    guard busy == nil else { return }
    busy = id
    error = nil
    notice = nil
    Task {
      do {
        try await work()
      } catch is CancellationError {
        busy = nil
        return
      } catch {
        // An empty answer means the screen says it in its own place.
        let words = recover?(error) ?? (exactly ? saying : nil) ?? advancedFailure(error, saying)
        self.error = words.advancedFilled
      }
      busy = nil
    }
  }
}

/// Reads what a part of the screen shows, and shows the wait and the refusal in its place.
struct AdvancedRead<Value, Content: View>: View {
  let key: String
  let version: Int
  let failure: String
  let every: Double?
  let load: @MainActor () async throws -> Value
  let content: (Value) -> Content
  @State private var value: Value?
  @State private var loadedKey: String?
  @State private var error: String?
  @State private var attempt = 0

  init(
    key: String, version: Int = 0, failure: String, every: Double? = nil,
    load: @escaping @MainActor () async throws -> Value, @ViewBuilder content: @escaping (Value) -> Content
  ) {
    self.key = key
    self.version = version
    self.failure = failure
    self.every = every
    self.load = load
    self.content = content
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let error { NessieErrorState(error, layout: .inline) { attempt += 1 } }
      if let value, loadedKey == key {
        content(value)
      } else if error == nil {
        NessieSpinner().frame(maxWidth: .infinity)
      }
    }
    .frame(maxWidth: .infinity, alignment: .leading)
    .task(id: "\(key)|\(version)|\(attempt)") { await read() }
  }

  @MainActor private func read() async {
    while !Task.isCancelled {
      do {
        let next = try await load()
        guard !Task.isCancelled else { return }
        value = next
        loadedKey = key
        error = nil
      } catch is CancellationError {
        return
      } catch let refusal {
        guard !Task.isCancelled else { return }
        if let status = (refusal as? ChatFailure)?.status, [401, 403, 404, 410].contains(status) { value = nil }
        error = advancedFailure(refusal, failure)
      }
      guard let every else { return }
      try? await Task.sleep(for: .seconds(every))
    }
  }
}

/// Rows of a list already read whole, a page at a time.
struct AdvancedPages<Item, Row: View>: View {
  let items: [Item]
  let identity: (Item) -> String
  var title: String?
  var footer: String?
  let row: (Item) -> Row
  @State private var page = 1
  @State private var pageSize = 25

  init(
    _ items: [Item], id identity: @escaping (Item) -> String, title: String? = nil, footer: String? = nil,
    @ViewBuilder row: @escaping (Item) -> Row
  ) {
    self.items = items
    self.identity = identity
    self.title = title
    self.footer = footer
    self.row = row
  }

  private var pageCount: Int { max(1, (items.count + pageSize - 1) / pageSize) }

  var body: some View {
    let current = min(page, pageCount)
    let shown = Array(items.dropFirst((current - 1) * pageSize).prefix(pageSize))
    NessieSection(title, footer: footer) {
      ForEach(shown.map { AdvancedKeyed(id: identity($0), item: $0) }) { row($0.item) }
    }
    AdminPager(
      page: current, pageCount: pageCount, total: items.count, pageSize: pageSize, onPage: { page = $0 },
      onPageSize: {
        pageSize = $0
        page = 1
      })
  }
}

struct AdvancedKeyed<Item>: Identifiable {
  let id: String
  let item: Item
}

/// A missing value as the server reads it: null, not an absent field.
func advancedOrNull(_ value: Any?) -> Any { value ?? NSNull() }
