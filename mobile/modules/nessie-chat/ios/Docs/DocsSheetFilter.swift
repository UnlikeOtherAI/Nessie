import NessieUI
import SwiftUI

/// What one column of a filter lets through.
enum DocsSheetCriterion: Equatable {
  case values([String], blanks: Bool)
  case condition(DocsSheetCondition, String, String)
}

/// The web's conditions, in its order, by the name the server gives them.
enum DocsSheetCondition: String, CaseIterable {
  case empty, notEmpty, contains, notContains, startsWith, endsWith
  case equal = "eq"
  case unequal = "ne"
  case greater = "gt"
  case greaterOrEqual = "gte"
  case less = "lt"
  case lessOrEqual = "lte"
  case between

  var operands: Int {
    switch self {
    case .empty, .notEmpty: return 0
    case .between: return 2
    default: return 1
    }
  }
}

/// The filter of one sheet: the block it covers, its heading row included, and what each column lets through.
struct DocsSheetFilter: Equatable {
  var range: NessieSheetRange
  var columns: [Int: DocsSheetCriterion]

  init(range: NessieSheetRange, columns: [Int: DocsSheetCriterion] = [:]) {
    self.range = range
    self.columns = columns
  }

  init?(_ value: ChatValue) {
    guard let range = NessieSheetRange(value["range"]) else { return nil }
    self.range = range
    columns = [:]
    guard case .object(let found) = value["columns"] else { return }
    for (key, item) in found {
      guard let column = Int(key) else { continue }
      if item["kind"].text == "values" {
        columns[column] = .values(item["values"].items.map(\.text), blanks: item["blanks"].yes)
      } else if let condition = DocsSheetCondition(rawValue: item["op"].text) {
        columns[column] = .condition(condition, item["value"].text, item["value2"].text)
      }
    }
  }

  /// The whole model, as the server keeps it. Which rows it hides is the server's to say.
  var json: [String: Any] {
    var found: [String: Any] = [:]
    for (column, criterion) in columns {
      switch criterion {
      case .values(let values, let blanks):
        found[String(column)] = ["kind": "values", "values": values, "blanks": blanks] as [String: Any]
      case .condition(let condition, let first, let second):
        var item: [String: Any] = ["kind": "condition", "op": condition.rawValue, "value": first]
        if condition.operands == 2 { item["value2"] = second }
        found[String(column)] = item
      }
    }
    return [
      "range": DocsSheetRules.json(range), "columns": found, "hiddenRows": [Int](), "appliedAtSeq": "0"
    ]
  }

  /// What a chip says about one column, in the words of the web's.
  static func label(_ criterion: DocsSheetCriterion, column name: String) -> String {
    switch criterion {
    case .values(let values, let blanks):
      if values.isEmpty { return sheetsText("filter.blanksOnly", ["column": name]) }
      let rest = values.count - 2
      return sheetsText("filter.values", [
        "column": name, "values": values.prefix(2).joined(separator: ", "),
        "rest": rest > 0 ? sheetsText("filter.more", ["count": String(rest)]) : "",
        "blanks": blanks ? sheetsText("filter.withBlanks") : ""
      ])
    case .condition(let condition, let first, let second):
      let sign = sheetsText("operator." + condition.rawValue)
      switch condition.operands {
      case 0: return sheetsText("filter.noValue", ["column": name, "operator": sign])
      case 2: return sheetsText("filter.between", ["column": name, "first": first, "second": second])
      default: return sheetsText("filter.oneValue", ["column": name, "operator": sign, "value": first])
      }
    }
  }
}

extension DocsSheetSession {
  func readFilter(_ api: ChatAPI, sheet: Int) async {
    do {
      let value = try await api.get(path.filter(sheet: sheet), forceNetwork: true)
      guard sheet == self.sheet else { return }
      filter = DocsSheetFilter(value["filter"])
      if let range = filter?.range { await readHeadings(of: range) }
    } catch {
      // Not knowing the filter costs its chips only; the rows it hides are part of the layout.
      NSLog("Docs: the filter of a sheet could not be read: %@", error.localizedDescription)
    }
  }

  /// The heading row can be far above what is on the screen, and the chips and lists name columns by it.
  func readHeadings(of range: NessieSheetRange) async {
    let row = NessieSheetRange(
      top: range.top, left: range.left, bottom: range.top,
      right: min(range.right, range.left + DocsSheetRules.cellLimit - 1))
    guard let api, let value = try? await api.get(path.window(sheet: sheet, range: row), forceNetwork: true),
      let window = DocsSheetWindow(value, fontSize: layout?.fontSize ?? 0), window.headSeq >= head else { return }
    merge(window, whole: true)
  }

  /// The block a new filter covers: what is selected, or the whole sheet.
  var filterable: NessieSheetRange {
    filter?.range ?? DocsSheetRules.used(
      selection.isOneCell ? NessieSheetRange(top: 1, left: 1, bottom: rows, right: columns) : selection,
      rows: layout?.usedRows ?? 1, columns: layout?.usedColumns ?? 1)
  }

  /// What a column is called: its cell in the heading row, or its letters.
  func heading(of column: Int, in range: NessieSheetRange) -> String {
    let words = cells[NessieSheetCell(row: range.top, column: column)]?.text
      .trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
    return words.isEmpty ? sheetsText("columnNamed", ["column": NessieSheetCell.columnName(column)]) : words
  }

  /// Nil takes the criterion of that column away.
  func setFilter(column: Int, by criterion: DocsSheetCriterion?) {
    var next = filter ?? DocsSheetFilter(range: filterable)
    next.columns[column] = criterion
    let body = next.json
    work { api, path in try await api.get(path.filter(sheet: self.sheet), "PUT", body) }
  }

  func clearFilter() {
    work { api, path in try await api.get(path.filter(sheet: self.sheet), "DELETE") }
  }

  func reapplyFilter() {
    work { api, path in try await api.get(path.filter(sheet: self.sheet) + "/reapply", "POST", [:]) }
  }

  /// One change that is not the grid's own. It waits for the changes made before it, and everything is read
  /// again after it.
  func work(
    _ run: @escaping @MainActor (ChatAPI, DocsSheetPath) async throws -> ChatValue,
    then: @escaping @MainActor (ChatValue) -> Void = { _ in }
  ) {
    guard !isWorking, let api else { return }
    guard !isOffline else {
      refusal = sheetsText("needsConnection")
      return
    }
    commit(moving: false)
    isWorking = true
    refusal = nil
    Task {
      defer { isWorking = false }
      while !queue.isEmpty, !isOffline { try? await Task.sleep(for: .milliseconds(100)) }
      do {
        let answer = try await run(api, path)
        then(answer)
        changed()
        await refresh().value
      } catch {
        let failure = error as? ChatFailure
        refusal = failure?.refusedDefinitively == true
          ? sheetsText(DocsSheetRules.refusal(code: failure?.code ?? "", status: failure?.status))
          : sheetsText("needsConnection")
      }
    }
  }
}
