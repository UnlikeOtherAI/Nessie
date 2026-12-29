import NessieUI
import SwiftUI

/// Filter, Sort, Columns and Summarise as chips, and Save as a view while something is set
/// (`TableBar`). On a phone Columns and Summarise are chips too, each opening its own sheet.
struct TableBar: View {
  @ObservedObject var model: TablePageModel
  let open: (TableSheet) -> Void

  var body: some View {
    let conditions = model.parts.conditionCount
    NessieChipStrip {
      NessieChip(
        conditions > 0 ? tablesText("bar.filterCount", ["count": String(conditions)]) : tablesText("bar.filter"),
        icon: .filter, isSelected: conditions > 0
      ) { open(.filter) }
      NessieChip(
        tablesText("bar.sort"), icon: .arrowDownWideNarrow, isSelected: !model.parts.order.isEmpty
      ) { open(.sort) }
      NessieChip(
        tablesText("bar.columns"), icon: .columns, isSelected: !model.parts.hidden.isEmpty
      ) { open(.columns) }
      NessieChip(
        tablesText("bar.summarise"), icon: .pieChart, isSelected: model.parts.summary != nil
      ) { open(.summarise) }
      if tableOffersSaveView(model.parts, view: model.selectedView) {
        NessieChip(tablesText("bar.saveView"), icon: .bookmark, isSelected: false) { open(.saveView) }
      }
    }
  }
}

/// Views: All rows, then each saved view, as the shared tab strip. The open view's menu renames it,
/// keeps what the bar now shows in it, or deletes it (`TableViewsStrip`).
struct TableViewsStrip: View {
  @ObservedObject var model: TablePageModel
  let client: TablesClient
  let tableID: String
  let search: String
  let toast: (NessieToast) -> Void

  @State private var renaming: TableView?
  @State private var name = ""
  @State private var askingDelete = false
  @State private var deleting: TableView?
  @State private var saving = false

  private var views: [TableView] { model.detail?.orderedViews ?? [] }

  private var selection: Binding<String> {
    Binding(
      get: { model.viewID ?? "all" },
      set: { model.select(view: $0 == "all" ? nil : $0) })
  }

  /// The bar differs from the open view: Update with what is showing has something to keep.
  private var changed: Bool {
    guard let view = model.selectedView else { return false }
    var parts = model.parts
    parts.search = search
    return !tablePartsMatch(parts, tablePartsFromView(view))
  }

  private var trimmed: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    HStack(alignment: .top, spacing: NessieSpace.s8) {
      NessieTabStrip(selection: selection, tabs: [
        NessieTab("all", tablesText("views.all"))
      ] + views.map { NessieTab($0.id, $0.name) })
      if let view = model.selectedView {
        NessieMoreButton(items: [
          NessieMenuItem(tablesText("views.rename")) {
            name = view.name
            renaming = view
          },
          NessieMenuItem(tablesText("views.update"), disabled: !changed || saving) { Task { await keep(view) } },
          NessieMenuItem(tablesText("views.delete"), destructive: true) {
            deleting = view
            askingDelete = true
          }
        ])
      }
    }
    .nessieSheet(
      tablesText("views.renameTitle"),
      isPresented: Binding(get: { renaming != nil }, set: { if !$0 { renaming = nil } }),
      size: .medium,
      confirm: NessieSheetAction(
        tablesText("views.renameConfirm"), disabled: trimmed.isEmpty || saving, isLoading: saving
      ) { Task { await rename() } }
    ) {
      NessieFormField(tablesText("views.name"), isRequired: true) {
        NessieTextField(tablesText("views.name"), text: $name)
      }
      .nessiePageMargin()
    }
    .nessieConfirm(
      tablesText("views.deleteTitle", ["name": deleting?.name ?? ""]),
      isPresented: $askingDelete,
      message: tablesText("views.deleteBody"),
      confirmTitle: tablesText("views.deleteConfirm"),
      cancelTitle: tablesText("query.saveView.cancel")
    ) {
      if let deleting { Task { await delete(deleting) } }
    }
    .onChange(of: model.viewID) { _, _ in
      renaming = nil
      askingDelete = false
      deleting = nil
    }
  }

  private func rename() async {
    guard let view = renaming, view.id == model.viewID else { return }
    saving = true
    defer { saving = false }
    do {
      _ = try await client.updateView(tableID, view.id, ["name": trimmed])
      renaming = nil
      await model.load(client, tableID: tableID, view: model.viewID)
    } catch {
      toast(NessieToast(tablesRefusalMessage(tablesRefusalRead(of: error))))
    }
  }

  /// "Update with what is showing": the view's query and hidden columns, from the bar as it is now.
  private func keep(_ view: TableView) async {
    guard let detail = model.detail, view.id == model.viewID else { return }
    saving = true
    defer { saving = false }
    let query = tableViewQuery(tableKey: detail.table.key, parts: model.parts, search: search)
    let layout: [String: Any] = [
      "hiddenColumns": model.parts.hidden, "widths": view.layout.widths, "footer": view.layout.footer
    ]
    do {
      _ = try await client.updateView(tableID, view.id, ["query": query.wire, "layout": layout])
      await model.load(client, tableID: tableID, view: model.viewID)
    } catch {
      toast(NessieToast(tablesRefusalMessage(tablesRefusalRead(of: error))))
    }
  }

  /// Deleting a view keeps the rows; only this way of showing them goes. All rows shows next.
  private func delete(_ view: TableView) async {
    guard view.id == model.viewID else { return }
    do {
      try await client.deleteView(tableID, view.id)
      if view.id == model.viewID { model.select(view: nil) }
      await model.load(client, tableID: tableID, view: model.viewID)
    } catch {
      toast(NessieToast(tablesRefusalMessage(tablesRefusalRead(of: error))))
    }
  }
}
