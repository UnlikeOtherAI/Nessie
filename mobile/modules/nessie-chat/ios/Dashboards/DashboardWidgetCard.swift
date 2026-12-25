import NessieUI
import SwiftUI

/// One widget, drawn from the server's projection: its title, its body by state, and how old it is.
struct DashboardWidgetCard<Actions: View>: View {
  /// Nil for a widget shown outside its dashboard, which has only its projection.
  let widget: DashboardWidget?
  let projection: DashboardProjection?
  let failed: Bool
  /// Nil where the dashboard is read-only.
  let onRetry: (() -> Void)?
  /// Somebody else has just changed it, and the reader follows changes.
  var lit = false
  /// Inside a message: no page margin and, as on the web, no caption.
  var embedded = false
  /// On the dashboard's grid, which keeps the page margin itself.
  var inGrid = false
  @ViewBuilder var actions: Actions

  @Environment(\.nessiePalette) private var palette

  private var presentation: DashboardPresentationText {
    projection?.definition?.presentation ?? DashboardPresentationText(widget?.spec["presentation"] ?? .null)
  }

  var body: some View {
    if embedded || inGrid { card } else { card.nessiePageMargin() }
  }

  private var card: some View {
    NessieCard {
      HStack(alignment: .top, spacing: NessieSpace.s8) {
        if let icon = projection?.definition?.icon, let name = Self.icons[icon] {
          NessieIcon(name, role: .inkMuted, label: dashboardsText("metric", ["icon": icon]))
        }
        NessieCardHeader(
          presentation.title.isEmpty ? dashboardsText("widget") : presentation.title,
          eyebrow: presentation.subtitle, status: presentation.statusLabel,
          tone: NessieTone(rawValue: presentation.statusTone ?? "") ?? .neutral)
      }
      content
      if !embedded, let caption = presentation.caption, !caption.isEmpty {
        Text(caption).nessieText(.caption, .inkMuted)
      }
      if let projection {
        Text(dashboardFreshness(projection)).nessieText(.caption, .inkMuted)
        if let authority = projection.authorityLabel { Text(authority).nessieText(.caption, .inkMuted) }
      }
      if let onRetry, projection?.state == "error" || (failed && projection == nil) {
        NessieLink(dashboardsText("retry"), icon: .refresh, action: onRetry)
      }
      actions
    }
    .overlay {
      RoundedRectangle(cornerRadius: NessieRadius.lg)
        .strokeBorder(lit ? palette.accent : .clear, lineWidth: NessieSize.borderWidth * 2)
        .allowsHitTesting(false)
    }
  }

  private static var icons: [String: NessieIconName] {
    [
      "chart": .telemetry, "users": .users, "revenue": .credits, "cart": .agentStore, "clock": .clock,
      "server": .computer, "database": .database, "bolt": .zap, "check": .checkCircle, "warning": .warning
    ]
  }

  @ViewBuilder private var content: some View {
    if let projection {
      DashboardWidgetBody(projection: projection)
    } else if failed {
      DashboardPlaceholder(title: dashboardsText("placeholder_unavailable"))
    } else {
      NessieSpinner()
    }
  }
}

/** "Live · 2 min. ago" and its siblings: a number never appears without its age. */
func dashboardFreshness(_ projection: DashboardProjection) -> String {
  let ago = ["time": dashboardAgo(projection.fetchedAt)]
  if projection.isSnapshot {
    let moment = projection.fetchedAt.map(dashboardMoment) ?? dashboardsText("freshness_pastMoment")
    return dashboardsText("freshness_snapshot", ["time": moment])
  }
  let label: String
  switch projection.state {
  case "fresh": label = dashboardsText("freshness_live", ago)
  case "stale": label = dashboardsText("freshness_stale", ago)
  case "empty": label = dashboardsText("freshness_empty", ago)
  case "loading": label = dashboardsText("freshness_firstRefresh")
  case "denied": label = dashboardsText("freshness_noAccess")
  case "unsupported": label = dashboardsText("freshness_adminUpdate")
  default:
    label = projection.fetchedAt == nil
      ? dashboardsText("freshness_unavailable") : dashboardsText("freshness_failed", ago)
  }
  guard let code = projection.errorCode, projection.state != "fresh" else { return label }
  return label + " · " + code
}

struct DashboardPlaceholder: View {
  let title: String
  var detail: String?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s4) {
      Text(title).nessieText(.labelStrong, .ink)
      if let detail { Text(detail).nessieText(.caption, .inkMuted) }
    }
  }
}

/** Every state that cannot produce trustworthy output is a placeholder, never partial output. */
struct DashboardWidgetBody: View {
  let projection: DashboardProjection

  var body: some View {
    switch projection.state {
    case "denied":
      DashboardPlaceholder(
        title: dashboardsText("placeholder_accessTitle"), detail: dashboardsText("placeholder_accessDetail"))
    case "unsupported": unsupported
    case "loading": NessieSpinner()
    case "empty":
      DashboardPlaceholder(
        title: dashboardsText("placeholder_emptyTitle"), detail: dashboardsText("placeholder_emptyDetail"))
    default: drawn
    }
  }

  private var unsupported: some View {
    DashboardPlaceholder(
      title: dashboardsText("placeholder_unsupportedTitle"),
      detail: dashboardsText("placeholder_unsupportedDetail"))
  }

  @ViewBuilder private var drawn: some View {
    if let definition = projection.definition, let dataset = projection.dataset {
      switch definition.binding {
      case .stat(let value, let compareTo, let higherIsBetter, let spark):
        DashboardStatBody(
          definition: definition, dataset: dataset,
          keys: DashboardStatKeys(value: value, compareTo: compareTo, higherIsBetter: higherIsBetter, spark: spark))
      case .status(let state, let since, let stateMap):
        DashboardStatusBody(dataset: dataset, state: state, since: since, stateMap: stateMap)
      case .table(let columns, let sortKey, let ascending, let maxRows):
        DashboardTableBody(
          rows: dashboardSorted(dataset.rows, key: sortKey, ascending: ascending), columns: columns,
          dataset: dataset, maxRows: maxRows)
      case .timeseries(let axis, let series):
        DashboardTimeseriesBody(definition: definition, dataset: dataset, axis: axis, series: series)
      case .bar(let binding, let horizontal):
        DashboardBarBody(definition: definition, dataset: dataset, binding: binding, horizontal: horizontal)
      case .donut(let binding):
        DashboardDonutBody(definition: definition, dataset: dataset, binding: binding)
      case .gauge(let value, let target):
        DashboardGaugeBody(definition: definition, dataset: dataset, value: value, target: target)
      case .scatter(let across, let upward, let label):
        DashboardScatterBody(
          definition: definition, dataset: dataset, across: across, upward: upward, label: label)
      }
    } else if projection.state == "error" {
      DashboardPlaceholder(title: dashboardsText("placeholder_unavailable"))
    } else {
      unsupported
    }
  }
}
