import NessieUI

/// What a cell of the grid shows: a box for Yes/No, ticked for yes and empty for no and for never set, a
/// label for a choice, a link, figures at the end of their cell (`GridCellView.tsx` on the web). An empty
/// cell of any other type is empty. The same rules live in tables/TableGridCells.kt.
func tableGridCell(
  _ column: TableColumn, _ value: TableCellValue, isMarked: Bool, isPending: Bool
) -> NessieSheetValue? {
  var look = NessieSheetLook()
  look.level = .middle
  let text = tableCell(column.style, value)
  if column.type == .boolean {
    let isOn = value.isOn == true
    let words = tablesYesNo
    return NessieSheetValue(
      isOn ? words.yes : words.no, kind: .check, look: look, isMarked: isMarked, isPending: isPending, isOn: isOn)
  }
  if text.isEmpty { return isMarked ? NessieSheetValue("", look: look, isMarked: true) : nil }
  let kind: NessieSheetValue.Kind
  switch column.type {
  case .decimal, .integer: kind = .number
  case .choice: kind = .choice
  case .email, .url: kind = .link
  default: kind = .text
  }
  let line = column.type == .multiline ? text.split(whereSeparator: \.isNewline).first.map(String.init) ?? "" : text
  return NessieSheetValue(line, kind: kind, look: look, isMarked: isMarked, isPending: isPending)
}

extension TableColumnType {
  /// What kind of values a column holds, over its name.
  var icon: NessieIconName {
    switch self {
    case .text: return .textBlock
    case .multiline: return .note
    case .decimal, .integer: return .channel
    case .boolean: return .squareCheck
    case .date: return .calendar
    case .instant: return .calendarClock
    case .choice: return .list
    case .email: return .mail
    case .url: return .link
    case .phone: return .phone
    }
  }
}
