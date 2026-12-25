import NessieUI
import SwiftUI

/// The way from a conversation's files to the agent's documents, drawn only for a reader who may
/// open them: a built-in agent keeps none, and a refused read draws nothing.
struct ChatAgentDocumentsLink: View {
  let api: ChatAPI
  let agent: ChatValue
  let navigate: (String) -> Void
  @State private var readable = false

  var body: some View {
    Group {
      if readable {
        NessieLink(String(format: L("files.agentDocuments"), agent["name"].text)) {
          navigate("/admin/agents/" + agent.id + "?tab=documents")
        }
      } else {
        LoadStandIn()
      }
    }
    .task(id: agent.id) {
      guard !agent.id.isEmpty, !agent["systemManaged"].yes,
        let documents = try? await api.get("/api/v1/agents/" + agent.id + "/docs")
      else { return }
      readable = documents["space"]["canRead"].yes
    }
  }
}
