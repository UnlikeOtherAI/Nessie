import Foundation

// What `/api/v1/tables` answers, decoded by type. Every shape follows
// `packages/schemas/src/team-data`: a field the schema does not describe is
// ignored, and one that is missing or of another type fails the whole read.
// Nothing on a tables screen reads a field by guessing its name.

/// A cell on the wire. `null` is an empty cell in every kind (`TableCellValueSchema`).
enum TableCellValue: Decodable, Hashable {
  case string(String)
  case number(Double)
  case flag(Bool)
  case null

  init(from decoder: Decoder) throws {
    let container = try decoder.singleValueContainer()
    if container.decodeNil() {
      self = .null
    } else if let text = try? container.decode(String.self) {
      self = .string(text)
    } else if let flag = try? container.decode(Bool.self) {
      self = .flag(flag)
    } else if let number = try? container.decode(Double.self) {
      self = .number(number)
    } else {
      throw DecodingError.dataCorruptedError(
        in: container, debugDescription: "A cell is text, a number, yes or no, or empty.")
    }
  }

  var text: String? {
    if case .string(let value) = self { return value }
    return nil
  }

  var figure: Double? {
    if case .number(let value) = self { return value }
    return nil
  }

  var isOn: Bool? {
    if case .flag(let value) = self { return value }
    return nil
  }

  var isEmpty: Bool {
    if case .null = self { return true }
    return false
  }

  /// The value as `JSONSerialization` writes it back to the wire.
  var wire: Any {
    switch self {
    case .string(let value): return value
    case .number(let value): return value
    case .flag(let value): return value
    case .null: return NSNull()
    }
  }
}

/// Who did something: `user:<id>`, `agent:<id>` or `system`, with the name resolved when read.
struct TableActor: Decodable, Hashable {
  let actor: String
  let kind: String
  let id: String?
  let name: String?
}

/// A table, without its columns. `projectId` nil means the whole team's (`TableSummarySchema`).
struct TableSummary: Decodable, Hashable {
  let id: String
  let key: String
  let name: String
  let description: String
  let projectId: String?
  let rowCount: Int
  let createdAt: String
  let updatedAt: String
  let updatedBy: String
  let deletedAt: String?
}

/// Who can see a table: the whole team (nil), or one project, named for the viewer.
struct TableProjectRef: Decodable, Hashable {
  let id: String
  let name: String?
}

/// A table as the list and the detail serve it (`TableListItemSchema`).
struct TableListItem: Decodable, Hashable, Identifiable {
  let summary: TableSummary
  let project: TableProjectRef?
  let updatedByDisplay: TableActor
  let deletedByDisplay: TableActor?

  var id: String { summary.id }
  var key: String { summary.key }
  var name: String { summary.name }
  var description: String { summary.description }
  var projectId: String? { summary.projectId }
  var rowCount: Int { summary.rowCount }
  var updatedAt: String { summary.updatedAt }
  var deletedAt: String? { summary.deletedAt }

  private enum CodingKeys: String, CodingKey {
    case project, updatedByDisplay, deletedByDisplay
  }

  init(from decoder: Decoder) throws {
    summary = try TableSummary(from: decoder)
    let container = try decoder.container(keyedBy: CodingKeys.self)
    project = try container.decodeIfPresent(TableProjectRef.self, forKey: .project)
    updatedByDisplay = try container.decode(TableActor.self, forKey: .updatedByDisplay)
    deletedByDisplay = try container.decodeIfPresent(TableActor.self, forKey: .deletedByDisplay)
  }
}

/// What a team's database is doing. Listing never creates one (`TeamDatabaseStateSchema`).
enum TableDatabaseState: String, Decodable, Hashable {
  case none, creating, ready, failed
}

/// Why creation failed; shown to organisation owners and admins only (`TeamDatabaseFailureCodeSchema`).
enum TableDatabaseFailure: String, Decodable, Hashable {
  case permission, serverUnreachable = "server_unreachable", capacity, unknown
}

/// The configurable limits, served with every list and table (`TableLimitsSchema`).
struct TableLimits: Decodable, Hashable {
  let maxTables: Int
  let maxColumns: Int
  let maxRows: Int
  let maxBytes: Int

  /// The shipped defaults, until a list or a table has been read.
  static let shipped = TableLimits(maxTables: 200, maxColumns: 300, maxRows: 250_000, maxBytes: 2_147_483_648)
}

/// `GET /api/v1/tables` (`TableListResponseSchema`).
struct TableListResponse: Decodable, Hashable {
  let database: TableDatabaseState
  let failureCode: TableDatabaseFailure?
  let tables: [TableListItem]
  let limits: TableLimits
}

/// The kinds a column stores (`TABLE_COLUMN_KINDS`). A Choice column is stored as `enum`.
enum TableColumnKind: String, Decodable, Hashable, CaseIterable {
  case text, integer, decimal, boolean, date, instant
  case choice = "enum"
}

/// The options that suit a column's kind; the wire always sends the ones for its kind.
enum TableColumnOptions: Hashable {
  case text(format: String)
  case integer(unit: String?)
  case decimal(scale: Int?, unit: String?)
  case none
  case choices([TableChoice])
}

/// A choice's code is made from its label when the choice is created and never changes.
struct TableChoice: Decodable, Hashable, Identifiable {
  let code: String
  let label: String
  var id: String { code }
}

/// A live or removed column, as served (`TableColumnSchema`). `position` orders the columns.
struct TableColumn: Decodable, Hashable, Identifiable {
  let id: String
  let key: String
  let name: String
  let description: String
  let isRequired: Bool
  let isUnique: Bool
  let position: Double
  let createdAt: String
  let createdBy: String
  let removedAt: String?
  let removedBy: String?
  let kind: TableColumnKind
  let options: TableColumnOptions

  /// The type a person sees: the kind, or for text what it holds (`columnType` on the web).
  var type: TableColumnType { options.type(of: kind) }

  var isRemoved: Bool { removedAt != nil }

  private enum CodingKeys: String, CodingKey {
    case id, key, name, description, unique, position, createdAt, createdBy, removedAt, removedBy, kind, options
    case isRequired = "required"
  }

  private enum OptionKeys: String, CodingKey {
    case format, unit, scale, choices
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    id = try container.decode(String.self, forKey: .id)
    key = try container.decode(String.self, forKey: .key)
    name = try container.decode(String.self, forKey: .name)
    description = try container.decode(String.self, forKey: .description)
    isRequired = try container.decode(Bool.self, forKey: .isRequired)
    isUnique = try container.decode(Bool.self, forKey: .unique)
    position = try container.decode(Double.self, forKey: .position)
    createdAt = try container.decode(String.self, forKey: .createdAt)
    createdBy = try container.decode(String.self, forKey: .createdBy)
    removedAt = try container.decodeIfPresent(String.self, forKey: .removedAt)
    removedBy = try container.decodeIfPresent(String.self, forKey: .removedBy)
    kind = try container.decode(TableColumnKind.self, forKey: .kind)
    let optionValues = try container.nestedContainer(keyedBy: OptionKeys.self, forKey: .options)
    switch kind {
    case .text:
      options = .text(format: try optionValues.decode(String.self, forKey: .format))
    case .integer:
      options = .integer(unit: try optionValues.decodeIfPresent(String.self, forKey: .unit))
    case .decimal:
      options = .decimal(
        scale: try optionValues.decodeIfPresent(Int.self, forKey: .scale),
        unit: try optionValues.decodeIfPresent(String.self, forKey: .unit))
    case .choice:
      options = .choices(try optionValues.decode([TableChoice].self, forKey: .choices))
    case .boolean, .date, .instant:
      options = .none
    }
  }
}

extension TableColumnOptions {
  /// The type a column of `kind` with these options is shown as.
  func type(of kind: TableColumnKind) -> TableColumnType {
    if case .text(let format) = self { return TableColumnType(rawValue: format) ?? .text }
    return TableColumnType(rawValue: kind.rawValue) ?? .text
  }
}

/// The eleven types a person picks. Five are text by what it holds (`COLUMN_TYPES` on the web).
enum TableColumnType: String, CaseIterable, Hashable {
  case text, multiline, decimal, integer, boolean, date, instant, choice = "enum", email, url, phone

  /// The kind a type is stored as (`typeStorage` on the web).
  var kind: TableColumnKind {
    switch self {
    case .text, .multiline, .email, .url, .phone: return .text
    case .decimal: return .decimal
    case .integer: return .integer
    case .boolean: return .boolean
    case .date: return .date
    case .instant: return .instant
    case .choice: return .choice
    }
  }

  var isNumber: Bool { self == .decimal || self == .integer }
  var isTime: Bool { self == .date || self == .instant }
  /// Text columns take any text; every other type refuses a value of the wrong form.
  var checksForm: Bool {
    switch self {
    case .text, .multiline: return false
    default: return true
    }
  }

  /// The value target the per-type refusal sentences name (`invalid_value_decimal`, `invalid_value_email`).
  var refusalTarget: String {
    switch self {
    case .text, .multiline: return "text"
    default: return rawValue
    }
  }
}

/// What the viewer may do with this table. Reading and editing are one permission (`TableAccessSchema`).
struct TableAccess: Decodable, Hashable {
  let canEdit: Bool
  let canWidenToTeam: Bool
}

/// How a view lays the grid out: hidden columns, widths and the footer's summaries (`TableViewLayoutSchema`).
struct TableViewLayout: Decodable, Hashable {
  let hiddenColumns: [String]
  let widths: [String: Double]
  /// The footer's summary of a column, by key: `none`, `filled`, `empty`, `unique`, `sum`, `avg`, `min`, `max`.
  let footer: [String: String]

  static let plain = TableViewLayout(hiddenColumns: [], widths: [:], footer: [:])
}

/// A part of a saved view that named a column or table since removed (`TableViewDroppedPartSchema`).
struct TableViewDroppedPart: Decodable, Hashable {
  let path: String
  let ref: String
}

/// A saved view: a named query on one table, served with columns by key (`TableViewSchema`).
struct TableView: Decodable, Hashable, Identifiable {
  let id: String
  let tableId: String
  let name: String
  let query: TableQueryDocument
  let layout: TableViewLayout
  let position: Double
  let createdAt: String
  let createdBy: String
  let updatedAt: String
  let updatedBy: String
  /// Every route that serves a view sends it, empty when nothing was dropped.
  let dropped: [TableViewDroppedPart]?
}

/// `GET /api/v1/tables/:tableId`: the table, its live columns, its views, the viewer's access, the limits.
struct TableDetail: Decodable, Hashable {
  let table: TableListItem
  let columns: [TableColumn]
  let views: [TableView]
  let access: TableAccess
  let limits: TableLimits

  /// The live columns in their order (`liveColumns` on the web).
  var liveColumns: [TableColumn] {
    columns.filter { !$0.isRemoved }.sorted { $0.position < $1.position }
  }

  /// The views in their order.
  var orderedViews: [TableView] { views.sorted { $0.position < $1.position } }

  /// The table holds as many rows as it may (`isTableFull` on the web).
  var isFull: Bool { table.rowCount >= limits.maxRows }
}

/// A row as served: its id, its version (for `ifVersion`) and the values a query selected, by key.
struct TableRow: Decodable, Hashable, Identifiable {
  let id: String
  let version: Int
  let values: [String: TableCellValue]
}

/// One output column of a result (`TableResultColumnSchema`).
struct TableResultColumn: Decodable, Hashable, Identifiable {
  let key: String
  let name: String
  let kind: TableColumnKind
  let source: String
  let columnId: String?
  var id: String { key }
}

/// A records page or an aggregate (`TableQueryResultSchema`).
enum TableQueryResult: Hashable {
  /// `total` rows matched; `cursor` when more remain; `anchor` the instant relative time read.
  case records(rows: [TableRow], total: Int, cursor: String?, columns: [TableResultColumn])
  /// One record per group, by dimension and metric id.
  case aggregate(groups: [[String: TableCellValue]], total: Int, truncated: Bool, columns: [TableResultColumn])

  var total: Int {
    switch self {
    case .records(_, let total, _, _): return total
    case .aggregate(_, let total, _, _): return total
    }
  }

  var columns: [TableResultColumn] {
    switch self {
    case .records(_, _, _, let columns): return columns
    case .aggregate(_, _, _, let columns): return columns
    }
  }
}

extension TableQueryResult: Decodable {
  private enum CodingKeys: String, CodingKey {
    case mode, rows, groups, total, cursor, truncated, columns
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let total = try container.decode(Int.self, forKey: .total)
    let columns = try container.decode([TableResultColumn].self, forKey: .columns)
    switch try container.decode(String.self, forKey: .mode) {
    case "records":
      self = .records(
        rows: try container.decode([TableRow].self, forKey: .rows), total: total,
        cursor: try container.decodeIfPresent(String.self, forKey: .cursor), columns: columns)
    case "aggregate":
      self = .aggregate(
        groups: try container.decode([[String: TableCellValue]].self, forKey: .groups), total: total,
        truncated: try container.decode(Bool.self, forKey: .truncated), columns: columns)
    case let other:
      throw DecodingError.dataCorruptedError(
        forKey: .mode, in: container, debugDescription: "No result of mode \(other).")
    }
  }
}

/// `GET /api/v1/tables/bin`: deleted tables, and per live table its removed columns and deleted rows.
struct TableBin: Decodable, Hashable {
  struct LiveTable: Decodable, Hashable {
    let table: TableListItem
    let removedColumns: [TableColumn]
    let deletedRowCount: Int
  }

  let deletedTables: [TableListItem]
  let tables: [LiveTable]
}
