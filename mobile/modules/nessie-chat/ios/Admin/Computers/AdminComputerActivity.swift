import NessieUI
import SwiftUI

/// The Activity tab: edits waiting for the reader, what ran lately and the standing access on this machine.
struct AdminComputerActivity: View {
  let session: AdminSession
  let data: AdminComputerData
  @ObservedObject var actions: AdminComputerActions
  @State private var drafts = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      AdminComputerLoad(
        id: "drafts:\(actions.revision):\(drafts)", load: {
          try await session.get("/api/v1/executors/executor-workspace-reviews/mine")
        }
      ) { reply in
        waiting(reply.items.filter { $0["executorId"].text == data.id })
      }
      history
      if data.canManage && data.privateScope {
        AdminComputerStanding(session: session, computerID: data.id)
      }
    }
    .nessieSheet(adminText("executors.drafts.title"), isPresented: $drafts, size: .large) {
      AdminComputerDrafts(session: session, computerID: data.id)
    }
  }

  private func waiting(_ rows: [ChatValue]) -> some View {
    NessieSection {
      NessieListRow(
        adminText("computerPage.drafts.title"), subtitle: adminText("computerPage.drafts.description"),
        subtitleLines: 10)
      if rows.isEmpty { NessieListRow(adminText("computerPage.drafts.none")) }
      ForEach(rows, id: \.self) { row in
        let count = row["changes"].items.count
        let ago = AdminComputerWords.ago(row["acknowledgedAt"].text)
        NessieListRow(
          adminText("computerPage.drafts.files_\(adminComputerForm(count))", ["count": "\(count)"]),
          subtitle: adminText("computerPage.drafts.edited", ["ago": ago]),
          meta: adminText("computerPage.drafts.review"), accessory: .chevron
        ) { drafts = true }
      }
    }
  }

  private var history: some View {
    let rows = data.access["sessions"].items
      .sorted { $0["updatedAt"].text > $1["updatedAt"].text }
    return NessieSection {
      NessieListRow(adminText("computerPage.history.title"))
      if rows.isEmpty { NessieListRow(adminText("computerPage.history.none")) }
      ForEach(rows, id: \.id) { row in
        let channel = row["originChannelId"].text
        NessieListRow(
          adminText(
            "computerPage.history.line", ["work": work(row["profile"].text), "state": state(row["status"].text)]),
          subtitle: AdminComputerWords.ago(row["updatedAt"].text),
          meta: channel.isEmpty ? nil : adminText("computerPage.history.conversation"),
          accessory: channel.isEmpty ? .none : .chevron, subtitleLines: 3,
          action: channel.isEmpty ? nil : { session.open("/channels/" + adminSegment(channel)) })
      }
    }
  }

  private func work(_ profile: String) -> String {
    switch profile {
    case "connected_browser": return adminText("computerPage.history.work.browser")
    case "workspace_sandbox": return adminText("computerPage.history.work.files")
    default: return adminText("computerPage.history.work.coding")
    }
  }

  private func state(_ status: String) -> String {
    switch status {
    case "active": return adminText("computerPage.history.state.running")
    case "pending": return adminText("computerPage.history.state.starting")
    case "attention", "detached", "stopped", "failed":
      return adminText("computerPage.history.state.\(status)")
    default: return status
    }
  }
}

/// Ticket triggers whose work runs on this machine as its owner, each of which the viewer may end.
private struct AdminComputerStanding: View {
  let session: AdminSession
  let computerID: String
  @StateObject private var actions = AdminComputerActions()
  @State private var ending: ChatValue?

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          adminText("executors.standing.title"), subtitle: adminText("executors.standing.description"),
          subtitleLines: 12)
      }
      if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      AdminComputerLoad(
        id: "standing:\(actions.revision)", every: .seconds(30),
        failure: adminText("executors.standing.loadError"),
        load: {
          try await session.get(
            "/api/v1/workflows/executors/" + adminSegment(computerID) + "/standing-policies")
        }
      ) { reply in
        let policies = reply["policies"].items
        if policies.isEmpty { AdminComputerNote(adminText("executors.standing.empty")) }
        ForEach(policies, id: \.id) { policy in card(policy) }
      }
    }
    .nessieConfirm(
      adminText("executors.standing.end.title", ["trigger": ending.map(triggerName) ?? ""]),
      isPresented: Binding(get: { ending != nil }, set: { if !$0 { ending = nil } }),
      message: ending.map(endBody), confirmTitle: adminText("executors.standing.end.confirm"),
      cancelTitle: adminText("common.cancel")
    ) { end() }
  }

  private func triggerName(_ policy: ChatValue) -> String {
    policy["trigger"] == .null
      ? adminText("executors.standing.trigger.deleted")
      : adminText("executors.standing.trigger.named", ["name": policy["trigger"]["name"].text])
  }

  private func endBody(_ policy: ChatValue) -> String {
    let author = policy["authorName"].text
    return policy["trigger"] == .null
      ? adminText("executors.standing.end.bodyDeleted", ["author": author])
      : adminText(
        "executors.standing.end.bodyNamed", ["author": author, "trigger": policy["trigger"]["name"].text])
  }

  private func stateLine(_ policy: ChatValue) -> String {
    let author = policy["authorName"].text
    switch policy["status"].text {
    case "preparing":
      return adminText("executors.standing.state.preparingLine", ["author": author])
    case "suspended":
      var reason = adminText("executors.standing.reason.fallback")
      switch policy["suspendedReason"].text {
      case "trigger_changed": reason = adminText("executors.standing.reason.triggerChanged")
      case "descriptor_changed": reason = adminText("executors.standing.reason.descriptorChanged")
      case "agent_changed": reason = adminText("executors.standing.reason.agentChanged")
      default: break
      }
      return adminText("executors.standing.state.suspendedLine", ["reason": reason, "author": author])
    default: return ""
    }
  }

  @ViewBuilder private func card(_ policy: ChatValue) -> some View {
    let agent = policy["agentName"].text
    let tickets = policy["activeTickets"].count
    let holder = policy["holdingTicket"]
    let form = tickets == 0 ? "zero" : adminComputerForm(tickets)
    NessieSection {
      NessieListRow(
        triggerName(policy),
        subtitle: [
          agent.isEmpty ? adminText("executors.standing.agentMissing") : agent,
          adminText("executors.standing.setUpBy", ["author": policy["authorName"].text]),
          adminText("executors.standing.tickets_\(form)", ["count": "\(tickets)"]),
          stateLine(policy)
        ].filter { !$0.isEmpty }.joined(separator: "\n"),
        accessory: .pill(
          adminText("executors.standing.status.\(policy["status"].text)"),
          tone: tone(policy["status"].text)),
        subtitleLines: 10,
        action: policy["trigger"] == .null ? nil : {
          session.open("/admin/automations/triggers/" + adminSegment(policy["trigger"]["id"].text))
        })
      if holder != .null { holding(holder) }
    }
    if policy["viewerCanEnd"].yes && policy["status"].text != "ended" {
      AdminComputerButton(
        title: adminText("executors.standing.end.action"), variant: .secondary, destructive: true,
        busy: actions.busy == policy.id
      ) { ending = policy }
    }
  }

  private func holding(_ holder: ChatValue) -> some View {
    let title = holder["title"].text
    let path = "/projects/" + adminSegment(holder["projectId"].text) + "/board?task="
      + adminQuery(holder["taskId"].text)
    let status = holder["status"].text == "paused"
      ? adminText("executors.standing.holder.paused") : adminText("executors.standing.holder.working")
    return NessieListRow(
      title.isEmpty ? adminText("executors.standing.unreadableHolder") : title, subtitle: status,
      accessory: title.isEmpty ? .none : .chevron, subtitleLines: 3,
      action: title.isEmpty ? nil : { session.open(path) })
  }

  private func tone(_ status: String) -> NessieTone {
    switch status {
    case "live": return .success
    case "suspended": return .warning
    case "preparing": return .accent
    default: return .neutral
    }
  }

  private func end() {
    guard let policy = ending else { return }
    ending = nil
    actions.run(policy.id, session, failure: adminText("executors.standing.end.failed")) {
      try await session.post("/api/v1/workflows/standing-policies/" + adminSegment(policy.id) + "/end")
    }
  }
}
