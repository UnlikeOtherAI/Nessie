import Foundation

// What `/api/v1/integrations/dashboards*` serves, typed from `packages/schemas/src/dashboards.ts`.
// A definition this build cannot read draws as "unsupported" and never as partial output.

struct DashboardFailure: Error {}

extension ChatValue {
  var dashboardNumber: Double? {
    if case .number(let number) = self { return number }
    return nil
  }
  var dashboardString: String? {
    if case .string(let string) = self { return string }
    return nil
  }
  var dashboardFlag: Bool? {
    if case .flag(let flag) = self { return flag }
    return nil
  }
  var dashboardObject: [String: ChatValue]? {
    if case .object(let object) = self { return object }
    return nil
  }
}

enum DashboardKind: String, CaseIterable {
  case stat, timeseries, bar, donut, gauge, scatter, table, status
}

struct DashboardRect: Equatable {
  let widgetID: String
  var column: Int
  var row: Int
  var width: Int
  var height: Int

  init?(_ value: ChatValue) {
    guard let widgetID = value["widgetId"].dashboardString, let column = value["x"].dashboardNumber,
      let row = value["y"].dashboardNumber, let width = value["w"].dashboardNumber,
      let height = value["h"].dashboardNumber
    else { return nil }
    self.widgetID = widgetID
    self.column = Int(column)
    self.row = Int(row)
    self.width = Int(width)
    self.height = Int(height)
  }

  init(widgetID: String, cells: DashboardCells) {
    self.widgetID = widgetID
    column = cells.column
    row = cells.row
    width = cells.width
    height = cells.height
  }

  var wire: [String: Any] { ["widgetId": widgetID, "x": column, "y": row, "w": width, "h": height] }
}

/** A widget as the dashboard holds it; `spec` is kept whole so an edit sends back all of it. */
struct DashboardWidget: Identifiable {
  let id: String
  let sourceID: String
  let kind: String
  let spec: ChatValue

  init?(_ value: ChatValue) {
    guard let id = value["id"].dashboardString, let sourceID = value["sourceId"].dashboardString,
      let kind = value["kind"].dashboardString
    else { return nil }
    self.id = id
    self.sourceID = sourceID
    self.kind = kind
    spec = value["spec"]
  }

  var title: String { spec["presentation"]["title"].text }
}

struct DashboardSummary: Identifiable {
  let id: String
  let title: String
  let updatedAt: String
  let createdByAgent: Bool

  init?(_ value: ChatValue) {
    guard let id = value["id"].dashboardString, let title = value["title"].dashboardString else { return nil }
    self.id = id
    self.title = title
    updatedAt = value["updatedAt"].text
    createdByAgent = value["createdByType"].text == "agent"
  }
}

struct DashboardInsight: Identifiable {
  let id: String
  let text: String
  let tone: String
}

struct DashboardDetail: Identifiable {
  let id: String
  let projectID: String
  let title: String
  let description: String
  let revision: Int
  let viewerCanDelete: Bool
  let viewerCanEdit: Bool
  let layout: [String: [DashboardRect]]
  let widgets: [DashboardWidget]
  let insights: [DashboardInsight]
  let filters: [String]
  let attributions: [DashboardAttribution]

  static let breakpoints = ["lg", "md", "sm"]

  init(_ value: ChatValue) throws {
    guard let id = value["id"].dashboardString, let title = value["title"].dashboardString,
      let projectID = value["projectId"].dashboardString, let revision = value["revision"].dashboardNumber
    else { throw DashboardFailure() }
    self.id = id
    self.title = title
    description = value["description"].text
    self.projectID = projectID
    self.revision = Int(revision)
    viewerCanDelete = value["viewerCanDelete"].yes
    viewerCanEdit = value["viewerCanEdit"].yes
    layout = Dictionary(uniqueKeysWithValues: Self.breakpoints.map { name in
      (name, value["layout"][name].items.compactMap(DashboardRect.init))
    })
    widgets = value["widgets"].items.compactMap(DashboardWidget.init)
    insights = value["presentation"]["insights"].items.map {
      DashboardInsight(id: $0["id"].text, text: $0["text"].text, tone: $0["tone"].text)
    }
    filters = value["presentation"]["filters"].items.map { $0["label"].text }.filter { !$0.isEmpty }
    attributions = value["presentation"]["attributions"].items.map(DashboardAttribution.init)
  }

  /** Widgets in the order a phone reads them: the narrow layout, row by row. */
  var orderedWidgets: [DashboardWidget] {
    let places = Dictionary((layout["sm"] ?? []).map { ($0.widgetID, ($0.row, $0.column)) }) { first, _ in first }
    return widgets.enumerated().sorted { left, right in
      let first = places[left.element.id] ?? (Int.max, left.offset)
      let second = places[right.element.id] ?? (Int.max, right.offset)
      return first < second
    }.map(\.element)
  }
}

struct DashboardColumn: Identifiable {
  let key: String
  let label: String
  let type: String
  var id: String { key }

  init?(_ value: ChatValue) {
    guard let key = value["key"].dashboardString else { return nil }
    self.key = key
    label = value["label"].dashboardString ?? key
    type = value["type"].text
  }
}

struct DashboardDataset {
  let columns: [DashboardColumn]
  let rows: [[String: ChatValue]]

  init?(_ value: ChatValue) {
    guard value.dashboardObject != nil else { return nil }
    columns = value["columns"].items.compactMap(DashboardColumn.init)
    rows = value["rows"].items.compactMap(\.dashboardObject)
  }

  func column(_ key: String) -> DashboardColumn? { columns.first { $0.key == key } }
}

struct DashboardProjection {
  let widgetID: String
  let state: String
  let definition: DashboardDefinition?
  let dataset: DashboardDataset?
  let errorCode: String?
  let fetchedAt: String?
  let isSnapshot: Bool
  let authorityLabel: String?

  init(_ value: ChatValue) throws {
    guard let widgetID = value["widgetId"].dashboardString, let state = value["state"].dashboardString
    else { throw DashboardFailure() }
    self.widgetID = widgetID
    self.state = state
    definition = DashboardDefinition(value["definition"])
    dataset = DashboardDataset(value["dataset"])
    errorCode = value["errorCode"].dashboardString
    fetchedAt = value["fetchedAt"].dashboardString
    isSnapshot = value["snapshotId"].dashboardString != nil
    authorityLabel = value["authorityLabel"].dashboardString
  }
}
