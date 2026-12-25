import Foundation

// How a cell's value reads (`cell-format.ts` on the web). Reading a typed figure
// into a number is a structural check on data, the same one an import makes.

/// What a cell's column is, for drawing and editing its values: the type, a number's unit and
/// decimal places, and a Choice's choices.
struct TableCellStyle: Hashable {
  var type: TableColumnType
  var unit: String?
  var scale: Int?
  var choices: [TableChoice]
  var kind: TableColumnKind { type.kind }

  /// The five fields every row has: `id` is text, the two times are instants, the rest is text.
  static func reserved(_ key: String) -> TableCellStyle {
    switch key {
    case "created_at", "updated_at": return TableCellStyle(type: .instant, unit: nil, scale: nil, choices: [])
    default: return TableCellStyle(type: .text, unit: nil, scale: nil, choices: [])
    }
  }
}

extension TableColumnOptions {
  /// How a cell of a column of `kind` reads.
  func style(of kind: TableColumnKind) -> TableCellStyle {
    switch self {
    case .integer(let unit): return TableCellStyle(type: .integer, unit: unit, scale: nil, choices: [])
    case .decimal(let scale, let unit): return TableCellStyle(type: .decimal, unit: unit, scale: scale, choices: [])
    case .choices(let choices): return TableCellStyle(type: .choice, unit: nil, scale: nil, choices: choices)
    case .text, .none: return TableCellStyle(type: type(of: kind), unit: nil, scale: nil, choices: [])
    }
  }
}

extension TableColumn {
  /// The column as a cell reads it.
  var style: TableCellStyle { options.style(of: kind) }
}

extension TableImportColumn {
  /// A proposed column's sample values read as they will in the table.
  var style: TableCellStyle { options.style(of: kind) }
}

/// Formatters are made once per language and shape; a list draws hundreds of cells.
final class TableFormats: @unchecked Sendable {
  static let shared = TableFormats()
  private let lock = NSLock()
  private var numbers: [String: NumberFormatter] = [:]
  private var dates: [String: DateFormatter] = [:]

  private func number(locale: Locale, scale: Int?) -> NumberFormatter {
    let key = locale.identifier + ":" + String(scale ?? -1)
    return lock.withLock {
      if let cached = numbers[key] { return cached }
      let formatter = NumberFormatter()
      formatter.locale = locale
      formatter.numberStyle = .decimal
      if let scale {
        formatter.minimumFractionDigits = scale
        formatter.maximumFractionDigits = scale
      } else {
        formatter.maximumFractionDigits = 10
      }
      numbers[key] = formatter
      return formatter
    }
  }

  private func date(locale: Locale, template: String) -> DateFormatter {
    let key = locale.identifier + ":" + template
    return lock.withLock {
      if let cached = dates[key] { return cached }
      let formatter = DateFormatter()
      formatter.locale = locale
      formatter.setLocalizedDateFormatFromTemplate(template)
      dates[key] = formatter
      return formatter
    }
  }

  /// A figure in the reader's digits and separators, with the column's decimal places.
  func figure(_ value: Double, locale: Locale, scale: Int? = nil) -> String {
    let formatter = number(locale: locale, scale: scale)
    return lock.withLock { formatter.string(from: NSNumber(value: value)) ?? String(value) }
  }

  /// A count, "4,340", in the reader's own digits and separators.
  func count(_ value: Int, locale: Locale) -> String {
    let formatter = number(locale: locale, scale: nil)
    return lock.withLock { formatter.string(from: NSNumber(value: value)) ?? String(value) }
  }

  /// The reader's day as the wire writes it, `YYYY-MM-DD`: the one a date picker shows them.
  func dayString(date: Date) -> String {
    let day = gregorian.dateComponents([.year, .month, .day], from: date)
    return String(format: "%04d-%02d-%02d", day.year ?? 0, day.month ?? 0, day.day ?? 0)
  }

  /// "12 November", with the year only when it is not this one.
  func day(_ date: Date, locale: Locale, year: Bool) -> String {
    let formatter = self.date(locale: locale, template: year ? "yMMMMd" : "MMMMd")
    return lock.withLock { formatter.string(from: date) }
  }

  /// "12 Nov 2026", as a date cell reads on the web: a column of days may span years.
  func cellDay(_ date: Date, locale: Locale) -> String {
    let formatter = self.date(locale: locale, template: "yMMMd")
    return lock.withLock { formatter.string(from: date) }
  }

  /// A day and a time of day.
  func moment(_ date: Date, locale: Locale) -> String {
    let formatter = self.date(locale: locale, template: "yMMMdjmm")
    return lock.withLock { formatter.string(from: date) }
  }

  /// The reader's decimal mark and group mark.
  func separators(_ locale: Locale) -> (decimal: String, group: String) {
    let plain = number(locale: locale, scale: nil)
    let decimal: String = lock.withLock {
      guard let text = plain.string(from: NSNumber(value: 1.5)) else { return "." }
      return text.first { !$0.isNumber }?.description ?? "."
    }
    let grouped = NumberFormatter()
    grouped.locale = locale
    grouped.numberStyle = .decimal
    let group: String = lock.withLock {
      guard let text = grouped.string(from: NSNumber(value: 10_000)) else { return "," }
      let mark = text.first { !$0.isNumber && $0.description != decimal }
      return mark?.description ?? ","
    }
    return (decimal, group)
  }
}

private let gregorian = Calendar(identifier: .gregorian)
private let instantFractional: ISO8601DateFormatter = {
  let formatter = ISO8601DateFormatter()
  formatter.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
  return formatter
}()
private let instantPlain = ISO8601DateFormatter()

/// A UTC instant as the wire writes it.
func tableInstantString(_ date: Date) -> String { instantPlain.string(from: date) }

/// The instant a wire string names, whatever its fractions of a second.
func tableInstant(_ raw: String) -> Date? {
  instantPlain.date(from: raw) ?? instantFractional.date(from: raw)
}

/// `YYYY-MM-DD` as a calendar day, never shifted by the reader's time zone; nil for a day that is not one.
func tableCalendarDate(_ raw: String) -> Date? {
  guard let day = tableCalendarDay(raw) else { return nil }
  return day.isValidDate(in: gregorian) ? gregorian.date(from: day) : nil
}

/// `YYYY-MM-DD` as a calendar day, never shifted by the reader's time zone.
func tableCalendarDay(_ raw: String) -> DateComponents? {
  let parts = raw.split(separator: "-")
  guard parts.count == 3, let year = Int(parts[0]), let month = Int(parts[1]), let day = Int(parts[2]),
    (1...12).contains(month), (1...31).contains(day)
  else { return nil }
  return DateComponents(year: year, month: month, day: day)
}

/// A unit that is one symbol (£, $, €) goes before the figure; a word or % goes after it.
func tableUnitGoesBefore(_ unit: String) -> Bool {
  guard unit.unicodeScalars.count == 1, let scalar = unit.unicodeScalars.first else { return false }
  return !scalar.properties.isAlphabetic && scalar.properties.numericType == nil && scalar != "%"
    && !CharacterSet.whitespacesAndNewlines.contains(scalar)
}

func tableWithUnit(_ figure: String, _ unit: String?) -> String {
  guard let unit, !unit.isEmpty else { return figure }
  if tableUnitGoesBefore(unit) {
    return figure.hasPrefix("-") ? "-" + unit + String(figure.dropFirst()) : unit + figure
  }
  return unit == "%" ? figure + "%" : figure + " " + unit
}

/// The value a decimal or a whole number holds: a decimal is always served as a string.
func tableFigure(of value: TableCellValue) -> Double? {
  switch value {
  case .number(let number): return number
  case .string(let text): return Double(text)
  default: return nil
  }
}

/// A figure with no exponent and no decimal mark when it is whole.
func tablePlainFigure(_ value: Double) -> String {
  if value.rounded() == value, abs(value) < 1e15 { return String(format: "%.0f", value) }
  return String(value)
}

/// A choice's label for its code; the code itself when the choice has gone.
func tableChoiceLabel(_ style: TableCellStyle, _ code: String) -> String {
  style.choices.first { $0.code == code }?.label ?? code
}

/// The text a cell shows. An empty cell is empty, never "null".
func tableFormatCell(
  _ style: TableCellStyle, _ value: TableCellValue, locale: Locale, yes: String, noWord: String
) -> String {
  switch value {
  case .null: return ""
  case .string(let text): if text.isEmpty { return "" }
  default: break
  }
  switch style.type {
  case .decimal:
    guard let figure = tableFigure(of: value) else { return tableCellText(value) }
    return tableWithUnit(TableFormats.shared.figure(figure, locale: locale, scale: style.scale), style.unit)
  case .integer:
    guard let figure = tableFigure(of: value) else { return tableCellText(value) }
    return tableWithUnit(TableFormats.shared.figure(figure, locale: locale, scale: 0), style.unit)
  case .boolean:
    // A value that is neither yes nor no reads as written, never as "No".
    return value.isOn.map { $0 ? yes : noWord } ?? tableCellText(value)
  case .date:
    guard let date = value.text.flatMap(tableCalendarDate) else { return tableCellText(value) }
    return TableFormats.shared.cellDay(date, locale: locale)
  case .instant:
    guard let text = value.text, let date = tableInstant(text) else { return tableCellText(value) }
    return TableFormats.shared.moment(date, locale: locale)
  case .choice:
    return tableChoiceLabel(style, tableCellText(value))
  default:
    return tableCellText(value)
  }
}

/// A cell as plain text: what a list, a sentence or a comparison reads.
func tableCellText(_ value: TableCellValue) -> String {
  switch value {
  case .string(let text): return text
  case .number(let number): return tablePlainFigure(number)
  case .flag(let flag): return flag ? "true" : "false"
  case .null: return ""
  }
}

/// Take the column's unit off either end of what was typed; "-£12" stays a negative figure.
func tableStripUnit(_ text: String, _ unit: String?) -> String {
  guard let unit, !unit.isEmpty else { return text }
  var out = text
  if out.hasPrefix(unit) {
    out.removeFirst(unit.count)
  } else if out.hasPrefix("-" + unit) {
    out = "-" + out.dropFirst(unit.count + 1)
  }
  if out.hasSuffix(unit) { out.removeLast(unit.count) }
  return out.trimmingCharacters(in: .whitespaces)
}

/// A typed figure as a plain decimal string ("1234.5"), whatever the reader's separators: the
/// locale's decimal mark is the decimal point, its group mark and spaces are dropped. Where the
/// locale's mark is a comma and only a point was typed, the point is the decimal point, as people
/// paste figures. Nil when it is not a figure.
func tableNormaliseFigure(_ text: String, locale: Locale) -> String? {
  let marks = TableFormats.shared.separators(locale)
  var figure = text.filter { !$0.isWhitespace && $0 != "'" }
  if marks.decimal != ".", !figure.contains(marks.decimal), figure.filter({ $0 == "." }).count == 1 {
    figure = figure.replacingOccurrences(of: ".", with: marks.decimal)
  }
  if marks.group != marks.decimal { figure = figure.replacingOccurrences(of: marks.group, with: "") }
  if marks.decimal != "." { figure = figure.replacingOccurrences(of: marks.decimal, with: ".") }
  if figure.hasPrefix("+") { figure.removeFirst() }
  return tableIsFigure(figure) ? (figure.hasSuffix(".") ? String(figure.dropLast()) : figure) : nil
}

/// `-12`, `-12.5` or `-.5`, and nothing else.
func tableIsFigure(_ text: String) -> Bool {
  var digits = 0
  var dots = 0
  for (index, scalar) in text.unicodeScalars.enumerated() {
    if scalar == "-" && index == 0 { continue }
    if scalar == "." {
      dots += 1
      continue
    }
    guard (48...57).contains(scalar.value), dots <= 1 else { return false }
    digits += 1
  }
  return digits > 0 && dots <= 1
}
