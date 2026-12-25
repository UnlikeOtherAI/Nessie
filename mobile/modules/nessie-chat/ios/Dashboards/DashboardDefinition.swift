import Foundation

// A widget's definition: the discriminated union on `kind` in `WidgetDefinitionSchema`.

struct DashboardNumberFormat {
  let kind: String
  let precision: Int?
  let currency: String?
  let unit: String?

  init(kind: String, precision: Int? = nil, currency: String? = nil, unit: String? = nil) {
    self.kind = kind
    self.precision = precision
    self.currency = currency
    self.unit = unit
  }

  init?(_ value: ChatValue) {
    guard let kind = value["kind"].dashboardString else { return nil }
    self.init(
      kind: kind, precision: value["precision"].dashboardNumber.map { Int($0) },
      currency: value["currency"].dashboardString, unit: value["unit"].dashboardString)
  }
}

struct DashboardPresentationText {
  let title: String
  let subtitle: String?
  let detail: String?
  let caption: String?
  let tone: String
  let statusLabel: String?
  let statusTone: String?

  init(_ value: ChatValue) {
    title = value["title"].text
    subtitle = value["subtitle"].dashboardString
    detail = value["detail"].dashboardString
    caption = value["caption"].dashboardString
    tone = value["tone"].dashboardString ?? "neutral"
    statusLabel = value["status"]["label"].dashboardString
    statusTone = value["status"]["tone"].dashboardString
  }
}

struct DashboardSeries: Identifiable {
  let key: String
  let label: String
  var id: String { key }

  init?(_ value: ChatValue) {
    guard let key = value["key"].dashboardString else { return nil }
    self.key = key
    label = value["label"].dashboardString ?? key
  }
}

struct DashboardTableColumn: Identifiable {
  let key: String
  let label: String
  let linkTo: String?
  let format: DashboardNumberFormat?
  let display: String
  let tones: [String: String]
  var id: String { key }

  init?(_ value: ChatValue) {
    guard let key = value["key"].dashboardString else { return nil }
    self.key = key
    label = value["label"].dashboardString ?? key
    linkTo = value["linkTo"].dashboardString
    format = DashboardNumberFormat(value["format"])
    display = value["display"].dashboardString ?? "text"
    tones = (value["tones"].dashboardObject ?? [:]).compactMapValues(\.dashboardString)
  }
}

struct DashboardCategoryBinding {
  let category: String
  let series: [DashboardSeries]
  let sort: String
  let limit: Int
}

enum DashboardBinding {
  case stat(value: String, compareTo: String?, higherIsBetter: Bool, spark: String?)
  case timeseries(axis: String, series: [DashboardSeries])
  case bar(DashboardCategoryBinding, horizontal: Bool)
  case donut(DashboardCategoryBinding)
  case gauge(value: String, target: String)
  case scatter(across: String, upward: String, label: String?)
  case table(columns: [DashboardTableColumn], sortKey: String?, ascending: Bool, maxRows: Int)
  case status(state: String, since: String?, stateMap: [String: String])
}

struct DashboardDefinition {
  let kind: DashboardKind
  let presentation: DashboardPresentationText
  let format: DashboardNumberFormat?
  let binding: DashboardBinding
  /// A stat's mark, one of the schema's own words.
  let icon: String?
  /// How a time series is drawn, and whether it or a bar chart stacks, with the schema's defaults.
  let shape: String
  let curve: String
  let stacked: Bool

  init?(_ value: ChatValue) {
    guard let name = value["kind"].dashboardString, let kind = DashboardKind(rawValue: name),
      value["schemaVersion"].dashboardNumber == 1, let binding = Self.binding(kind, value)
    else { return nil }
    self.kind = kind
    self.binding = binding
    presentation = DashboardPresentationText(value["presentation"])
    format = DashboardNumberFormat(value["format"])
    icon = kind == .stat ? value["options"]["icon"].dashboardString : nil
    shape = value["options"]["shape"].dashboardString ?? "line"
    curve = value["options"]["curve"].dashboardString ?? "linear"
    stacked = value["options"]["stacked"].dashboardFlag ?? false
  }

  private static func binding(_ kind: DashboardKind, _ value: ChatValue) -> DashboardBinding? {
    let bound = value["binding"]
    let text = { (name: String) in bound[name].dashboardString }
    let series = bound["series"].items.compactMap(DashboardSeries.init)
    switch kind {
    case .stat:
      return text("value").map {
        .stat(value: $0, compareTo: text("compareTo"),
          higherIsBetter: bound["higherIsBetter"].dashboardFlag ?? true, spark: text("spark"))
      }
    case .timeseries:
      guard let axis = text("x"), !series.isEmpty else { return nil }
      return .timeseries(axis: axis, series: series)
    case .bar:
      guard let category = text("category"), !series.isEmpty else { return nil }
      return .bar(
        categories(bound, category: category, series: series),
        horizontal: value["options"]["orientation"].text == "horizontal")
    case .donut:
      guard let category = text("category"), let amount = text("value"),
        let slice = DashboardSeries(.object(["key": .string(amount)]))
      else { return nil }
      return .donut(categories(bound, category: category, series: [slice]))
    case .gauge:
      guard let amount = text("value"), let target = text("target") else { return nil }
      return .gauge(value: amount, target: target)
    case .scatter:
      guard let across = text("x"), let upward = text("y") else { return nil }
      return .scatter(across: across, upward: upward, label: text("label"))
    case .table:
      let columns = bound["columns"].items.compactMap(DashboardTableColumn.init)
      guard !columns.isEmpty else { return nil }
      return .table(
        columns: columns, sortKey: bound["sort"]["key"].dashboardString,
        ascending: bound["sort"]["direction"].text == "asc",
        maxRows: bound["maxRows"].dashboardNumber.map { Int($0) } ?? 50)
    case .status:
      guard let state = text("state") else { return nil }
      return .status(
        state: state, since: text("since"),
        stateMap: (bound["stateMap"].dashboardObject ?? [:]).compactMapValues(\.dashboardString))
    }
  }

  private static func categories(
    _ bound: ChatValue, category: String, series: [DashboardSeries]
  ) -> DashboardCategoryBinding {
    DashboardCategoryBinding(
      category: category, series: series, sort: bound["sort"].dashboardString ?? "value_desc",
      limit: bound["limit"].dashboardNumber.map { Int($0) } ?? 8)
  }
}
