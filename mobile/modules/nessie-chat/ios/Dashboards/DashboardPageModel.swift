import Foundation

let dashboardsRoot = "/api/v1/integrations/dashboards"
let dashboardWidgetsRoot = "/api/v1/integrations/dashboard-widgets"

/// One dashboard and each widget's own projection, read as separate requests so one refused
/// widget never blanks the rest.
@MainActor final class DashboardPageModel: ObservableObject {
  @Published private(set) var detail: DashboardDetail?
  @Published private(set) var failed = false
  @Published private(set) var projections: [String: DashboardProjection] = [:]
  @Published private(set) var failedWidgets: Set<String> = []
  /// The widgets the last read found changed by someone else, newest revision against the one before.
  @Published var changed: Set<String> = []
  @Published var toast: String?
  /// Whether the project is archived, which makes its dashboards read-only.
  @Published var archived = false

  let api: ChatAPI
  let dashboardID: String

  /// How many widgets, from the top, have their data read: a preview draws only the first.
  private let widgetLimit: Int

  init(api: ChatAPI, dashboardID: String, widgetLimit: Int = .max) {
    self.api = api
    self.dashboardID = dashboardID
    self.widgetLimit = widgetLimit
  }

  var path: String { dashboardsRoot + "/" + ClientsLink.segment(dashboardID) }

  func load() async {
    showKept()
    do {
      let next = try DashboardDetail(try await api.get(path))
      if let detail, detail.revision != next.revision { changed = Self.difference(detail, next) }
      detail = next
      failed = false
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The dashboard was not read: %@", error.localizedDescription)
      if readAccessLost(error) { withdraw() }
      failed = detail == nil
      if detail != nil { toast = dashboardsText("projects.dashboardDetail.loadError") }
      return
    }
    for widget in detail?.orderedWidgets.prefix(widgetLimit) ?? [] { await read(widget.id) }
  }

  /// The dashboard alone, without its widgets' data: a saved arrangement changes only where they sit.
  func readArranged() async {
    do {
      detail = try DashboardDetail(try await api.get(path))
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] The dashboard was not read: %@", error.localizedDescription)
      toast = dashboardsText("projects.dashboardDetail.loadError")
    }
  }

  private func dataPath(_ widgetID: String) -> String {
    dashboardWidgetsRoot + "/" + ClientsLink.segment(widgetID) + "/data"
  }

  /// What the device kept of this dashboard, shown while it is read again.
  private func showKept() {
    guard detail == nil, let value = api.cachedGet(path) else { return }
    do {
      let kept = try DashboardDetail(value)
      for widget in kept.widgets {
        guard let data = api.cachedGet(dataPath(widget.id)) else { continue }
        projections[widget.id] = try DashboardProjection(data)
      }
      detail = kept
    } catch {
      NSLog("[NessieDashboards] A kept dashboard was not read: %@", error.localizedDescription)
    }
  }

  /// The dashboard may no longer be seen: nothing of it stays on screen.
  private func withdraw() {
    detail = nil
    projections = [:]
    failedWidgets = []
    changed = []
  }

  func read(_ widgetID: String) async {
    do {
      projections[widgetID] = try DashboardProjection(try await api.get(dataPath(widgetID)))
      failedWidgets.remove(widgetID)
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] A widget was not read: %@", error.localizedDescription)
      if readAccessLost(error) { projections[widgetID] = nil }
      failedWidgets.insert(widgetID)
    }
  }

  /// Asks the source for new rows. The answer says only that it is queued; the new data arrives
  /// with `dashboard.updated`, and a read now shows the state it is in meanwhile.
  func refresh(_ widgetID: String) async {
    do {
      let path = dashboardWidgetsRoot + "/" + ClientsLink.segment(widgetID) + "/refresh"
      _ = try await api.get(path, "POST", [:])
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieDashboards] A refresh was refused: %@", error.localizedDescription)
      toast = dashboardsText("placeholder_unavailable")
    }
    await read(widgetID)
  }

  /// Pull to refresh: what is old or failed is asked for again, then everything is read.
  func pull() async {
    api.noteMutation()
    let due = projections.values.filter { $0.state == "stale" || $0.state == "error" }.map(\.widgetID)
    for widgetID in due { await refresh(widgetID) }
    await load()
  }

  private static func difference(_ before: DashboardDetail, _ after: DashboardDetail) -> Set<String> {
    func signature(_ detail: DashboardDetail, _ id: String) -> String {
      let spec = detail.widgets.first { $0.id == id }.map { String(describing: canonical($0.spec)) } ?? ""
      let places = DashboardDetail.breakpoints.map { name in
        String(describing: detail.layout[name]?.first { $0.widgetID == id })
      }
      return spec + places.joined()
    }
    return Set(after.widgets.map(\.id).filter { signature(before, $0) != signature(after, $0) })
  }

  /// A value with its object keys in order, so two reads of one spec compare equal.
  private static func canonical(_ value: ChatValue) -> [String] {
    switch value {
    case .object(let object):
      return object.keys.sorted().flatMap { [$0] + canonical(object[$0] ?? .null) }
    case .array(let items): return ["["] + items.flatMap(canonical) + ["]"]
    default: return [String(describing: value)]
    }
  }
}
