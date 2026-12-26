import SwiftUI

/// The words a trigger is listed and headed by (`trigger-presentation.ts`).
enum AutoTriggerWords {
  static func type(_ trigger: ChatValue) -> String {
    if ConversationTriggerFacts.isWatch(trigger) { return adminText("triggers.watch.type") }
    if ConversationTriggerFacts.isEmailReceived(trigger) { return adminText("triggers.emailReceived.label") }
    switch trigger["type"].text {
    case "manual": return adminText("triggers.typeLabels.manual")
    case "interval": return adminText("triggers.typeLabels.interval")
    case "webhook": return adminText("triggers.typeLabels.webhook")
    case "event": return adminText("triggers.typeLabels.event")
    case "ticket_changed": return adminText("triggers.typeLabels.ticketChanged")
    case "document_changed": return adminText("triggers.typeLabels.documentChanged")
    default:
      return trigger["config"]["cron"].text.isEmpty ? adminText("triggers.typeLabels.oneOff")
        : adminText("triggers.typeLabels.cron")
    }
  }

  static func name(_ trigger: ChatValue) -> String {
    if trigger["privateManualStart"].yes { return adminText("triggers.detail.privateManualStart") }
    return ConversationTriggerFacts.managedName(trigger) ?? Auto.filled(trigger["name"].text) ?? type(trigger)
  }

  static func summary(_ trigger: ChatValue) -> String {
    ConversationTriggerFacts.summary(trigger, locale: chatLocale())
  }

  /// Why it stopped, only while it is stopped: an old reason would keep claiming it is broken.
  static func health(_ trigger: ChatValue) -> String? {
    let stopped = ["error", "needs_reauthorization"].contains(trigger["status"].text)
    guard stopped || !trigger["scheduledFailures"]["lastError"].text.isEmpty else { return nil }
    return ConversationTriggerFacts.health(trigger)
  }
}

/// The Triggers tab of Automations: every trigger the team's admins may open (`Automations.tsx`, Triggers).
struct AutoTriggers: View {
  let session: AdminSession
  let tabs: AutoItem
  @State private var search: String
  @State private var sought: String
  @State private var status: String
  @State private var type: String
  @State private var agent: String
  @State private var project: String
  @State private var creating: Bool
  @StateObject private var list = AutoPages()
  @StateObject private var registry = AutoTriggerRegistry()

  private static let states = ["all", "active", "paused", "error", "done"]
  private static let types = [
    "all", "manual", "scheduled", "interval", "webhook", "event", "ticket_changed", "document_changed"
  ]

  init(session: AdminSession, tabs: AutoItem) {
    self.session = session
    self.tabs = tabs
    let query = session.query
    func known(_ name: String, _ values: [String]) -> String {
      let value = query[name] ?? ""
      return values.contains(value) ? value : "all"
    }
    _search = State(initialValue: query["search"] ?? "")
    _sought = State(initialValue: query["search"] ?? "")
    _status = State(initialValue: known("status", Self.states))
    _type = State(initialValue: known("type", Self.types))
    _agent = State(initialValue: query["agent"] ?? "")
    _project = State(initialValue: query["project"] ?? "")
    // An agent's own page sends a person here to add one by hand.
    _creating = State(initialValue: query["new"] == "1")
  }

  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  private var path: String? {
    guard admin else { return nil }
    return list.path("/api/v1/workflows/triggers", [
      ("index", "1"), ("status", status), ("type", type), ("agent", agent), ("project", project), ("search", sought)
    ])
  }

  var body: some View {
    AutoScreen(
      session: session, title: adminText("triggers.automations.title"), items: items, sheet: sheet,
      refresh: { await load() }
    )
    .task { if admin { await registry.load(session) } }
    .task(id: path) { await list.load(session, path) }
    .task(id: search) {
      guard search != sought else { return }
      try? await Task.sleep(for: .milliseconds(300))
      guard !Task.isCancelled else { return }
      sought = search
      list.reset()
    }
  }

  private func load() async {
    await list.load(session, path)
    if admin { await registry.load(session) }
  }

  private var items: [AutoItem] {
    guard admin else { return [tabs, .empty("denied", adminText("common.adminAccessRequired"))] }
    var items = [
      tabs, .button("new-trigger", adminText("triggers.list.new"), primary: true) { creating = true },
      .notice("description", adminText("triggers.list.description"))
    ]
    items += filters
    if let pending = list.state(session, adminText("triggers.detail.loadFailed")) { return items + pending }
    if list.rows.isEmpty {
      let any = (list.total ?? 0) > 0
      items.append(.empty(
        "empty", any ? adminText("triggers.list.noMatches") : adminText("triggers.list.empty")))
    }
    items += list.rows.map(row)
    return items + list.pager()
  }

  private var filters: [AutoItem] {
    let agents = registry.agents.map { ($0.id, $0["name"].text) }
    let projects = registry.projects.map { ($0.id, $0["name"].text) }
    return [
      .field("search", adminText("triggers.list.search"), AutoField(
        value: search, placeholder: adminText("triggers.list.searchPlaceholder"), limit: 512, verbatim: true,
        change: { search = $0 })),
      .select("status", adminText("triggers.list.filterByStatus"), status, [
        ("all", adminText("triggers.status.all")), ("active", adminText("triggers.list.on")),
        ("paused", adminText("triggers.list.turnedOff")), ("error", adminText("triggers.status.error")),
        ("done", adminText("triggers.list.done"))
      ]) { narrow($status, $0) },
      .select("type", adminText("triggers.list.filterByType"), type, [
        ("all", adminText("triggers.types.all")), ("manual", adminText("triggers.types.manual")),
        ("scheduled", adminText("triggers.types.schedule")), ("interval", adminText("triggers.types.interval")),
        ("webhook", adminText("triggers.types.webhook")), ("event", adminText("triggers.types.event")),
        ("ticket_changed", adminText("triggers.types.ticketChange")),
        ("document_changed", adminText("triggers.types.documentChange"))
      ]) { narrow($type, $0) },
      .select(
        "agent", adminText("triggers.list.filterByAgent"), agent,
        [("", adminText("triggers.list.allAgents"))] + agents) { narrow($agent, $0) },
      .select(
        "project", adminText("triggers.list.filterByProject"), project,
        [("", adminText("triggers.list.allProjects"))] + projects) { narrow($project, $0) }
    ]
  }

  private func narrow(_ filter: Binding<String>, _ value: String) {
    filter.wrappedValue = value
    list.reset()
  }

  private func row(_ trigger: ChatValue) -> AutoItem {
    let manual = trigger["privateManualStart"].yes
    let last = Auto.stamp(trigger["lastFiredAt"].text)
    let next = trigger["nextRunAt"].text
    var when: String?
    if manual {
      when = last
    } else if trigger["done"].yes {
      when = adminText("triggers.table.lastRan") + " " + last
    } else if trigger["status"].text == "active", !next.isEmpty {
      when = adminText("triggers.table.nextRun") + " " + Auto.relative(next)
    }
    let meta = manual ? adminText("statusSentences.delivery.delivered.label") : Auto.joined([
      AutoTriggerWords.type(trigger), ConversationTriggerFacts.state(trigger).label,
      trigger["visibility"].text == "private" ? adminText("triggers.visibility.private")
        : adminText("triggers.visibility.team")
    ])
    return .row(
      trigger.id, AutoTriggerWords.name(trigger),
      detail: Auto.joined([
        registry.target(trigger), manual ? nil : AutoTriggerWords.summary(trigger), when,
        AutoTriggerWords.health(trigger), ConversationTriggerFacts.failures(trigger)
      ], "\n"),
      meta: meta
    ) { session.open(Auto.trigger(trigger.id)) }
  }

  private var sheet: AutoSheet? {
    guard creating, admin else { return nil }
    let close = { creating = false }
    // A list narrowed to one agent starts there; the person may still choose another.
    let target = agent.isEmpty ? nil : AutoTriggerTarget(agentID: agent, locked: false)
    return AutoSheet(adminText("triggers.editor.createTitle"), close: close, content: {
      AutoTriggerEditor(
        session: session, registry: registry, trigger: nil, target: target, close: close
      ) { made in
        creating = false
        session.open(Auto.trigger(made.id))
      }
    })
  }
}

/// The trigger editor opened on the folder or page a person chose in Documents (`DocumentTriggerCreate.tsx`).
struct AutoDocumentTrigger: View {
  let session: AdminSession
  let spaceID: String
  let pageID: String
  @StateObject private var page = AutoQuery()
  @StateObject private var access = AutoQuery()
  @StateObject private var registry = AutoTriggerRegistry()

  private var pagePath: String { "/api/v1/knowledge/pages/" + Auto.segment(pageID) }
  private var accessPath: String {
    "/api/v1/knowledge/spaces/" + Auto.segment(spaceID) + "/document-triggers?pageIds="
  }

  var body: some View {
    AdminScreen(title: adminText("triggers.editor.createTitle"), path: session.route.path) {
      if let narrowed, let target {
        AutoTriggerEditor(
          session: session, registry: narrowed, trigger: nil, target: target, close: { session.back() }
        ) { session.open(Auto.trigger($0.id)) }
      } else {
        AutoItems(items: waiting)
      }
    }
    .task {
      async let page: Void = page.load(session, pagePath)
      async let access: Void = access.load(session, accessPath)
      async let names: Void = registry.load(session)
      _ = await (page, access, names)
    }
  }

  private var project: String? {
    guard let answer = access.data, answer["viewerCanCreateTriggers"].yes else { return nil }
    return Auto.filled(answer["projectId"].text)
  }

  private var waiting: [AutoItem] {
    let failed = adminText("triggers.detail.loadFailed")
    if let pending = page.state(session, failed, prefix: "page-") { return pending }
    if let pending = access.state(session, failed, prefix: "access-") { return pending }
    if project == nil { return [.empty("denied", adminText("common.adminAccessRequired"))] }
    if registry.failed {
      return [
        .notice("error", failed, .danger),
        .button("retry", adminText("common.retry")) { Task { await registry.load(session) } }
      ]
    }
    return registry.loaded ? [.empty("no-agents", adminText("triggers.meta.noAgents"))] : [.loading("loading")]
  }

  private var rooms: [ChatValue] {
    registry.channels.filter { $0["projectId"].text == project && AutoTriggerRegistry.isProjectRoom($0) }
  }

  /// The agents already in one of the project's rooms, or every agent when none is.
  private var offered: [ChatValue] {
    let known = Set(rooms.map(\.id))
    let ready = registry.agents.filter { !known.isDisjoint(with: Auto.strings($0["channelIds"])) }
    return ready.isEmpty ? registry.agents : ready
  }

  private var narrowed: AutoTriggerRegistry? {
    guard let project, registry.loaded else { return nil }
    return registry.narrowed(
      agents: offered, channels: registry.channels.filter { $0["projectId"].text == project })
  }

  private var target: AutoTriggerTarget? {
    guard project != nil, registry.loaded, let page = page.data, let agent = offered.first else { return nil }
    let bound = Set(Auto.strings(agent["channelIds"]))
    let folder = page["kind"].text == "folder"
    let title = ["title": page["title"].text]
    let name = folder ? adminText("knowledgeFinder.reviewChangesInFolder", title)
      : adminText("knowledgeFinder.reviewChangesToDocument", title)
    let form = AutoDocumentForm(
      spaceID: page["spaceId"].text, folderID: folder ? page.id : "", pages: folder ? [] : [page.id])
    return AutoTriggerTarget(
      agentID: agent.id, channelID: rooms.first { bound.contains($0.id) }?.id ?? "", name: name, document: form,
      locked: false)
  }
}
