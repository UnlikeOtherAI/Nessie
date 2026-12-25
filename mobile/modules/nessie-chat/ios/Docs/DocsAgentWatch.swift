import Foundation

extension DocsAPI {
  /// Whether this person may have an agent told of changes in a space: the server says who may set that up, and
  /// only a space a public project channel may watch is offered, as on the web.
  static func mayTellAgents(_ api: ChatAPI, spaceID: String) async -> Bool {
    let path = "/api/v1/knowledge/spaces/" + ClientsLink.segment(spaceID)
    do {
      guard try await api.get(path + "/document-triggers")["viewerCanCreateTriggers"].yes else { return false }
      let space = try await api.get(path)
      return space["sensitivityTier"].text != "restricted" && space["ownerAgentId"].text.isEmpty
        && space["privateToAgentId"].text.isEmpty && ["project", "organization"].contains(space["visibility"].text)
    } catch {
      // A folder shared on its own lives in a space its reader may not ask about; nothing is offered there.
      if !DocsAPI.withdrawn(error) { NSLog("Docs: agent watch: %@", error.localizedDescription) }
      return false
    }
  }

  /// Where the Triggers editor opens with this folder or page chosen.
  static func tellAgentAddress(_ page: DocsPage) -> String {
    "/admin/automations?tab=triggers&documentSpace=" + ClientsLink.segment(page.spaceID)
      + "&documentPage=" + ClientsLink.segment(page.id)
  }
}
