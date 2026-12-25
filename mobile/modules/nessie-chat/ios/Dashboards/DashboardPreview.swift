import NessieUI
import SwiftUI

// A dashboard shown small where it is talked about: its first widgets, drawn by the page's own
// card, as one doorway to the whole.

private struct DashboardPreviewKey: EnvironmentKey {
  static let defaultValue = false
}

extension EnvironmentValues {
  /// Inside a preview a list under a chart is left out and any other list is cut short.
  var dashboardPreview: Bool {
    get { self[DashboardPreviewKey.self] }
    set { self[DashboardPreviewKey.self] = newValue }
  }
}

/// Reads only while on screen: put it in a lazy stack where the page is not one already.
struct DashboardPreview: View {
  @StateObject private var model: DashboardPageModel
  /// Whether it follows changes as they happen, as the web does in a conversation.
  private let live: Bool
  private let failure: String
  private let open: () -> Void

  @Environment(\.scenePhase) private var scenePhase
  @State private var heard = 0

  init(api: ChatAPI, dashboardID: String, live: Bool, failure: String, open: @escaping () -> Void) {
    _model = StateObject(wrappedValue: DashboardPageModel(api: api, dashboardID: dashboardID, widgetLimit: 2))
    self.live = live
    self.failure = failure
    self.open = open
  }

  var body: some View {
    content
      .task(id: scenePhase) {
        guard scenePhase == .active else { return }
        await model.load()
        guard live else { return }
        let id = model.dashboardID
        await followActivity(
          api: model.api, scopes: [["kind": "dashboard", "dashboardId": id]],
          wanted: { event, data in event == "dashboard.updated" && data["dashboardId"].text == id },
          changed: { heard += 1 })
      }
      .task(id: heard) {
        guard heard > 0 else { return }
        do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
        await model.load()
      }
  }

  @ViewBuilder private var content: some View {
    if let detail = model.detail {
      let widgets = Array(detail.orderedWidgets.prefix(2))
      if !widgets.isEmpty { pictured(widgets, title: detail.title) }
    } else if model.failed {
      Text(failure).nessieText(.caption, .inkMuted).nessiePageMargin()
    } else {
      NessieSpinner(dashboardsText("loading"))
    }
  }

  private func pictured(_ widgets: [DashboardWidget], title: String) -> some View {
    VStack(spacing: NessieSpace.s8) {
      ForEach(widgets) { widget in
        DashboardWidgetCard(
          widget: widget, projection: model.projections[widget.id],
          failed: model.failedWidgets.contains(widget.id), onRetry: nil, embedded: true
        ) { EmptyView() }
      }
    }
    .environment(\.dashboardPreview, true)
    .fixedSize(horizontal: false, vertical: true)
    .frame(maxHeight: NessieSpace.s40 * 9, alignment: .top)
    .clipped()
    .allowsHitTesting(false)
    .accessibilityHidden(true)
    .overlay {
      Button(action: open) { Color.clear.contentShape(Rectangle()) }
        .buttonStyle(.plain)
        .accessibilityLabel(dashboardsText("openWorkspace", ["title": title]))
    }
    .nessiePageMargin()
  }
}
