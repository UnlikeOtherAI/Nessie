import NessieUI
import SwiftUI

// The page's menu, its edit mode and its sheets.

extension DashboardPage {
  /// A reader who may only look is offered neither Edit nor Rename.
  var canEdit: Bool { !model.archived && model.detail?.viewerCanEdit == true }

  func beginEditing() {
    guard let detail = model.detail, canEdit else { return }
    arrangement.begin(detail)
  }

  func openDesigner(replyID: String? = nil) async {
    if let path = await model.designerPath(replyID: replyID) { navigate(path) }
  }

  func present(_ widget: DashboardWidget?) {
    draft.start(widget)
    showForm = true
  }

  private var menu: [NessieMenuItem] {
    var items: [NessieMenuItem] = []
    let archived = model.archived
    if !archived {
      items.append(NessieMenuItem(dashboardsText("designer.title"), icon: .bot) {
        Task { await openDesigner() }
      })
    }
    items.append(NessieMenuItem(dashboardsText("designer.follow"), selected: follow) { follow.toggle() })
    items.append(NessieMenuItem(dashboardsText("versions"), icon: .history) { showVersions = true })
    if canEdit {
      items.append(NessieMenuItem(dashboardsText("rename.label"), icon: .pencil) {
        newTitle = model.detail?.title ?? ""
        renaming = true
      })
    }
    if arrangement.editing {
      items.append(NessieMenuItem(dashboardsText("projects.dashboardDetail.addWidget"), icon: .plus) {
        present(nil)
      })
      if model.detail?.viewerCanDelete == true {
        items.append(NessieMenuItem(dashboardsText("delete.action"), icon: .trash, destructive: true) {
          confirmDelete = true
        })
      }
      items.append(NessieMenuItem(dashboardsText("projects.dashboardDetail.done"), icon: .check) {
        arrangement.finish(model)
      })
    } else if canEdit {
      items.append(NessieMenuItem(dashboardsText("projects.dashboardDetail.edit"), icon: .pencil) {
        beginEditing()
      })
    }
    return items
  }

  @ToolbarContentBuilder var toolbar: some ToolbarContent {
    NessieBarItems {
      if model.detail != nil {
        NessieMoreButton(items: menu)
      }
    }
  }

  private var formConfirm: NessieSheetAction? {
    guard draft.kind != nil else { return nil }
    let title = draft.widget == nil ? dashboardsText("addWidget") : dashboardsText("common.save")
    return NessieSheetAction(title, disabled: !draft.canSave, isLoading: draft.busy) {
      Task { await save() }
    }
  }

  private func save() async {
    guard let definition = draft.definition else { return }
    draft.busy = true
    defer { draft.busy = false }
    let saved: Bool
    if let widget = draft.widget {
      saved = await model.updateWidget(widget.id, definition: definition)
    } else {
      saved = await model.addWidget(definition)
    }
    if saved { showForm = false }
  }

  private func delete() async {
    let projectID = model.detail?.projectID
    guard await model.delete(), let projectID else { return }
    navigate(ProjectsRoute.project(projectID, tab: "dashboards"))
  }

  func sheets<Screen: View>(_ screen: Screen) -> some View {
    screen
      .nessieSheet(
        draft.widget == nil ? dashboardsText("addWidget") : dashboardsText("projects.dashboardDetail.edit"),
        isPresented: $showForm, size: .large, confirm: formConfirm
      ) {
        DashboardWidgetForm(
          draft: draft, api: model.api,
          openDesigner: model.archived ? nil : {
            showForm = false
            Task { await openDesigner() }
          },
          openApps: {
            showForm = false
            navigate("/admin/apps")
          })
      }
      .nessieSheet(
        dashboardsText("rename.label"), isPresented: $renaming,
        confirm: NessieSheetAction(
          dashboardsText("common.save"), disabled: newTitle.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty
        ) {
          let title = String(newTitle.trimmingCharacters(in: .whitespacesAndNewlines).prefix(120))
          Task { if await model.rename(title) { renaming = false } }
        }
      ) {
        NessieTextField(dashboardsText("title"), text: $newTitle).nessiePageMargin()
      }
      .nessieSheet(dashboardsText("versions"), isPresented: $showVersions, size: .large) {
        DashboardVersionsList(api: model.api, path: model.path)
      }
      .nessieConfirm(
        dashboardsText("projects.checklist.remove"),
        isPresented: Binding(get: { removing != nil }, set: { if !$0 { removing = nil } }),
        message: removing?.title, confirmTitle: dashboardsText("projects.checklist.remove"),
        cancelTitle: dashboardsText("common.cancel")
      ) {
        guard let widget = removing else { return }
        Task { _ = await model.removeWidget(widget.id) }
      }
      .nessieConfirm(
        dashboardsText("delete.title", ["title": model.detail?.title ?? ""]), isPresented: $confirmDelete,
        message: dashboardsText("delete.body"), confirmTitle: dashboardsText("delete.action"),
        cancelTitle: dashboardsText("delete.cancel")
      ) { Task { await delete() } }
  }
}
