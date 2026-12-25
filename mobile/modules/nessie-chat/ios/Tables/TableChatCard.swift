import SwiftUI

/// The card an agent's work posts for a table (`metadata.tableRef`), drawn from the viewer's own
/// read of the table now (`TableCard.tsx` and `table-card.ts` on the web).
struct TableChatCard: View {
  @EnvironmentObject private var palette: ChatPalette
  let card: ChatCardContext

  private enum Form {
    case loading
    case table(TableListItem, view: TableView?)
    /// A project's table this viewer is not in: which project it is for.
    case projectOnly(String)
    case deleted
    /// Not readable, live or deleted: nothing says it was deleted.
    case cantOpen
    case failed(String)
  }

  @State private var form: Form = .loading
  @State private var attempt = 0

  private var tableID: String { card.metadata["tableRef"]["tableId"].text }

  var body: some View {
    ChatCardShell {
      switch form {
      case .loading:
        ProgressView().frame(maxWidth: .infinity).accessibilityLabel(L("Loading"))
      case .table(let table, let view):
        facts(table, view: view)
      case .projectOnly(let project):
        line(tablesText("transfer.card.projectOnly", ["project": project])
          .replacingOccurrences(of: "<strong>", with: "").replacingOccurrences(of: "</strong>", with: ""))
      case .deleted:
        line(tablesText("transfer.card.deleted"))
      case .cantOpen:
        line(tablesText("transfer.card.cantOpen"))
      case .failed(let sentence):
        line(sentence)
        ChatCardLink(title: L("Try again")) { attempt += 1 }
      }
    }
    .task(id: tableID + "#" + String(attempt)) { await load() }
  }

  @ViewBuilder private func facts(_ table: TableListItem, view: TableView?) -> some View {
    ChatCardDoorway(title: table.name, detail: tablesText("transfer.card.open"), symbol: "tablecells") {
      let path = "/knowledge-base/tables/" + tableID
      card.navigate(view.map { path + "?view=" + chatCardQuery($0.id) } ?? path)
    }
    line(tablesCount("transfer.card.facts", table.rowCount, [
      "formatted": tableCount(table.rowCount),
      "audience": table.project.map { $0.name ?? "" } ?? tablesText("transfer.card.wholeTeam")
    ]))
    if let view {
      line(tablesText("transfer.card.view", ["name": view.name]))
    }
  }

  private func line(_ text: String) -> some View {
    Text(text).font(.caption).foregroundStyle(palette.textMuted)
  }

  @MainActor private func load() async {
    do {
      let detail = try await TablesClient(api: card.api).detail(tableID)
      let viewID = card.metadata["tableRef"]["viewId"].text
      form = detail.table.deletedAt != nil
        ? .deleted : .table(detail.table, view: detail.views.first { $0.id == viewID })
    } catch {
      guard !Task.isCancelled else { return }
      let refusal = tablesRefusalRead(of: error)
      guard refusal.code?.isNotAvailable == true else {
        form = .failed(tablesRefusalMessage(refusal))
        return
      }
      form = await projectForm()
    }
  }

  /// A protected project's name is one a non-member may read; a project the list does not name says
  /// nothing about the table existing.
  private func projectForm() async -> Form {
    let projectID = card.metadata["tableRef"]["projectId"].text
    guard !projectID.isEmpty else { return .cantOpen }
    do {
      let projects = try await card.api.get("/api/v1/tasks/projects").items
      guard let project = projects.first(where: { $0.id == projectID }) else { return .cantOpen }
      return .projectOnly(project["name"].text)
    } catch {
      return .cantOpen
    }
  }
}
