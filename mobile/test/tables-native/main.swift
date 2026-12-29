import Foundation

// The tables logic the iOS screens are built on, compiled from the production files and run against
// the fixtures: typed decoding, the query document, the twenty filter operators, figures and cells,
// writes, history and imports. `run.mjs` compiles this with the sources it names.

var failures = 0
var passed = 0

func check(_ condition: Bool, _ what: String) {
  if condition {
    passed += 1
  } else {
    failures += 1
    print("FAILED: " + what)
  }
}

let fixtures = URL(fileURLWithPath: CommandLine.arguments[1])
func fixture(_ name: String) throws -> Data {
  try Data(contentsOf: fixtures.appendingPathComponent(name + ".json"))
}
let decoder = JSONDecoder()
let english = Locale(identifier: "en_GB")
let czech = Locale(identifier: "cs")
let yes = "Yes"
let no = "No"
func cell(_ style: TableCellStyle, _ value: TableCellValue, _ locale: Locale = Locale(identifier: "en_GB")) -> String {
  tableFormatCell(style, value, locale: locale, yes: yes, noWord: no)
}
func data(_ object: [String: Any]) throws -> Data {
  try JSONSerialization.data(withJSONObject: object)
}
func document(_ object: [String: Any]) throws -> TableQueryDocument {
  try decoder.decode(TableQueryDocument.self, from: data(object))
}

// MARK: Tables, columns and views

let detail = try decoder.decode(TableDetail.self, from: fixture("table-detail"))
check(detail.table.name == "Venues", "the table's name is read from `table`")
check(detail.table.description == "One venue we might sell to", "the table's description")
check(detail.table.project == nil && detail.table.projectId == nil, "a team table has no project")
check(detail.liveColumns.map(\.key) == ["name", "email", "spend", "done", "city"], "live columns in their order")
check(detail.columns[1].type == .email, "a text column's type is what it holds")
check(detail.columns[2].style == TableCellStyle(type: .decimal, unit: "£", scale: 2, choices: []), "a decimal's unit and places")
check(
  detail.columns[4].options
    == .choices([TableChoice(code: "prague", label: "Prague"), TableChoice(code: "york", label: "York")]),
  "a Choice column's choices")
check(detail.access.canEdit && !detail.access.canWidenToTeam, "what the viewer may do")
check(!detail.isFull, "a table under its limit is not full")
check(detail.limits == TableLimits.shipped, "the limits the list serves")
check(detail.orderedViews.map(\.name) == ["Prague"], "the table's views")

let full = try decoder.decode(TableDetail.self, from: fixture("table-full"))
check(full.isFull, "a table holding as many rows as it may is full")

do {
  _ = try decoder.decode(TableRow.self, from: Data(#"{"id":"r1","version":1,"cells":{"name":"x"}}"#.utf8))
  check(false, "a row without `values` fails to decode")
} catch {
  check(true, "a row without `values` fails to decode")
}
do {
  _ = try decoder.decode(TableDetail.self, from: Data(#"{"name":"Venues","columns":[]}"#.utf8))
  check(false, "a table whose name is not under `table` fails to decode")
} catch {
  check(true, "a table whose name is not under `table` fails to decode")
  let path = (error as? DecodingError).map(tablesDecodingPath) ?? ""
  check(path == "", "the failure names where it was: '" + path + "'")
}
do {
  let typed = try decoder.decode(TableListResponse.self, from: Data(#"{"database":"ready","tables":[],"limits":{}}"#.utf8))
  check(typed.tables.isEmpty, "limits the schema requires are there")
} catch {
  let path = (error as? DecodingError).map(tablesDecodingPath) ?? ""
  check(path == "/limits", "a missing limit names its place: " + path)
}

let none = try decoder.decode(TableListResponse.self, from: fixture("table-list-none"))
check(none.database == .none && none.tables.isEmpty && none.failureCode == nil, "a team with no database yet")
let ready = try decoder.decode(TableListResponse.self, from: fixture("table-list-ready"))
let deals = "3f1c9d2e-1b4a-4f0e-9c2d-8a7b6c5d4e41"
check(ready.database == .ready && ready.failureCode == .unknown, "a ready database and its failure code")
check(ready.tables[1].project == TableProjectRef(id: deals, name: "Deals"), "a project's table names its project")
check(ready.tables[1].projectId == deals, "the project id of a project's table")

let bin = try decoder.decode(TableBin.self, from: fixture("table-bin"))
check(bin.deletedTables.map(\.name) == ["Old venues"], "deleted tables")
check(bin.deletedTables[0].deletedAt == "2026-11-20T09:00:00Z", "when a deleted table was deleted")
check(bin.deletedTables[0].deletedByDisplay?.name == "Asha", "who deleted it")
check(bin.tables[0].removedColumns.map(\.key) == ["notes"] && bin.tables[0].deletedRowCount == 2, "what a live table lost")
check(bin.tables[0].removedColumns[0].isRemoved, "a removed column is removed")

// MARK: Results

let records = try decoder.decode(TableQueryResult.self, from: fixture("records-result"))
guard case .records(let rows, let total, let cursor, let columns) = records else {
  check(false, "a records result")
  print("native tables: \(passed) checks passed, 1 failed")
  exit(1)
}
check(total == 4340 && cursor == "eyJpZCI6InIxIn0", "a records page's total and cursor")
check(rows.count == 3 && records.total == 4340, "the page's rows")
check(rows[0].values["name"] == .string("U Fleků") && rows[0].version == 3, "a row's values by key")
check(rows[0].values["spend"] == .string("12.50"), "a decimal is served as a string")
check(rows[0].values["done"] == .flag(true), "a Yes/No cell")
check(rows[1].values["email"] == .null && rows[0].values["missing"] == nil, "an empty cell and a column not selected")
check(columns.map(\.source) == Array(repeating: "column", count: 5) && records.columns.count == 5, "the output columns")
let aggregate = try decoder.decode(TableQueryResult.self, from: fixture("aggregate-result"))
guard case .aggregate(let groups, let groupTotal, let truncated, let groupColumns) = aggregate else {
  check(false, "an aggregate result")
  print("native tables: \(passed) checks passed, 1 failed")
  exit(1)
}
check(groups[0]["with_email"] == .number(312) && groupTotal == 2 && !truncated, "an aggregate's groups")
check(groupColumns[1].columnId == nil && groupColumns[1].source == "metric", "a metric output column")

// MARK: The query document and the bar's parts

let view = detail.views[0]
guard case .records(let viewQuery) = view.query else {
  check(false, "a saved view holds a records query")
  print("native tables: \(passed) checks passed, 1 failed")
  exit(1)
}
check(viewQuery.order == [TableOrder(field: "name", direction: "asc")], "the view's sort")
check(view.layout.hiddenColumns == ["done"] && view.layout.footer["spend"] == "sum", "the view's layout")
checkSavedTableView(view)

let name = TableQueryField(key: "name", name: "Name", style: detail.columns[0].style, reserved: false)
let email = TableQueryField(key: "email", name: "Email", style: detail.columns[1].style, reserved: false)
let spend = TableQueryField(key: "spend", name: "Spend", style: detail.columns[2].style, reserved: false)
let done = TableQueryField(key: "done", name: "Done", style: detail.columns[3].style, reserved: false)
let city = TableQueryField(key: "city", name: "City", style: detail.columns[4].style, reserved: false)
let phone = TableQueryField(
  key: "phone", name: "Phone", style: TableCellStyle(type: .phone, unit: nil, scale: nil, choices: []), reserved: false)
let added = TableQueryField(key: "created_at", name: "Added", style: TableCellStyle.reserved("created_at"), reserved: true)
let fields: [String: TableQueryField] = [
  "name": name, "email": email, "spend": spend, "done": done, "city": city, "phone": phone, "created_at": added,
]

let parts = tablePartsFromView(view)
check(parts.conditionCount == 8, "one for each condition, however grouped")
check(parts.isNarrowed && parts.offersViewExport && !tableOffersSaveView(parts, view: view),
      "a view as it was opened offers nothing to save")
check(!TableQueryParts.empty.offersViewExport, "the default view exports the whole table")
let sortedExport = TableQueryParts(order: [TableOrder(field: "name", direction: "asc")])
check(sortedExport.offersViewExport && !sortedExport.isNarrowed, "export keeps a sort on all rows")
check(TableQueryParts(hidden: ["email"]).offersViewExport, "export can omit hidden columns")
var moved = parts
moved.order = [TableOrder(field: "email", direction: "desc")]
check(tableOffersSaveView(moved, view: view), "a changed sort offers Save as a view")
check(!tableOffersSaveView(.empty, view: nil), "All rows with nothing set offers nothing")
check(tableOffersSaveView(tablePartsFromQuery(view.query), view: nil), "a filter on All rows offers Save as a view")
var searched = parts
searched.search = "york"
check(searched.isNarrowed && !tableOffersSaveView(searched, view: view), "a search alone narrows and is not something to keep")

let built = tableQueryDocument(tableKey: "venues", parts: parts, liveKeys: detail.liveColumns.map(\.key))
guard case .records(let page) = built else {
  check(false, "the parts build a records query")
  print("native tables: \(passed) checks passed, 1 failed")
  exit(1)
}
check(page.select == ["name", "email", "spend", "city"] && page.take == 200, "hidden columns are left out of a page of 200")
let again = try decoder.decode(TableQueryDocument.self, from: data(built.wire))
check(again == built, "a query document reads back as it was built")
check(built.next(cursor: "abc") != built, "the next page is another document")

let draft = tableFilterDraft(of: viewQuery.filter, fields)
check(draft?.conditionCount == 7, "the filter a view holds is the sheet's conditions, from and to as one")
check(draft?.match == .all, "the view's conditions all have to hold")
check(tableFilterPredicate(draft ?? .empty, fields: fields, locale: english) == viewQuery.filter, "conditions build the view's filter back")
let between = TableFilterDraft(match: .all, items: [
  .condition(TableCondition(field: "spend", operation: .between, value: "£12.50", upper: "20")),
  .group(TableConditionGroup(id: "g", match: .any, conditions: [
    TableCondition(field: "city", operation: .isAnyOf, values: ["prague"]),
    TableCondition(field: "done", operation: .isYes),
  ])),
])
let builtFilter = tableFilterPredicate(between, fields: fields, locale: english)
let expectedFilter = TablePredicate.all([
  .field(TableFieldPredicate(field: "spend", comparison: .atLeast, value: .string("12.50"))),
  .field(TableFieldPredicate(field: "spend", comparison: .atMost, value: .string("20"))),
  .any([
    .field(TableFieldPredicate(field: "city", comparison: .anyOf, values: [.string("prague")])),
    .field(TableFieldPredicate(field: "done", comparison: .equals, value: .flag(true))),
  ]),
])
check(builtFilter == expectedFilter, "between is two conditions; a group is one list inside another")
if let drawn = tableFilterDraft(of: builtFilter, fields) {
  check(drawn.match == .all && drawn.items.count == 2 && drawn.conditionCount == 3, "a filter with between and a group is drawn")
  check(tableFilterPredicate(drawn, fields: fields, locale: english) == builtFilter, "and built back")
} else {
  check(false, "a filter with between and a group is drawn")
}
let betweenInAny = try document([
  "version": "0", "mode": "records", "from": "venues", "take": 200,
  "where": ["kind": "or", "items": [
    ["kind": "and", "items": [
      ["kind": "predicate", "field": "spend", "op": "gte", "value": "12.50"],
      ["kind": "predicate", "field": "spend", "op": "lte", "value": "20"],
    ]],
    ["kind": "predicate", "field": "name", "op": "contains", "value": "Pub", "caseInsensitive": true],
  ]],
])
if let drawn = tableFilterDraft(of: betweenInAny.filter, fields) {
  check(drawn.match == .any && drawn.conditionCount == 2, "between inside a list of any is one condition")
} else {
  check(false, "between inside a list of any is one condition")
}
let undrawable = try document([
  "version": "0", "mode": "records", "from": "venues", "take": 200,
  "where": ["kind": "not", "item": ["kind": "predicate", "field": "name", "op": "contains", "value": "Pub"]],
])
check(tableFilterDraft(of: undrawable.filter, fields) == nil, "a filter the sheet cannot draw stays as it is")
check(tableFilterDraft(of: nil, fields) == TableFilterDraft.empty, "no filter is an empty sheet")

// MARK: Every operator

let operations: [(TableConditionOp, TableQueryField, String, TableComparison?)] = [
  (.equals, name, "York", .equals), (.isNot, name, "York", .isNot), (.contains, name, "pub", .contains),
  (.startsWith, name, "The", .startsWith), (.moreThan, spend, "12", .moreThan), (.atLeast, spend, "12", .atLeast),
  (.lessThan, spend, "12", .lessThan), (.atMost, spend, "12", .atMost), (.between, spend, "12", .atLeast),
  (.inLast, added, "14", .inLast),
  (.thisWeek, added, "", .inCurrent), (.thisMonth, added, "", .inCurrent), (.lastMonth, added, "", .inPrevious),
  (.isYes, done, "", .equals), (.isNo, done, "", .equals), (.isAnyOf, city, "", .anyOf), (.isBlank, email, "", .isNull),
  (.isFilledIn, email, "", .isNotNull), (.inTable, email, "", .inTable), (.notInTable, email, "", .notInTable),
]
check(
  Set(operations.map(\.0)) == Set(TableConditionOp.allCases) && TableConditionOp.allCases.count == 20,
  "the twenty operators a filter offers")
for (operation, field, value, comparison) in operations {
  var condition = TableCondition(field: field)
  condition.operation = operation
  condition.value = value
  condition.upper = "20"
  condition.values = ["prague", "york"]
  condition.amount = value
  condition.lookup = TableLookup(table: "protected", column: "email")
  let predicates = tableConditionPredicates(condition, field: field, locale: english) ?? []
  var ops: [TableComparison] = []
  for predicate in predicates {
    if case .field(let leaf) = predicate { ops.append(leaf.comparison) }
  }
  check(ops.first == comparison, "the operator \(operation.rawValue) is a \(comparison?.rawValue ?? "none")")
}
check(
  tableConditionOps(for: .boolean).map(\.rawValue) == ["isYes", "isNo", "isBlank", "inTable", "notInTable"],
  "a Yes/No column's operators")
check(
  tableConditionOps(for: .choice).map(\.rawValue) == ["is", "isAnyOf", "isNot", "isBlank", "inTable", "notInTable"],
  "a Choice column's operators")
check(tableConditionOps(for: .date).count == 15, "a date column's operators")
check(tableConditionOps(for: .integer).count == 11, "a number column's operators")
check(tableConditionOps(for: .text).count == 8, "a text column's operators")
var unfinished = TableCondition(field: spend)
unfinished.operation = .moreThan
unfinished.value = "twelve"
check(tableConditionPredicates(unfinished, field: spend, locale: english) == nil, "an unfinished condition matches nothing")
var lastDays = TableCondition(field: added)
lastDays.operation = .inLast
lastDays.amount = "0"
check(tableConditionPredicates(lastDays, field: added, locale: english) == nil, "no days back matches nothing")
lastDays.amount = "7"
check(
  tableConditionPredicates(lastDays, field: added, locale: english)
    == [.field(TableFieldPredicate(field: "created_at", comparison: .inLast, amount: 7, unit: "day"))],
  "in the last 7 days")
var capitals = TableCondition(field: name)
capitals.operation = .contains
capitals.value = "pub"
check(
  tableConditionPredicates(capitals, field: name, locale: english)?.first
    == .field(TableFieldPredicate(field: "name", comparison: .contains, value: .string("pub"), caseInsensitive: true)),
  "a text condition ignores capitals unless asked")
check(
  tableRowIdsPredicate((0..<150).map { "row-\($0)" })
    == .field(TableFieldPredicate(field: "id", comparison: .anyOf, values: (0..<100).map { .string("row-\($0)") })),
  "the first 100 rows by id")

// MARK: Summaries

let counted = tableSummaryParts(groups: [("city", nil), ("created_at", "month")], measures: [])
check(
  counted == TableSummaryParts(
    dimensions: [.field("city"), .timeBucket(field: "created_at", grain: "month", id: "created_at_month")],
    metrics: [TableMetric(id: "m1", operation: "count", field: nil, filter: nil)]),
  "a summary with nothing to show counts the rows")
let measures = [
  TableMeasure(operation: .count, field: nil), TableMeasure(operation: .filled, field: "email"),
  TableMeasure(operation: .sum, field: "spend"), TableMeasure(operation: .countDistinct, field: "city"),
]
let rich = tableSummaryParts(groups: [("city", nil)], measures: measures)
check(
  rich?.metrics[1] == TableMetric(id: "m2", operation: "count", field: nil, filter: .field(
    TableFieldPredicate(field: "email", comparison: .isNotNull))),
  "rows with a value is a count where the column is not blank")
check(rich?.metrics[3].operation == "countDistinct", "different values of a column")
if let drawn = tableMeasures(of: rich) {
  let groups = drawn.groups.map { [$0.field, $0.grain] }
  check(groups == [["city", nil]] && drawn.measures == measures, "a summary is drawn, and built back")
} else {
  check(false, "a summary is drawn")
}
let nothing = tableMeasures(of: nil)
check(nothing?.groups.isEmpty == true && nothing?.measures.isEmpty == true, "no summary is no group and no measure")
check(tableSummaryParts(groups: [], measures: []) == nil, "nothing grouped and nothing shown is no summary")
check(TableMeasureOp.offered(for: .text) == [.filled, .countDistinct], "a text column offers two measures")
check(TableMeasureOp.offered(for: .date) == [.filled, .min, .max, .countDistinct], "a date column offers four")
check(TableMeasureOp.offered(for: .decimal).count == 6, "a number column offers six")
let summaryDocument = tableQueryDocument(tableKey: "venues", parts: TableQueryParts(summary: rich), liveKeys: [])
guard case .aggregate(let aggregateQuery) = summaryDocument else {
  check(false, "a summary is an aggregate")
  print("native tables: \(passed) checks passed, 1 failed")
  exit(1)
}
check(aggregateQuery.take == 1000 && aggregateQuery.metrics.count == 4, "an aggregate asks for 1,000 groups")
let aggregateAgain = try decoder.decode(TableQueryDocument.self, from: data(summaryDocument.wire))
check(aggregateAgain == summaryDocument, "an aggregate reads back as it was built")
let having = try document([
  "version": "0", "mode": "aggregate", "from": "venues", "take": 100, "dimensions": [],
  "metrics": [["id": "venues", "op": "count"]],
  "having": ["kind": "predicate", "metric": "venues", "op": "gt", "value": 1],
])
check(tableMeasures(of: tablePartsFromQuery(having).summary) == nil, "a summary with `having` cannot be drawn")
check(
  tableKeptOrder(
    [TableOrder(field: "city", direction: "asc"), TableOrder(field: "name", direction: "asc")], available: ["city"])
    == [TableOrder(field: "city", direction: "asc")],
  "a sort on what is no longer shown goes")

// MARK: Figures and cells

check(tableNormaliseFigure("1 234,5", locale: czech) == "1234.5", "a Czech figure")
check(tableNormaliseFigure("1,234.5", locale: english) == "1234.5", "an English figure")
check(tableNormaliseFigure("1.234,5", locale: Locale(identifier: "de")) == "1234.5", "a German figure")
check(tableNormaliseFigure("12.50", locale: czech) == "12.50", "a pasted figure keeps its point")
check(tableNormaliseFigure("12", locale: Locale(identifier: "fr")) == "12", "a figure with no separators")
check(tableNormaliseFigure("12.", locale: english) == "12", "a trailing point is dropped")
check(tableNormaliseFigure("-.5", locale: english) == "-.5", "a bare fraction")
check(
  tableNormaliseFigure("abc", locale: english) == nil && tableNormaliseFigure("", locale: english) == nil
    && tableNormaliseFigure("1.2.3", locale: english) == nil,
  "not a figure")
check(tableStripUnit("-£12", "£") == "-12" && tableStripUnit("12 kg", "kg") == "12", "a unit comes off either end")
check(tableUnitGoesBefore("£") && !tableUnitGoesBefore("kg") && !tableUnitGoesBefore("%"), "which unit goes before the figure")
check(
  tableWithUnit("12.50", "£") == "£12.50" && tableWithUnit("12.50", "%") == "12.50%"
    && tableWithUnit("3", "kg") == "3 kg" && tableWithUnit("3", nil) == "3",
  "a figure with its unit")
check(tablePlainFigure(12) == "12" && tablePlainFigure(12.5) == "12.5", "a whole figure has no decimal mark")
check(
  tableCellText(.number(1400)) == "1400" && tableCellText(.flag(true)) == "true" && tableCellText(.null) == "",
  "a cell as plain text")
check(
  tableFigure(of: .string("12.50")) == 12.5 && tableFigure(of: .number(3)) == 3
    && tableFigure(of: .flag(true)) == nil,
  "a cell's figure")
check(cell(detail.columns[2].style, .string("12.50")) == "£12.50", "a decimal reads with its unit")
check(cell(detail.columns[3].style, .flag(true)) == "Yes" && cell(detail.columns[3].style, .flag(false)) == "No", "a Yes/No cell")
check(cell(detail.columns[3].style, .null) == "" && cell(detail.columns[0].style, .string("")) == "", "an empty cell is empty")
check(cell(detail.columns[4].style, .string("prague")) == "Prague", "a choice reads as its label")
check(cell(detail.columns[4].style, .string("gone")) == "gone", "a choice that is gone reads as its code")
let day = cell(TableCellStyle(type: .date, unit: nil, scale: nil, choices: []), .string("2026-11-17"))
check(day.contains("17") && day.contains("Nov") && day.contains("2026"), "a day names its year, as on the web: " + day)
let anyDay = TableCellStyle(type: .date, unit: nil, scale: nil, choices: [])
check(cell(anyDay, .string("2026-02-30")) == "2026-02-30", "a day that is not one reads as written")
let instant = tableInstant("2026-11-24T10:00:00.123Z")
check(instant.map(tableInstantString) == "2026-11-24T10:00:00Z", "an instant round-trips")
let moment = cell(TableCellStyle(type: .instant, unit: nil, scale: nil, choices: []), .string("2026-11-24T10:00:00Z"))
check(moment.contains("2026") && moment.contains("10"), "an instant reads as a day and a time: " + moment)
check(TableFormats.shared.count(1234, locale: english) == "1,234", "a count in the reader's separators")
check(TableFormats.shared.figure(1400, locale: english, scale: 0) == "1,400", "a figure with its places")
check(TableFormats.shared.figure(12.5, locale: english, scale: 2) == "12.50", "a figure keeps its places")
let czechFigure = TableFormats.shared.figure(1250, locale: czech)
check(czechFigure.hasSuffix("250") && !czechFigure.contains(","), "a Czech figure groups with a space: " + czechFigure)

// MARK: Writes, history, import and drafts

let conflict = try decoder.decode(TableWriteResult.self, from: fixture("write-conflict"))
check(
  conflict.outcomes[0].error?.codeValue == .versionConflict && conflict.outcomes[0].current?.version == 4
    && !conflict.outcomes[0].isAccepted,
  "a refused row answers the row as it is now")
check(conflict.outcomes[0].currentBy?.kind == "agent" && conflict.outcomes[0].currentBy?.name == "Scout", "who changed it first")
check(conflict.accepted == 0 && conflict.refused == 1 && conflict.seq == 91 && conflict.rowCount == 4340, "the write's counts")
let refused = try decoder.decode(TableWriteResult.self, from: fixture("write-refused"))
check(
  refused.outcomes[0].error?.codeValue == .requiredValue
    && refused.outcomes[0].error?.path == "/rows/0/values/email" && refused.seq == nil,
  "a refused value names its column")
let deleted = try decoder.decode(TableWriteResult.self, from: fixture("write-deleted"))
check(deleted.accepted == 2 && deleted.outcomes.allSatisfy(\.isAccepted), "an accepted write")
check(TableRefusalCode.allCases.count == 45, "the 45 refusal codes")
check(
  Set(TableRefusalCode.allCases.map(\.rawValue)).count == 45 && TableRefusalCode.versionConflict.rawValue == "version_conflict",
  "a code's wire name")
check(
  TableRefusalCode.databaseBeingCreated.isGettingReady && TableRefusalCode.notAvailable.isNotAvailable
    && TableRefusalCode.databaseMoving.isUnavailable && !TableRefusalCode.busy.isUnavailable,
  "the states a refusal names")
check(TableRefusalCode(rawValue: "made_up") == nil, "a code the schema does not list is no refusal")
let history = try decoder.decode(TableHistoryResponse.self, from: fixture("history"))
check(
  history.entries.map(\.seq) == [92, 91, 90, 89, 88, 87, 86] && history.cursor == "eyJzZXEiOjg2fQ",
  "history is newest first, by cursor")
check(history.entries[0].restorable && history.entries[0].detail.rowIds?.count == 2, "a deletion keeps the rows it deleted")
check(history.entries[1].detail.cells?.first?.after == .flag(true), "one changed cell's before and after")
check(history.entries[2].detail.filter?.conditionCount == 1 && history.entries[2].actor.kind == "agent", "a change by filter")
check(history.entries[4].detail.fields?["name"]?.after == .string("Venues"), "a renamed table's before and after")
check(
  history.entries[3].kind == .columnRemove && history.entries[3].restorable
    && history.entries[3].detail.columnId == "0f8fad5b-d9cb-469f-a165-708677289514",
  "a removed column that can be restored")
check(history.entries[5].kind == .importRows && history.entries[5].rowCount == 120, "an import")
check(history.entries[6].kind == .tableCreate && history.entries[6].actor.kind == "system", "who made the table")
checkImportDirectory()
let proposal = try decoder.decode(TableImportProposal.self, from: fixture("import-proposal"))
check(proposal.sheets == ["Venues", "Notes"] && proposal.sheet == "Venues", "a workbook's sheets and the one read")
check(proposal.columns.map(\.key) == ["seats", "kind", "price"] && proposal.columns.map(\.source) == [0, 1, 2], "the columns a file holds")
check(proposal.columns[1].style.choices.map(\.label) == ["Bar", "Café"], "a Choice column the server proposed")
check(proposal.columns[2].style.scale == 2 && proposal.rowCount == 3 && proposal.firstRowIsHeadings, "a decimal's places and the row count")
check(proposal.columns[0].samples == ["120", "80", "300"], "three values of a column")
let failed = try decoder.decode(TableImport.self, from: fixture("import-failed"))
check(!failed.isRunning && failed.failure?.codeValue == .limitRows && failed.skipped.first?.value == "many", "why an import stopped")
check(failed.source.sheet == "Venues" && failed.source.firstRowIsHeadings == true && failed.rowsDone == 4, "an import's source and progress")
let preview = try decoder.decode(TableTypeChangePreview.self, from: fixture("type-change-preview"))
check(
  preview.unconvertible == 120 && preview.rowIds.count == 100 && preview.toKind == .integer
    && preview.examples == [.string("twelve"), .string("n/a")],
  "what a type change would empty")
let drafts = try JSONSerialization.jsonObject(with: fixture("query-drafts")) as? [Any] ?? []
check(drafts.count == 4, "three answers a draft gives, the drafted one twice")
for (index, item) in drafts.enumerated() {
  let draft = try decoder.decode(TableQueryDraft.self, from: JSONSerialization.data(withJSONObject: item))
  switch (index, draft) {
  case (0, .drafted(let query)): check(query == view.query, "a drafted records query")
  case (1, .drafted(let document)):
    if case .aggregate(let query) = document, query.having != nil {
      check(query.dimensions.count == 2 && query.metrics.count == 3, "a drafted aggregate query, with its having")
    } else {
      check(false, "a drafted aggregate query, with its having")
    }
  case (2, .cannot(let reason)): check(reason == "There is no city column.", "why the model could not answer")
  case (3, .unavailable): check(true, "an invalid answer")
  default: check(false, "a draft's state")
  }
}
let refusals = try JSONSerialization.jsonObject(with: fixture("refusals")) as? [[String: Any]] ?? []
for item in refusals {
  let refusal = try decoder.decode(TableRefusal.self, from: JSONSerialization.data(withJSONObject: item))
  check(refusal.codeValue != nil, "a refusal's code is one of the schema's: " + refusal.code)
}

// MARK: The grid

checkGrid(detail.liveColumns, english: english, czech: czech)

print("native tables: \(passed) checks passed, \(failures) failed")
exit(failures == 0 ? 0 : 1)
