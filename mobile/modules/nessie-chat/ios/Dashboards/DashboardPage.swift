import NessieUI
import SwiftUI

/// Where a designer address wants the conversation: its root, or one reply thread.
struct DashboardDesignerLink {
  var replyID: String?
}

/// One dashboard: its insights and its widgets on the web's grid, kept current, and changed in edit mode.
struct DashboardPage: View {
  @StateObject var model: DashboardPageModel
  let navigate: (String) -> Void
  private let designer: DashboardDesignerLink?
  /// Opened from a conversation, which also names where the figures come from.
  private let notes: Bool

  @Environment(\.scenePhase) private var scenePhase
  @State private var heard = 0
  @State private var openedDesigner = false
  @StateObject var arrangement = DashboardArrangement()
  @State var follow = true
  @StateObject var draft = DashboardWidgetDraft()
  @State var showForm = false
  @State var removing: DashboardWidget?
  @State var renaming = false
  @State var newTitle = ""
  @State var showVersions = false
  @State var confirmDelete = false

  init(
    api: ChatAPI, dashboardID: String, designer: DashboardDesignerLink? = nil, notes: Bool = false,
    navigate: @escaping (String) -> Void
  ) {
    _model = StateObject(wrappedValue: DashboardPageModel(api: api, dashboardID: dashboardID))
    self.designer = designer
    self.notes = notes
    self.navigate = navigate
  }

  var body: some View {
    ScrollViewReader { scroller in
      sheets(screen)
        .onChange(of: model.detail?.revision) { _, _ in
          if let detail = model.detail { arrangement.adopt(detail) }
        }
        .onDisappear { arrangement.seal(model) }
        .onChange(of: model.changed) { _, changed in
          let first = model.detail?.orderedWidgets.first { changed.contains($0.id) }?.id
          guard follow, !arrangement.editing, let first else { return }
          withAnimation { scroller.scrollTo(first, anchor: .top) }
        }
    }
    .task {
      await model.load()
      await model.readProject()
      // A designer address opens the conversation once; coming back shows the dashboard.
      if let designer, !openedDesigner, !model.archived {
        openedDesigner = true
        await openDesigner(replyID: designer.replyID)
      }
    }
    .task(id: scenePhase) {
      guard scenePhase == .active else { return }
      let id = model.dashboardID
      await followActivity(
        api: model.api, scopes: [["kind": "dashboard", "dashboardId": id]],
        wanted: { event, data in event == "dashboard.updated" && data["dashboardId"].text == id },
        changed: { heard += 1 })
    }
    .task(id: model.changed) {
      // What changed stays marked for a moment.
      guard !model.changed.isEmpty else { return }
      do { try await Task.sleep(for: .milliseconds(2_400)) } catch { return }
      model.changed = []
    }
    .task(id: heard) {
      guard heard > 0 else { return }
      do { try await Task.sleep(for: .milliseconds(500)) } catch { return }
      await model.load()
    }
  }

  private var screen: some View {
    NessieScreen(surface: .grouped, onRefresh: model.pull) {
      if let detail = model.detail {
        content(detail)
      } else if model.failed {
        NessieEmptyState(dashboardsText("projects.dashboardDetail.loadError"), icon: .dashboard) {
          NessieButton(dashboardsText("retry")) { Task { await model.load() } }
        }
      } else {
        NessieSpinner(dashboardsText("loading"))
      }
    }
    .navigationTitle(model.detail?.title ?? dashboardsText("projects.dashboardDetail.title"))
    .toolbar { toolbar }
    .nessieToast(Binding(
      get: { model.toast.map { NessieToast($0) } }, set: { if $0 == nil { model.toast = nil } }))
  }

  @ViewBuilder private func content(_ detail: DashboardDetail) -> some View {
    if !detail.description.isEmpty {
      Text(detail.description).nessieText(.label, .inkMuted).nessiePageMargin()
    }
    if !detail.filters.isEmpty {
      Text(dashboardsText("filtered", ["filters": detail.filters.joined(separator: ", ")]))
        .nessieText(.caption, .inkMuted)
        .nessiePageMargin()
    }
    if !detail.insights.isEmpty {
      NessieSection(dashboardsText("insights")) {
        ForEach(detail.insights) { insight in
          NessieListRow(
            insight.text, leading: .icon(.info, tone: NessieTone(rawValue: insight.tone) ?? .neutral),
            titleLines: 8)
        }
      }
    }
    if detail.widgets.isEmpty {
      emptyState
    } else {
      grid(detail)
    }
    if notes {
      DashboardSourceNotes(
        api: model.api, path: model.path, revision: detail.revision, attributions: detail.attributions)
    }
  }

  private var emptyState: some View {
    NessieEmptyState(
      dashboardsText("projects.dashboardDetail.noWidgets"),
      message: dashboardsText("projects.dashboardDetail.emptyBody"), icon: .dashboard
    ) {
      if !model.archived {
        NessieButton(dashboardsText("designer.title"), variant: .primary) {
          Task { await openDesigner() }
        }
        if canEdit {
          NessieButton(dashboardsText("projects.dashboardDetail.addWidgetYourself")) {
            beginEditing()
            present(nil)
          }
        }
      }
    }
  }
}
