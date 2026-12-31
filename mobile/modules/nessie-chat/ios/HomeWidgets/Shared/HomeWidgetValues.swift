import SwiftUI

/// One value a widget shows.
enum HomeWidgetScalar: Equatable {
  case text(String), number(Double), flag(Bool), none

  init(_ json: HomeWidgetJSON) {
    if let text = json.text {
      self = .text(text)
    } else if let flag = json.flag {
      self = .flag(flag)
    } else if let number = json.number {
      self = .number(number)
    } else {
      self = .none
    }
  }

  var isThere: Bool {
    switch self {
    case .text(let text): return !text.isEmpty
    case .number(let number): return number != 0
    case .flag(let flag): return flag
    case .none: return false
    }
  }

  var number: Double? {
    switch self {
    case .number(let number): return number
    case .text(let text): return Double(text)
    case .flag, .none: return nil
    }
  }

  /// An instant, or a calendar day as this device counts it.
  var date: Date? {
    switch self {
    case .number(let number):
      return number > 0 ? Date(timeIntervalSince1970: number > 1e11 ? number / 1000 : number) : nil
    case .text(let text): return Self.instant(text)
    case .flag, .none: return nil
    }
  }

  private static func instant(_ text: String) -> Date? {
    if text.count == 10 {
      let parts = text.split(separator: "-").compactMap { Int($0) }
      guard parts.count == 3 else { return nil }
      return Calendar.current.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2]))
    }
    let reader = ISO8601DateFormatter()
    if let date = reader.date(from: text) { return date }
    reader.formatOptions.insert(.withFractionalSeconds)
    return reader.date(from: text)
  }
}

/// What the server last gave for a widget, or the invented values of its design.
struct HomeWidgetContent {
  struct Source {
    let values: [String: HomeWidgetScalar]
    let rows: [[String: HomeWidgetScalar]]
    let failed: Bool
  }

  let fetchedAt: Date
  let sources: [String: Source]

  init(sources: HomeWidgetJSON, fetchedAt: Date) {
    self.fetchedAt = fetchedAt
    self.sources = sources.fields.mapValues { source in
      Source(
        values: source["values"].fields.mapValues(HomeWidgetScalar.init),
        rows: source["rows"].items.map { $0.fields.mapValues(HomeWidgetScalar.init) },
        failed: source["error"].exists)
    }
  }

  init?(_ json: HomeWidgetJSON) {
    guard let fetched = HomeWidgetScalar(json["fetchedAt"]).date else { return nil }
    self.init(sources: json["sources"], fetchedAt: fetched)
  }
}

/// The values as one part of the layout sees them: inside a list, `row` is the item being drawn.
struct HomeWidgetValues {
  let content: HomeWidgetContent
  let now: Date
  var row: [String: HomeWidgetScalar]?

  func at(_ row: [String: HomeWidgetScalar]) -> HomeWidgetValues {
    var inside = self
    inside.row = row
    return inside
  }

  func rows(_ source: String) -> [[String: HomeWidgetScalar]] { content.sources[source]?.rows ?? [] }

  func scalar(_ source: String, _ key: String?) -> HomeWidgetScalar? {
    if source == "now" { return .number(now.timeIntervalSince1970) }
    if source == "row" { return key.flatMap { row?[$0] } }
    guard let found = content.sources[source], !found.failed else { return nil }
    guard let key else { return .number(Double(found.rows.count)) }
    return found.values[key] ?? (key == "count" ? .number(Double(found.rows.count)) : nil)
  }

  /// `tickets.count`, or `!tickets.count` for the opposite. What could not be read is neither.
  func allows(_ condition: String?) -> Bool {
    guard let condition else { return true }
    let opposite = condition.hasPrefix("!")
    let parts = condition.drop { $0 == "!" }.split(separator: ".").map(String.init)
    guard let source = parts.first, let value = scalar(source, parts.dropFirst().first) else { return false }
    return value.isThere != opposite
  }

  // MARK: Words

  private struct Piece {
    let source: String
    let key, format, argument: String?
  }

  private static let template = try? NSRegularExpression(
    pattern: #"\{\{\s*([a-zA-Z]\w*)(?:\.([a-zA-Z]\w*))?\s*(?:\|\s*([a-z]+)(?::([\w-]+))?\s*)?\}\}"#)

  /// The words of a template, in order: written ones, and values.
  private static func pieces<Part>(_ text: String, plain: (String) -> Part, value: (Piece) -> Part) -> [Part] {
    let whole = text as NSString
    var parts: [Part] = []
    var end = 0
    for match in template?.matches(in: text, range: NSRange(location: 0, length: whole.length)) ?? [] {
      if match.range.location > end {
        parts.append(plain(whole.substring(with: NSRange(location: end, length: match.range.location - end))))
      }
      func group(_ index: Int) -> String? {
        let range = match.range(at: index)
        return range.location == NSNotFound ? nil : whole.substring(with: range)
      }
      parts.append(value(Piece(source: group(1) ?? "", key: group(2), format: group(3), argument: group(4))))
      end = match.range.location + match.range.length
    }
    if end < whole.length { parts.append(plain(whole.substring(from: end))) }
    return parts
  }

  /// A countdown goes on by itself on the Home Screen, so it is a piece of its own.
  func text(_ template: String, caps: Bool = false) -> Text {
    func shown(_ words: String) -> Text { Text(verbatim: caps ? words.localizedUppercase : words) }
    return Self.pieces(template, plain: shown) { piece in
      if let date = scalar(piece.source, piece.key)?.date {
        if piece.format == "relative" { return Text(date, style: .relative) }
        if piece.format == "timer" { return Text(date, style: .timer) }
      }
      return shown(words(piece))
    }.reduce(Text(verbatim: "")) { $0 + $1 }
  }

  func string(_ template: String) -> String {
    Self.pieces(template, plain: { $0 }, value: words).joined()
  }

  private func words(_ piece: Piece) -> String {
    guard let value = scalar(piece.source, piece.key) else { return "–" }
    if value == .none { return "" }
    if let date = value.date, let written = Self.day(date, piece.format) { return written }
    if let number = value.number, let written = Self.amount(number, piece.format, piece.argument) { return written }
    switch value {
    case .text(let text): return piece.format == "initials" ? Self.initials(text) : text
    case .number(let number): return number.formatted(.number.precision(.fractionLength(0...2)))
    case .flag(let flag): return flag ? "✓" : "–"
    case .none: return ""
    }
  }

  private static func day(_ date: Date, _ format: String?) -> String? {
    switch format {
    case "time": return date.formatted(.dateTime.hour().minute())
    case "date": return date.formatted(.dateTime.day().month(.abbreviated))
    case "weekday": return date.formatted(.dateTime.weekday(.wide))
    case "day": return date.formatted(.dateTime.day())
    default: return nil
    }
  }

  private static func amount(_ number: Double, _ format: String?, _ argument: String?) -> String? {
    switch format {
    case "number": return number.formatted(.number.precision(.fractionLength(0...1)))
    case "compact": return number.formatted(.number.notation(.compactName).precision(.significantDigits(1...3)))
    case "percent":
      // A share is written 0.4 by one source and 40 by another.
      return (abs(number) <= 1 ? number : number / 100).formatted(.percent.precision(.fractionLength(0)))
    case "currency":
      let cents = abs(number) < 1000 ? 0...2 : 0...0
      return number.formatted(.currency(code: argument ?? "EUR").precision(.fractionLength(cents)))
    default: return nil
    }
  }

  private static func initials(_ name: String) -> String {
    name.split(separator: " ").prefix(2).compactMap { $0.first.map(String.init) }.joined().localizedUppercase
  }

  /// How much of the whole is done, from 0 to 1.
  func fraction(_ value: String, of total: String?) -> Double {
    guard let part = number(value) else { return 0 }
    guard let total else { return min(max(part, 0), 1) }
    guard let whole = number(total), whole > 0 else { return 0 }
    return min(max(part / whole, 0), 1)
  }

  private func number(_ template: String) -> Double? {
    let found = Self.pieces(template, plain: { Double($0.trimmingCharacters(in: .whitespaces)) }, value: { piece in
      scalar(piece.source, piece.key)?.number
    })
    return found.compactMap { $0 }.first
  }
}
