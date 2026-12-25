import NessieUI
import SwiftUI

/// History over a table's page, and the changes other people and agents make while it is open.
extension TablePage {
  func historySheet(_ view: some View) -> some View {
    view
      .nessieSheet(tablesText("transfer.history.title"), isPresented: $showHistory, size: .large) {
        if let detail = model.detail {
          TableHistoryList(
            model: history, client: client, detail: detail,
            openRow: { id in
              showHistory = false
              navigate(TablesAddress.row(tableID, id, projectID: projectID))
            },
            showRows: { filter, search in
              model.parts.summary = nil
              model.parts.filter = filter
              model.parts.search = search
              showHistory = false
            },
            changed: { Task { await reload() } })
        }
      }
      .modifier(TableLiveChanges(
        client: client, tableID: tableID,
        heardEntry: { live.heard($0, client: client, tableID: tableID) },
        changed: { Task { await reload() } }))
      .onChange(of: model.rows) { before, after in live.changed(from: before, to: after) }
  }
}
