import Foundation

// What the import sends (`import-mapping.ts` and `skipped-reason.ts` on the web): each file column
// the person kept, under the name and type they chose, as a new table's column or into a column of
// the table the rows are added to.

/// One file column as the review step shows it.
struct TableImportDraft: Identifiable, Equatable {
  let source: Int
  let heading: String
  /// What the file calls the column: its heading, or "Column 3" when it has none.
  let label: String
  var include = true
  var name: String
  /// What the server suggested, and why.
  let suggested: TableColumnType
  var type: TableColumnType
  let reason: String
  let samples: [String]
  /// The proposal's key, kept while the name is unchanged.
  let key: String
  let proposedName: String
  let unit: String
  let scale: String
  let choices: [TableChoice]

  var id: Int { source }

  init(column: TableImportColumn, placeName: String?) {
    source = column.source
    heading = column.heading
    label = placeName ?? column.heading
    name = placeName ?? column.name
    suggested = column.options.type(of: column.kind)
    type = suggested
    reason = column.reason
    samples = column.samples
    key = column.key
    proposedName = column.name
    switch column.options {
    case .integer(let held):
      unit = held ?? ""
      scale = ""
      choices = []
    case .decimal(let places, let held):
      unit = held ?? ""
      scale = places.map(String.init) ?? ""
      choices = []
    case .choices(let held):
      unit = ""
      scale = ""
      choices = held
    case .text, .none:
      unit = ""
      scale = ""
      choices = []
    }
  }

  /// Every type, except Choice when the file gave no list of choices.
  var types: [TableColumnType] {
    TableColumnType.allCases.filter { $0 != .choice || !choices.isEmpty }
  }

  /// A new column: the type chosen, with the suggestion's options while the kind is kept.
  var definition: [String: Any] {
    var draft = TableColumnDraft()
    draft.name = name
    draft.type = type
    if type.kind == suggested.kind {
      draft.unit = unit
      draft.scale = scale
    }
    draft.choices = choices.map { TableChoiceDraft(code: $0.code, label: $0.label) }
    var wire = draft.definition
    wire["required"] = nil
    wire["unique"] = nil
    if name.trimmingCharacters(in: .whitespacesAndNewlines) == proposedName { wire["key"] = key }
    return wire
  }
}

/// Why a draft cannot be sent as it is.
enum TableImportDraftProblem {
  case nameMissing, nameRepeated
}

func tableImportProblems(_ drafts: [TableImportDraft]) -> [Int: TableImportDraftProblem] {
  var problems: [Int: TableImportDraftProblem] = [:]
  var seen = Set<String>()
  for draft in drafts where draft.include {
    let name = draft.name.trimmingCharacters(in: .whitespacesAndNewlines).localizedLowercase
    if name.isEmpty {
      problems[draft.source] = .nameMissing
    } else if !seen.insert(name).inserted {
      problems[draft.source] = .nameRepeated
    }
  }
  return problems
}

/// Where one file column goes when rows are added to a table that exists.
enum TableImportTarget: Hashable {
  case into(String)
  case skip
  case new
}

/// The file column a table column of the same key or name takes; the rest is not imported until chosen.
func tableImportTargets(_ drafts: [TableImportDraft], columns: [TableColumn]) -> [Int: TableImportTarget] {
  var targets: [Int: TableImportTarget] = [:]
  var taken = Set<String>()
  for draft in drafts {
    let name = draft.name.trimmingCharacters(in: .whitespacesAndNewlines).localizedLowercase
    let match = columns.first {
      !taken.contains($0.key)
        && ($0.key == draft.key || $0.name.trimmingCharacters(in: .whitespaces).localizedLowercase == name)
    }
    if let match { taken.insert(match.key) }
    targets[draft.source] = match.map { .into($0.key) } ?? .skip
  }
  return targets
}

/// The mapping for a new table: every included column, in the file's order.
func tableImportNewMapping(_ drafts: [TableImportDraft]) -> [[String: Any]] {
  drafts.filter(\.include).map { ["source": $0.source, "heading": $0.heading, "column": $0.definition] }
}

/// The mapping into a table that exists: matched columns by key, new ones as the file suggests them.
func tableImportIntoMapping(_ drafts: [TableImportDraft], targets: [Int: TableImportTarget]) -> [[String: Any]] {
  drafts.compactMap { draft in
    switch targets[draft.source] {
    case .into(let key): return ["source": draft.source, "heading": draft.heading, "into": key]
    case .new: return ["source": draft.source, "heading": draft.heading, "column": draft.definition]
    case .skip, nil: return nil
    }
  }
}

/// The files an import reads, by extension.
func tableImportableName(_ name: String) -> Bool {
  ["csv", "tsv", "xlsx"].contains((name as NSString).pathExtension.lowercased())
}

/// The file name without its extension: a new table's name until the person changes it.
func tableImportTableName(_ fileName: String) -> String {
  let name = tableImportableName(fileName) ? (fileName as NSString).deletingPathExtension : fileName
  return String(name.trimmingCharacters(in: .whitespaces).prefix(200))
}

/// One CSV field: quoted when it holds a comma, a quote or a line break; a leading formula sign is defused.
func tableCSVField(_ value: String) -> String {
  let leads = value.unicodeScalars.first.map { "=+-@\t\r".unicodeScalars.contains($0) } ?? false
  let safe = leads ? "'" + value : value
  guard safe.unicodeScalars.contains(where: { ",\"\r\n".unicodeScalars.contains($0) }) else { return safe }
  return "\"" + safe.replacingOccurrences(of: "\"", with: "\"\"") + "\""
}

/// Refusal codes that say a value is of the wrong form for its column.
let tableImportWrongForm: Set<String> = [
  "invalid_value", "invalid_value_integer", "invalid_value_decimal", "invalid_value_boolean",
  "invalid_value_date", "invalid_value_instant", "invalid_value_email", "invalid_value_url",
  "invalid_value_phone", "kind_mismatch", "unknown_choice"
]
