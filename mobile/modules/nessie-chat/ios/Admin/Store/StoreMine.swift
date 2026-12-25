import NessieUI
import SwiftUI

/// Where one of your listings stands: the open version's state when there is one, else the listing's.
private func storeMineState(_ row: ChatValue) -> String {
  let open = row["openVersion"]
  if open != .null {
    switch open["status"].text {
    case "preparing": return "preparing"
    case "failed": return "failed"
    case "in_review": return "in_review"
    case "changes_requested": return "changes_requested"
    case "draft": return open["toFix"].count + open["toDecide"].count > 0 ? "attention" : "ready"
    default: break
    }
  }
  switch row["status"].text {
  case "listed":
    if row["audience"].text == "global" { return "listed_global" }
    return row["audience"].text == "organization" ? "listed_organization" : "listed_team"
  case "withdrawn": return "withdrawn"
  case "removed": return "removed"
  default: return row["note"].text.isEmpty ? "draft" : "rejected"
  }
}

private let storeMineWords = [
  "draft": "stateDraft", "preparing": "statePreparing", "attention": "stateAttention", "ready": "stateReady",
  "failed": "stateFailed", "in_review": "stateInReview", "changes_requested": "stateChangesRequested",
  "listed_team": "stateListedTeam", "listed_organization": "stateListedOrganization",
  "listed_global": "stateListedGlobal", "rejected": "stateRejected", "withdrawn": "stateWithdrawn",
  "removed": "stateRemoved"
]

private func storeMineLabel(_ row: ChatValue, _ state: String) -> String {
  let label = adminText("agentStore.mine." + (storeMineWords[state] ?? "stateDraft"))
  guard state == "attention" else { return label }
  var counts: [String] = []
  let toFix = row["openVersion"]["toFix"].count
  let toDecide = row["openVersion"]["toDecide"].count
  if toFix > 0 { counts.append(StoreText.adminPlural("agentStore.mine.stateAttentionFix", toFix)) }
  if toDecide > 0 { counts.append(StoreText.adminPlural("agentStore.mine.stateAttentionDecide", toDecide)) }
  return label + " — " + counts.joined(separator: " · ")
}

/// Yours: every listing you have started, and where each one's next step is.
struct StoreMineList: View {
  let session: AdminSession

  var body: some View {
    StoreLoad(
      key: "mine", load: { try await session.get("/api/v1/agents/agent-store/mine") },
      failure: { _ in adminText("agentStore.mine.loadError") }
    ) { data in
      let rows = data["listings"].items
      if rows.isEmpty {
        NessieEmptyState(adminText("agentStore.mine.empty")) {}
      } else {
        NessieSection {
          ForEach(rows, id: \.self) { row in entry(row) }
        }
      }
    }
  }

  private func entry(_ row: ChatValue) -> some View {
    let state = storeMineState(row)
    let continues = ["draft", "attention", "ready", "changes_requested"].contains(state)
      && !row["agentId"].text.isEmpty && row["openVersion"] != .null
    let version = row["openVersion"]["number"] != .null ? row["openVersion"]["number"].count : row["version"].count
    let detail = StoreText.joined([
      storeMineLabel(row, state),
      version > 0 ? adminText("agentStore.mine.version", ["number": String(version)]) : "",
      adminText("agentStore.mine.updated", ["when": StoreText.relative(row["updatedAt"].text)]),
      row["note"].text
    ])
    let target = continues
      ? "/admin/agents/" + adminSegment(row["agentId"].text) + "/publish"
      : "/admin/agent-store/" + adminSegment(row["slug"].text)
    return StorePortraitRow(
      api: session.api, name: row["name"].text, picture: row["avatarUrl"].text, subtitle: detail,
      meta: continues
        ? adminText("agentStore.mine.continue")
        : adminText("agentStore.mine.open"), accessory: .chevron,
      action: { session.open(target) })
  }
}

/// Choose which of your agents to publish. The list is narrowed on the device as you type.
struct StorePublishPicker: View {
  let session: AdminSession
  let close: () -> Void
  @State private var search = ""

  var body: some View {
    StoreLoad(
      key: "publishable",
      load: { try await session.get("/api/v1/agents/agent-store/publishable-agents") },
      failure: { _ in adminText("agentStore.picker.loadError") }
    ) { data in
      let own = data["agents"].items.filter { $0["notPublishableReason"].text != "built_in" }
      let needle = StoreText.trimmed(search).lowercased()
      let shown = own.filter { agent in
        needle.isEmpty || (agent["name"].text + " " + agent["role"].text).lowercased().contains(needle)
      }
      if !own.isEmpty {
        StoreBlock {
          NessieSearchField(text: $search, placeholder: adminText("agentStore.picker.search"))
        }
      }
      if shown.isEmpty && !needle.isEmpty {
        NessieEmptyState(adminText("agentStore.picker.noMatch", ["query": StoreText.trimmed(search)])) {}
      } else if shown.isEmpty {
        NessieEmptyState(
          adminText("agentStore.picker.emptyTitle"), message: adminText("agentStore.picker.empty")
        ) {
          NessieButton(adminText("agents.list.newAgent")) { go("/admin/agents/new") }
        }
      } else {
        NessieSection {
          ForEach(shown, id: \.self) { agent in choice(agent) }
        }
      }
    }
  }

  private func choice(_ agent: ChatValue) -> some View {
    let publishable = agent["publishable"].yes
    return NessieListRow(
      agent["name"].text, subtitle: line(agent),
      leading: .avatar(NessieAvatar(name: agent["name"].text, shape: .tile)),
      accessory: publishable ? .chevron : .none,
      action: publishable ? { go("/admin/agents/" + adminSegment(agent["agentId"].text) + "/publish") } : nil)
  }

  private func line(_ agent: ChatValue) -> String {
    switch agent["notPublishableReason"].text {
    case "external_product": return adminText("agentStore.doorway.notPublishableExternal")
    case "helper": return adminText("agentStore.doorway.notPublishableHelper")
    case "local_model": return adminText("agentStore.doorway.notPublishableLocal")
    case "not_yours_to_edit": return adminText("agentStore.doorway.notPublishableNotYours")
    case "built_in": return adminText("agentStore.doorway.notPublishableBuiltIn")
    default: break
    }
    let open = agent["openVersionStatus"].text
    if !open.isEmpty {
      return open == "in_review"
        ? adminText("agentStore.mine.stateInReview")
        : adminText("agentStore.mine.stateDraft")
    }
    if agent["listingStatus"].text == "listed" {
      switch agent["listingAudience"].text {
      case "global": return adminText("agentStore.mine.stateListedGlobal")
      case "organization": return adminText("agentStore.mine.stateListedOrganization")
      default: return adminText("agentStore.mine.stateListedTeam")
      }
    }
    return agent["role"].text
  }

  private func go(_ address: String) {
    close()
    session.open(address)
  }
}
