import Foundation

// The query document the grid runs, built from what the bar has set
// (`query-state.ts` on the web), and decoded from what a saved view or a
// drafted question holds.

/// The limits the bar keeps to (`TABLE_QUERY_LIMITS`, `TABLE_FIXED_LIMITS`, and the web's own).
enum TableQueryLimit {
  /// Rows a person's list reads at a time.
  static let pageRows = 200
  /// The most rows or groups one document asks for.
  static let take = 1_000
  static let sorts = 3
  static let groups = 3
  static let searchLength = 200
  static let inValues = 100
  static let booleanItems = 16
  static let predicateNodes = 64
  static let documentBytes = 32 * 1024
  /// The most rows one write by filter may change (`maxRowsPerFilterWrite`).
  static let filterWrite = 50_000
}

/// A page of records (`TableRecordsQuerySchema`).
struct TableRecordsQuery: Hashable {
  var from: String
  /// Default: every live column, in order.
  var select: [String]?
  var filter: TablePredicate?
  /// Rows where any live text column contains this, whatever the capitals.
  var search: String?
  /// Default: creation order. The row id is always appended, so ordering is total.
  var order: [TableOrder]
  var take: Int
  /// From the previous page; valid only with the same query.
  var cursor: String?

  var wire: [String: Any] {
    var wire: [String: Any] = ["version": "0", "mode": "records", "from": from, "take": take]
    if let select { wire["select"] = select }
    if let filter { wire["where"] = filter.wire }
    if let search { wire["search"] = search }
    if !order.isEmpty { wire["order"] = order.map { ["by": $0.field, "dir": $0.direction] } }
    if let cursor { wire["cursor"] = cursor }
    return wire
  }
}

extension TableRecordsQuery: Decodable {
  private enum CodingKeys: String, CodingKey {
    case from, select, search, order, take, cursor
    case filtering = "where"
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    from = try container.decode(String.self, forKey: .from)
    select = try container.decodeIfPresent([String].self, forKey: .select)
    filter = try container.decodeIfPresent(TablePredicate.self, forKey: .filtering)
    search = try container.decodeIfPresent(String.self, forKey: .search)
    order = try container.decodeIfPresent([TableOrder].self, forKey: .order) ?? []
    take = try container.decode(Int.self, forKey: .take)
    cursor = try container.decodeIfPresent(String.self, forKey: .cursor)
  }
}

/// An aggregate (`TableAggregateQuerySchema`). No dimensions means one row of totals.
struct TableAggregateQuery: Hashable {
  var from: String
  var filter: TablePredicate?
  var search: String?
  var dimensions: [TableDimension]
  var metrics: [TableMetric]
  var having: TableHaving?
  var order: [TableOrder]
  var take: Int

  var wire: [String: Any] {
    var wire: [String: Any] = [
      "version": "0", "mode": "aggregate", "from": from, "dimensions": dimensions.map(\.wire),
      "metrics": metrics.map(tableMetricWire), "take": take
    ]
    if let filter { wire["where"] = filter.wire }
    if let search { wire["search"] = search }
    if let having { wire["having"] = having.wire }
    if !order.isEmpty { wire["order"] = order.map { ["by": $0.field, "dir": $0.direction] } }
    return wire
  }
}

/// A metric as the wire carries it.
func tableMetricWire(_ metric: TableMetric) -> [String: Any] {
  var wire: [String: Any] = ["id": metric.id, "op": metric.operation]
  if let field = metric.field { wire["field"] = field }
  if let filter = metric.filter { wire["where"] = filter.wire }
  return wire
}

extension TableDimension {
  var wire: [String: Any] {
    switch self {
    case .field(let field): return ["kind": "field", "field": field]
    case .timeBucket(let field, let grain, let id):
      return ["kind": "timeBucket", "field": field, "grain": grain, "id": id]
    }
  }
}

extension TableAggregateQuery: Decodable {
  private enum CodingKeys: String, CodingKey {
    case from, search, dimensions, metrics, having, order, take
    case filtering = "where"
  }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    from = try container.decode(String.self, forKey: .from)
    filter = try container.decodeIfPresent(TablePredicate.self, forKey: .filtering)
    search = try container.decodeIfPresent(String.self, forKey: .search)
    dimensions = try container.decode([TableDimension].self, forKey: .dimensions)
    metrics = try container.decode([TableMetric].self, forKey: .metrics)
    having = try container.decodeIfPresent(TableHaving.self, forKey: .having)
    order = try container.decodeIfPresent([TableOrder].self, forKey: .order) ?? []
    take = try container.decode(Int.self, forKey: .take)
  }
}

/// The query document (`TableQuerySchema`).
enum TableQueryDocument: Hashable {
  case records(TableRecordsQuery)
  case aggregate(TableAggregateQuery)

  var wire: [String: Any] {
    switch self {
    case .records(let query): return query.wire
    case .aggregate(let query): return query.wire
    }
  }

  var filter: TablePredicate? {
    switch self {
    case .records(let query): return query.filter
    case .aggregate(let query): return query.filter
    }
  }

  var search: String? {
    switch self {
    case .records(let query): return query.search
    case .aggregate(let query): return query.search
    }
  }

  var order: [TableOrder] {
    switch self {
    case .records(let query): return query.order
    case .aggregate(let query): return query.order
    }
  }

  /// The same document, asking for the page after the one it answered.
  func next(cursor: String) -> TableQueryDocument {
    switch self {
    case .records(var query):
      query.cursor = cursor
      return .records(query)
    case .aggregate:
      return self
    }
  }
}

extension TableQueryDocument: Decodable {
  private enum CodingKeys: String, CodingKey { case mode }

  init(from decoder: Decoder) throws {
    let container = try decoder.container(keyedBy: CodingKeys.self)
    switch try container.decode(String.self, forKey: .mode) {
    case "records": self = .records(try TableRecordsQuery(from: decoder))
    case "aggregate": self = .aggregate(try TableAggregateQuery(from: decoder))
    case let other:
      throw DecodingError.dataCorruptedError(
        forKey: .mode, in: container, debugDescription: "No query of mode \(other).")
    }
  }
}

/// A summary: rows grouped by one to three columns, and what to show for each group (`TableSummaryParts`).
struct TableSummaryParts: Hashable {
  var dimensions: [TableDimension]
  var metrics: [TableMetric]
  var having: TableHaving?
}

/// What the bar above a table has set: Filter, Sort, Columns, Summarise and Search (`TableQueryParts`).
struct TableQueryParts: Hashable {
  /// Filter: the conditions, nil for none.
  var filter: TablePredicate?
  /// Sort: up to three columns.
  var order: [TableOrder] = []
  /// The keys of the columns hidden from the list.
  var hidden: [String] = []
  /// Summarise: nil while the list shows rows.
  var summary: TableSummaryParts?
  var search = ""

  static let empty = TableQueryParts()

  /// One for each condition, however they are grouped.
  var conditionCount: Int { filter?.conditionCount ?? 0 }

  /// Fewer rows than the table's are shown: a filter or a search narrows them.
  var isNarrowed: Bool { conditionCount > 0 || !trimmedSearch.isEmpty }

  /// A sort or hidden column changes the file even when every row matches.
  var offersViewExport: Bool { isNarrowed || !order.isEmpty || summary != nil || !hidden.isEmpty }

  /// The search as the document carries it: trimmed, and no longer than the limit.
  var trimmedSearch: String {
    String(search.trimmingCharacters(in: .whitespacesAndNewlines).prefix(TableQueryLimit.searchLength))
  }
}

/// The parts a query document describes, with the columns a view's layout hides.
func tablePartsFromQuery(_ query: TableQueryDocument, hidden: [String] = []) -> TableQueryParts {
  var summary: TableSummaryParts?
  if case .aggregate(let aggregate) = query {
    summary = TableSummaryParts(dimensions: aggregate.dimensions, metrics: aggregate.metrics, having: aggregate.having)
  }
  return TableQueryParts(
    filter: query.filter, order: query.order, hidden: hidden, summary: summary, search: query.search ?? "")
}

/// What a saved view shows when it is opened; All rows is every row, unsorted.
func tablePartsFromView(_ view: TableView?) -> TableQueryParts {
  guard let view else { return .empty }
  return tablePartsFromQuery(view.query, hidden: view.layout.hiddenColumns)
}

/// The query document the parts describe, on the table named `tableKey`. A summary is an aggregate
/// of up to 1,000 groups; rows are a page of 200, naming only the shown columns when some are hidden.
func tableQueryDocument(tableKey: String, parts: TableQueryParts, liveKeys: [String]) -> TableQueryDocument {
  let search = parts.trimmedSearch
  if let summary = parts.summary {
    return .aggregate(TableAggregateQuery(
      from: tableKey, filter: parts.filter, search: search.isEmpty ? nil : search, dimensions: summary.dimensions,
      metrics: summary.metrics, having: summary.having, order: parts.order, take: TableQueryLimit.take))
  }
  let hidden = Set(parts.hidden)
  let shown = liveKeys.filter { !hidden.contains($0) }
  return .records(TableRecordsQuery(
    from: tableKey, select: hidden.isEmpty || shown.isEmpty ? nil : shown, filter: parts.filter,
    search: search.isEmpty ? nil : search, order: parts.order, take: TableQueryLimit.pageRows, cursor: nil))
}

/// Only a different tab or a change to what it shows replaces a draft.
struct TableViewSource: Equatable {
  let id: String?
  let parts: TableQueryParts

  init(_ view: TableView?) {
    id = view?.id
    parts = tablePartsFromView(view)
  }
}

/// Save the current search with the query. Column visibility belongs to the layout.
func tableViewQuery(tableKey: String, parts: TableQueryParts, search: String) -> TableQueryDocument {
  var saved = parts
  saved.hidden = []
  saved.search = search
  return tableQueryDocument(tableKey: tableKey, parts: saved, liveKeys: [])
}

/// Whether two sets of parts show the same thing (`sameTableQueryParts`).
func tablePartsMatch(_ left: TableQueryParts, _ right: TableQueryParts) -> Bool {
  left.filter == right.filter && left.order == right.order && left.hidden == right.hidden
    && left.summary == right.summary && left.trimmedSearch == right.trimmedSearch
}

/// Save as a view appears only when what is showing differs from the selected tab (`offersSaveView`).
/// On All rows, while a filter, a sort or a summary is on; on a saved view, once its filter, sort,
/// summary or columns were changed since it was opened. A search alone is a lookup, not something to keep.
func tableOffersSaveView(_ parts: TableQueryParts, view: TableView?) -> Bool {
  guard let view else { return parts.conditionCount > 0 || !parts.order.isEmpty || parts.summary != nil }
  var opened = tablePartsFromView(view)
  opened.search = ""
  var current = parts
  current.search = ""
  return !tablePartsMatch(current, opened)
}

/// A summary is on once it groups by something; with no group it is nil (`summaryParts` on the web).
func tableSummaryParts(groups: [(field: String, grain: String?)], measures: [TableMeasure]) -> TableSummaryParts? {
  if groups.isEmpty && measures.isEmpty { return nil }
  let dimensions = groups.prefix(TableQueryLimit.groups).map { group -> TableDimension in
    guard let grain = group.grain else { return .field(group.field) }
    // A dimension's output id is the column's key, or the key and its grain for a date by week.
    let key = String(group.field.prefix(63 - grain.count - 1)) + "_" + grain
    return .timeBucket(field: group.field, grain: grain, id: key)
  }
  let shown = measures.isEmpty ? [TableMeasure(operation: .count, field: nil)] : measures
  let metrics = shown.enumerated().map { index, measure -> TableMetric in
    let id = "m\(index + 1)"
    if measure.operation == .count { return TableMetric(id: id, operation: "count", field: nil, filter: nil) }
    guard let field = measure.field else { return TableMetric(id: id, operation: "count", field: nil, filter: nil) }
    if measure.operation == .filled {
      return TableMetric(
        id: id, operation: "count", field: nil,
        filter: .field(TableFieldPredicate(field: field, comparison: .isNotNull)))
    }
    return TableMetric(id: id, operation: measure.operation.rawValue, field: field, filter: nil)
  }
  return TableSummaryParts(dimensions: dimensions, metrics: metrics, having: nil)
}

/// What is shown for each group (`Measure` on the web). Number of rows needs no column.
struct TableMeasure: Hashable {
  var operation: TableMeasureOp
  var field: String?
}

enum TableMeasureOp: String, CaseIterable, Hashable {
  case count, filled, sum, avg, min, max, countDistinct

  /// The measures a column offers: a value in it and different values for any; figures for numbers;
  /// ends for dates (`measureOpsFor`).
  static func offered(for type: TableColumnType) -> [TableMeasureOp] {
    if type.isNumber { return [.filled, .sum, .avg, .min, .max, .countDistinct] }
    if type.isTime { return [.filled, .min, .max, .countDistinct] }
    return [.filled, .countDistinct]
  }
}

/// The draft a summary is, for the Summarise sheet; nil when that cannot be drawn and it stays as it is.
typealias TableSummaryDraft = (groups: [(field: String, grain: String?)], measures: [TableMeasure])

func tableMeasures(of summary: TableSummaryParts?) -> TableSummaryDraft? {
  guard let summary else { return ([], []) }
  if summary.having != nil || summary.dimensions.count > TableQueryLimit.groups { return nil }
  let groups = summary.dimensions.map { dimension -> (field: String, grain: String?) in
    switch dimension {
    case .field(let field): return (field, nil)
    case .timeBucket(let field, let grain, _): return (field, grain)
    }
  }
  var measures: [TableMeasure] = []
  for metric in summary.metrics {
    if metric.operation == "count" {
      if let filter = metric.filter {
        guard case .field(let leaf) = filter, leaf.comparison == .isNotNull else { return nil }
        measures.append(TableMeasure(operation: .filled, field: leaf.field))
      } else {
        measures.append(TableMeasure(operation: .count, field: nil))
      }
    } else {
      let known = TableMeasureOp(rawValue: metric.operation)
      guard metric.filter == nil, let field = metric.field, let chosen = known else { return nil }
      measures.append(TableMeasure(operation: chosen, field: field))
    }
  }
  return (groups, measures)
}

/// A sort that still names something: after a summary changes, sorts on what it no longer has go.
func tableKeptOrder(_ order: [TableOrder], available: [String]) -> [TableOrder] {
  let keys = Set(available)
  return order.filter { keys.contains($0.field) }
}
