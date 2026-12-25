import SwiftUI

/// One trigger: what it does, whom it may act for, what it did, and the changes an admin may make
/// (`TriggerDetail.tsx`, `useTriggerDetail`).
struct AutoTrigger: View {
  let session: AdminSession
  let id: String
  @StateObject private var query = AutoQuery()
  @StateObject private var history = AutoPages()
  @StateObject private var registry = AutoTriggerRegistry()
  @StateObject private var facts = AutoTriggerFacts()
  @StateObject private var schedule = AutoSchedulePermission()
  @StateObject private var consent = AutoReplyConsent()
  @StateObject private var work = AutoWork()
  @State private var open: Panel?
  @State private var actionError: String?
  @State private var fired = false
  @State private var needsTakeOver = false
  @State private var issuing = false

  private enum Panel: Equatable { case edit, delete, secret, original(String) }

  private struct Subject: Equatable {
    let trigger: ChatValue
    let loaded: Bool
  }

  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  private var path: String { "/api/v1/workflows/triggers/" + Auto.segment(id) }
  private var trigger: ChatValue? {
    guard let trigger = query.data, trigger.id == id else { return nil }
    return trigger
  }
  private var agent: ChatValue? { registry.agent(trigger?["agentId"].text ?? "") }
  private var agentName: String {
    agent.map(AutoTriggerRegistry.agentName) ?? trigger?["agentName"].text ?? ""
  }
  private var asksToReply: Bool { AutoReplyConsent.asks(trigger.flatMap { AutoEmailForm(trigger: $0) }, agent) }
  private var inbox: AutoInbox? {
    trigger.flatMap { AutoReplyConsent.inbox($0, facts.mailboxes.data, agent: agentName) }
  }

  private func readOnly(_ trigger: ChatValue) -> Bool {
    !admin || trigger["privateManualStart"].yes || trigger["repositoryFeedbackOnly"].yes
      || !trigger["config"]["managedMailSource"].text.isEmpty || !trigger["retiredAt"].text.isEmpty
  }

  var body: some View {
    AutoScreen(
      session: session, title: title, items: trigger.map(items) ?? waiting, sheet: trigger.flatMap(sheet),
      refresh: { await refresh() }
    )
    .task(id: path) { await query.load(session, path) }
    .task { await registry.load(session) }
    .task(id: history.path(path + "/history")) { await history.load(session, history.path(path + "/history")) }
    .task(id: Subject(trigger: trigger ?? .null, loaded: registry.loaded)) {
      guard let trigger else { return }
      await facts.load(session, trigger, registry)
    }
    .task(id: asksToReply) {
      guard let trigger else { return }
      await consent.load(session, trigger, asks: asksToReply)
    }
    .task(id: (inbox?.handover ?? "") + (inbox?.path ?? "")) { await consent.route(session, inbox) }
    .task(id: (trigger?["type"].text ?? "") + (trigger?["visibility"].text ?? "")) {
      guard let trigger else { return }
      await schedule.watch(session, trigger)
    }
  }

  private func refresh() async {
    await query.reload(session)
    await history.load(session, history.path(path + "/history"))
    await registry.load(session)
  }

  // MARK: Before it is in

  private var title: String {
    guard let trigger else { return adminText("triggers.detail.trigger") }
    if trigger["repositoryFeedbackOnly"].yes { return adminText("triggers.repository.name") }
    return AutoTriggerWords.name(trigger)
  }

  private var waiting: [AutoItem] {
    if (query.failure as? ChatFailure)?.status == 404 {
      return [.empty("missing", adminText("triggers.detail.notFound"))]
    }
    let failed = admin ? adminText("triggers.detail.loadFailed") : adminText("triggers.detail.accessDenied")
    return query.state(session, failed) ?? [.empty("missing", adminText("triggers.detail.notFound"))]
  }

  // MARK: The page

  private func items(_ trigger: ChatValue) -> [AutoItem] {
    let locked = readOnly(trigger)
    let feedbackOnly = trigger["repositoryFeedbackOnly"].yes
    var items = head(trigger, feedbackOnly: feedbackOnly)
    items += actions(trigger, locked: locked)
    if !feedbackOnly {
      if let about = Auto.filled(trigger["description"].text) { items.append(.notice("description", about)) }
      items += facts.items(session, trigger, registry, readOnly: locked)
      if let endpoint = Auto.filled(trigger["config"]["managedClientsEndpointId"].text) {
        items.append(.button("clients", adminText("triggers.emailReceived.managedInClients")) {
          session.open("/comms/accounts/" + Auto.segment(endpoint))
        })
      }
      if trigger["config"]["repositorySource"] != .null {
        items += repository(trigger, locked: locked)
      } else if trigger["type"].text == "webhook" {
        items += webhook(trigger, locked: locked)
      }
      items += schedule.items(session, trigger, agent: agentName)
      items += consent.items(session, trigger, options: facts.mailboxes, agent: agentName, asks: asksToReply)
    }
    items.append(.heading("deliveries", adminText("triggers.facts.recentDeliveries")))
    if let state = history.state(session, adminText("triggers.detail.loadFailed"), prefix: "deliveries-") {
      return items + state
    }
    if history.rows.isEmpty { items.append(.empty("no-deliveries", adminText("triggers.facts.noDeliveries"))) }
    items += AutoDelivery.rows(history.rows, trigger: id) { open = .original($0) }
    return items + history.pager()
  }

  private func head(_ trigger: ChatValue, feedbackOnly: Bool) -> [AutoItem] {
    let manual = trigger["privateManualStart"].yes
    var items: [AutoItem] = []
    if !feedbackOnly {
      let state = manual ? adminText("statusSentences.delivery.delivered.label")
        : ConversationTriggerFacts.state(trigger).label
      items.append(.row(
        "status", trigger["retiredAt"].text.isEmpty ? state : adminText("triggers.detail.ticketTriggerRemoved"),
        detail: manual ? adminText("triggers.detail.privateManualStartDescription")
          : AutoTriggerWords.type(trigger)))
    }
    if !admin, !manual, !feedbackOnly { items.append(.notice("access", adminText("triggers.detail.readOnly"))) }
    let failures = trigger["scheduledFailures"]
    if failures != .null {
      items.append(.notice(
        "failures", adminText("triggers.circuit.count", ["count": String(failures["count"].count)])))
    }
    if let health = AutoTriggerWords.health(trigger) {
      let words = failures["paused"].yes
        ? [adminText("triggers.circuit.paused"), health, adminText("triggers.circuit.resumeHelp")] : [health]
      items.append(.notice("health", words.joined(separator: "\n"), .danger))
      if needsTakeOver, canTakeOver(trigger) {
        items.append(.button("take-over", adminText("triggers.detail.takeOver"), disabled: work.busy) {
          reauthorize(trigger, takeOver: true)
        })
      }
    }
    if fired, !work.busy { items.append(.notice("fired", adminText("triggers.detail.fired"), .success)) }
    if let actionError { items.append(.notice("error", actionError, .danger)) }
    return items
  }

  private func canTakeOver(_ trigger: ChatValue) -> Bool {
    !readOnly(trigger) && !trigger["agentId"].text.isEmpty && trigger["visibility"].text == "team"
      && trigger["status"].text == "needs_reauthorization"
  }

  private func actions(_ trigger: ChatValue, locked: Bool) -> [AutoItem] {
    guard !locked else { return [] }
    let source = trigger["config"]["repositorySource"]
    let status = trigger["status"].text
    let watched = ConversationTriggerFacts.isWatch(trigger)
    let unproved = source != .null && !AutoTriggerState.verified(source)
    var items: [AutoItem] = []
    if AutoTriggerState.canRun(trigger) {
      let words = work.running == "fire" ? adminText("triggers.detail.firing") : adminText("triggers.detail.runNow")
      items.append(.button("fire-trigger", words, primary: true, disabled: work.busy) { fire(trigger) })
    }
    if status == "needs_reauthorization" {
      let words = work.running == "reauthorize" ? adminText("triggers.detail.reauthorizing")
        : adminText("triggers.detail.reauthorize")
      items.append(.button("reauthorize-trigger", words, disabled: work.busy) { reauthorize(trigger) })
    }
    // A done one-off, or a watch that has arrived or ended, has nothing to pause.
    if !trigger["done"].yes, !ConversationTriggerFacts.isSettledWatch(trigger), !unproved {
      if status == "paused" || status == "error" {
        items.append(.button("resume-trigger", adminText("triggers.detail.resume"), disabled: work.busy, run: resume))
      } else if status == "active" {
        items.append(.button("pause-trigger", adminText("triggers.detail.pause"), disabled: work.busy, run: pause))
      }
    }
    // A watch is changed by asking the assistant; the editor has no form for it.
    if source == .null, !watched {
      items.append(.button("edit-trigger", adminText("triggers.detail.edit"), disabled: work.busy) { open = .edit })
    }
    let words = work.running == "delete" ? adminText("triggers.detail.deleting") : adminText("triggers.detail.delete")
    items.append(.button("delete-trigger", words, danger: true, disabled: work.busy) { open = .delete })
    return items
  }

  private func repository(_ trigger: ChatValue, locked: Bool) -> [AutoItem] {
    let source = trigger["config"]["repositorySource"]
    var items: [AutoItem] = []
    if source["needsRepair"].yes {
      items.append(.notice("repair-needed", adminText("triggers.repository.needsRepair"), .warning))
    }
    items.append(.notice("coverage", adminText("triggers.repository.coverage")))
    items.append(.notice("limit", adminText("triggers.repository.limit")))
    let (project, ticket) = (source["projectId"].text, source["ticketId"].text)
    if !project.isEmpty, !ticket.isEmpty {
      items.append(.button("ticket", adminText("triggers.repository.ticket")) {
        session.open("/projects/" + Auto.segment(project) + "/board?task=" + Auto.query(ticket))
      })
    }
    let (room, agent) = (trigger["targetChannelId"].text, trigger["agentId"].text)
    if !locked, !agent.isEmpty, AutoTriggerRegistry.isRepositoryRoom(registry.channel(room)) {
      items.append(.button("repair", adminText("triggers.repository.repair")) {
        session.open("/channels/" + Auto.segment(room) + "?repositorySetup=" + Auto.query(agent))
      })
    }
    return items
  }

  private func issueWords(_ trigger: ChatValue) -> String {
    trigger["hasWebhookApiKey"].yes ? adminText("triggers.facts.regenerateSecret")
      : adminText("triggers.facts.createSecret")
  }

  private func webhook(_ trigger: ChatValue, locked: Bool) -> [AutoItem] {
    let intake = trigger["config"]["untrustedInput"] != .null
    let sentry = trigger["config"]["sentry"] != .null
    let signed = AutoTriggerState.signed(trigger)
    var items: [AutoItem] = []
    if sentry || !signed {
      items.append(.notice("endpoint-help", intake ? adminText("triggers.intake.name")
        : sentry ? adminText("triggers.sentry.setup") : adminText("triggers.facts.webhookDescription")))
    }
    var base = session.api.endpoint.absoluteString
    while base.hasSuffix("/") { base.removeLast() }
    let address = base + "/api/" + (intake ? "" : "v1/workflows/") + "triggers/"
      + (signed ? trigger.id + "/" : "") + "webhook"
    items.append(.code(
      "endpoint", sentry ? adminText("triggers.sentry.endpoint") : adminText("triggers.facts.endpoint"), address))
    if !signed, !locked { items.append(.button("secret", issueWords(trigger)) { open = .secret }) }
    return items
  }

  // MARK: Over it

  private func sheet(_ trigger: ChatValue) -> AutoSheet? {
    let close = { open = nil }
    switch open {
    case .edit where !readOnly(trigger):
      return AutoSheet(adminText("triggers.editor.editTitle"), close: close, content: {
        AutoTriggerEditor(session: session, registry: registry, trigger: trigger, target: nil, close: close) {
          query.replace($0)
        }
      })
    case .delete where !readOnly(trigger):
      return deletion(trigger)
    case .secret where !readOnly(trigger):
      let done = {
        guard !issuing else { return }
        open = nil
        Task { await query.reload(session) }
      }
      return AutoSheet(issueWords(trigger), locked: issuing, close: done, content: {
        AutoWebhookSecret(
          session: session, trigger: trigger.id, issue: issueWords(trigger), busy: $issuing, close: done)
      })
    case .original(let delivery):
      return AutoSheet(adminText("triggers.intake.original"), close: close, content: {
        AutoOriginal(session: session, trigger: trigger.id, delivery: delivery, close: close)
      })
    default: return nil
    }
  }

  private func deletion(_ trigger: ChatValue) -> AutoSheet {
    let source = trigger["config"]["repositorySource"]
    let warning: String
    if source != .null {
      warning = adminText("triggers.repository.delete", [
        "repository": source["host"].text + "/" + source["repository"].text,
        "hook": AutoTriggerState.callback(source, trigger.id)
      ])
    } else {
      warning = trigger["type"].text == "ticket_changed" ? adminText("triggers.detail.deleteTicketWarning")
        : adminText("triggers.detail.deleteWarning")
    }
    let close = { if !work.busy { open = nil } }
    let words = work.busy ? adminText("triggers.detail.deleting") : adminText("triggers.detail.delete")
    return AutoSheet(adminText("triggers.detail.deleteTitle"), locked: work.busy, items: [
      .notice("warning", warning, .warning),
      .button("confirm", words, danger: true, disabled: work.busy, run: remove),
      .button("cancel", adminText("common.cancel"), disabled: work.busy, run: close)
    ], close: close)
  }

  // MARK: Changes

  /// One change at a time. `refused` puts a refusal into words; nil says nothing.
  private func change(
    _ id: String, refused: @escaping (Error) -> String?, _ write: @escaping @MainActor () async throws -> Void
  ) {
    guard !work.busy else { return }
    actionError = nil
    fired = false
    work.run(id, session) {
      do {
        try await write()
      } catch is CancellationError {
        return
      } catch {
        actionError = refused(error)
      }
    }
  }

  private func reload() async {
    await query.reload(session)
    await history.load(session, history.path(path + "/history"))
  }

  private func pause() {
    change("pause", refused: { _ in nil }) {
      try await session.post(path + "/pause")
      await reload()
    }
  }

  private func resume() {
    change("resume", refused: {
      session.errorMessage($0, fallback: adminText("triggers.detail.resumeFailed"))
    }) {
      try await session.post(path + "/resume")
      await reload()
    }
  }

  private func fire(_ trigger: ChatValue) {
    let type = trigger["type"].text
    let name = Auto.filled(trigger["name"].text) ?? type
    let body: [String: Any] = [
      "dedupeKey": UUID().uuidString.lowercased(), "payload": ["triggerId": trigger.id, "triggerType": type],
      "prompt": "Run trigger " + name + "."
    ]
    change("fire", refused: {
      session.errorMessage($0, fallback: adminText("triggers.detail.fireFailed"))
    }) {
      try await session.post(path + "/fire", body)
      fired = true
      await reload()
    }
  }

  private func reauthorize(_ trigger: ChatValue, takeOver: Bool = false) {
    let offered = canTakeOver(trigger)
    needsTakeOver = false
    change("reauthorize", refused: { error in
      let code = (error as? ChatFailure)?.code
      if code == "TRIGGER_TEAM_CHANGED" { return adminText("triggers.detail.takeOverTeam") }
      if !takeOver, offered, code == "TRIGGER_REAUTHORIZE_FORBIDDEN" {
        needsTakeOver = true
        return trigger["config"]["sentry"] != .null ? adminText("triggers.detail.takeOverSentry")
          : adminText("triggers.detail.takeOverOwner")
      }
      return session.errorMessage(error, fallback: adminText("triggers.detail.reauthorizeFailed"))
    }) {
      try await session.post(path + "/reauthorize", takeOver ? ["takeOver": true] : [:])
      await reload()
    }
  }

  private func remove() {
    change("delete", refused: { error in
      open = nil
      return (error as? ChatFailure)?.code == "TRIGGER_DELETE_BLOCKED" ? adminText("triggers.detail.deleteBlocked")
        : session.errorMessage(error, fallback: adminText("triggers.detail.deleteFailed"))
    }) {
      try await session.delete(path)
      open = nil
      session.back()
    }
  }
}
