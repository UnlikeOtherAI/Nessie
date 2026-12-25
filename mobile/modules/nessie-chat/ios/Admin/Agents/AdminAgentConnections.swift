import NessieUI
import SwiftUI

/// What stops an agent somebody made, and what it still needs before it can do its job.
struct AdminAgentAttention: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let open: (AdminAgentSection) -> Void

  /// Most agents have nothing to say here, so each part brings its own gap.
  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s0) {
      mail
      if session.viewer.isOwnerOrAdmin { stoppedTriggers }
      failures
      AdminAgentRecruit(session: session, agentID: agent.id)
      if !agent.value["parentAgentId"].text.isEmpty { creator }
    }
  }

  private var mail: some View {
    AdminAgentLoad(session: session, path: AdminAgentPath.mailbox(agent.id), quiet: true) { answer in
      let mailbox = answer["data"]
      if mailbox["status"].text == "suspended" {
        NessieSection {
          NessieListRow(
            adminText("agentPage.about.openEmailSettings"),
            subtitle: AdminAgentWords.joined([
              adminText("agentPage.about.emailSuspended"), mailbox["statusReason"].text,
            ]),
            leading: .icon(.mail), accessory: .chevron, subtitleLines: 4
          ) { open(.access) }
        }
        .padding(.bottom, NessieSpace.s16)
      }
    }
  }

  private var failures: some View {
    AdminAgentLoad(session: session, path: AdminAgentPath.agent(agent.id, "/run-failures"), quiet: true) { answer in
      let count = answer["data"]["failures"].items.count
      if count > 0 {
        NessieSection {
          NessieListRow(
            adminText("agentPage.about.seeFailures"),
            subtitle: count == 1
              ? adminText("agentPage.about.oneRunFailed")
              : adminText("agentPage.about.runsFailed", ["count": AdminAgentWords.number(count)]),
            leading: .icon(.warning), accessory: .chevron
          ) { open(.activity) }
        }
        .padding(.bottom, NessieSpace.s16)
      }
    }
  }

  private var stoppedTriggers: some View {
    let path = "/api/v1/workflows/agents/" + AdminAgentPath.part(agent.id) + "/triggers?state=live"
    return AdminAgentLoad(session: session, path: path, quiet: true) { answer in
      let count = answer["data"].items
        .filter { ["error", "needs_reauthorization"].contains($0["status"].text) }.count
      if count > 0 {
        NessieSection {
          NessieListRow(
            adminText("agentPage.about.openSchedule"),
            subtitle: count == 1
              ? adminText("agentPage.about.oneScheduleStopped")
              : adminText("agentPage.about.schedulesStopped", ["count": AdminAgentWords.number(count)]),
            leading: .icon(.calendarClock), accessory: .chevron
          ) { open(.schedule) }
        }
        .padding(.bottom, NessieSpace.s16)
      }
    }
  }

  /// The agent that made this one, which the reader may not be able to see.
  private var creator: some View {
    let id = agent.value["parentAgentId"].text
    let purpose = adminText("agentPage.about.helperPurpose")
    let label = adminText("agentPage.about.helperOf") + " "
    return AdminAgentLoad(
      session: session, path: AdminAgentPath.agent(id), failure: label + adminText("agentPage.about.hiddenParent"),
      missing: label + adminText("agentPage.about.hiddenParent") + " " + purpose
    ) { answer in
      let parent = AdminAgentRecord(answer["data"])
      NessieSection {
        AdminAgentRow(
          session: session, name: label + parent.name, attachment: parent.picture(session.viewer), subtitle: purpose
        ) { session.open("/admin/agents/" + AdminAgentPath.part(id)) }
      }
    }
    .padding(.bottom, NessieSpace.s16)
  }
}

/// The steps left before an agent hired from Nessie can do its job.
private struct AdminAgentRecruit: View {
  let session: AdminSession
  let agentID: String
  @StateObject private var actions = AdminAgentActions()
  @AppStorage private var seen: String
  /// The first visit that finds everything done says so, and no later one.
  private static let visit = UUID().uuidString

  init(session: AdminSession, agentID: String) {
    self.session = session
    self.agentID = agentID
    _seen = AppStorage(wrappedValue: "", PersonStore.key("recruitSetupReady." + agentID, user: session.viewer.userID))
  }

  private var base: String { "/api/v1/agents/recruits/agents/" + AdminAgentPath.part(agentID) }

  var body: some View {
    AdminAgentLoad(
      session: session, path: base + "/setup", version: actions.version,
      failure: adminText("recruits.setup.error"), quiet: true
    ) { answer in
      let items = answer["data"]["items"].items
      if !answer["data"]["recruitKey"].text.isEmpty, !items.isEmpty {
        if items.allSatisfy({ $0["done"].yes }) {
          ready(items.first { $0["kind"].text == "project_channel" }?["channelId"].text ?? "")
        } else {
          steps(items)
        }
      }
    }
  }

  @ViewBuilder private func ready(_ channel: String) -> some View {
    if seen.isEmpty || seen == Self.visit {
      NessieSection {
        NessieListRow(
          adminText("recruits.setup.ready"), subtitle: adminText("recruits.setup.readyOpen"),
          leading: .icon(.checkCircle), accessory: channel.isEmpty ? .none : .chevron,
          action: channel.isEmpty ? nil : { session.open("/channels/" + AdminAgentPath.part(channel)) })
      }
      .padding(.bottom, NessieSpace.s16)
      .onAppear { seen = Self.visit }
    }
  }

  private func steps(_ items: [ChatValue]) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection(
        adminText("recruits.setup.title"), footer: adminText("recruits.setup.description")
      ) {
        ForEach(Array(items.enumerated()), id: \.offset) { _, item in
          let access = item["access"].text
          let done = item["done"].yes
          if item["kind"].text == "access", item["canAct"].yes {
            NessieSwitchRow(
              AdminAgentRecruitWords.access(access).offer, detail: AdminAgentRecruitWords.step(item),
              isOn: Binding(get: { done }, set: { change(access, $0) }), isBusy: actions.busy == access)
          } else {
            let address = AdminAgentRecruitWords.address(item, agentID: agentID)
            NessieListRow(
              AdminAgentRecruitWords.step(item), leading: .icon(done ? .checkCircle : .clock),
              accessory: address == nil ? .none : .chevron, titleLines: 4,
              action: address.map { address in { session.open(address) } })
          }
        }
      }
      if actions.problem != nil {
        AdminAgentNote(adminText("recruits.access.failed"), tone: .danger, onDismiss: { actions.clear() })
      }
    }
    .padding(.bottom, NessieSpace.s16)
  }

  private func change(_ access: String, _ enabled: Bool) {
    actions.run(access, session) {
      try await session.put(base + "/access/" + AdminAgentPath.part(access), ["enabled": enabled])
      actions.refresh()
    }
  }
}

/// The words of each step, and where it is done.
private enum AdminAgentRecruitWords {
  struct Access {
    var ask = ""
    var done = ""
    var offer = ""
    var todo = ""
  }

  static func access(_ access: String) -> Access {
    switch access {
    case "lists":
      return Access(
        ask: adminText("recruits.access.lists.ask"), done: adminText("recruits.access.lists.done"),
        offer: adminText("recruits.access.lists.offer"), todo: adminText("recruits.access.lists.todo"))
    case "calendar_read":
      return Access(
        ask: adminText("recruits.access.calendarRead.ask"), done: adminText("recruits.access.calendarRead.done"),
        offer: adminText("recruits.access.calendarRead.offer"), todo: adminText("recruits.access.calendarRead.todo"))
    case "calendar_write":
      return Access(
        ask: adminText("recruits.access.calendarWrite.ask"), done: adminText("recruits.access.calendarWrite.done"),
        offer: adminText("recruits.access.calendarWrite.offer"),
        todo: adminText("recruits.access.calendarWrite.todo"))
    case "browser":
      return Access(
        ask: adminText("recruits.access.browser.ask"), done: adminText("recruits.access.browser.done"),
        offer: adminText("recruits.access.browser.offer"), todo: adminText("recruits.access.browser.todo"))
    case "email_read":
      return Access(
        ask: adminText("recruits.access.emailRead.ask"), done: adminText("recruits.access.emailRead.done"),
        offer: adminText("recruits.access.emailRead.offer"), todo: adminText("recruits.access.emailRead.todo"))
    case "email_subscribers":
      return Access(
        ask: adminText("recruits.access.emailSubscribers.ask"),
        done: adminText("recruits.access.emailSubscribers.done"),
        offer: adminText("recruits.access.emailSubscribers.offer"),
        todo: adminText("recruits.access.emailSubscribers.todo"))
    default: return Access()
    }
  }

  static func step(_ item: ChatValue) -> String {
    let done = item["done"].yes
    let mine = item["canAct"].yes
    switch item["kind"].text {
    case "project_channel":
      if done { return adminText("recruits.setup.projectChannel.done") }
      return mine ? adminText("recruits.setup.projectChannel.todo") : adminText("recruits.setup.projectChannel.ask")
    case "clients_role":
      if done { return adminText("recruits.setup.clientsRole.done") }
      if item["needsRenewal"].yes {
        return mine ? adminText("recruits.setup.clientsRole.renew") : adminText("recruits.setup.clientsRole.askRenew")
      }
      return mine ? adminText("recruits.setup.clientsRole.todo") : adminText("recruits.setup.clientsRole.ask")
    case "research":
      if done { return adminText("recruits.setup.research.done") }
      if !mine { return adminText("recruits.setup.research.ask") }
      return item["available"].yes
        ? adminText("recruits.setup.research.todo") : adminText("recruits.setup.research.unavailable")
    case "client_records_connected":
      if done { return adminText("recruits.setup.clientRecordsConnected.done") }
      return mine
        ? adminText("recruits.setup.clientRecordsConnected.todo")
        : adminText("recruits.setup.clientRecordsConnected.ask")
    case "client_records":
      if done { return adminText("recruits.setup.clientRecords.done") }
      return mine ? adminText("recruits.setup.clientRecords.todo") : adminText("recruits.setup.clientRecords.ask")
    case "access":
      let words = access(item["access"].text)
      return done ? words.done : mine ? words.todo : words.ask
    default: return adminText("recruits.setup.skillPublished.todo")
    }
  }

  static func address(_ item: ChatValue, agentID: String) -> String? {
    let kind = item["kind"].text
    guard item["canAct"].yes || kind == "skill_published" else { return nil }
    switch kind {
    case "project_channel":
      let channel = item["channelId"].text
      return channel.isEmpty ? "/projects" : "/channels/" + AdminAgentPath.part(channel)
    case "clients_role":
      let endpoint = item["endpointId"].text
      return endpoint.isEmpty ? "/comms/accounts" : "/comms/accounts/" + AdminAgentPath.part(endpoint)
    case "research":
      return "/admin/apps/deep-water?tab=" + (item["available"].yes ? "agents" : "connect")
    case "client_records_connected": return "/comms/crm-settings"
    case "client_records": return "/admin/agents/" + AdminAgentPath.part(agentID) + "?tab=access"
    case "skill_published":
      let skill = item["skillId"].text
      return "/admin/advanced/skills" + (skill.isEmpty ? "" : "/" + AdminAgentPath.part(skill))
    default: return nil
    }
  }
}
