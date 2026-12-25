import NessieUI
import SwiftUI

private func storeDecisionLabel(_ decision: String) -> String {
  switch decision {
  case "approve": return adminText("agentStore.review.decisionApprove")
  case "reject": return adminText("agentStore.review.decisionReject")
  default: return adminText("agentStore.review.decisionChanges")
  }
}

/// `/admin/advanced/agent-store-review`: what is waiting for a reviewer and what has been decided.
struct StoreReviewScreen: View {
  let session: AdminSession
  @State private var status: String
  @State private var waiting: Int?

  init(session: AdminSession) {
    self.session = session
    _status = State(initialValue: session.query["status"] == "decided" ? "decided" : "waiting")
  }

  var body: some View {
    AdminScreen(title: adminText("agentStore.review.title"), path: session.route.path) {
      NessieTabStrip(
        selection: $status,
        tabs: [
          NessieTab("waiting", adminText("agentStore.review.waiting"), count: waiting),
          NessieTab("decided", adminText("agentStore.review.decided"))
        ])
      queue.id(status)
    }
  }

  private var queue: some View {
    StoreLoad(
      key: status,
      load: {
        let data = try await session.get("/api/v1/agents/agent-store/review?status=" + status)
        await MainActor.run { waiting = data["waiting"].count }
        return data
      },
      failure: { error in StoreText.refusal(error, adminText("agentStore.review.loadError")) }
    ) { data in
      let rows = data["submissions"].items
      if rows.isEmpty {
        NessieEmptyState(
          status == "waiting" ? adminText("agentStore.review.empty") : adminText("agentStore.review.emptyDecided")
        ) {}
      } else {
        NessieSection {
          ForEach(rows, id: \.self) { row in entry(row) }
        }
        if data["total"].count > rows.count {
          StoreNote(adminText("agentStore.store.truncated", ["shown": String(rows.count)]))
        }
      }
    }
  }

  private func entry(_ row: ChatValue) -> some View {
    let who = StoreText.joined(
      [row["role"].text, row["organizationName"].text, row["publisherName"].text])
    var last: String
    if status == "waiting" {
      let kept = row["keptFindings"].count
      last = adminText("agentStore.review.columnKept") + " " + (kept > 0 ? String(kept) : "—")
    } else {
      last = storeDecisionLabel(row["decision"].text)
    }
    let facts = StoreText.joined([
      StoreText.relative(row["submittedAt"].text),
      adminText("agentStore.review.columnVersion") + " " + String(row["number"].count), last
    ])
    return StorePortraitRow(
      api: session.api, name: row["name"].text, picture: row["avatarUrl"].text,
      subtitle: StoreText.joined([who, facts], "\n"), accessory: .chevron,
      action: {
        session.open("/admin/advanced/agent-store-review/" + adminSegment(row["versionId"].text))
      })
  }
}
