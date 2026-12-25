import NessieUI
import SwiftUI

/// The editor a column's type takes, without its label: the page of a row and a cell of the grid both
/// change a value here (`CellEditor.tsx` on the web). It holds text, which `tableCellInput` reads back.
/// A box to tick has none of its own: each screen shows that in its own way.
struct TableValueField: View {
  let column: TableColumn
  @Binding var text: String
  var hasError = false

  var body: some View {
    switch column.type {
    case .multiline:
      NessieTextArea(column.name, text: $text, hasError: hasError)
    case .date, .instant:
      time
    case .choice:
      NessieSelect(
        tablesText("editor.blank"),
        selection: Binding<String?>(get: { text }, set: { text = $0 ?? "" }),
        options: [NessieOption("", tablesText("editor.blank"))]
          + column.style.choices.map { NessieOption($0.code, $0.label) },
        hasError: hasError)
    case .integer, .decimal:
      field.keyboardType(.numbersAndPunctuation)
    case .email:
      field.keyboardType(.emailAddress).textInputAutocapitalization(.never)
    case .url:
      field.keyboardType(.URL).textInputAutocapitalization(.never)
    case .phone:
      field.keyboardType(.phonePad)
    default:
      field
    }
  }

  private var field: some View {
    NessieTextField(column.name, text: $text, hasError: hasError)
  }

  /// A blank date shows as Blank, never as today; a set one has its picker and a way to clear it.
  @ViewBuilder private var time: some View {
    if text.isEmpty {
      NessieButton(tablesText("editor.blank"), variant: .secondary) { text = written(Date()) }
    } else {
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        NessieDateField(
          column.name, selection: Binding<Date>(get: { picked }, set: { text = written($0) }),
          mode: column.type == .date ? .date : .dateTime)
        NessieLink(tablesText("editor.blank"), icon: .trash, destructive: true) { text = "" }
      }
    }
  }

  private var picked: Date {
    (column.type == .date ? tableCalendarDate(text) : tableInstant(text)) ?? Date()
  }

  private func written(_ date: Date) -> String {
    column.type == .date ? TableFormats.shared.dayString(date: date) : tableInstantString(date)
  }
}
