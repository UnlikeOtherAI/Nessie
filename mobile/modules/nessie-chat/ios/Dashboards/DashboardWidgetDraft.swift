import Foundation

/// A widget being added or changed: the kind, its source and the columns that fill its slots.
@MainActor final class DashboardWidgetDraft: ObservableObject {
  struct Source: Identifiable {
    let id: String
    let name: String
    let columns: [DashboardColumn]
  }

  static let tones = ["neutral", "accent", "info", "success", "warning", "danger"]
  static let icons = [
    "chart", "users", "revenue", "cart", "clock", "server", "database", "bolt", "check", "warning"
  ]

  /// Nil for a new widget.
  private(set) var widget: DashboardWidget?

  @Published var kind: DashboardKind?
  @Published var sourceID: String? {
    didSet {
      guard oldValue != sourceID else { return }
      primary = nil
      secondary = nil
    }
  }
  @Published var title = ""
  @Published var tone = "neutral"
  @Published var icon = ""
  @Published var primary: String?
  @Published var secondary: String?
  @Published private(set) var sources: [Source]?
  @Published private(set) var sourcesFailed = false
  @Published var busy = false

  private var initialSource: String?
  private var initialSlots: [String?] = []

  /// Starts the form again: empty for a new widget, else filled from the widget.
  func start(_ widget: DashboardWidget?) {
    self.widget = widget
    kind = nil
    sourceID = nil
    title = ""
    tone = "neutral"
    icon = ""
    primary = nil
    secondary = nil
    busy = false
    initialSource = nil
    initialSlots = []
    guard let widget else { return }
    let spec = widget.spec
    kind = DashboardKind(rawValue: widget.kind)
    sourceID = widget.sourceID
    title = spec["presentation"]["title"].text
    tone = spec["presentation"]["tone"].dashboardString ?? "neutral"
    icon = spec["options"]["icon"].text
    let binding = spec["binding"]
    let series = binding["series"].items.first?["key"].dashboardString
    switch kind {
    case .stat: primary = binding["value"].dashboardString
    case .timeseries: (primary, secondary) = (series, binding["x"].dashboardString)
    case .bar: (primary, secondary) = (series, binding["category"].dashboardString)
    case .donut: (primary, secondary) = (binding["value"].dashboardString, binding["category"].dashboardString)
    case .gauge: (primary, secondary) = (binding["value"].dashboardString, binding["target"].dashboardString)
    case .scatter: (primary, secondary) = (binding["y"].dashboardString, binding["x"].dashboardString)
    case .status: primary = binding["state"].dashboardString
    case .table, nil: break
    }
    initialSource = widget.sourceID
    initialSlots = [primary, secondary]
  }

  func readSources(_ api: ChatAPI) async {
    do {
      let value = try await api.get("/api/v1/integrations/dashboard-sources")
      sources = value.items.compactMap { source in
        guard let id = source["id"].dashboardString else { return nil }
        return Source(
          id: id, name: source["name"].text,
          columns: source["outputColumns"].items.compactMap(DashboardColumn.init))
      }
      sourcesFailed = false
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The sources were not read: %@", error.localizedDescription)
      sourcesFailed = true
    }
  }

  var columns: [DashboardColumn] { sources?.first { $0.id == sourceID }?.columns ?? [] }

  /// The words over each slot, and the column types it takes. Nil for a kind without the slot.
  var primarySlot: (label: String, types: Set<String>)? {
    switch kind {
    case .stat, .timeseries, .bar, .donut: return (dashboardsText("field_value"), ["number"])
    case .gauge: return (dashboardsText("currentValue"), ["number"])
    case .scatter: return (dashboardsText("yValue"), ["number"])
    case .status: return (dashboardsText("stateColumn"), ["string", "boolean", "number"])
    case .table, nil: return nil
    }
  }

  var secondarySlot: (label: String, types: Set<String>)? {
    switch kind {
    case .timeseries: return (dashboardsText("timeAxis"), ["datetime", "string", "number"])
    case .bar, .donut: return (dashboardsText("field_category"), ["string", "boolean", "number"])
    case .gauge: return (dashboardsText("targetValue"), ["number"])
    case .scatter: return (dashboardsText("xValue"), ["number"])
    case .stat, .status, .table, nil: return nil
    }
  }

  var canSave: Bool {
    guard kind != nil, sourceID != nil, !busy, !trimmedTitle.isEmpty else { return false }
    return (primarySlot == nil || primary != nil) && (secondarySlot == nil || secondary != nil)
  }

  private var trimmedTitle: String { title.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func label(_ key: String) -> String { columns.first { $0.key == key }?.label ?? key }

  private var binding: [String: Any]? {
    let first = primary ?? ""
    let second = secondary ?? ""
    switch kind {
    case .stat: return ["higherIsBetter": true, "value": first]
    case .timeseries: return ["series": [["key": first, "label": label(first)]], "x": second]
    case .bar: return ["category": second, "series": [["key": first, "label": label(first)]]]
    case .donut: return ["category": second, "value": first]
    case .gauge: return ["target": second, "value": first]
    case .scatter: return ["x": second, "y": first]
    case .table: return ["columns": columns.prefix(6).map { ["key": $0.key, "label": $0.label] }]
    case .status: return ["state": first, "stateMap": [String: String]()]
    case nil: return nil
    }
  }

  /// The whole definition to send. An edit keeps every part of the spec the form does not show,
  /// and keeps the binding as it was unless the source or a column changed.
  var definition: [String: Any]? {
    guard let kind, let sourceID, let binding else { return nil }
    var definition = widget?.spec.dashboardWire as? [String: Any] ?? ["kind": kind.rawValue, "schemaVersion": 1]
    var presentation = definition["presentation"] as? [String: Any] ?? [:]
    presentation["title"] = trimmedTitle
    presentation["tone"] = tone
    if widget == nil && (kind == .timeseries || kind == .donut) { presentation["legend"] = "bottom" }
    definition["presentation"] = presentation
    definition["sourceId"] = sourceID
    if widget == nil || initialSource != sourceID || initialSlots != [primary, secondary] {
      definition["binding"] = binding
    }
    if kind == .stat { definition["options"] = icon.isEmpty ? [String: String]() : ["icon": icon] }
    return definition
  }
}
