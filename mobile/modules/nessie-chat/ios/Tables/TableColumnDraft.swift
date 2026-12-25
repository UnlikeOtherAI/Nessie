import Foundation

// What the column editor holds while a person fills it in, and the request it becomes: a new
// column, or the changes to one that exists (`column-draft.ts` on the web).

/// A choice as edited: an existing one keeps its code, a new one gets one when the column is saved.
struct TableChoiceDraft: Identifiable, Equatable {
  let id = UUID()
  var code: String?
  var label: String
}

/// What is wrong with a draft before it is sent.
enum TableColumnDraftProblem {
  case name, choices, scale
}

struct TableColumnDraft: Equatable {
  var name = ""
  var type: TableColumnType = .text
  var unit = ""
  /// Decimal places, as typed; blank leaves the number as it comes.
  var scale = ""
  var choices: [TableChoiceDraft] = []
  var description = ""
  var isRequired = false
  var isUnique = false

  init() {}

  init(column: TableColumn) {
    name = column.name
    type = column.type
    description = column.description
    isRequired = column.isRequired
    isUnique = column.isUnique
    switch column.options {
    case .integer(let held): unit = held ?? ""
    case .decimal(let places, let held):
      unit = held ?? ""
      scale = places.map(String.init) ?? ""
    case .choices(let held): choices = held.map { TableChoiceDraft(code: $0.code, label: $0.label) }
    case .text, .none: break
    }
  }

  /// The choices with a code each, in the order shown; blank rows are left out.
  var choiceList: [(code: String, label: String)] {
    var taken = Set(choices.compactMap(\.code))
    return choices.compactMap { choice in
      let label = choice.label.trimmingCharacters(in: .whitespacesAndNewlines)
      if label.isEmpty { return nil }
      if let code = choice.code { return (code, label) }
      let code = tableChoiceCode(label, taken: taken)
      taken.insert(code)
      return (code, label)
    }
  }

  var problems: [TableColumnDraftProblem] {
    var found: [TableColumnDraftProblem] = []
    if name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { found.append(.name) }
    if type == .choice && choiceList.isEmpty { found.append(.choices) }
    let places = scale.trimmingCharacters(in: .whitespaces)
    if type == .decimal && !places.isEmpty && !(0...10).contains(Int(places) ?? -1) { found.append(.scale) }
    return found
  }

  /// The options the column's type takes.
  var options: [String: Any] {
    var wire: [String: Any] = [:]
    let trimmedUnit = String(unit.trimmingCharacters(in: .whitespaces).prefix(40))
    switch type {
    case .decimal:
      if !trimmedUnit.isEmpty { wire["unit"] = trimmedUnit }
      if let places = Int(scale.trimmingCharacters(in: .whitespaces)) { wire["scale"] = places }
    case .integer:
      if !trimmedUnit.isEmpty { wire["unit"] = trimmedUnit }
    case .choice: wire["choices"] = choiceList.map { ["code": $0.code, "label": $0.label] }
    case .boolean, .date, .instant: break
    case .text: wire["format"] = "plain"
    case .multiline, .email, .url, .phone: wire["format"] = type.rawValue
    }
    return wire
  }

  /// A new column.
  var definition: [String: Any] {
    var wire: [String: Any] = [
      "name": name.trimmingCharacters(in: .whitespacesAndNewlines), "kind": type.kind.rawValue,
      "options": options, "required": isRequired, "unique": isUnique
    ]
    let held = description.trimmingCharacters(in: .whitespacesAndNewlines)
    if !held.isEmpty { wire["description"] = held }
    return wire
  }

  /// The changes to a column that exists, and nothing left alone. `emptyUnconvertible` is sent only
  /// after the person has seen how many values a type change empties.
  func update(of column: TableColumn, emptyUnconvertible: Bool) -> [String: Any] {
    let before = TableColumnDraft(column: column)
    var wire: [String: Any] = [:]
    let trimmedName = name.trimmingCharacters(in: .whitespacesAndNewlines)
    let held = description.trimmingCharacters(in: .whitespacesAndNewlines)
    if trimmedName != column.name { wire["name"] = trimmedName }
    if held != column.description { wire["description"] = held }
    if isRequired != column.isRequired { wire["required"] = isRequired }
    if isUnique != column.isUnique { wire["unique"] = isUnique }
    if type != before.type && type.kind != column.kind { wire["kind"] = type.kind.rawValue }
    if type != before.type || !NSDictionary(dictionary: options).isEqual(to: before.options) {
      wire["options"] = options
    }
    if emptyUnconvertible { wire["emptyUnconvertible"] = true }
    return wire
  }
}

/// A choice's code, made from its label once: lower case with every other character a `_`, unique
/// in the column.
func tableChoiceCode(_ label: String, taken: Set<String>) -> String {
  var base = ""
  var gap = false
  for scalar in label.decomposedStringWithCompatibilityMapping.lowercased().unicodeScalars {
    if (0x300...0x36F).contains(scalar.value) { continue }
    if ("a"..."z").contains(scalar) || ("0"..."9").contains(scalar) {
      if gap && !base.isEmpty { base.append("_") }
      gap = false
      base.unicodeScalars.append(scalar)
    } else {
      gap = true
    }
  }
  base = base.isEmpty ? "choice" : String(base.prefix(56))
  var code = base
  var next = 2
  while taken.contains(code) {
    code = base + "_" + String(next)
    next += 1
  }
  return code
}
