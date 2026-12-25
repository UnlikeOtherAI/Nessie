import NessieUI
import SwiftUI

/// The words of one recruit: a template's own store text, or the app's words for one Nessie ships.
private struct StoreRecruitCopy {
  let name: String
  let summary: String
  let unavailable: String

  init?(_ recruit: ChatValue) {
    let listing = recruit["listing"]
    if listing != .null {
      name = listing["name"].text
      summary = listing["summary"].text
      unavailable = adminText("recruits.shelf.unavailable", ["name": listing["name"].text])
      return
    }
    switch recruit["key"].text {
    case "advertising-agent":
      let title = adminText("recruits.recruit.advertising.name")
      name = title
      summary = adminText("recruits.recruit.advertising.summary")
      unavailable = adminText("recruits.shelf.unavailable", ["name": title])
    case "sales-director":
      name = adminText("recruits.recruit.salesDirector.name")
      summary = adminText("recruits.recruit.salesDirector.summary")
      unavailable = adminText("recruits.recruit.salesDirector.unavailable")
    default:
      return nil
    }
  }
}

private struct StoreRecruitRow: Identifiable {
  let recruit: ChatValue
  let copy: StoreRecruitCopy
  var id: String { recruit["key"].text }
}

/// "Comes with N sub-agents", as the recruit shelf and the template list both say it.
func storeComesWith(_ count: Int) -> String {
  count == 1
    ? adminText("recruits.shelf.comesWith_one", ["count": "1"])
    : adminText("recruits.shelf.comesWith", ["count": String(count)])
}

private let storeRecruitAccess = [
  "lists": "lists", "calendar_read": "calendarRead", "calendar_write": "calendarWrite", "browser": "browser",
  "email_read": "emailRead", "email_subscribers": "emailSubscribers"
]

/// "Provided by Nessie": agents made for a job, which a team hires as its own.
struct StoreRecruits: View {
  let session: AdminSession
  /// A store search narrows the shelf to the recruits whose words hold it.
  let query: String
  @State private var recruits: [ChatValue]?
  @State private var failed = false
  @State private var hiring = ""
  @State private var error: String?
  @State private var notice: String?

  private var rows: [StoreRecruitRow] {
    let needle = StoreText.trimmed(query).lowercased()
    return (recruits ?? []).compactMap { recruit in
      guard let copy = StoreRecruitCopy(recruit) else { return nil }
      if !needle.isEmpty && !(copy.name + " " + copy.summary).lowercased().contains(needle) { return nil }
      return StoreRecruitRow(recruit: recruit, copy: copy)
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if failed {
        NessieNotice(adminText("recruits.shelf.error"), tone: .danger).nessiePageMargin()
      } else if !rows.isEmpty {
        NessieSection(adminText("recruits.shelf.title"), footer: adminText("recruits.shelf.description")) {
          ForEach(rows) { row in entry(row.recruit, row.copy) }
        }
      }
      if let error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      if let notice {
        NessieNotice(notice, tone: .success, onDismiss: { self.notice = nil }).nessiePageMargin()
      }
      LoadStandIn()
    }
    .task { await read() }
  }

  @ViewBuilder private func entry(_ recruit: ChatValue, _ copy: StoreRecruitCopy) -> some View {
    let existing = recruit["hiredAgentId"].text
    if !existing.isEmpty {
      NessieListRow(
        copy.name, subtitle: copy.summary, meta: adminText("recruits.shelf.inTeam"),
        leading: .avatar(NessieAvatar(name: copy.name, shape: .tile)), accessory: .chevron, subtitleLines: 6,
        action: { session.open("/admin/agents/" + adminSegment(existing)) })
    } else {
      NessieListRow(
        copy.name, subtitle: detail(recruit, copy),
        leading: .avatar(NessieAvatar(name: copy.name, shape: .tile)), subtitleLines: 30)
      actions(recruit, copy)
    }
  }

  @ViewBuilder private func actions(_ recruit: ChatValue, _ copy: StoreRecruitCopy) -> some View {
    let key = recruit["key"].text
    let available = recruit["available"].yes
    if recruit["canHire"].yes && available {
      StoreBlock {
        NessieButton(
          hiring == key ? adminText("recruits.shelf.hiring") : adminText("recruits.shelf.hire"), size: .compact,
          isLoading: hiring == key
        ) {
          Task { await hire(recruit, copy) }
        }
        .disabled(!hiring.isEmpty)
      }
    }
    if recruit["hireAccessRequired"] != .flag(true) && !available && recruit["skillReview"] != .null {
      let skill = recruit["skillReview"]["skillId"].text
      StoreBlock {
        NessieLink(adminText("recruits.shelf.openSkill")) {
          session.open("/admin/advanced/skills" + (skill.isEmpty ? "" : "/" + adminSegment(skill)))
        }
      }
    }
  }

  private func detail(_ recruit: ChatValue, _ copy: StoreRecruitCopy) -> String {
    var lines = [copy.summary]
    let count = recruit["agentCount"].count
    if count > 1 { lines.append(storeComesWith(count - 1)) }
    let available = recruit["available"].yes
    let canHire = recruit["canHire"].yes
    if recruit["hireAccessRequired"].yes {
      lines.append(adminText("recruits.shelf.accessRequired"))
    } else if !available {
      lines.append(copy.unavailable)
    } else if !canHire {
      lines.append(adminText("recruits.shelf.cannotHire"))
    } else if recruit["listing"] != .null || recruit["key"].text != "sales-director" {
      lines.append(adminText("recruits.shelf.beforeHireGeneric"))
    } else {
      lines.append(adminText("recruits.shelf.beforeHire"))
    }
    let offers = recruit["access"].items
    if canHire && available && !offers.isEmpty {
      lines.append(adminText("recruits.access.heading"))
      for offer in offers {
        let word = storeRecruitAccess[offer["access"].text] ?? offer["access"].text
        var line = "• " + adminText("recruits.access." + word + ".offer")
        if !offer["canGrant"].yes { line += " " + adminText("recruits.access.adminLater") }
        lines.append(line)
      }
      if offers.contains(where: { !$0["canGrant"].yes }) {
        lines.append(adminText("recruits.access.whoCanGive"))
      }
    }
    return lines.joined(separator: "\n")
  }

  private func hiredWith(_ count: Int) -> String {
    count == 1
      ? adminText("recruits.shelf.hiredWith_one", ["count": "1"])
      : adminText("recruits.shelf.hiredWith", ["count": String(count)])
  }

  @MainActor private func read() async {
    do {
      recruits = try await session.get("/api/v1/agents/recruits")["recruits"].items
      failed = false
    } catch {
      guard !Task.isCancelled else { return }
      failed = true
    }
  }

  @MainActor private func hire(_ recruit: ChatValue, _ copy: StoreRecruitCopy) async {
    let key = recruit["key"].text
    guard hiring.isEmpty else { return }
    hiring = key
    error = nil
    defer { hiring = "" }
    let access = recruit["access"].items.filter { $0["canGrant"].yes }.map { $0["access"].text }
    do {
      let result = try await session.post(
        "/api/v1/agents/recruits/" + adminSegment(key) + "/hire", access.isEmpty ? [:] : ["access": access])
      if result["created"].yes {
        let count = result["subAgentCount"].count
        notice = count > 0 ? hiredWith(count) : adminText("recruits.shelf.hired")
      }
      let agent = result["agentId"].text
      if result["created"].yes && result["afterImport"].yes {
        await firstConversation(agent)
      } else {
        session.open("/admin/agents/" + adminSegment(agent))
      }
    } catch {
      switch (error as? ChatFailure)?.code {
      case "RECRUIT_NAME_TAKEN": self.error = adminText("recruits.shelf.nameTaken", ["name": copy.name])
      case "RECRUIT_UNAVAILABLE": self.error = copy.unavailable
      default: self.error = adminText("recruits.shelf.hireError")
      }
    }
  }

  /// An agent that came with notes goes through them with the person who added it, in their direct
  /// conversation. If that cannot be opened, the person lands on the agent.
  @MainActor private func firstConversation(_ agent: String) async {
    let agentPath = "/admin/agents/" + adminSegment(agent)
    let channel: ChatValue
    do {
      channel = try await session.post(
        "/api/v1/messaging/channels/conversations", ["agentIds": [agent], "userIds": [String]()])
    } catch {
      session.open(agentPath)
      return
    }
    do {
      let result = try await session.post(
        "/api/v1/agents/" + adminSegment(agent) + "/conversations",
        ["channelId": channel.id, "message": adminText("recruits.shelf.firstMessage")])
      let conversation = result["conversation"]
      session.open(
        "/channels/" + adminSegment(conversation["channel"].id) + "/threads/" + adminSegment(conversation.id))
    } catch {
      session.open("/channels/" + adminSegment(channel.id))
    }
  }
}

/// The agents that come with Nessie, under the store: each row opens the agent's own page.
struct StoreBuiltInAgents: View {
  let session: AdminSession
  @State private var agents: [ChatValue] = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if !agents.isEmpty {
        NessieSection(
          adminText("agentStore.store.builtInTitle"),
          footer: adminText("agentStore.store.builtInDescription")
        ) {
          ForEach(agents, id: \.id) { agent in row(agent) }
        }
      }
      LoadStandIn()
    }
    .task { await read() }
  }

  private func row(_ agent: ChatValue) -> some View {
    let owned = agent["agentKind"].text != "personal_assistant" || agent["ownerUserId"].text == session.viewer.userID
    let attachment = agent["avatarAttachmentId"].text
    let picture = !owned || attachment.isEmpty ? "" : "/api/attachments/" + adminSegment(attachment)
    return StorePortraitRow(
      api: session.api, name: name(agent), picture: picture, subtitle: role(agent), accessory: .chevron,
      action: { session.open("/admin/agents/" + adminSegment(agent.id)) })
  }

  private func blueprint(_ agent: ChatValue) -> String? {
    guard agent["systemManaged"].yes else { return nil }
    switch agent["systemSlug"].text {
    case "app-release-agent": return "appReleaseAgent"
    case "agent-designer": return "agentDesigner"
    case "dashboard-designer": return "dashboardDesigner"
    case "delivery-manager": return "deliveryManager"
    case "cfo": return "cfo"
    default: return nil
    }
  }

  private func name(_ agent: ChatValue) -> String {
    if let key = blueprint(agent) { return adminText("agents.identity.blueprints." + key) }
    if agent["agentKind"].text == "personal_assistant" { return adminText("agents.personalAssistant.title") }
    return agent["name"].text
  }

  private func role(_ agent: ChatValue) -> String {
    if let key = blueprint(agent) { return adminText("agents.identity.roles." + key) }
    if agent["agentKind"].text == "personal_assistant" { return adminText("agents.identity.roles.personalAssistant") }
    return agent["role"].text
  }

  @MainActor private func read() async {
    do {
      agents = try await session.get("/api/v1/agents?listTab=built-in&scope=all&limit=100").items
    } catch {
      // The store stands without this shelf; the person's own agents page lists them too.
      agents = []
    }
  }
}
