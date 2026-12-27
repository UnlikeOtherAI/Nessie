import NessieUI
import SwiftUI

/// What wakes an agent: clocks, events, webhooks and people, and the one-off runs that are over.
/// Triggers are made and changed on their own pages in Automations.
struct AdminAgentSchedule: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  @State private var managed = false
  @State private var refused = false

  private var base: String { "/api/v1/workflows/agents/" + AdminAgentPath.part(agent.id) }
  private var admin: Bool { session.viewer.isOwnerOrAdmin }

  var body: some View {
    AdminAgentLoad(session: session, path: base + "/managed-run-sources", quiet: true) { answer in
      let sources = answer["data"].items
      if !sources.isEmpty {
        NessieSection(adminText("triggers.managedSource.title")) {
          ForEach(Array(sources.enumerated()), id: \.offset) { _, source in
            NessieListRow(name(source["kind"].text), leading: .icon(.zap), accessory: .chevron) {
              session.follow(source["href"].text)
            }
          }
        }
        .onAppear { managed = true }
      }
    }
    if !agent.builtIn {
      if refused {
        AdminAgentWeeklyTasks(session: session, agent: agent, managed: managed)
      } else {
        AdminAgentTriggers(
          session: session, agent: agent, managed: managed,
          // Somebody else's agent does not say what wakes it, except for what this person owns in it.
          refused: admin || agent.isAssistant ? nil : { refused = true })
      }
    }
  }

  private func name(_ kind: String) -> String {
    switch kind {
    case "crmWatch": return adminText("commsCrm.watch.open")
    case "ownerSms": return adminText("sms.numberMyPersonal")
    case "guestBooking": return adminText("triggers.managedSource.guestBooking")
    default: return adminText("agents.email.openMailbox")
    }
  }
}

private struct AdminAgentTriggers: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let managed: Bool
  let refused: (() -> Void)?
  @StateObject private var actions = AdminAgentActions()
  @State private var triggers: [ChatValue]?
  @State private var clients: [ChatValue] = []
  @State private var activity: [ChatValue] = []
  @State private var problem: String?
  @State private var attempt = 0

  private var base: String { "/api/v1/workflows/agents/" + AdminAgentPath.part(agent.id) }
  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  /// Whether this reader may open every trigger's own page.
  private var opens: Bool { admin || !agent.isAssistant }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let triggers {
        AdminAgentLine(
          agent.isAssistant
            ? adminText("agents.triggers.personalDescription", ["name": agent.name])
            : adminText("agents.triggers.descriptionFor", ["name": agent.name]))
        doorways
        AdminAgentProblem(actions: actions)
        let linked = Set(clients.map { $0["triggerId"].text })
        let live = triggers.filter { !$0["done"].yes && !linked.contains($0.id) }
        if !clients.isEmpty {
          NessieSection { ForEach(clients, id: \.agentEndpointID) { client($0) } }
        }
        ForEach(AdminAgentTriggerGroup.allCases, id: \.self) { group in
          let rows = live.filter { group.kinds.contains($0["type"].text) }
          if !rows.isEmpty {
            NessieSection(group.title, footer: group.about) { ForEach(rows, id: \.id) { row($0, group) } }
          }
        }
        done(nothing: live.isEmpty && clients.isEmpty && !managed)
      } else if let problem {
        NessieErrorState(problem, layout: .inline) { attempt += 1 }
      } else {
        NessieSkeleton(.list, count: 4)
      }
    }
    .task(id: "\(attempt)|\(actions.version)") { await read() }
    .task(id: actions.version) { await follow() }
  }

  private func read() async {
    problem = nil
    do {
      let rows = try await session.get(base + "/triggers?state=live").items
      let sources = admin && !agent.isAssistant ? try await session.get(base + "/trigger-sources").items : []
      if Task.isCancelled { return }
      triggers = rows
      clients = sources
    } catch {
      if Task.isCancelled { return }
      if let refused, [403, 404].contains((error as? ChatFailure)?.status ?? 0) { return refused() }
      if triggers == nil {
        problem = session.errorMessage(error, fallback: adminText("triggers.emailReceived.loadError"))
      }
    }
  }

  /// Keeps up with what the triggers are doing, closely while one of them runs.
  private func follow() async {
    while !Task.isCancelled {
      if session.active, let next = try? await session.get(base + "/triggers/activity?state=live") {
        if Task.isCancelled { return }
        activity = next.items
      }
      let running = activity.contains { !$0["running"].items.isEmpty }
      try? await Task.sleep(for: .seconds(running ? 3 : 30))
    }
  }

  @ViewBuilder private var doorways: some View {
    if agent.slug.isEmpty {
      AdminAgentButton(
        adminText("agents.triggers.askAgent", ["name": agent.name]), icon: .message,
        busy: actions.busy == "ask", enabled: actions.busy == nil
      ) {
        actions.run("ask", session, fallback: adminText("agents.triggers.askFailed")) {
          try await AdminAgentDoorway.open(agent, session)
        }
      }
    }
    if admin {
      let automations = "/admin/automations?agent=" + AdminAgentPath.part(agent.id)
      NessieSection {
        if agent.slug.isEmpty {
          NessieListRow(
            adminText("agents.triggers.addByHand"), leading: .icon(.plus), accessory: .chevron
          ) { session.open(automations + "&new=1") }
        }
        NessieListRow(
          adminText("agents.triggers.seeAutomations"), leading: .icon(.automations), accessory: .chevron
        ) { session.open(automations) }
      }
    }
  }

  // MARK: - Rows

  private func client(_ source: ChatValue) -> some View {
    let receives = source["receivesInbox"].yes
    let blocked = source["status"].text == "read_only"
      ? adminText("triggers.emailReceived.readOnly") : adminText("triggers.emailReceived.sourceBlocked")
    let settings = source["settingsUrl"].text
    let trigger = source["triggerId"].text
    return HStack(spacing: NessieSpace.s0) {
      NessieListRow(
        source["label"].text,
        subtitle: AdminAgentWords.joined(
          [adminText("triggers.emailReceived.sourceDraft"), receives ? nil : blocked], "\n"),
        meta: receives
          ? adminText("triggers.emailReceived.sourceActive") : adminText("triggers.emailReceived.sourceInactive"),
        leading: .icon(.mail), accessory: .chevron, subtitleLines: 6
      ) { trigger.isEmpty ? session.follow(settings) : open(trigger) }
      NessieMoreButton(items: [
        NessieMenuItem(adminText("triggers.emailReceived.managedInClients"), icon: .settings) {
          session.follow(settings)
        }
      ])
    }
  }

  private func row(_ trigger: ChatValue, _ group: AdminAgentTriggerGroup) -> some View {
    let summary = ConversationTriggerFacts.summary(trigger, locale: chatLocale())
    let given = trigger["name"].text
    let name = ConversationTriggerFacts.managedName(trigger) ?? (given.isEmpty ? summary : given)
    let prompt = trigger["config"]["prompt"].text
    let troubled = ["error", "needs_reauthorization"].contains(trigger["status"].text)
      || !trigger["scheduledFailures"]["lastError"].text.isEmpty
    let next = AdminAgentWords.date(trigger["nextRunAt"].text)
    let last = AdminAgentWords.date(trigger["lastFiredAt"].text)
    let current = activity.first { $0["triggerId"].text == trigger.id }
    let follows = opens || ConversationTriggerFacts.isEmailReceived(trigger)
      || ConversationTriggerFacts.isWatch(trigger)
    let items = admin ? menu(trigger) : []
    return HStack(spacing: NessieSpace.s0) {
      NessieListRow(
        name,
        subtitle: AdminAgentWords.joined([
          name == summary ? nil : summary,
          admin || prompt.isEmpty ? trigger["description"].text : prompt,
          troubled ? ConversationTriggerFacts.health(trigger) : nil,
          next.isEmpty ? nil : adminText("agents.triggers.nextRun", ["time": next]),
          last.isEmpty ? nil : adminText("agents.triggers.lastRun", ["time": last]),
          ConversationTriggerFacts.failures(trigger),
        ], "\n"),
        meta: AdminAgentWords.joined([
          ConversationTriggerFacts.state(trigger).label, audience(trigger),
          current.flatMap(ConversationTriggerFacts.runState)?.label,
        ]),
        leading: .icon(group.icon), accessory: follows ? .chevron : .none, subtitleLines: 10,
        action: follows ? { open(trigger.id) } : nil)
      if !items.isEmpty { NessieMoreButton(items: items) }
    }
  }

  private func audience(_ trigger: ChatValue) -> String? {
    if agent.isAssistant || agent.isPrivate { return nil }
    return trigger["visibility"].text == "private"
      ? adminText("triggers.visibility.private") : adminText("triggers.visibility.team")
  }

  private func open(_ id: String) {
    session.open("/admin/automations/triggers/" + AdminAgentPath.part(id))
  }

  private func menu(_ trigger: ChatValue) -> [NessieMenuItem] {
    guard trigger["config"]["managedMailSource"] == .null else { return [] }
    let idle = actions.busy == nil
    var items: [NessieMenuItem] = []
    if AdminAgentTriggerRules.canRun(trigger) {
      items.append(
        NessieMenuItem(adminText("triggers.detail.runNow"), icon: .play, disabled: !idle) { fire(trigger) })
    }
    guard AdminAgentTriggerRules.canPause(trigger) else { return items }
    switch trigger["status"].text {
    case "needs_reauthorization":
      items.append(NessieMenuItem(adminText("agents.triggers.reauthorize"), icon: .key, disabled: !idle) {
        change(trigger, "reauthorize", adminText("agents.triggers.reauthorizeFailed"))
      })
    case "paused", "error":
      items.append(NessieMenuItem(adminText("agents.triggers.resume"), icon: .play, disabled: !idle) {
        change(trigger, "resume", adminText("agents.triggers.resumeFailed"))
      })
    case "active":
      items.append(NessieMenuItem(adminText("agents.triggers.pause"), icon: .pause, disabled: !idle) {
        change(trigger, "pause", adminText("agents.triggers.pauseFailed"))
      })
    default: break
    }
    return items
  }

  private func fire(_ trigger: ChatValue) {
    let payload: [String: Any] = ["agentId": agent.id, "triggerType": trigger["type"].text]
    let prompt = adminText("agents.triggers.runPrompt", ["name": agent.name])
    actions.run(trigger.id, session, fallback: adminText("agents.triggers.fireFailed")) {
      try await session.post(
        "/api/v1/workflows/triggers/" + AdminAgentPath.part(trigger.id) + "/fire",
        ["payload": payload, "prompt": prompt])
      actions.refresh()
    }
  }

  private func change(_ trigger: ChatValue, _ verb: String, _ failure: String) {
    actions.run(trigger.id, session, fallback: failure) {
      try await session.post("/api/v1/workflows/triggers/" + AdminAgentPath.part(trigger.id) + "/" + verb)
      actions.refresh()
    }
  }

  private func done(nothing: Bool) -> some View {
    AdminAgentFeed(
      session: session, path: base + "/triggers/done", version: actions.version,
      failure: adminText("agents.triggers.done.loadError")
    ) { rows in
      if !rows.isEmpty {
        NessieSection(adminText("agents.triggers.done.heading")) {
          ForEach(rows, id: \.agentTriggerID) { ran($0) }
        }
      } else if nothing {
        NessieEmptyState(adminText("agents.triggers.empty", ["name": agent.name]), icon: .calendarClock)
      }
    }
  }

  private func ran(_ row: ChatValue) -> some View {
    let trigger = row["trigger"]
    let name = trigger["name"].text
    let fired = AdminAgentWords.date(trigger["lastFiredAt"].text)
    return NessieListRow(
      name.isEmpty ? ConversationTriggerFacts.summary(trigger, locale: chatLocale()) : name,
      subtitle: fired.isEmpty ? adminText("agents.triggers.done.didNotRun") : fired,
      meta: AdminAgentWords.joined([ConversationTriggerFacts.runState(row)?.label, audience(trigger)]),
      leading: .icon(.history), accessory: opens ? .chevron : .none,
      action: opens ? { open(trigger.id) } : nil)
  }
}

private extension ChatValue {
  var agentEndpointID: String { self["endpointId"].text }
  var agentTriggerID: String { self["trigger"].id }
}

/// The four ways an agent wakes.
private enum AdminAgentTriggerGroup: CaseIterable {
  case time, event, webhook, manual

  var kinds: [String] {
    switch self {
    case .time: return ["scheduled", "interval"]
    case .event: return ["event", "ticket_changed", "document_changed"]
    case .webhook: return ["webhook"]
    case .manual: return ["manual"]
    }
  }

  var icon: NessieIconName {
    switch self {
    case .time: return .calendarClock
    case .event: return .zap
    case .webhook: return .link
    case .manual: return .play
    }
  }

  var title: String {
    switch self {
    case .time: return adminText("agents.triggers.groups.time.title")
    case .event: return adminText("agents.triggers.groups.event.title")
    case .webhook: return adminText("agents.triggers.groups.webhook.title")
    case .manual: return adminText("agents.triggers.groups.manual.title")
    }
  }

  var about: String {
    switch self {
    case .time: return adminText("agents.triggers.groups.time.description")
    case .event: return adminText("agents.triggers.groups.event.description")
    case .webhook: return adminText("agents.triggers.groups.webhook.description")
    case .manual: return adminText("agents.triggers.groups.manual.description")
    }
  }
}

/// What may be done to a trigger from a list of them.
private enum AdminAgentTriggerRules {
  /// Only a trigger that needs nothing but a start can be run by hand.
  static func canRun(_ trigger: ChatValue) -> Bool {
    let config = trigger["config"]
    let type = trigger["type"].text
    if trigger["done"].yes || ConversationTriggerFacts.isWatch(trigger) { return false }
    if trigger["status"].text != "active" || ["ticket_changed", "document_changed"].contains(type) { return false }
    if type == "event", !config["event"].text.isEmpty { return false }
    if ConversationTriggerFacts.isEmailReceived(trigger) { return false }
    return ["sentry", "repositorySource", "untrustedInput"].allSatisfy { config[$0] == .null }
  }

  /// A repository's webhook starts and stops only once the repository has answered it.
  static func canPause(_ trigger: ChatValue) -> Bool {
    if ConversationTriggerFacts.isSettledWatch(trigger) { return false }
    let source = trigger["config"]["repositorySource"]
    return source == .null || verified(source)
  }

  private static func verified(_ source: ChatValue) -> Bool {
    let hook = source["hookId"].text
    let callback = source["callbackId"].text
    return !hook.isEmpty && !source["subscribed"].items.isEmpty && source["proof"] != .null
      && source["proofGeneration"] == source["generation"] && source["proofHookId"].text == hook
      && !callback.isEmpty && source["proofCallbackId"].text == callback && !source["needsRepair"].yes
      && source["pendingInstall"] == .null && source["setupUntil"] == .null
  }
}

/// What a person who may not see an agent's triggers still decides: whether their own calendar count is posted.
private struct AdminAgentWeeklyTasks: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let managed: Bool
  @StateObject private var actions = AdminAgentActions()

  var body: some View {
    AdminAgentLoad(
      session: session,
      path: "/api/v1/workflows/agents/" + AdminAgentPath.part(agent.id) + "/weekly-projections",
      version: actions.version, failure: adminText("triggers.detail.loadFailed")
    ) { answer in
      let tasks = answer["data"].items.filter { $0["eligible"].yes || $0["canWithdraw"].yes }
      if !tasks.isEmpty {
        ForEach(tasks, id: \.id) { task in
          let name = task["taskName"].text
          NessieSection(name.isEmpty ? nil : name) { permission(task) }
        }
        AdminAgentProblem(actions: actions)
      } else if !managed {
        AdminAgentNote(adminText("agents.triggers.ownerCanSee", ["name": agent.name]))
      } else {
        LoadStandIn()
      }
    }
  }

  private func permission(_ task: ChatValue) -> some View {
    let given = task["canWithdraw"].yes
    let scope = task["expectedScope"].text
    return NessieSwitchRow(
      adminText("triggers.weeklyProjection.label"), detail: detail(task),
      isOn: Binding(get: { given }, set: { change(task, $0) }), isBusy: actions.busy == task.id,
      lockedReason: scope.isEmpty ? adminText("triggers.weeklyProjection.error") : nil)
  }

  private func detail(_ task: ChatValue) -> String {
    if task["canWithdraw"].yes, !task["authorized"].yes { return adminText("triggers.weeklyProjection.stale") }
    let cadence = task["cadence"]
    let cron = cadence["cron"].text
    return adminText("triggers.weeklyProjection.description", [
      "cron": cron.isEmpty ? "" : ConversationTriggerFacts.schedule(cron, zone: nil, locale: chatLocale()),
      "zone": cadence["timezone"].text, "channel": task["channel"].text,
    ])
  }

  private func change(_ task: ChatValue, _ authorize: Bool) {
    actions.run(task.id, session, fallback: adminText("triggers.weeklyProjection.error")) {
      defer { actions.refresh() }
      try await session.post(
        "/api/v1/workflows/triggers/" + AdminAgentPath.part(task.id) + "/weekly-projection",
        ["authorize": authorize, "expectedScope": task["expectedScope"].text])
    }
  }
}
