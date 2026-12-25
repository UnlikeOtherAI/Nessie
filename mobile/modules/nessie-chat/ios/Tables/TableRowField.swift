import NessieUI
import SwiftUI

/// One column of a row as a labelled field, in the editor its type takes.
struct TableRowField: View {
  @ObservedObject var model: TableRowModel
  let column: TableColumn
  let row: TableRow
  let canEdit: Bool

  private var type: TableColumnType { column.type }
  private var text: String { model.text(column, row) }
  private var problem: String? { model.problems[column.key] }

  private var binding: Binding<String> {
    Binding(get: { model.text(column, row) }, set: { model.set(column, $0) })
  }

  var body: some View {
    if !canEdit {
      NessieFormField(column.name) {
        Text(tableCell(column.style, row.values[column.key] ?? .null)).nessieText(.body, .ink)
      }
    } else if type == .boolean {
      VStack(alignment: .leading, spacing: NessieSpace.s4) {
        NessieSwitchRow(
          column.name, isOn: Binding(get: { text == "true" }, set: { model.set(column, $0 ? "true" : "false") }))
        if let problem {
          Text(problem).nessieText(.footnote, .danger)
        }
      }
    } else {
      NessieFormField(
        column.name, isRequired: column.isRequired,
        help: column.description.isEmpty ? nil : column.description, error: problem
      ) {
        TableValueField(column: column, text: binding, hasError: problem != nil)
      }
    }
  }
}
