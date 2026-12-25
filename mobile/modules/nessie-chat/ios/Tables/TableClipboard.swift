import Foundation

// Copy and paste of one cell and of a block of cells, in the tab-separated form spreadsheets put on
// the clipboard (`paste.ts` and the reading half of `cell-format.ts` on the web).
// The same rules live in tables/TableClipboard.kt.

/// A clipboard's text as rows of cells. Cells are split by tabs and rows by line breaks; a cell in
/// double quotes may hold tabs, line breaks and `""` for a quote, as a spreadsheet writes it. The
/// last line break is not a row.
func tableClipboardBlock(_ text: String) -> [[String]] {
  var rows: [[String]] = []
  var row: [String] = []
  var cell = ""
  var quoted = false
  var starting = true
  // Scalars and not characters: Swift reads "\r\n" as one character.
  let marks = Array(text.unicodeScalars)
  var index = 0
  func next() -> Unicode.Scalar? { index + 1 < marks.count ? marks[index + 1] : nil }
  while index < marks.count {
    let mark = marks[index]
    if quoted {
      if mark == "\"", next() == "\"" {
        cell.unicodeScalars.append(mark)
        index += 1
      } else if mark == "\"" {
        quoted = false
      } else {
        cell.unicodeScalars.append(mark)
      }
    } else if mark == "\"" && starting {
      quoted = true
      starting = false
    } else if mark == "\t" {
      row.append(cell)
      cell = ""
      starting = true
    } else if mark == "\n" || (mark == "\r" && next() != "\n") {
      rows.append(row + [cell])
      row = []
      cell = ""
      starting = true
    } else if mark != "\r" {
      cell.unicodeScalars.append(mark)
      starting = false
    }
    index += 1
  }
  if !cell.isEmpty || !row.isEmpty { rows.append(row + [cell]) }
  return rows
}

/// A block of cells' text for the clipboard, the way a spreadsheet reads it back.
func tableClipboardText(_ block: [[String]]) -> String {
  block.map { row in
    row.map { cell in
      let quotes = cell.unicodeScalars.contains { ["\t", "\n", "\r", "\""].contains($0) }
      return quotes ? "\"" + cell.replacingOccurrences(of: "\"", with: "\"\"") + "\"" : cell
    }
    .joined(separator: "\t")
  }
  .joined(separator: "\n")
}

/// A cell's text on the clipboard: what pastes back into the same column unchanged, here or in a
/// spreadsheet. Dates go as `YYYY-MM-DD`, a choice by its label, Yes/No in the reader's words.
func tableCopyText(_ style: TableCellStyle, _ value: TableCellValue, yes: String, noWord: String) -> String {
  if value.isEmpty { return "" }
  switch style.type {
  case .boolean: return value.isOn == true ? yes : noWord
  case .choice: return tableChoiceLabel(style, tableCellText(value))
  default: return tableCellText(value)
  }
}

/// What a person pasted, as a value of the column's type. Figures and text are read as they are when
/// they are typed; a day, a time, a choice and Yes or No are read from the way people write them.
func tablePastedInput(
  _ style: TableCellStyle, _ text: String, locale: Locale, yes: String, noWord: String
) -> TableCellInput {
  let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
  guard !trimmed.isEmpty else { return .value(.null) }
  switch style.type {
  case .boolean:
    let word = trimmed.lowercased(with: locale)
    if word == yes.lowercased(with: locale) || ["true", "yes", "1"].contains(word) { return .value(.flag(true)) }
    if word == noWord.lowercased(with: locale) || ["false", "no", "0"].contains(word) { return .value(.flag(false)) }
    return .refused("invalid_value")
  case .date:
    return tableWrittenDay(trimmed, locale: locale).map { .value(.string($0)) } ?? .refused("invalid_value")
  case .instant:
    return tableWrittenInstant(trimmed, locale: locale).map { .value(.string($0)) } ?? .refused("invalid_value")
  case .choice:
    let word = trimmed.lowercased(with: locale)
    let choice = style.choices.first { $0.code == trimmed || $0.label.lowercased(with: locale) == word }
    return choice.map { .value(.string($0.code)) } ?? .refused("unknown_choice")
  default:
    return tableCellInput(style, text, locale: locale)
  }
}

/// `2026-11-17`, or the reader's own way of writing a day ("17/11/2026", "11/17/2026", "17.11.2026").
func tableWrittenDay(_ text: String, locale: Locale) -> String? {
  let parts = text.split { !$0.isASCII || !$0.isNumber }.compactMap { Int($0) }
  guard parts.count == 3 else { return nil }
  let isWire = text.range(of: #"^\d{4}-\d{1,2}-\d{1,2}$"#, options: .regularExpression) != nil
  let order = isWire ? ["y", "M", "d"] : tableDayOrder(locale)
  guard order.count == 3 else { return nil }
  var named: [String: Int] = [:]
  for (index, name) in order.enumerated() { named[name] = parts[index] }
  guard var year = named["y"], let month = named["M"], let day = named["d"] else { return nil }
  if year < 100 { year += 2000 }
  let written = String(format: "%04d-%02d-%02d", year, month, day)
  return tableCalendarDate(written) == nil ? nil : written
}

/// The order day, month and year are written in the reader's language, as `y`, `M` and `d`.
private func tableDayOrder(_ locale: Locale) -> [String] {
  let pattern = DateFormatter.dateFormat(fromTemplate: "yMMdd", options: 0, locale: locale) ?? ""
  var order: [String] = []
  for mark in pattern {
    let name = mark == "L" ? "M" : String(mark)
    if ["y", "M", "d"].contains(name), !order.contains(name) { order.append(name) }
  }
  return order
}

/// A written date and time as a UTC instant; a bare day is midnight where the reader is.
func tableWrittenInstant(_ text: String, locale: Locale, zone: TimeZone = .current) -> String? {
  if let instant = tableInstant(text) { return tableInstantString(instant) }
  let clock = #"[\sT,]+(\d{1,2}):(\d{2})(:\d{2}(\.\d+)?)?$"#
  var day = text
  var hour = 0
  var minute = 0
  if let found = text.range(of: clock, options: .regularExpression) {
    day = String(text[..<found.lowerBound])
    let time = text[found].split { !$0.isNumber }.compactMap { Int($0) }
    guard time.count >= 2 else { return nil }
    hour = time[0]
    minute = time[1]
  }
  guard (0...23).contains(hour), (0...59).contains(minute),
    let written = tableWrittenDay(day.trimmingCharacters(in: .whitespaces), locale: locale),
    var parts = tableCalendarDay(written)
  else { return nil }
  parts.hour = hour
  parts.minute = minute
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = zone
  return calendar.date(from: parts).map(tableInstantString)
}

/// Where a pasted block lands: from the selected cell, rightwards and down.
struct TablePastePlan: Equatable {
  struct Update: Equatable {
    let row: TableRow
    var values: [String: TableCellValue]
  }

  /// One update per row the block lands on.
  var updates: [Update] = []
  /// The values of the rows to add below the last one.
  var inserts: [[String: TableCellValue]] = []
  /// Cells whose text does not fit its column, left as they were.
  var skipped = 0
  /// Lines the table has no room for.
  var leftOut = 0
}

/// The cells a block is pasted over: the first one, counted from 0, and how many are selected.
struct TablePasteTarget {
  let top: Int
  let left: Int
  var rows = 1
  var columns = 1
  /// How many more rows the table takes.
  var room = 0
}

/// Plans a paste. A block of one cell pasted over a selected block
/// fills every selected cell with it. Lines past the last row become new rows, while there is room;
/// the web leaves those out. A line with nothing to keep in it adds no row.
func tablePastePlan(
  _ block: [[String]], over target: TablePasteTarget, rows: [TableRow], columns: [TableColumn],
  read: (TableCellStyle, String) -> TableCellInput
) -> TablePastePlan {
  var plan = TablePastePlan()
  var lines = block
  if block.count == 1, block[0].count == 1, target.rows > 1 || target.columns > 1 {
    lines = Array(repeating: Array(repeating: block[0][0], count: target.columns), count: target.rows)
  }
  for (down, line) in lines.enumerated() {
    let isNew = !rows.indices.contains(target.top + down)
    if isNew && plan.inserts.count >= target.room {
      plan.leftOut = lines.count - down
      break
    }
    var values: [String: TableCellValue] = [:]
    for (across, text) in line.enumerated() where columns.indices.contains(target.left + across) {
      let column = columns[target.left + across]
      switch read(column.style, text) {
      case .value(let value): values[column.key] = value
      case .refused: plan.skipped += 1
      }
    }
    if isNew {
      values = values.filter { !$0.value.isEmpty }
      if !values.isEmpty { plan.inserts.append(values) }
    } else if !values.isEmpty {
      plan.updates.append(.init(row: rows[target.top + down], values: values))
    }
  }
  return plan
}
