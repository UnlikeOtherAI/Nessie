import Foundation

// Tapping a summary's group opens its rows: one condition per grouping column, added to the filter
// (`summary-filter.ts` on the web).

/// The first day after the bucket that starts on `day` (`YYYY-MM-DD`).
private func tableNextBucketDay(_ day: String, grain: String) -> String? {
  let numbers = day.split(separator: "-").compactMap { Int($0) }
  guard numbers.count == 3, let zone = TimeZone(identifier: "UTC") else { return nil }
  var calendar = Calendar(identifier: .gregorian)
  calendar.timeZone = zone
  let steps: [String: DateComponents] = [
    "day": DateComponents(day: 1), "week": DateComponents(day: 7), "month": DateComponents(month: 1),
    "year": DateComponents(year: 1)
  ]
  guard let step = steps[grain],
    let start = calendar.date(from: DateComponents(year: numbers[0], month: numbers[1], day: numbers[2])),
    let end = calendar.date(byAdding: step, to: start)
  else { return nil }
  let parts = calendar.dateComponents([.year, .month, .day], from: end)
  guard let year = parts.year, let month = parts.month, let date = parts.day else { return nil }
  return String(format: "%04d-%02d-%02d", year, month, date)
}

/// The condition one group's value sets on its dimension; nil when the value cannot be compared.
private func tableDimensionPredicate(
  _ dimension: TableDimension, _ value: TableCellValue, instantFields: Set<String>
) -> TablePredicate? {
  switch dimension {
  case .field(let field):
    if value == .null { return .field(TableFieldPredicate(field: field, comparison: .isNull)) }
    return .field(TableFieldPredicate(field: field, comparison: .equals, value: value))
  case .timeBucket(let field, let grain, _):
    if value == .null { return .field(TableFieldPredicate(field: field, comparison: .isNull)) }
    guard case .string(let written) = value else { return nil }
    let start = String(written.prefix(10))
    guard let end = tableNextBucketDay(start, grain: grain) else { return nil }
    let midnight = instantFields.contains(field) ? "T00:00:00Z" : ""
    return .all([
      .field(TableFieldPredicate(field: field, comparison: .atLeast, value: .string(start + midnight))),
      .field(TableFieldPredicate(field: field, comparison: .lessThan, value: .string(end + midnight)))
    ])
  }
}

/// The filter that shows one group's rows; nil when a value cannot be compared and the summary stays.
func tableGroupFilter(
  _ filter: TablePredicate?, dimensions: [TableDimension], group: [String: TableCellValue], instantFields: Set<String>
) -> TablePredicate? {
  var conditions: [TablePredicate] = []
  for dimension in dimensions {
    let value = group[dimension.id] ?? .null
    guard let condition = tableDimensionPredicate(dimension, value, instantFields: instantFields) else { return nil }
    conditions.append(condition)
  }
  var items: [TablePredicate] = []
  if case .all(let held) = filter { items = held } else if let filter { items = [filter] }
  items += conditions
  if items.count == 1, let only = items.first { return only }
  return items.isEmpty ? nil : .all(items)
}
