import NessieUI
import SwiftUI

let sheetLabels = NessieSheetLabels(
  empty: "Empty", row: "Row", column: "Column", all: "Select everything", formula: "Formula",
  content: "Content of the cell", confirm: "Confirm", cancel: "Cancel",
  extendUp: "Shrink selection by a row", extendDown: "Extend selection down",
  extendLeft: "Shrink selection by a column", extendRight: "Extend selection right"
)

/// Ten thousand rows of made-up orders. The heading row stays in place, and Anna is in the sheet too.
struct SheetExample: View {
  @State private var selection = NessieSheetRange(top: 3, left: 2, bottom: 5, right: 3)
  @State private var typed: [NessieSheetCell: String] = [:]
  @State private var draft = ""
  @State private var isEditing = false
  @State private var widths: [NessieSheetAxis.Run] = [.init(start: 1, end: 1, size: 132)]
  private let headings = ["Client", "Quantity", "Price", "Total", "Paid"]
  private let clients = ["Brightwater", "Northgate", "Harbour & Co", "Fernhill"]

  var body: some View {
    VStack(spacing: NessieSpace.s0) {
      NessieFormulaLine(
        cell: selection.name, text: $draft, isEditing: $isEditing, labels: sheetLabels,
        onConfirm: { typed[selection.first] = draft; isEditing = false },
        onCancel: { draft = value(selection.first)?.text ?? ""; isEditing = false })
      NessieSheetGrid(
        rows: NessieSheetAxis(count: 10_000, standard: 28, frozen: 1),
        columns: NessieSheetAxis(count: 40, standard: 92, runs: widths), labels: sheetLabels,
        selection: selection,
        people: [NessieSheetPerson(
          id: "anna", name: "Anna", color: Color(red: 0.8, green: 0.2, blue: 0.5),
          range: NessieSheetRange(NessieSheetCell(row: 7, column: 2)), draft: "12")],
        onSelect: { selection = $0; draft = value($0.first)?.text ?? ""; isEditing = false },
        onEdit: { _ in isEditing = true },
        onResize: { columns, width in
          widths.removeAll { columns.contains($0.start) }
          widths.append(.init(start: columns.lowerBound, end: columns.upperBound, size: width))
        },
        value: value)
        .frame(height: NessieSize.workflowHeight)
    }
    .clipShape(RoundedRectangle(cornerRadius: NessieRadius.lg))
  }

  private func value(_ cell: NessieSheetCell) -> NessieSheetValue? {
    if let text = typed[cell] {
      return NessieSheetValue(text, kind: Double(text) == nil ? .text : .number, isPending: true)
    }
    guard cell.column <= headings.count else { return nil }
    var look = NessieSheetLook()
    if cell.row == 1 {
      look.bold = true
      look.fill = Color(red: 0.86, green: 0.93, blue: 0.99)
      look.bottom = NessieSheetEdge(.medium)
      return NessieSheetValue(headings[cell.column - 1], look: look)
    }
    let quantity = cell.row * 7 % 24 + 1
    switch cell.column {
    case 1: return NessieSheetValue(clients[cell.row % clients.count])
    case 2: return NessieSheetValue(String(quantity), kind: .number)
    case 3: return NessieSheetValue("£12.50", kind: .number)
    case 4:
      look.bold = true
      return NessieSheetValue(
        String(format: "£%.2f", Double(quantity) * 12.5), kind: .number,
        formula: "=B\(cell.row)*C\(cell.row)", look: look)
    default: return NessieSheetValue(cell.row.isMultiple(of: 3) ? "TRUE" : "FALSE", kind: .boolean)
    }
  }
}

/// The formula line at rest, while something is typed, and after a refusal.
struct FormulaLineExample: View {
  @State private var first = "=SUM(B2:B40)"
  @State private var second = "=SUM(B2:B"
  @State private var resting = false
  @State private var third = "Only to read"

  var body: some View {
    NessieFormulaLine(
      cell: "D41", text: $first, isEditing: $resting, labels: sheetLabels,
      onConfirm: { resting = false }, onCancel: { resting = false })
    NessieFormulaLine(
      cell: "E3", text: $second, isEditing: .constant(false), labels: sheetLabels,
      error: "This formula is not complete.", onConfirm: {}, onCancel: {})
    NessieFormulaLine(
      cell: "A1", text: $third, isEditing: .constant(false), labels: sheetLabels, canEdit: false,
      onConfirm: {}, onCancel: {})
  }
}
