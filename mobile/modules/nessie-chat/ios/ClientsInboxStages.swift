import SwiftUI

/// A shipped stage name is translated; a team's own name travels as written.
func inboxStageLabel(_ item: ChatValue) -> String {
  let defaults = ["uncontacted": "Uncontacted", "cold": "Contacted · Cold", "prospect": "Prospect",
    "client": "Client", "rejected": "Rejected", "cancelled": "Cancelled", "other": "Other"]
  let key = item["key"].text
  return defaults[key] == item["label"].text ? inboxText("outbox.sales.marks." + key) : item["label"].text
}

/// A saved queue link can outlive a stage its administrator retired: offer the one that replaced it.
struct ClientsInboxReplacementStage: View {
  let api: ChatAPI
  let stage: String
  let open: (String) -> Void
  @State private var replacement = ChatValue.null

  var body: some View {
    Group {
      if replacement != .null {
        Button(inboxStageLabel(replacement)) { open(replacement["key"].text) }
      } else { LoadStandIn() }
    }
    .task(id: stage) {
      let rules = (try? await api.get("/api/v1/comms/outbox/lifecycle")) ?? .null
      let next = rules["retired"][stage].text
      replacement = rules["stages"].items.first { $0["key"].text == next && !next.isEmpty } ?? .null
    }
  }
}
