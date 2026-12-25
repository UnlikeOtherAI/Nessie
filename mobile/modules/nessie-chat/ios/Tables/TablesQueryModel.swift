import Foundation

// The query document: one closed shape a person builds by clicking, a model
// drafts and an agent writes (`packages/schemas/src/team-data/query.ts`).
// Nothing here is SQL. It decodes what a saved view or a drafted question holds,
// and builds what the grid runs.

/// A sort: a field in a records query, a dimension or metric id in an aggregate.
struct TableOrder: Decodable, Hashable {
  let field: String
  /// `asc` or `desc`.
  let direction: String

  private enum CodingKeys: String, CodingKey {
    case field = "by"
    case direction = "dir"
  }
}

/// The operators a predicate leaf names; `op` is unique across the leaf shapes.
enum TableComparison: String, Decodable, Hashable, CaseIterable {
  case equals = "eq", isNot = "ne", moreThan = "gt", atLeast = "gte", lessThan = "lt", atMost = "lte"
  case anyOf = "in", noneOf = "notIn"
  case isNull, isNotNull
  case contains, startsWith
  case inLast, inCurrent, inPrevious
  case inTable, notInTable
}

/// One condition on one field: a column's key or a reserved key such as `id`.
/// Each operator takes its own parts, and decoding refuses a leaf without them.
struct TableFieldPredicate: Hashable {
  var field: String
  var comparison: TableComparison
  /// What the six comparisons, `contains` and `startsWith` compare with.
  var value: TableCellValue?
  /// What `in` and `notIn` match.
  var values: [TableCellValue]?
  /// How many `unit`s back `inLast` reads.
  var amount: Int?
  /// `day`, `week` or `month`.
  var unit: String?
  /// Another table in the same team, and a column of it with the field's kind, for a lookup.
  var table: String?
  var column: String?
  /// Text comparisons ignore capitals unless this is false.
  var caseInsensitive: Bool?
}

extension TableFieldPredicate: Decodable {
  private enum CodingKeys: String, CodingKey {
    case field, value, values, amount, unit, table, column, caseInsensitive
    case comparison = "op"
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    field = try container.decode(String.self, forKey: .field)
    comparison = try container.decode(TableComparison.self, forKey: .comparison)
    value = nil
    values = nil
    amount = nil
    unit = nil
    table = nil
    column = nil
    caseInsensitive = nil
    switch comparison {
    case .equals, .isNot, .moreThan, .atLeast, .lessThan, .atMost, .contains, .startsWith:
      value = try container.decode(TableCellValue.self, forKey: .value)
      caseInsensitive = try container.decodeIfPresent(Bool.self, forKey: .caseInsensitive)
    case .anyOf, .noneOf:
      values = try container.decode([TableCellValue].self, forKey: .values)
      caseInsensitive = try container.decodeIfPresent(Bool.self, forKey: .caseInsensitive)
    case .isNull, .isNotNull:
      break
    case .inLast:
      amount = try container.decode(Int.self, forKey: .amount)
      unit = try container.decode(String.self, forKey: .unit)
    case .inCurrent, .inPrevious:
      unit = try container.decode(String.self, forKey: .unit)
    case .inTable, .notInTable:
      table = try container.decode(String.self, forKey: .table)
      column = try container.decode(String.self, forKey: .column)
      caseInsensitive = try container.decodeIfPresent(Bool.self, forKey: .caseInsensitive)
    }
  }

  /// The leaf as the wire carries it.
  var wire: [String: Any] {
    var wire: [String: Any] = ["kind": "predicate", "field": field, "op": comparison.rawValue]
    if let value { wire["value"] = value.wire }
    if let values { wire["values"] = values.map(\.wire) }
    if let amount { wire["amount"] = amount }
    if let unit { wire["unit"] = unit }
    if let table { wire["table"] = table }
    if let column { wire["column"] = column }
    if let caseInsensitive { wire["caseInsensitive"] = caseInsensitive }
    return wire
  }
}

/// A tree of conditions over fields (`TablePredicate`).
indirect enum TablePredicate: Hashable {
  case field(TableFieldPredicate)
  /// Rows that match every item.
  case all([TablePredicate])
  /// Rows that match any item.
  case any([TablePredicate])
  case not(TablePredicate)

  /// One for each condition, however they are grouped (`countConditions` on the web).
  var conditionCount: Int {
    switch self {
    case .field: return 1
    case .all(let items), .any(let items): return items.reduce(0) { $0 + $1.conditionCount }
    case .not(let item): return item.conditionCount
    }
  }

  var wire: [String: Any] {
    switch self {
    case .field(let leaf): return leaf.wire
    case .all(let items): return ["kind": "and", "items": items.map(\.wire)]
    case .any(let items): return ["kind": "or", "items": items.map(\.wire)]
    case .not(let item): return ["kind": "not", "item": item.wire]
    }
  }
}

extension TablePredicate: Decodable {
  private enum CodingKeys: String, CodingKey { case kind, items, item }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    switch try container.decode(String.self, forKey: .kind) {
    case "predicate": self = .field(try TableFieldPredicate(from: decoder))
    case "and": self = .all(try container.decode([TablePredicate].self, forKey: .items))
    case "or": self = .any(try container.decode([TablePredicate].self, forKey: .items))
    case "not": self = .not(try container.decode(TablePredicate.self, forKey: .item))
    case let other:
      throw DecodingError.dataCorruptedError(
        forKey: .kind, in: container, debugDescription: "No predicate of kind \(other).")
    }
  }
}

/// One leaf of `having`: a comparison, a set or a blank test on a metric's output id.
struct TableMetricLeaf: Hashable {
  var metric: String
  var comparison: TableComparison
  var value: TableCellValue?
  var values: [TableCellValue]?
}

extension TableMetricLeaf: Decodable {
  private enum CodingKeys: String, CodingKey {
    case metric, value, values
    case comparison = "op"
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    metric = try container.decode(String.self, forKey: .metric)
    comparison = try container.decode(TableComparison.self, forKey: .comparison)
    value = nil
    values = nil
    switch comparison {
    case .equals, .isNot, .moreThan, .atLeast, .lessThan, .atMost:
      value = try container.decode(TableCellValue.self, forKey: .value)
    case .anyOf, .noneOf:
      values = try container.decode([TableCellValue].self, forKey: .values)
    case .isNull, .isNotNull:
      break
    default:
      throw DecodingError.dataCorruptedError(
        forKey: .comparison, in: container,
        debugDescription: "A metric is compared, matched among values, or tested for blank.")
    }
  }
}

/// A predicate tree over an aggregate's metrics (`TableHaving`).
indirect enum TableHaving: Hashable {
  case leaf(TableMetricLeaf)
  case all([TableHaving])
  case any([TableHaving])
  case not(TableHaving)

  var wire: [String: Any] {
    switch self {
    case .leaf(let leaf):
      var wire: [String: Any] = ["kind": "predicate", "metric": leaf.metric]
      wire["op"] = leaf.comparison.rawValue
      if let value = leaf.value { wire["value"] = value.wire }
      if let values = leaf.values { wire["values"] = values.map(\.wire) }
      return wire
    case .all(let items): return ["kind": "and", "items": items.map(\.wire)]
    case .any(let items): return ["kind": "or", "items": items.map(\.wire)]
    case .not(let item): return ["kind": "not", "item": item.wire]
    }
  }
}

extension TableHaving: Decodable {
  private enum CodingKeys: String, CodingKey { case kind, items, item }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    switch try container.decode(String.self, forKey: .kind) {
    case "predicate": self = .leaf(try TableMetricLeaf(from: decoder))
    case "and": self = .all(try container.decode([TableHaving].self, forKey: .items))
    case "or": self = .any(try container.decode([TableHaving].self, forKey: .items))
    case "not": self = .not(try container.decode(TableHaving.self, forKey: .item))
    case let other:
      throw DecodingError.dataCorruptedError(
        forKey: .kind, in: container, debugDescription: "No predicate of kind \(other).")
    }
  }
}

/// How rows are grouped: by a field, or by a date field in buckets (`TableDimensionSchema`).
enum TableDimension: Hashable {
  case field(String)
  case timeBucket(field: String, grain: String, id: String)

  /// The output id an aggregate names this dimension by.
  var id: String {
    switch self {
    case .field(let field): return field
    case .timeBucket(_, _, let id): return id
    }
  }
}

extension TableDimension: Decodable {
  private enum CodingKeys: String, CodingKey { case kind, field, grain, id }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    let field = try container.decode(String.self, forKey: .field)
    switch try container.decode(String.self, forKey: .kind) {
    case "field":
      self = .field(field)
    case "timeBucket":
      self = .timeBucket(
        field: field, grain: try container.decode(String.self, forKey: .grain),
        id: try container.decode(String.self, forKey: .id))
    case let other:
      throw DecodingError.dataCorruptedError(
        forKey: .kind, in: container, debugDescription: "No dimension of kind \(other).")
    }
  }
}

/// What an aggregate works out for each group (`TableMetricSchema`).
struct TableMetric: Hashable {
  var id: String
  /// `count`, `countDistinct`, `sum`, `avg`, `min` or `max`.
  var operation: String
  var field: String?
  /// A condition on the rows the metric counts: `filled` is a count where the column is not blank.
  var filter: TablePredicate?
}

extension TableMetric: Decodable {
  private enum CodingKeys: String, CodingKey {
    case id, field
    case operation = "op"
    case filter = "where"
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    id = try container.decode(String.self, forKey: .id)
    operation = try container.decode(String.self, forKey: .operation)
    field = try container.decodeIfPresent(String.self, forKey: .field)
    filter = try container.decodeIfPresent(TablePredicate.self, forKey: .filter)
  }
}
