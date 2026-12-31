import NessieUI
import SwiftUI

/// The way from a conversation's files to the agent's documents, drawn only for a reader who may
/// open them: a built-in agent keeps none, and a refused read draws nothing.
struct ChatAgentDocumentsLink: View {
  let api: ChatAPI
  let agent: ChatValue
  let navigate: (String) -> Void
  @State private var home: (key: [String], path: String)?
  private var key: [String] { [api.owner, api.generation, agent.id] }

  var body: some View {
    Group {
      if let home, home.key == key {
        NessieLink(String(format: L("files.agentDocuments"), agent["name"].text)) {
          navigate(home.path)
        }
      } else {
        LoadStandIn()
      }
    }
    .task(id: key) {
      home = nil
      guard !agent.id.isEmpty, !agent["systemManaged"].yes,
        let documents = try? await api.get("/api/v1/agents/" + agent.id + "/docs")
      else { return }
      let space = documents["space"]
      guard !Task.isCancelled, space["canRead"].yes, !space.id.isEmpty else { return }
      home = (key, DocsOwner.space(space.id).address(spaceID: space.id, chain: []))
    }
  }
}
