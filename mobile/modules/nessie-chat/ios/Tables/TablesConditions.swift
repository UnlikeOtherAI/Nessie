import Foundation

// The Filter sheet's conditions and the predicate they are (`conditions.ts` on
// the web). A condition is one row a person sees: a column, an operator in
// words, a value. "between" is two predicates shown as one; a group is one
// level of "any of these" inside "all of these", or the other way round.

/// A field a query can name: a live column by key, or one of the five every row has.
struct TableQueryField: Hashable, Identifiable {
  var key: String
  /// The column's name, or the reserved field's translated name.
  var name: String
  var style: TableCellStyle
  var reserved: Bool
  var id: String { key }
  var type: TableColumnType { style.type }
}

/// The keys every row has, never usable as a column key (`TABLE_RESERVED_KEYS`).
let tableReservedKeys = ["id", "created_at", "updated_at", "created_by", "updated_by"]

/// One operator in words, as the Filter sheet lists them (`CONDITION_OPS`). The raw value is the
/// word's key under `filter.operation`.
enum TableConditionOp: String, CaseIterable, Hashable {
  case equals = "is", isNot, contains, startsWith, moreThan, atLeast, lessThan, atMost, between
  case inLast, thisWeek, thisMonth, lastMonth, isYes, isNo, isAnyOf, isBlank, isFilledIn
  case inTable, notInTable

  /// The operators that take a value typed in the column's editor.
  var takesValue: Bool {
    switch self {
    case .equals, .isNot, .contains, .startsWith, .moreThan, .atLeast, .lessThan, .atMost, .between: return true
    default: return false
    }
  }
}

/// The operators a column's type offers, in the order the sheet lists them (`opsFor`).
func tableConditionOps(for type: TableColumnType) -> [TableConditionOp] {
  let comparisons: [TableConditionOp] = [.equals, .isNot, .moreThan, .atLeast, .lessThan, .atMost, .between]
  let lookups: [TableConditionOp] = [.inTable, .notInTable]
  switch type {
  case .text, .multiline, .email, .url, .phone:
    return [.equals, .isNot, .contains, .startsWith, .isBlank, .isFilledIn] + lookups
  case .boolean:
    return [.isYes, .isNo, .isBlank] + lookups
  case .choice:
    return [.equals, .isAnyOf, .isNot, .isBlank] + lookups
  case .date, .instant:
    return comparisons + [.inLast, .thisWeek, .thisMonth, .lastMonth, .isBlank, .isFilledIn] + lookups
  default:
    return comparisons + [.isBlank, .isFilledIn] + lookups
  }
}

/// "is in another table's column": that table's key and the column of it with the field's kind.
struct TableLookup: Hashable {
  var table: String
  var column: String
}

/// One condition on one field (`Condition`).
struct TableCondition: Hashable, Identifiable {
  var id: String
  var field: String
  var operation: TableConditionOp
  /// The value as a person types it, in the column's own editor text.
  var value: String
  /// The second value of "between".
  var upper: String
  /// The choices "is any of" holds, by code.
  var values: [String]
  /// "in the last … days".
  var amount: String
  var lookup: TableLookup?
  /// Text conditions ignore capitals unless this is on.
  var matchCapitals: Bool

  /// One condition. A new one on a field starts blank; `init(field:)` gives it its type's first operator.
  init(
    id: String = UUID().uuidString, field: String, operation: TableConditionOp = .isBlank, value: String = "",
    upper: String = "", values: [String] = [], amount: String = "", lookup: TableLookup? = nil,
    matchCapitals: Bool = false
  ) {
    self.id = id
    self.field = field
    self.operation = operation
    self.value = value
    self.upper = upper
    self.values = values
    self.amount = amount
    self.lookup = lookup
    self.matchCapitals = matchCapitals
  }
}

extension TableCondition {
  /// A new condition on a field, with the first operator its type offers (`newCondition`).
  init(field: TableQueryField) {
    self.init(field: field.key)
    operation = tableConditionOps(for: field.type).first ?? .isBlank
  }

  /// Whether the condition shows anything to compare with (`hasValueEditor`).
  func hasValueEditor() -> Bool {
    operation.takesValue || operation == .inLast || operation == .inTable || operation == .notInTable
  }

  /// The operator changed; what was typed stays when it still fits.
  func changing(operation next: TableConditionOp) -> TableCondition {
    var changed = self
    changed.operation = next
    return changed
  }
}

/// Whether rows match every condition or any of them.
enum TableMatch: String, Hashable {
  case all, any

  /// The word that joins the conditions (`filter.all`, `filter.any`).
  var word: String { rawValue }
}

/// A group of conditions, one level deep.
struct TableConditionGroup: Hashable, Identifiable {
  var id = UUID().uuidString
  var match: TableMatch
  var conditions: [TableCondition]
}

enum TableFilterItem: Hashable, Identifiable {
  case condition(TableCondition)
  case group(TableConditionGroup)

  var id: String {
    switch self {
    case .condition(let condition): return condition.id
    case .group(let group): return group.id
    }
  }
}

/// What the Filter sheet holds (`FilterDraft`).
struct TableFilterDraft: Hashable {
  var match: TableMatch
  var items: [TableFilterItem]

  static let empty = TableFilterDraft(match: .all, items: [])

  /// One for each condition, however they are grouped.
  var conditionCount: Int {
    items.reduce(0) { count, item in
      switch item {
      case .condition: return count + 1
      case .group(let group): return count + group.conditions.count
      }
    }
  }
}

/// A typed value as the scalar the field compares with; nil while it is empty or does not fit.
func tableScalarOf(_ field: TableQueryField, _ text: String, locale: Locale) -> TableCellValue? {
  let trimmed = text.trimmingCharacters(in: .whitespaces)
  if field.type == .text || field.type == .multiline { return trimmed.isEmpty ? nil : .string(text) }
  guard !trimmed.isEmpty else { return nil }
  switch field.type {
  case .decimal:
    let typed = tableNormaliseFigure(tableStripUnit(trimmed, field.style.unit), locale: locale)
    guard let figure = typed else { return nil }
    return .string(figure)
  case .integer:
    let typed = tableNormaliseFigure(tableStripUnit(trimmed, field.style.unit), locale: locale)
    guard let figure = typed, !figure.contains("."), let whole = Int(figure) else { return nil }
    return .number(Double(whole))
  case .date:
    return tableCalendarDay(trimmed) == nil ? nil : .string(trimmed)
  case .instant:
    return tableInstant(trimmed) == nil ? nil : .string(trimmed)
  case .choice:
    return field.style.choices.contains { $0.code == trimmed } ? .string(trimmed) : nil
  default:
    return .string(trimmed)
  }
}

/// Whether a text comparison ignores capitals: unless the condition asks to match them.
private func tableIgnoresCapitals(_ field: TableQueryField, _ condition: TableCondition) -> Bool? {
  field.style.kind == .text && !condition.matchCapitals ? true : nil
}

/// The six comparisons with one typed value, each the operator it is.
private let tableComparisons: [TableConditionOp: TableComparison] = [
  .equals: .equals, .isNot: .isNot, .moreThan: .moreThan, .atLeast: .atLeast, .lessThan: .lessThan,
  .atMost: .atMost
]

/// The predicates that compare the field with the value typed for it.
private func tableComparePredicates(
  _ field: TableQueryField, _ condition: TableCondition, locale: Locale, capitals: Bool?
) -> [TablePredicate]? {
  guard let scalar = tableScalarOf(field, condition.value, locale: locale),
    let comparison = tableComparisons[condition.operation]
  else { return nil }
  let leaf = TableFieldPredicate(field: field.key, comparison: comparison, value: scalar, caseInsensitive: capitals)
  return [.field(leaf)]
}

/// "between" is two predicates: at least the first value, at most the second.
private func tableBetweenPredicates(
  _ field: TableQueryField, _ condition: TableCondition, locale: Locale
) -> [TablePredicate]? {
  guard let from = tableScalarOf(field, condition.value, locale: locale) else { return nil }
  guard let until = tableScalarOf(field, condition.upper, locale: locale) else { return nil }
  return [.field(TableFieldPredicate(field: field.key, comparison: .atLeast, value: from)),
    .field(TableFieldPredicate(field: field.key, comparison: .atMost, value: until))]
}

/// The predicates of an operator that compares with nothing typed: blank, yes, this week.
private func tablePlainPredicates(_ key: String, _ operation: TableConditionOp) -> [TablePredicate]? {
  let leaf: TableFieldPredicate
  switch operation {
  case .isBlank: leaf = TableFieldPredicate(field: key, comparison: .isNull)
  case .isFilledIn: leaf = TableFieldPredicate(field: key, comparison: .isNotNull)
  case .isYes: leaf = TableFieldPredicate(field: key, comparison: .equals, value: .flag(true))
  case .isNo: leaf = TableFieldPredicate(field: key, comparison: .equals, value: .flag(false))
  case .thisWeek: leaf = TableFieldPredicate(field: key, comparison: .inCurrent, unit: "week")
  case .thisMonth: leaf = TableFieldPredicate(field: key, comparison: .inCurrent, unit: "month")
  case .lastMonth: leaf = TableFieldPredicate(field: key, comparison: .inPrevious, unit: "month")
  default: return nil
  }
  return [.field(leaf)]
}

/// The predicates one condition is: one, or two for "between". Nil while it is not finished, so
/// the list shows what the finished conditions match and nothing half-made (`conditionPredicates`).
func tableConditionPredicates(
  _ condition: TableCondition, field: TableQueryField, locale: Locale
) -> [TablePredicate]? {
  let key = field.key
  let capitals = tableIgnoresCapitals(field, condition)
  switch condition.operation {
  case .equals, .isNot, .moreThan, .atLeast, .lessThan, .atMost:
    return tableComparePredicates(field, condition, locale: locale, capitals: capitals)
  case .between:
    return tableBetweenPredicates(field, condition, locale: locale)
  case .contains, .startsWith:
    guard !condition.value.trimmingCharacters(in: .whitespaces).isEmpty else { return nil }
    let comparison: TableComparison = condition.operation == .contains ? .contains : .startsWith
    return [.field(TableFieldPredicate(
      field: key, comparison: comparison, value: .string(condition.value), caseInsensitive: capitals))]
  case .isBlank, .isFilledIn, .isYes, .isNo, .thisWeek, .thisMonth, .lastMonth:
    return tablePlainPredicates(key, condition.operation)
  case .isAnyOf:
    guard !condition.values.isEmpty else { return nil }
    return [.field(TableFieldPredicate(field: key, comparison: .anyOf, values: condition.values.map { .string($0) }))]
  case .inLast:
    guard let amount = Int(condition.amount), amount > 0 else { return nil }
    return [.field(TableFieldPredicate(field: key, comparison: .inLast, amount: amount, unit: "day"))]
  case .inTable, .notInTable:
    guard let lookup = condition.lookup else { return nil }
    let comparison: TableComparison = condition.operation == .inTable ? .inTable : .notInTable
    return [.field(TableFieldPredicate(
      field: key, comparison: comparison, table: lookup.table, column: lookup.column,
      caseInsensitive: capitals))]
  }
}

/// Items joined by one word; one item is itself, none is nothing.
private func tableJoined(_ match: TableMatch, _ items: [TablePredicate]) -> TablePredicate? {
  if items.isEmpty { return nil }
  if items.count == 1, let only = items.first { return only }
  return match == .all ? .all(items) : .any(items)
}

/// "between" joins an "all" list as its two parts, an "any" list as one "and".
private func tablePlaced(_ predicates: [TablePredicate], _ container: TableMatch) -> [TablePredicate] {
  predicates.count > 1 && container == .any ? [.all(predicates)] : predicates
}

/// The filter the conditions are, or nil when none is finished (`filterPredicate`).
func tableFilterPredicate(
  _ draft: TableFilterDraft, fields: [String: TableQueryField], locale: Locale
) -> TablePredicate? {
  var items: [TablePredicate] = []
  for item in draft.items {
    switch item {
    case .condition(let condition):
      if let field = fields[condition.field],
        let predicates = tableConditionPredicates(condition, field: field, locale: locale) {
        items += tablePlaced(predicates, draft.match)
      }
    case .group(let group):
      var inner: [TablePredicate] = []
      for condition in group.conditions {
        if let field = fields[condition.field],
          let predicates = tableConditionPredicates(condition, field: field, locale: locale) {
          inner += tablePlaced(predicates, group.match)
        }
      }
      if let predicate = tableJoined(group.match, inner) { items.append(predicate) }
    }
  }
  return tableJoined(draft.match, items)
}

/// `at least` then `at most` on one number or date field: "between" (`betweenPair`).
private func tableIsBetween(
  _ first: TablePredicate, _ second: TablePredicate, _ fields: [String: TableQueryField]
) -> Bool {
  guard case .field(let from) = first, case .field(let until) = second else { return false }
  guard from.comparison == .atLeast, until.comparison == .atMost, from.field == until.field,
    let field = fields[from.field]
  else { return false }
  return field.type.isNumber || field.type.isTime
}

/// Two leaves as one "between" condition.
private func tableBetweenCondition(_ first: TablePredicate, _ second: TablePredicate) -> TableCondition? {
  guard case .field(let from) = first, case .field(let until) = second, let value = from.value,
    let end = until.value
  else { return nil }
  return TableCondition(
    id: UUID().uuidString, field: from.field, operation: .between, value: tableCellText(value),
    upper: tableCellText(end), values: [], amount: "", lookup: nil, matchCapitals: false)
}

/// The condition a comparison leaf is: one of the six comparisons, or "is yes" or "is no" on a Yes/No field.
private func tableComparisonCondition(
  _ leaf: TableFieldPredicate, _ field: TableQueryField, text: String
) -> TableCondition? {
  var condition = TableCondition(field: field)
  condition.matchCapitals = field.style.kind == .text
  if field.type == .boolean, leaf.comparison == .equals, let flag = leaf.value?.isOn {
    condition.operation = flag ? .isYes : .isNo
    return condition
  }
  let words: [TableComparison: TableConditionOp] = [
    .equals: .equals, .isNot: .isNot, .moreThan: .moreThan, .atLeast: .atLeast, .lessThan: .lessThan,
    .atMost: .atMost
  ]
  guard let word = words[leaf.comparison] else { return nil }
  condition.operation = word
  condition.value = text
  condition.matchCapitals = field.style.kind == .text && leaf.caseInsensitive != true
  return condition
}

/// The condition a time leaf is: "in the last … days", this week, this month or last month.
private func tableTimeCondition(_ leaf: TableFieldPredicate, _ condition: inout TableCondition) -> Bool {
  switch leaf.comparison {
  case .inLast:
    guard leaf.unit == "day", let amount = leaf.amount else { return false }
    condition.operation = .inLast
    condition.amount = String(amount)
  case .inCurrent:
    guard leaf.unit == "week" || leaf.unit == "month" else { return false }
    condition.operation = leaf.unit == "week" ? .thisWeek : .thisMonth
  case .inPrevious:
    guard leaf.unit == "month" else { return false }
    condition.operation = .lastMonth
  default:
    return false
  }
  return true
}

/// One leaf as a condition; nil when the sheet has no row for it (`leafCondition`).
private func tableLeafCondition(
  _ leaf: TableFieldPredicate, _ fields: [String: TableQueryField]
) -> TableCondition? {
  guard let field = fields[leaf.field] else { return nil }
  let text = leaf.value.map(tableCellText) ?? ""
  var condition: TableCondition
  switch leaf.comparison {
  case .equals, .isNot, .moreThan, .atLeast, .lessThan, .atMost:
    guard let made = tableComparisonCondition(leaf, field, text: text) else { return nil }
    condition = made
  case .contains, .startsWith:
    condition = TableCondition(field: field)
    condition.operation = leaf.comparison == .contains ? .contains : .startsWith
    condition.value = text
    condition.matchCapitals = leaf.caseInsensitive != true
  case .isNull, .isNotNull:
    condition = TableCondition(field: field)
    condition.operation = leaf.comparison == .isNull ? .isBlank : .isFilledIn
  case .anyOf:
    guard field.type == .choice else { return nil }
    condition = TableCondition(field: field)
    condition.operation = .isAnyOf
    condition.values = (leaf.values ?? []).map(tableCellText)
  case .noneOf:
    return nil
  case .inLast, .inCurrent, .inPrevious:
    condition = TableCondition(field: field)
    guard tableTimeCondition(leaf, &condition) else { return nil }
  case .inTable, .notInTable:
    guard let table = leaf.table, let column = leaf.column else { return nil }
    condition = TableCondition(field: field)
    condition.operation = leaf.comparison == .inTable ? .inTable : .notInTable
    condition.lookup = TableLookup(table: table, column: column)
    condition.matchCapitals = field.style.kind == .text && leaf.caseInsensitive != true
  }
  return tableConditionOps(for: field.type).contains(condition.operation) ? condition : nil
}

/// The conditions of one list, a group's or the root's; nil when one of them cannot be drawn.
private func tableListConditions(
  _ nodes: [TablePredicate], _ container: TableMatch, _ fields: [String: TableQueryField], groups: Bool
) -> [TableFilterItem]? {
  var out: [TableFilterItem] = []
  var index = 0
  while index < nodes.count {
    let node = nodes[index]
    let next = index + 1 < nodes.count ? nodes[index + 1] : nil
    if container == .all, let next, tableIsBetween(node, next, fields) {
      guard let condition = tableBetweenCondition(node, next) else { return nil }
      out.append(.condition(condition))
      index += 2
      continue
    }
    switch node {
    case .field(let leaf):
      guard let condition = tableLeafCondition(leaf, fields) else { return nil }
      out.append(.condition(condition))
    case .not:
      return nil
    case .any(let inner) where container == .all && inner.count == 2 && tableIsBetween(inner[0], inner[1], fields):
      guard let condition = tableBetweenCondition(inner[0], inner[1]) else { return nil }
      out.append(.condition(condition))
    case .all(let inner), .any(let inner):
      guard groups, let conditions = tableListConditions(inner, node.isAny ? .any : .all, fields, groups: false)
      else { return nil }
      out.append(.group(tableGroup(node.isAny ? .any : .all, conditions)))
    }
    index += 1
  }
  return out
}

/// A group of the conditions of one inner list.
private func tableGroup(_ match: TableMatch, _ conditions: [TableFilterItem]) -> TableConditionGroup {
  var grouped: [TableCondition] = []
  for item in conditions {
    if case .condition(let condition) = item { grouped.append(condition) }
  }
  return TableConditionGroup(id: UUID().uuidString, match: match, conditions: grouped)
}

extension TablePredicate {
  var isAny: Bool {
    if case .any = self { return true }
    return false
  }
}

/// The conditions a filter is, for the sheet; nil when that cannot draw it: a "not", a group
/// inside a group, an operator it has no words for. Such a filter stays as it is (`filterDraftOf`).
func tableFilterDraft(of predicate: TablePredicate?, _ fields: [String: TableQueryField]) -> TableFilterDraft? {
  guard let predicate else { return .empty }
  switch predicate {
  case .field(let leaf):
    guard let condition = tableLeafCondition(leaf, fields) else { return nil }
    return TableFilterDraft(match: .all, items: [.condition(condition)])
  case .not:
    return nil
  case .all(let items):
    return tableListConditions(items, .all, fields, groups: true).map { TableFilterDraft(match: .all, items: $0) }
  case .any(let items):
    return tableListConditions(items, .any, fields, groups: true).map { TableFilterDraft(match: .any, items: $0) }
  }
}

/// "Show these rows": the rows a refusal or a history entry names, the first 100 (`rowIdsPredicate`).
func tableRowIdsPredicate(_ ids: [String]) -> TablePredicate {
  .field(TableFieldPredicate(field: "id", comparison: .anyOf, values: ids.prefix(100).map { .string($0) }))
}
