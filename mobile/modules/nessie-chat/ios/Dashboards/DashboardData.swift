import Foundation

// What the web's renderers work out from a dataset, done the same way here.

struct DashboardCategory: Identifiable {
  let name: String
  var values: [String: Double]
  var id: String { name }
}

/** One value per declared category, sorted and cut as the binding says. */
func dashboardCategories(_ dataset: DashboardDataset, _ binding: DashboardCategoryBinding) -> [DashboardCategory] {
  var names: [String] = []
  var grouped: [String: DashboardCategory] = [:]
  for row in dataset.rows {
    let name = row[binding.category].flatMap(dashboardPlain) ?? "—"
    if grouped[name] == nil {
      names.append(name)
      grouped[name] = DashboardCategory(name: name, values: [:])
    }
    for series in binding.series {
      guard let number = row[series.key]?.dashboardNumber else { continue }
      grouped[name]?.values[series.key, default: 0] += number
    }
  }
  let rows = names.compactMap { grouped[$0] }
  guard binding.sort != "source", let primary = binding.series.first?.key else { return rows }
  return rows.sorted { left, right in
    if binding.sort == "category" { return left.name.localizedCompare(right.name) == .orderedAscending }
    let first = left.values[primary] ?? 0
    let second = right.values[primary] ?? 0
    return binding.sort == "value_asc" ? first < second : first > second
  }
}

/** A cell as words, without any number formatting; nil for an empty cell. */
func dashboardPlain(_ value: ChatValue) -> String? {
  switch value {
  case .string(let string): return string
  case .number(let number):
    return number.rounded() == number && abs(number) < 1e15 ? String(Int(number)) : String(number)
  case .flag(let flag): return flag ? "true" : "false"
  default: return nil
  }
}

func dashboardSorted(_ rows: [[String: ChatValue]], key: String?, ascending: Bool) -> [[String: ChatValue]] {
  guard let key else { return rows }
  return rows.sorted { left, right in
    let first = left[key] ?? .null
    let second = right[key] ?? .null
    if let one = first.dashboardNumber, let two = second.dashboardNumber {
      return ascending ? one < two : one > two
    }
    let order = (dashboardPlain(first) ?? "").localizedCompare(dashboardPlain(second) ?? "")
    return order == (ascending ? .orderedAscending : .orderedDescending)
  }
}

/** Only explicitly bound, credential-free web destinations become links. */
func dashboardLink(_ value: ChatValue?) -> URL? {
  guard let string = value?.dashboardString, let parts = URLComponents(string: string),
    parts.scheme == "https" || parts.scheme == "http", parts.user == nil, parts.password == nil,
    parts.host?.isEmpty == false
  else { return nil }
  return parts.url
}
