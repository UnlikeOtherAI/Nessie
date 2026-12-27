import Foundation

// What a row's editors hold, as text, and the value each text is (`parseCellInput` and `editText`
// on the web). The server judges the form of an email, a link or a phone number.

/** A typed text read back as a value, or the refusal code that says why it is not one. */
enum TableCellInput: Equatable {
  case value(TableCellValue)
  case refused(String)
}

/// An open field keeps the row it started on. A refresh can make the write
/// unnecessary, but it cannot give permission to overwrite a newer version.
func tableEditBase(_ original: TableRow, latest: TableRow, key: String, value: TableCellValue) -> TableRow? {
  guard original.id == latest.id, value != (original.values[key] ?? .null),
    value != (latest.values[key] ?? .null) else { return nil }
  return original
}

/// The text an editor starts with: what is stored, in the reader's own decimal mark.
func tableEditText(_ style: TableCellStyle, _ cell: TableCellValue, locale: Locale) -> String {
  switch cell {
  case .null: return ""
  case .flag(let isOn): return isOn ? "true" : "false"
  case .number(let figure): return tableCellText(.number(figure))
  case .string(let text):
    guard style.type == .decimal, let mark = locale.decimalSeparator else { return text }
    return text.replacingOccurrences(of: ".", with: mark)
  }
}

/// The value a typed text is for a column. Blank is an empty cell.
func tableCellInput(_ style: TableCellStyle, _ text: String, locale: Locale) -> TableCellInput {
  let trimmed = text.trimmingCharacters(in: .whitespacesAndNewlines)
  if trimmed.isEmpty { return .value(.null) }
  switch style.type {
  case .text, .multiline: return .value(.string(text))
  case .boolean: return .value(.flag(trimmed == "true"))
  case .decimal:
    guard let figure = tableNormaliseFigure(tableStripUnit(trimmed, style.unit), locale: locale) else {
      return .refused("invalid_value")
    }
    return .value(.string(figure))
  case .integer:
    guard let figure = tableNormaliseFigure(tableStripUnit(trimmed, style.unit), locale: locale),
      let number = Int(figure)
    else { return .refused("invalid_value") }
    return .value(.number(Double(number)))
  default: return .value(.string(trimmed))
  }
}
