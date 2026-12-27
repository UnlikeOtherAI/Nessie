import NessieUI
import SwiftUI

/// The sheet grid as a table of records: named columns with a menu each, rows to tick, totals under them and a
/// field over the cell that is being changed. One quantity was refused, and says so under its field.
struct RecordsExample: View {
  @State private var selection = NessieSheetRange(NessieSheetCell(row: 3, column: 3))
  @State private var edited: NessieSheetCell? = NessieSheetCell(row: 3, column: 3)
  @State private var text = "a dozen"
  @State private var typed: [NessieSheetCell: String] = [:]
  @State private var paid: Set<Int> = [1, 4]
  @State private var ticked: Set<Int> = [2]
  @State private var menu: String?
  @State private var widths: [NessieSheetAxis.Run] = [.init(start: 1, end: 1, size: 150)]
  private let headings: [NessieSheetRecords.Heading] = [
    .init("Client", icon: .textBlock, mark: .arrowUp), .init("Stage", icon: .list),
    .init("Quantity", icon: .channel), .init("Paid", icon: .squareCheck), .init("Email", icon: .mail)
  ]
  private let clients = ["Brightwater", "Fernhill", "Harbour & Company of Northgate", "Northgate"]
  private let stages = ["New", "Won", "Waiting for an answer"]
  private let rows = 24

  var body: some View {
    NessieSheetGrid(
      rows: NessieSheetAxis(count: rows, standard: NessieSize.touchTarget),
      columns: NessieSheetAxis(count: headings.count, standard: 130, runs: widths, frozen: 1), labels: sheetLabels,
      selection: selection, records: records, editor: editor,
      onSelect: { selection = $0; edited = nil },
      onEdit: { cell in
        if cell.column == 4 { paid.formSymmetricDifference([cell.row]) }
        guard cell.column == 3 else { return }
        text = value(cell)?.text ?? ""
        edited = cell
      },
      onResize: { columns, width in
        widths.removeAll { columns.contains($0.start) }
        widths.append(.init(start: columns.lowerBound, end: columns.upperBound, size: width))
      },
      value: value)
      .frame(height: NessieSize.workflowHeight)
      .clipShape(RoundedRectangle(cornerRadius: NessieRadius.lg))
    if let menu { Text("The menu of " + menu).nessieText(.captionStrong) }
  }

  private var records: NessieSheetRecords {
    NessieSheetRecords(
      headings: headings, labels: .init(tick: "Tick row", tickAll: "Tick every row", footing: "Total"),
      footings: [.init("Filled", text: "24"), .init(), .init("Sum", text: "1,284"), .init(), .init()],
      ticks: ticked.isEmpty ? .none : ticked.count == rows ? .all : .some, isTicked: { ticked.contains($0) },
      onHeading: { column, _ in menu = headings[column - 1].name },
      onTick: { row in
        if let row { ticked.formSymmetricDifference([row]) } else { ticked = ticked.isEmpty ? Set(1...rows) : [] }
      },
      onFooting: { column, _ in menu = headings[column - 1].name })
  }

  private var editor: NessieSheetEditor? {
    edited.map { cell in
      let isNumber = Double(text) != nil
      return NessieSheetEditor(cell: cell, error: isNumber ? nil : "This column takes numbers.") {
        NessieTextField("Quantity", text: $text, hasError: !isNumber)
          .onSubmit {
            guard isNumber else { return }
            typed[cell] = text
            edited = nil
          }
      }
    }
  }

  private func value(_ cell: NessieSheetCell) -> NessieSheetValue? {
    var look = NessieSheetLook()
    look.level = .middle
    switch cell.column {
    case 1: return NessieSheetValue(clients[cell.row % clients.count], look: look)
    case 2: return NessieSheetValue(stages[cell.row % stages.count], kind: .choice, look: look, isMarked: cell.row == 5)
    case 3:
      return NessieSheetValue(typed[cell] ?? String(cell.row * 7 % 24 + 1), kind: .number, look: look)
    case 4:
      let isOn = paid.contains(cell.row)
      return NessieSheetValue(isOn ? "Yes" : "No", kind: .check, isOn: isOn)
    default: return NessieSheetValue("orders@example.com", kind: .link, look: look)
    }
  }
}
