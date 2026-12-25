import SwiftUI

/// `/knowledge-base/tables*` and `/projects/:projectId/docs/tables*`: the team's tables or one
/// project's, and one table.
struct ProjectTablesPage: View {
  let api: ChatAPI
  let projectID: String?
  let tableID: String?
  let rowID: String?
  /// The saved view the address names (`?view=`).
  var view: String?
  /// What `…/tables/import` names in its query.
  var importLink = TableImportLink(query: [:])
  var opensCreate = false
  let navigate: (String) -> Void

  var body: some View {
    if tableID == "deleted" {
      TablesBinPage(client: TablesClient(api: api))
    } else if tableID == "import" {
      TablesListPage(client: TablesClient(api: api), projectID: projectID, navigate: navigate, importLink: importLink)
    } else if let tableID, let rowID {
      TableRowPage(
        client: TablesClient(api: api), tableID: tableID, rowID: rowID, projectID: projectID, navigate: navigate)
        .id(tableID + "/" + rowID)
    } else if let tableID {
      TablePage(
        client: TablesClient(api: api), tableID: tableID, projectID: projectID, initialView: view, navigate: navigate)
    } else {
      TablesListPage(
        client: TablesClient(api: api), projectID: projectID, navigate: navigate, opensCreate: opensCreate)
    }
  }
}
