import Foundation

// A condition, a sort and a measure in words, from the same sentences the web
// reads back (`sentence.ts`, `summary.ts`). A phone lists with commas; the
// words themselves are the sentence's own.

/// Which pair of words a sort uses: A to Z, smallest first, oldest first (`sortWords`).
func tablesSortWords(_ type: TableColumnType?) -> String {
  if let type, type.isNumber { return "number" }
  if let type, type.isTime { return "date" }
  return "text"
}

/// A sort in words: "Town A to Z", "Spend, largest first".
func tablesSortPhrase(_ order: TableOrder, name: String, type: TableColumnType?) -> String {
  tablesWord(
    "query.sentence.order.", tablesSortWords(type) + "_" + order.direction, ["column": name])
}

/// The name a measure shows: "Number of rows", "Total of Capacity" (`measureName`).
func tablesMeasureName(_ measure: TableMeasure, _ fields: [String: TableQueryField]) -> String {
  let column = tableFieldName(measure.field ?? "", fields)
  return tablesWord("query.summarise.measure.", measure.operation.rawValue, ["column": column])
}

/// What a group is called: "Town", or "Added, by month" (`groupName`).
func tablesGroupName(field: String, grain: String?, _ fields: [String: TableQueryField]) -> String {
  let column = tableFieldName(field, fields)
  guard let grain else { return column }
  return tablesWord("query.summarise.grainName.", grain, ["column": column])
}

/// The sentence each comparison with a value reads (`COMPARISON_WORDS`).
private let tablesComparisonWords: [TableConditionOp: String] = [
  .equals: "is", .isNot: "isNot", .moreThan: "moreThan", .atLeast: "atLeast", .lessThan: "lessThan",
  .atMost: "atMost"
]

/// One condition in words (`leafPhrase` and `conditionPhrase`). `tableNames` names the tables a lookup reads.
func tablesConditionPhrase(
  _ condition: TableCondition, _ fields: [String: TableQueryField], tableNames: [String: String] = [:]
) -> String {
  guard let field = fields[condition.field] else { return condition.field }
  let locale = chatLocale()
  let column = field.name
  func value(_ text: String) -> String {
    tableScalarOf(field, text, locale: locale).map { tableCell(field.style, $0) } ?? ""
  }
  func phrase(_ name: String, _ values: [String: String] = [:]) -> String {
    tablesWord("query.sentence.condition.", name, values.merging(["column": column]) { current, _ in current })
  }
  /// A text comparison that ignores capitals says so.
  func exact(_ sentence: String) -> String {
    field.style.kind == .text && !condition.matchCapitals
      ? tablesText("query.sentence.condition.matchCapitals", ["condition": sentence]) : sentence
  }
  switch condition.operation {
  case .equals, .isNot, .moreThan, .atLeast, .lessThan, .atMost:
    let word = tablesComparisonWords[condition.operation] ?? "is"
    return exact(phrase(word, ["value": value(condition.value)]))
  case .between:
    return phrase("between", ["from": value(condition.value), "to": value(condition.upper)])
  case .contains: return exact(phrase("contains", ["value": condition.value]))
  case .startsWith: return exact(phrase("startsWith", ["value": condition.value]))
  case .isBlank: return phrase("isBlank")
  case .isFilledIn: return phrase("isFilledIn")
  case .isYes: return phrase("isYes")
  case .isNo: return phrase("isNo")
  case .isAnyOf:
    let chosen = condition.values.map { tableChoiceLabel(field.style, $0) }
    return exact(phrase("isAnyOf", ["values": chosen.joined(separator: ", ")]))
  case .inLast:
    let amount = Int(condition.amount) ?? 0
    return tablesWordCount(
      "query.sentence.condition.", "inLast_day", amount, ["column": column, "count": String(amount)])
  case .thisWeek: return phrase("inCurrent_week")
  case .thisMonth: return phrase("inCurrent_month")
  case .lastMonth: return phrase("inPrevious_month")
  case .inTable, .notInTable:
    // The table a lookup reads, by its name; by its key when the name is not known here.
    let table = condition.lookup?.table ?? ""
    let named = tableNames[table] ?? table
    let word = condition.operation == .inTable ? "inTable" : "notInTable"
    return exact(phrase(word, ["table": named]))
  }
}

/// The whole filter in words, a condition to a line; brackets around a group (`conditionPhrase`).
func tablesFilterPhrases(
  _ filter: TablePredicate, _ fields: [String: TableQueryField], tableNames: [String: String] = [:]
) -> [String] {
  if let draft = tableFilterDraft(of: filter, fields) {
    return draft.items.map { item in
      switch item {
      case .condition(let condition): return tablesConditionPhrase(condition, fields, tableNames: tableNames)
      case .group(let group):
        let inner = group.conditions.map { tablesConditionPhrase($0, fields, tableNames: tableNames) }
        return "(" + inner.joined(separator: ", ") + ")"
      }
    }
  }
  // A filter the sheet cannot draw still says each of its conditions.
  return leafPhrases(filter, fields)
}

private func leafPhrases(_ predicate: TablePredicate, _ fields: [String: TableQueryField]) -> [String] {
  switch predicate {
  case .field(let leaf): return [tableFieldName(leaf.field, fields) + " " + leaf.comparison.rawValue]
  case .all(let items), .any(let items): return items.flatMap { leafPhrases($0, fields) }
  case .not(let item): return leafPhrases(item, fields)
  }
}

/// What a metric of a summary is called, read from the metric itself (`outputName` for a measure).
func tablesMetricName(_ metric: TableMetric, _ fields: [String: TableQueryField]) -> String {
  if metric.operation == "count" {
    if case .field(let leaf) = metric.filter, leaf.comparison == .isNotNull {
      return tablesMeasureName(TableMeasure(operation: .filled, field: leaf.field), fields)
    }
    return tablesMeasureName(TableMeasure(operation: .count, field: nil), fields)
  }
  let operation = TableMeasureOp(rawValue: metric.operation) ?? .count
  return tablesMeasureName(TableMeasure(operation: operation, field: metric.field), fields)
}

/// A summary's groups as the sheet holds them, with the name of each.
struct TablesNamedGroup: Identifiable {
  let group: TableDimension
  /// The column it groups by.
  let field: String
  let name: String
  var id: String { group.id }
}

/// A summary's groups, named: "Town", or "Added, by month".
func tablesNamedGroups(_ summary: TableSummaryParts, _ fields: [String: TableQueryField]) -> [TablesNamedGroup] {
  summary.dimensions.map { dimension in
    let field: String
    let grain: String?
    switch dimension {
    case .field(let key):
      field = key
      grain = nil
    case .timeBucket(let key, let bucket, _):
      field = key
      grain = bucket
    }
    let name = tablesGroupName(field: field, grain: grain, fields)
    return TablesNamedGroup(group: dimension, field: field, name: name)
  }
}

/// Whether a question's plan answers in the panel: a count or a total with no grouping
/// (`answersInPanel`). Anything else is what the list shows.
func tablesAnswersInPanel(_ query: TableQueryDocument) -> Bool {
  guard case .aggregate(let aggregate) = query, aggregate.dimensions.isEmpty else { return false }
  return aggregate.metrics.allSatisfy { $0.operation == "count" || $0.operation == "sum" }
}

/// The summary part of an aggregate query: its dimensions and metrics; nil for a page of records.
private func tablesSummary(of query: TableQueryDocument) -> TableSummaryParts? {
  guard case .aggregate(let aggregate) = query else { return nil }
  return TableSummaryParts(dimensions: aggregate.dimensions, metrics: aggregate.metrics)
}

/// "This will show the rows where …", and what else it does, sentence by sentence (`readBack`).
func tablesReadBack(_ query: TableQueryDocument, _ fields: [String: TableQueryField]) -> [String] {
  let lead: String
  if tablesSummary(of: query) == nil {
    lead = tablesText("query.sentence.lead.rows")
  } else if tablesAnswersInPanel(query) {
    lead = tablesText("query.sentence.lead.count")
  } else {
    let named = tablesMeasureNames(query, fields).joined(separator: ", ")
    lead = tablesText("query.sentence.lead.measures", ["measures": named])
  }
  var sentences = [tablesWithLead(lead, query.filter, fields, kind: "sentence")]
  if let search = query.search, !search.isEmpty {
    sentences.append(tablesText("query.sentence.search", ["text": search]))
  }
  if let summary = tablesSummary(of: query), !summary.dimensions.isEmpty {
    let named = tablesNamedGroups(summary, fields).map(\.name).joined(separator: ", ")
    sentences.append(tablesText("query.sentence.groups", ["groups": named]))
  }
  if !query.order.isEmpty {
    let orders = query.order.map { order in
      tablesSortPhrase(order, name: tablesOrderName(order, query, fields), type: tablesOrderType(order, query, fields))
    }
    sentences.append(tablesText("query.sentence.sort", ["orders": orders.joined(separator: ", ")]))
  }
  return sentences
}

private func tablesMeasureNames(_ query: TableQueryDocument, _ fields: [String: TableQueryField]) -> [String] {
  tablesSummary(of: query)?.metrics.map { tablesMetricName($0, fields) } ?? []
}

/// The column a sort names: a group's, a measure's, or a column of the rows.
private func tablesSortedField(_ order: TableOrder, _ query: TableQueryDocument) -> String? {
  guard let summary = tablesSummary(of: query) else { return order.field }
  for dimension in summary.dimensions where dimension.id == order.field {
    switch dimension {
    case .field(let key), .timeBucket(let key, _, _): return key
    }
  }
  let metric = summary.metrics.first { $0.id == order.field }
  return metric?.field
}

private func tablesOrderName(
  _ order: TableOrder, _ query: TableQueryDocument, _ fields: [String: TableQueryField]
) -> String {
  if let summary = tablesSummary(of: query), let group = tablesNamedGroups(summary, fields).first(where: {
    $0.group.id == order.field
  }) {
    return group.name
  }
  if let summary = tablesSummary(of: query), let metric = summary.metrics.first(where: { $0.id == order.field }) {
    return tablesMetricName(metric, fields)
  }
  return tableFieldName(order.field, fields)
}

private func tablesOrderType(
  _ order: TableOrder, _ query: TableQueryDocument, _ fields: [String: TableQueryField]
) -> TableColumnType? {
  if let metric = tablesSummary(of: query)?.metrics.first(where: { $0.id == order.field }) {
    return metric.field == nil ? .integer : fields[metric.field ?? ""]?.type
  }
  return fields[tablesSortedField(order, query) ?? ""]?.type
}

/// A sentence with a lead, before Run ("This will show the rows where …") or after it ("434 rows where …").
private func tablesWithLead(
  _ lead: String, _ filter: TablePredicate?, _ fields: [String: TableQueryField], kind: String
) -> String {
  guard let filter else { return tablesWord("query." + kind + ".", "all", ["lead": lead]) }
  let conditions = tablesFilterPhrases(filter, fields).joined(separator: ", ")
  return tablesWord("query." + kind + ".", "where", ["lead": lead, "conditions": conditions])
}

/// The answer a count or a total leaves in the panel: "434 rows where …" (`answerLine`).
func tablesAnswerLines(
  _ query: TableQueryDocument, group: [String: TableCellValue], _ fields: [String: TableQueryField]
) -> [String] {
  guard let summary = tablesSummary(of: query) else { return [] }
  var answers: [String] = []
  for metric in summary.metrics {
    let value = group[metric.id] ?? .null
    let column = tableFieldName(metric.field ?? "", fields)
    if metric.operation != "count" {
      answers.append(tablesText("query.answer.sum", ["value": tableCellText(value), "column": column]))
    } else {
      let count = Int(value.figure ?? 0)
      let values = ["formatted": tableCount(count), "column": column]
      if case .field(let leaf) = metric.filter, leaf.comparison == .isNotNull {
        answers.append(tablesCount("query.answer.filled", count, values))
      } else {
        answers.append(tablesCount("query.answer.count", count, values))
      }
    }
  }
  var lines = [tablesWithLead(answers.joined(separator: ", "), query.filter, fields, kind: "answer")]
  if let search = query.search, !search.isEmpty {
    lines.append(tablesText("query.sentence.search", ["text": search]))
  }
  return lines
}
