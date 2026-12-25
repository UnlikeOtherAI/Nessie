import Foundation

// Row writes, history, import and the type-change preview, as
// `packages/schemas/src/team-data` answers them.

/// The codes a refusal may carry (`TABLE_REFUSAL_CODES`). The interface maps each to its own
/// translated sentence and never shows a server `message`.
enum TableRefusalCode: String, CaseIterable {
  case databaseBeingCreated = "database_being_created"
  case databaseUnavailable = "database_unavailable"
  case databaseMoving = "database_moving"
  case busy, notAvailable = "not_available"
  case invalidDocument = "invalid_document", unknownField = "unknown_field", unknownTable = "unknown_table"
  case operatorNotAllowed = "operator_not_allowed", kindMismatch = "kind_mismatch"
  case tooManyNodes = "too_many_nodes", tooDeep, tooManyItems = "too_many_items", tooManyValues = "too_many_values"
  case documentTooLarge = "document_too_large", invalidCursor = "invalid_cursor", queryTooSlow = "query_too_slow"
  case keyTaken = "key_taken", reservedKey = "reserved_key", invalidOptions = "invalid_options"
  case choiceInUse = "choice_in_use", unconvertibleValues = "unconvertible_values"
  case emptyRequiredCells = "empty_required_cells", repeatedValues = "repeated_values"
  case requiredNeedsDefault = "required_needs_default", widenNeedsPerson = "widen_needs_person"
  case unknownColumn = "unknown_column", invalidValue = "invalid_value", unknownChoice = "unknown_choice"
  case requiredValue = "required_value", duplicateValue = "duplicate_value", unknownRow = "unknown_row"
  case versionConflict = "version_conflict", countMismatch = "count_mismatch"
  case upsertNeedsUnique = "upsert_needs_unique"
  case limitTables = "limit_tables", limitColumns = "limit_columns", limitRows = "limit_rows"
  case limitBytes = "limit_bytes", limitCellText = "limit_cell_text", limitRowsPerWrite = "limit_rows_per_write"
  case limitFilterRows = "limit_filter_rows"
  case unsupportedFile = "unsupported_file", unreadableFile = "unreadable_file"
  case importTooManyRows = "import_too_many_rows"

  /// The database is still being made: the request is repeated by itself, nobody presses anything.
  var isGettingReady: Bool { self == .databaseBeingCreated }
  /// Creation could not reach or make the database: the "couldn't create your table" screen.
  var isUnavailable: Bool { self == .databaseUnavailable || self == .databaseMoving }
  /// The table is gone or not this person's to read: one answer for both.
  var isNotAvailable: Bool { self == .notAvailable }
}

/// The one refusal shape (`TableRefusalSchema`). `path` is a JSON pointer to the offending part.
struct TableRefusal: Decodable, Hashable {
  let code: String
  let path: String
  let message: String
  let alternatives: [String]?
  let count: Int?
  let examples: [TableCellValue]?
  /// The rows a column change would touch: up to 100.
  let rowIds: [String]?

  var codeValue: TableRefusalCode? { TableRefusalCode(rawValue: code) }
}

/// A refusal as the API's one error envelope carries it: the code beside the message, the rest in `details`.
struct TableRefusalRead: Hashable {
  /// One of `TABLE_REFUSAL_CODES`, or nil for a failure that is not a table refusal.
  let code: TableRefusalCode?
  let status: Int?
  let path: String?
  let count: Int?
  let examples: [TableCellValue]?
  let alternatives: [String]?
  let rowIds: [String]?

  init(
    code: TableRefusalCode?, status: Int?, path: String? = nil, count: Int? = nil,
    examples: [TableCellValue]? = nil, alternatives: [String]? = nil, rowIds: [String]? = nil
  ) {
    self.code = code
    self.status = status
    self.path = path
    self.count = count
    self.examples = examples
    self.alternatives = alternatives
    self.rowIds = rowIds
  }
}

/// One row's outcome of a write (`TableRowOutcomeSchema`). A refused row names the column and the
/// rule in `error`; a `version_conflict` also answers the row as it is now.
struct TableRowOutcome: Decodable, Hashable {
  let id: String?
  /// `accepted` or `refused`.
  let status: String
  let version: Int?
  let error: TableRefusal?
  let current: TableRow?
  let currentBy: TableActor?

  var isAccepted: Bool { status == "accepted" }
}

/// The answer to every write mode (`TableWriteRowsResultSchema`).
struct TableWriteResult: Decodable, Hashable {
  let outcomes: [TableRowOutcome]
  let accepted: Int
  let refused: Int
  /// The table's live row count after the write.
  let rowCount: Int
  /// The history entry the write appended.
  let seq: Int?
}

/// What one history entry records (`TABLE_CHANGE_KINDS`).
enum TableChangeKind: String, Decodable, Hashable {
  case tableCreate = "table.create", tableUpdate = "table.update", tableDelete = "table.delete"
  case tableRestore = "table.restore"
  case columnAdd = "column.add", columnUpdate = "column.update", columnRemove = "column.remove"
  case columnRestore = "column.restore"
  case rowsInsert = "rows.insert", rowsUpdate = "rows.update", rowsDelete = "rows.delete"
  case rowsRestore = "rows.restore"
  case importRows = "import"

  var isTable: Bool { rawValue.hasPrefix("table.") }
  var isColumn: Bool { rawValue.hasPrefix("column.") }
}

/// One changed cell, kept for a change of up to 20 rows (`TableCellChangeSchema`).
struct TableCellChange: Decodable, Hashable {
  let rowId: String
  let columnId: String
  let before: TableCellValue
  let after: TableCellValue
}

/// The before and after of a field a table or column update changed.
struct TableFieldChange: Decodable, Hashable {
  let before: ChatValue
  let after: ChatValue
}

/// What one history entry records: what a person reads in the history, and what a restore needs.
struct TableChangeDetail: Decodable, Hashable {
  let cells: [TableCellChange]?
  /// The rows a call named (at most 500); a change by filter keeps `where` instead.
  let rowIds: [String]?
  let filter: TablePredicate?
  let search: String?
  let columnId: String?
  let fields: [String: TableFieldChange]?
  let importId: String?

  private enum CodingKeys: String, CodingKey {
    case cells, rowIds, search, columnId, fields, importId
    case filter = "where"
  }
}

/// One history entry (`TableHistoryEntrySchema`), newest first.
struct TableHistoryEntry: Decodable, Hashable, Identifiable {
  let seq: Int
  let happenedAt: String
  let actor: TableActor
  let runId: String?
  let tableId: String
  let kind: TableChangeKind
  let rowCount: Int
  let detail: TableChangeDetail
  /// Deleted rows or a removed column that can still be restored from this entry.
  let restorable: Bool

  var id: Int { seq }

  private enum CodingKeys: String, CodingKey {
    case seq, actor, runId, tableId, kind, rowCount, detail, restorable
    case happenedAt = "at"
  }
}

/// `GET /api/v1/tables/:tableId/history`: newest first, by cursor.
struct TableHistoryResponse: Decodable, Hashable {
  let entries: [TableHistoryEntry]
  let cursor: String?
}

/// One proposed column of an import: a name, a key and a type, why that type, and three of its values.
struct TableImportColumn: Decodable, Hashable, Identifiable {
  let source: Int
  let heading: String
  let name: String
  let key: String
  let kind: TableColumnKind
  let options: TableColumnOptions
  /// Why a type was suggested, in a sentence the interface translates.
  let reason: String
  let samples: [String]
  var id: Int { source }

  /// The options of any kind, as the wire serves them; decoding refuses the ones that suit no kind.
  private enum OptionKeys: String, CodingKey { case format, unit, scale, choices }

  private enum CodingKeys: String, CodingKey {
    case source, heading, name, key, kind, options, reason, samples
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    source = try container.decode(Int.self, forKey: .source)
    heading = try container.decode(String.self, forKey: .heading)
    name = try container.decode(String.self, forKey: .name)
    key = try container.decode(String.self, forKey: .key)
    kind = try container.decode(TableColumnKind.self, forKey: .kind)
    reason = try container.decode(String.self, forKey: .reason)
    samples = try container.decode([String].self, forKey: .samples)
    let values = try container.nestedContainer(keyedBy: OptionKeys.self, forKey: .options)
    switch kind {
    case .text:
      options = .text(format: try values.decode(String.self, forKey: .format))
    case .integer:
      options = .integer(unit: try values.decodeIfPresent(String.self, forKey: .unit))
    case .decimal:
      options = .decimal(
        scale: try values.decodeIfPresent(Int.self, forKey: .scale),
        unit: try values.decodeIfPresent(String.self, forKey: .unit))
    case .choice:
      options = .choices(try values.decode([TableChoice].self, forKey: .choices))
    case .boolean, .date, .instant:
      options = .none
    }
  }
}

/// `POST /api/v1/tables/imports/preview`: what the file holds and what the server proposes.
struct TableImportProposal: Decodable, Hashable {
  struct Source: Decodable, Hashable {
    let kind: String
    let id: String
    let name: String
    let format: String
  }

  let source: Source
  /// A workbook's sheets in order; empty for a delimited file.
  let sheets: [String]
  let sheet: String?
  let columns: [TableImportColumn]
  /// Rows that hold anything: below the heading row, or every one when the first row is not the headings.
  let rowCount: Int
  let firstRowIsHeadings: Bool
}

/// A row the import left out: its row in the file, the column, the value, and the rule it broke.
struct TableImportSkippedRow: Decodable, Hashable {
  let row: Int
  let column: String?
  let value: String?
  let reason: String
}

/// An import and its progress (`TableImportSchema`).
struct TableImport: Decodable, Hashable {
  struct Source: Decodable, Hashable {
    let kind: String
    let id: String
    let name: String
    let format: String
    let sheet: String?
    let firstRowIsHeadings: Bool
  }

  /// `queued`, `running`, `done` or `failed`.
  let state: String
  let id: String
  let tableId: String
  let source: Source
  let rowsTotal: Int
  let rowsDone: Int
  let rowsSkipped: Int
  /// The first 1,000 skipped rows; `rowsSkipped` counts them all.
  let skipped: [TableImportSkippedRow]
  /// Why a failed import stopped. Rows it inserted before stay in the table.
  let failure: TableRefusal?
  let createdAt: String
  let updatedAt: String

  var isRunning: Bool { state == "queued" || state == "running" }
}

/// A type change that would empty values, with up to 20 examples and the ids of up to 100 rows.
struct TableTypeChangePreview: Decodable, Hashable {
  let columnId: String
  let toKind: TableColumnKind
  let rowsChecked: Int
  let unconvertible: Int
  let examples: [TableCellValue]
  let rowIds: [String]
}

/// `POST /api/v1/tables/:tableId/query-draft`: plain language in; a query document out, never run.
enum TableQueryDraft: Hashable {
  case drafted(TableQueryDocument)
  /// The model said the columns cannot answer it; its sentence, in the person's language.
  case cannot(String)
  /// An invalid answer: the person builds the query by hand.
  case unavailable
}

extension TableQueryDraft: Decodable {
  private enum CodingKeys: String, CodingKey { case state, query, reason }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    switch try container.decode(String.self, forKey: .state) {
    case "drafted": self = .drafted(try container.decode(TableQueryDocument.self, forKey: .query))
    case "cannot": self = .cannot(try container.decode(String.self, forKey: .reason))
    case "unavailable": self = .unavailable
    case let other:
      throw DecodingError.dataCorruptedError(
        forKey: .state, in: container, debugDescription: "No draft of state \(other).")
    }
  }
}
