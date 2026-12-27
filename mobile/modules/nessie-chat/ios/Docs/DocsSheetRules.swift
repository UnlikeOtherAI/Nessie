import Foundation
#if canImport(NessieUI)
import NessieUI
#endif

/// What a spreadsheet's grid needs worked out before anything is drawn or sent: which blocks to read, how a
/// selection is written for the server, and text that goes to and from the clipboard.
/// Nothing here reads the network. The same rules live in docs/DocsSheetRules.kt.
enum DocsSheetRules {
  static let lastRow = 1_048_576
  static let lastColumn = 16_384
  /// Cells are read a block at a time, well inside the server's limit for one read.
  static let blockRows = 100
  static let blockColumns = 26
  /// The most cells one read or one write may hold.
  static let cellLimit = 10_000

  /// How many rows, or columns, the grid offers: everything in use and some room after it. It only grows, so
  /// the sheet never jumps while a person is at its end.
  static func offered(used: Int, shown: Int, before: Int, block: Int, most: Int) -> Int {
    min(most, max(before, block, used + block / 2, shown + block / 2))
  }

  /// The blocks that cover what is on the screen.
  static func blocks(covering ranges: [NessieSheetRange]) -> Set<DocsSheetBlock> {
    var found: Set<DocsSheetBlock> = []
    for range in ranges {
      for down in (range.top - 1) / blockRows...(range.bottom - 1) / blockRows {
        for across in (range.left - 1) / blockColumns...(range.right - 1) / blockColumns {
          found.insert(DocsSheetBlock(down: down, across: across))
        }
      }
    }
    return found
  }

  /// A selection as the server takes it. A whole column runs to the sheet's last row, not to the last one shown.
  static func wire(_ range: NessieSheetRange, rows: Int, columns: Int) -> NessieSheetRange {
    NessieSheetRange(
      top: range.top, left: range.left,
      bottom: range.top == 1 && range.bottom >= rows ? lastRow : range.bottom,
      right: range.left == 1 && range.right >= columns ? lastColumn : range.right)
  }

  /// The part of a selection that can hold anything, for what has to go through it cell by cell.
  static func used(_ range: NessieSheetRange, rows: Int, columns: Int) -> NessieSheetRange {
    NessieSheetRange(
      top: range.top, left: range.left,
      bottom: max(range.top, min(range.bottom, max(1, rows))),
      right: max(range.left, min(range.right, max(1, columns))))
  }

  /// What a copy takes. Empty cells a person selected are part of it, since pasting them empties what is there;
  /// a whole row or column ends where the sheet does.
  static func copied(
    _ range: NessieSheetRange, rows: Int, columns: Int, usedRows: Int, usedColumns: Int
  ) -> NessieSheetRange {
    let whole = wire(range, rows: rows, columns: columns)
    let inUse = used(range, rows: usedRows, columns: usedColumns)
    return NessieSheetRange(
      top: range.top, left: range.left,
      bottom: whole.bottom == lastRow ? inUse.bottom : range.bottom,
      right: whole.right == lastColumn ? inUse.right : range.right)
  }

  static func json(_ range: NessieSheetRange) -> [String: Any] {
    ["r0": range.top, "c0": range.left, "r1": range.bottom, "c1": range.right]
  }

  // MARK: The clipboard

  /// Rows and cells out of tab separated text, as every spreadsheet writes it. A cell in quotes may hold tabs,
  /// line breaks and doubled quotes.
  static func table(from text: String) -> [[String]] {
    var rows: [[String]] = []
    var row: [String] = []
    var cell = ""
    var quoted = false
    let letters = Array(text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n"))
    var place = 0
    while place < letters.count {
      let letter = letters[place]
      place += 1
      if quoted {
        if letter != "\"" {
          cell.append(letter)
        } else if place < letters.count, letters[place] == "\"" {
          cell.append(letter)
          place += 1
        } else {
          quoted = false
        }
      } else if letter == "\"", cell.isEmpty {
        quoted = true
      } else if letter == "\t" {
        row.append(cell)
        cell = ""
      } else if letter == "\n" {
        rows.append(row + [cell])
        row = []
        cell = ""
      } else {
        cell.append(letter)
      }
    }
    if !cell.isEmpty || !row.isEmpty { rows.append(row + [cell]) }
    let width = rows.map(\.count).max() ?? 0
    return rows.map { $0 + Array(repeating: "", count: width - $0.count) }
  }

  static func text(from table: [[String]]) -> String {
    table.map { row in
      row.map { cell in
        guard cell.contains(where: { "\t\n\"".contains($0) }) else { return cell }
        return "\"" + cell.replacingOccurrences(of: "\"", with: "\"\"") + "\""
      }.joined(separator: "\t")
    }.joined(separator: "\n")
  }

  // MARK: Writing a formula

  /// Whether a tap on a cell belongs in the formula being written: right after its sign, an operator, an open
  /// bracket or a separator.
  static func takesReference(_ draft: String) -> Bool {
    guard draft.hasPrefix("="), let last = draft.last(where: { $0 != " " }) else { return false }
    // An odd number of quotes means the person is inside a text.
    return "=(,;+-*/^&<>:".contains(last) && draft.filter { $0 == "\"" }.count.isMultiple(of: 2)
  }

  // MARK: Number formats

  /// The formats a person can choose by name, in the order the list shows them.
  static let formats: [(id: String, code: String)] = [
    ("general", "general"), ("number", "#,##0.00"), ("integer", "#,##0"), ("percent", "0.00%"),
    ("euro", "#,##0.00\\ \"€\""), ("dollar", "\"$\"#,##0.00"), ("pound", "\"£\"#,##0.00"),
    ("koruna", "#,##0.00\\ \"Kč\""), ("scientific", "0.00E+00"), ("date", "dd/mm/yyyy"),
    ("isoDate", "yyyy-mm-dd"), ("time", "hh:mm:ss"), ("text", "@")
  ]

  /// The same format with one more or one fewer decimal place; nil when it has no digits to change.
  static func decimals(_ code: String, by step: Int) -> String? {
    let source = code.isEmpty || code.lowercased() == "general" ? "0" : code
    // Only the first section, which is the one for ordinary numbers, says how many places there are.
    var letters = Array(source)
    var quoted = false
    var last: Int?
    var point: Int?
    for (place, letter) in letters.enumerated() {
      if letter == "\"" { quoted.toggle() }
      if quoted { continue }
      if letter == ";" { break }
      if letter == ".", point == nil, last != nil { point = place }
      if letter == "0" || letter == "#" {
        if point == nil || last.map({ $0 == place - 1 }) == true || point == place - 1 { last = place }
      }
    }
    guard let last else { return nil }
    let places = point.map { max(0, last - $0) } ?? 0
    if step > 0 {
      guard places < 15 else { return nil }
      letters.insert(contentsOf: point == nil ? [".", "0"] : ["0"], at: max(last, point ?? last) + 1)
    } else {
      guard let point, places > 0 else { return nil }
      if places == 1 { letters.removeSubrange(point...last) } else { letters.remove(at: last) }
    }
    return String(letters)
  }

  // MARK: Refusals

  /// The words for a refusal, by the server's code. Its own sentence is English and is never shown.
  static func refusal(code: String, status: Int?) -> String {
    switch code {
    case "SPREADSHEET_STRUCTURAL_CONFLICT", "SPREADSHEET_CATCHUP_EXPIRED": return "refused.moved"
    case "SPREADSHEET_SHEET_NAME_TAKEN": return "refused.nameTaken"
    case "SPREADSHEET_LAST_SHEET": return "refused.lastSheet"
    case "SPREADSHEET_NUMBER_FORMAT_REFUSED": return "refused.numberFormat"
    case "SPREADSHEET_NOTHING_TO_UNDO": return "refused.nothingToUndo"
    case "SPREADSHEET_UNDO_BLOCKED": return "refused.undoBlocked"
    case "SPREADSHEET_ENGINE_MISMATCH": return "refused.engine"
    case "SPREADSHEET_TOO_LARGE": return "refused.tooLarge"
    default: return [401, 403, 404, 410].contains(status ?? 0) ? "refused.access" : "refused.other"
    }
  }
}

/// One block of cells as they are read: the hundred rows and twenty-six columns at a place.
struct DocsSheetBlock: Hashable {
  let down: Int
  let across: Int

  var range: NessieSheetRange {
    let rows = DocsSheetRules.blockRows
    let columns = DocsSheetRules.blockColumns
    return NessieSheetRange(
      top: down * rows + 1, left: across * columns + 1,
      bottom: min(DocsSheetRules.lastRow, (down + 1) * rows),
      right: min(DocsSheetRules.lastColumn, (across + 1) * columns))
  }
}
