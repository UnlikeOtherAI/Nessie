import Foundation

/// Localized text from `Tickets.xcstrings` with `{{placeholder}}` substitution.
func ticketsText(_ key: String, _ values: [String: String] = [:]) -> String {
  values.reduce(localizedText(key, table: "Tickets")) {
    $0.replacingOccurrences(of: "{{" + $1.key + "}}", with: $1.value)
  }
}

func ticketsCount(_ key: String, _ count: Int) -> String { ticketsPlural(key, count, [:]) }

/// A plural sentence with more than a count in it.
func ticketsPlural(_ key: String, _ count: Int, _ values: [String: String]) -> String {
  let language = chatLocale().language.languageCode?.identifier ?? "en"
  let form = count == 1 ? "one" : language == "cs" && (2...4).contains(count) ? "few" : "other"
  return ticketsText(key + "_" + form, values.merging(["count": String(count)]) { _, new in new })
}

/// When something on a ticket happened, as the chip says it: the time alone for today, the day before
/// it for anything older.
func ticketClock(_ raw: String, now: Date = Date()) -> String {
  guard let date = chatDate(raw) else { return "" }
  let locale = chatLocale()
  if Calendar.current.isDate(date, inSameDayAs: now) {
    return date.formatted(Date.FormatStyle(locale: locale).hour().minute())
  }
  return date.formatted(Date.FormatStyle(locale: locale).day().month(.abbreviated).hour().minute())
}

/// A JSON number as it was sent, so a field can hold a fraction a whole count would lose.
func ticketsNumber(_ value: ChatValue) -> Double? {
  if case .number(let number) = value { return number }
  return nil
}

/// A deadline is a whole UTC day on the wire (docs: web `task-meta.ts`): it is read and compared
/// in UTC, so the day shown never drifts with the reader's zone.
enum TicketDay {
  private static var utc: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
    return calendar
  }

  /// "2026-12-24" for an instant on the wire; empty for none.
  static func key(_ raw: String) -> String {
    guard let date = chatDate(raw) else { return "" }
    return key(utc.dateComponents([.year, .month, .day], from: date))
  }

  private static func key(_ parts: DateComponents) -> String {
    guard let year = parts.year, let month = parts.month, let day = parts.day else { return "" }
    return String(format: "%04d-%02d-%02d", year, month, day)
  }

  /// The day a picker chose, read in the device's own zone: a picked midnight is that day where it was picked.
  static func localKey(_ date: Date) -> String {
    key(local.dateComponents([.year, .month, .day], from: date))
  }

  /// A picker's date for a day: noon of that same day in the device's own zone. Nil for none.
  static func picked(_ key: String) -> Date? {
    let parts = key.split(separator: "-").compactMap { Int($0) }
    guard parts.count == 3 else { return nil }
    return local.date(from: DateComponents(year: parts[0], month: parts[1], day: parts[2], hour: 12))
  }

  /// The wire counts in the Gregorian calendar, whichever one the device shows.
  private static var local: Calendar {
    var calendar = Calendar(identifier: .gregorian)
    calendar.timeZone = .current
    return calendar
  }

  /// The instant a day stands for: midnight UTC.
  static func instant(of key: String) -> String? {
    guard let date = chatDate(key + "T00:00:00Z") else { return nil }
    let format = ISO8601DateFormatter()
    format.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
    return format.string(from: date)
  }

  /// The day in the reader's words: "24 Dec".
  static func label(_ raw: String) -> String? {
    guard let date = chatDate(raw) else { return nil }
    return date.formatted(Date.FormatStyle(locale: chatLocale(), timeZone: utc.timeZone).day().month(.abbreviated))
  }

  /// Whether a deadline's day has already begun, in UTC.
  static func isPast(_ raw: String) -> Bool {
    let key = self.key(raw)
    return !key.isEmpty && key < self.key(ISO8601DateFormatter().string(from: Date()))
  }
}
