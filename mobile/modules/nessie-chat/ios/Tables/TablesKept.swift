import Foundation

/// Whether a read failed because the person may no longer see this, or it is gone. What is on screen
/// is then cleared; any other failure keeps it.
func readAccessLost(_ error: Error) -> Bool {
  [403, 404, 410].contains((error as? ChatFailure)?.status ?? 0)
}

/// What the device kept of earlier reads, so a screen opened before shows at once while it is read
/// again. A kept answer that no longer decodes is skipped: the live read replaces it.
extension TablesClient {
  private static let kept = "/api/v1/tables"

  private func keptValue<T: Decodable>(_ type: T.Type, _ value: ChatValue?) -> T? {
    guard let value else { return nil }
    do {
      return try tablesDecode(type, from: value)
    } catch {
      NSLog("[NessieTables] A kept answer was not read: %@", error.localizedDescription)
      return nil
    }
  }

  func keptList(projectID: String?) -> TableListResponse? {
    var query: [String: String?] = [:]
    if let projectID { query["projectId"] = projectID }
    return keptValue(TableListResponse.self, api.cachedGet(ClientsLink.api(Self.kept, query)))
  }

  func keptBin() -> TableBin? {
    keptValue(TableBin.self, api.cachedGet(Self.kept + "/bin"))
  }

  func keptDetail(_ tableID: String) -> TableDetail? {
    keptValue(TableDetail.self, api.cachedGet(Self.kept + "/" + ClientsLink.segment(tableID)))
  }

  func keptQuery(_ tableID: String, _ document: TableQueryDocument) -> TableQueryResult? {
    let path = Self.kept + "/" + ClientsLink.segment(tableID) + "/query"
    let page = api.cachedPage(path, method: "POST", body: document.wire)
    return keptValue(TableQueryResult.self, page?["data"])
  }
}
