import Foundation

/// The doorways from Documents into Tables and batch jobs: what a file may become, and where each opens.
extension DocsAPI {
  /// A CSV or Excel file the table import can read.
  static func isImportable(_ name: String) -> Bool { ["csv", "tsv", "xlsx"].contains(DocsFileNames.ending(name)) }

  /// The format a batch job reads this file as; nil for one it cannot.
  static func batchFormat(_ name: String) -> String? {
    let ending = DocsFileNames.ending(name)
    return ["csv", "tsv", "xlsx", "sqlite", "json", "jsonl"].contains(ending) ? ending : nil
  }

  static func tablesEnabled(_ api: ChatAPI) async -> Bool {
    do {
      return try await TablesClient(api: api).isEnabled()
    } catch {
      NSLog("Docs: whether Tables is on could not be read: %@", error.localizedDescription)
      return false
    }
  }

  static func tableImportAddress(_ page: DocsPage) -> String {
    TablesAddress.teamList + "/import?document=" + ClientsLink.segment(page.id)
  }

  /// The tables list with its New table sheet open; a project's starts as that project's.
  static func newTableAddress(projectID: String) -> String {
    TablesAddress.list(projectID: projectID.isEmpty ? nil : projectID) + "?create=1"
  }

  static func batchJobAddress(_ page: DocsPage, version: DocsVersion, format: String) -> String {
    "/admin/automations/batch-jobs/new?sourcePageId=" + ClientsLink.segment(page.id)
      + "&sourceVersionId=" + ClientsLink.segment(version.id) + "&format=" + format
  }
}
