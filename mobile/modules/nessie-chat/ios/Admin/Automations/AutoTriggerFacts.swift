import Combine
import Foundation

/// What a trigger's page says about it, named from the records its ids point at (`useTriggerFacts`).
@MainActor final class AutoTriggerFacts: ObservableObject {
  let boards = AutoQuery()
  let types = AutoQuery()
  let space = AutoQuery()
  let pages = AutoQuery()
  let mailboxes = AutoQuery()
  let source = AutoQuery()
  let conversation = AutoQuery()
  private var links: [AnyCancellable] = []

  init() {
    links = [boards, types, space, pages, mailboxes, source, conversation].map { query in
      query.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
    }
  }

  // MARK: Reads

  private func ticketBoards(_ trigger: ChatValue, _ registry: AutoTriggerRegistry) -> String? {
    guard trigger["type"].text == "ticket_changed",
      let project = Auto.filled(registry.channel(trigger["targetChannelId"].text)?["projectId"].text)
    else { return nil }
    return "/api/v1/tasks/projects/" + Auto.segment(project) + "/boards"
  }

  private func spacePath(_ trigger: ChatValue) -> String? {
    guard trigger["type"].text == "document_changed", let id = Auto.filled(trigger["config"]["spaceId"].text)
    else { return nil }
    return "/api/v1/knowledge/spaces/" + Auto.segment(id)
  }

  private func issueSource(_ trigger: ChatValue) -> String? {
    let config = trigger["config"]
    guard trigger["type"].text == "event", config["event"].text == "board.issue_arrived",
      let project = Auto.filled(config["projectId"].text), let id = Auto.filled(config["sourceId"].text)
    else { return nil }
    return "/api/v1/tasks/projects/" + Auto.segment(project) + "/sources/" + Auto.segment(id)
  }

  private func thread(_ trigger: ChatValue, _ registry: AutoTriggerRegistry) -> String? {
    guard registry.loaded, !trigger["agentId"].text.isEmpty, let id = Auto.filled(trigger["targetThreadId"].text),
      id != registry.channel(trigger["targetChannelId"].text)?["defaultThreadId"].text
    else { return nil }
    return "/api/v1/agents/threads/" + Auto.segment(id) + "/conversation"
  }

  static func mailboxesPath(_ trigger: ChatValue) -> String? {
    let watched = trigger["config"]["watch"]["source"].text == "email"
    guard let agent = Auto.filled(trigger["agentId"].text), watched || AutoEmailForm(trigger: trigger) != nil
    else { return nil }
    return "/api/v1/workflows/agents/" + Auto.segment(agent) + "/email-trigger-options"
  }

  func load(_ session: AdminSession, _ trigger: ChatValue, _ registry: AutoTriggerRegistry) async {
    let boardsPath = ticketBoards(trigger, registry)
    let board = trigger["config"]["boardId"].text
    let config = trigger["config"]
    let named = !config["folderPageId"].text.isEmpty || !config["pageIds"].items.isEmpty
    let spacePath = self.spacePath(trigger)
    async let first: Void = boards.load(session, boardsPath)
    async let second: Void = types.load(
      session, board.isEmpty ? nil : boardsPath.map { $0 + "/" + Auto.segment(board) + "/types" })
    async let third: Void = space.load(session, spacePath)
    async let fourth: Void = pages.load(session, named ? spacePath.map { $0 + "/page-summaries" } : nil)
    async let fifth: Void = mailboxes.load(session, Self.mailboxesPath(trigger))
    async let sixth: Void = source.load(session, issueSource(trigger))
    async let seventh: Void = conversation.load(session, thread(trigger, registry))
    _ = await (first, second, third, fourth, fifth, sixth, seventh)
  }

  // MARK: Rows

  private var rows: [AutoItem] = []

  private func add(_ label: String, _ value: String?) {
    guard let value = Auto.filled(value) else { return }
    rows.append(.row("fact-" + String(rows.count), label, detail: value))
  }

  func items(_ session: AdminSession, _ trigger: ChatValue, _ registry: AutoTriggerRegistry, readOnly: Bool)
    -> [AutoItem] {
    rows = []
    let config = trigger["config"]
    let repository = Auto.fields(config)["repositorySource"]
    access(trigger, readOnly: readOnly)
    if let repository { from(repository) }
    clock(trigger, sourced: repository != nil)
    switch trigger["type"].text {
    case "ticket_changed": ticket(config)
    case "document_changed": document(config)
    case "event": event(config)
    default: break
    }
    email(trigger)
    watch(trigger)
    return [target(session, trigger, registry)] + rows
  }

  private func target(
    _ session: AdminSession, _ trigger: ChatValue, _ registry: AutoTriggerRegistry
  ) -> AutoItem {
    let label = adminText("triggers.facts.target")
    let name = registry.target(trigger)
    if (conversation.failure as? ChatFailure)?.status == 404 {
      return .row("target", label, detail: Auto.joined([name, adminText("triggers.target.conversationHidden")]))
    }
    guard let record = conversation.data, record.id == trigger["targetThreadId"].text, !record["isGeneral"].yes else {
      return .row("target", label, detail: name)
    }
    let kind = record["source"]["kind"].text
    var title = record["title"].text
    if record["titleFrom"].text == "sourceLabel", !kind.isEmpty {
      title = Auto.word(Auto.adminKey("agentConversations.source." + kind), or: title)
    } else if record["titleIsDefault"].yes {
      title = adminText("agentConversations.newConversation")
    }
    let channel = Auto.filled(record["channel"].id) ?? trigger["targetChannelId"].text
    return .row("target", label, detail: Auto.joined([name, title])) {
      session.open("/channels/" + Auto.segment(channel) + "/threads/" + Auto.segment(record.id))
    }
  }

  private func access(_ trigger: ChatValue, readOnly: Bool) {
    guard !trigger["agentId"].text.isEmpty, !trigger["visibility"].text.isEmpty else { return }
    let words: String
    if trigger["config"]["untrustedInput"] != .null {
      words = adminText("triggers.intake.scope")
    } else if trigger["config"]["sentry"] != .null {
      words = adminText("triggers.visibility.sentryFact")
    } else if trigger["visibility"].text == "private" {
      words = adminText("triggers.visibility.privateFact")
    } else if trigger["type"].text == "manual" {
      words = adminText("triggers.visibility.teamManualFact")
    } else if !readOnly, AutoTriggerState.canRun(trigger) {
      words = adminText("triggers.visibility.teamRunNowFact")
    } else {
      words = adminText("triggers.visibility.teamFact")
    }
    add(adminText("triggers.visibility.label"), words)
  }

  private func from(_ source: ChatValue) {
    func signals(_ names: [String]) -> String {
      let words = names.map { Auto.word(Auto.adminKey("triggers.repository." + $0), or: $0) }
      return words.isEmpty ? "—" : words.joined(separator: ", ")
    }
    let observed = Auto.strings(source["observed"])
    let place = source["host"].text + "/" + source["repository"].text
    add(
      adminText("triggers.repository.name"),
      place + " #" + String(source["pr"].count) + " → " + source["base"].text)
    add(adminText("triggers.repository.sender"), Auto.joined([
      source["actor"].text, AutoTriggerState.verified(source) ? adminText("triggers.repository.verified")
        : adminText("triggers.repository.waiting")
    ]))
    add(adminText("triggers.repository.observed"), signals(observed))
    add(adminText("triggers.repository.poll"), signals(
      ["comments", "reviews", "checks"].filter { !observed.contains($0) }))
  }

  private func clock(_ trigger: ChatValue, sourced: Bool) {
    let config = trigger["config"]
    let type = trigger["type"].text
    let manual = trigger["privateManualStart"].yes
    let mail = AutoEmailForm(trigger: trigger) != nil
    let watched = ConversationTriggerFacts.isWatch(trigger)
    let acts = manual || !config["managedMailSource"].text.isEmpty || AutoTriggerForm.agentOnly.contains(type)
      || type == "event" && !config["event"].text.isEmpty || mail || watched
    if !acts, !sourced { add(adminText("triggers.facts.schedule"), AutoTriggerWords.summary(trigger)) }
    let next = trigger["nextRunAt"].text
    let timed = !next.isEmpty || type == "scheduled" || type == "interval"
    if !trigger["done"].yes, trigger["status"].text == "active", timed {
      add(adminText("triggers.facts.nextRun"), next.isEmpty ? "—" : Auto.joined([
        Auto.stamp(next), ConversationTriggerFacts.relative(next, now: Date())
      ]))
    }
    if config["untrustedInput"] == .null, !manual, !sourced {
      add(adminText("triggers.facts.lastFired"), Auto.stamp(trigger["lastFiredAt"].text))
    }
    if type == "event", !mail, !watched {
      add(adminText("triggers.facts.events"), Auto.strings(config["events"]).joined(separator: ", "))
    }
    if type == "interval" || type == "scheduled" {
      add(adminText("triggers.facts.quietRuns"), config["rollingStatus"].yes
        ? adminText("triggers.summary.rolling") : adminText("triggers.summary.eachRun"))
    }
  }

  private func ticket(_ config: ChatValue) {
    let label = adminText("triggers.ticket.board")
    guard !config["boardId"].text.isEmpty else {
      return add(label, adminText("triggers.ticket.facts.configNeedsAttention"))
    }
    let board = boards.data?.items.first { $0.id == config["boardId"].text }
    func column(_ id: String) -> String {
      board?["columns"].items.first { $0.id == id }.map(projectsColumnName)
        ?? adminText("triggers.ticket.facts.removedColumn")
    }
    let pickup = Auto.strings(config["pickup"]["columnIds"]).map(column)
    let assigned = config["onAssignment"].yes
    add(label, board?["name"].text ?? (boards.fetching ? "…" : adminText("triggers.ticket.facts.unavailableBoard")))
    let columns = ["columns": pickup.joined(separator: ", ")]
    let starts: String
    switch config["admission"].text {
    case "manual": starts = adminText("triggers.ticket.manual")
    case "assignment_and_column": starts = Auto.joined([adminText("triggers.ticket.both")] + pickup)
    default:
      if pickup.isEmpty {
        starts = assigned ? adminText("triggers.ticket.onAssignment")
          : adminText("triggers.ticket.facts.neverStarts")
      } else {
        starts = config["pickup"]["assignOnPickup"].yes
          ? adminText("triggers.ticket.facts.startsAndAssigns", columns)
          : adminText("triggers.ticket.facts.starts", columns)
      }
    }
    add(adminText("triggers.ticket.facts.startsWork"), starts)
    let known = types.data?["types"].items ?? []
    add(adminText("triggers.ticket.typesTitle"), Auto.strings(config["typeIds"]).map { id in
      known.first { $0.id == id }?["name"].text ?? adminText("triggers.ticket.facts.configNeedsAttention")
    }.joined(separator: ", "))
    let kinds = Auto.strings(config["follow"]["kinds"])
    let follows = AutoTicketForm.allKinds.filter(kinds.contains).map {
      Auto.word(Auto.adminKey("triggers.ticket.followKinds." + $0), or: $0).lowercased()
    }
    add(adminText("triggers.ticket.facts.wakesOn"), follows.isEmpty
      ? adminText("triggers.ticket.facts.nothing") : follows.joined(separator: ", "))
    if config["follow"]["includeSourceEvents"].yes {
      add(
        adminText("triggers.ticket.facts.connectedBoard"), adminText("triggers.ticket.facts.connectedBoardWake"))
    }
    let ends = config["endOn"].items.map { end in
      !end.id.isEmpty ? column(end.id) : end["category"].text == "todo"
        ? adminText("triggers.ticket.anyTodoColumn") : adminText("triggers.ticket.anyDoneColumn")
    }
    add(adminText("triggers.ticket.facts.endsWork"), ends.isEmpty ? adminText("triggers.ticket.facts.never")
      : adminText("triggers.ticket.facts.ends", ["columns": ends.joined(separator: ", ")]))
    if config["admission"].text != "assignment_and_column", assigned, !pickup.isEmpty {
      add(adminText("triggers.ticket.facts.startsWork"), adminText("triggers.ticket.onAssignment"))
    }
  }

  private func document(_ config: ChatValue) {
    let watches = adminText("triggers.document.facts.watches")
    guard !config["spaceId"].text.isEmpty else {
      return add(watches, adminText("triggers.document.facts.configNeedsAttention"))
    }
    func title(_ id: String) -> String {
      if let page = pages.data?.items.first(where: { $0.id == id }) { return page["title"].text }
      if space.failure != nil || pages.failure != nil {
        return adminText("triggers.document.facts.unreadablePage")
      }
      return pages.data == nil ? "…" : adminText("triggers.document.facts.removedPage")
    }
    add(adminText("triggers.document.space"), space.data?["name"].text
      ?? (space.failure == nil ? "…" : adminText("triggers.document.facts.unreadableSpace")))
    if let folder = Auto.filled(config["folderPageId"].text) {
      add(adminText("triggers.document.folder"), title(folder))
    }
    add(adminText("triggers.document.pages"), Auto.strings(config["pageIds"]).map(title).joined(separator: ", "))
    let labels = Auto.strings(config["labels"])
    if !labels.isEmpty {
      add(adminText("triggers.document.labels"), adminText(
        "triggers.document.facts.labelFilter", ["labels": labels.joined(separator: ", ")]))
    }
    let kinds = Auto.strings(config["kinds"])
    let files = kinds.contains("file")
    let word = files && kinds.contains("document") ? adminText("triggers.document.kinds.both")
      : files ? adminText("triggers.document.kinds.file.label").lowercased()
      : adminText("triggers.document.kinds.document.label").lowercased()
    add(watches, adminText("triggers.document.facts.watchSummary", ["kinds": word]))
    add(adminText("triggers.document.facts.wakesAgent"), adminText("triggers.document.facts.wakeSummary", [
      "window": Auto.quiet(config["quietSeconds"].count),
      "action": config["fireOn"].text == "publish" ? adminText("triggers.document.action.publish")
        : adminText("triggers.document.action.save")
    ]))
    add(adminText("triggers.document.facts.agentEdits"), config["includeAgentEdits"].yes
      ? adminText("triggers.document.facts.otherAgentEdits") : adminText("triggers.document.facts.peopleEdits"))
  }

  private func event(_ config: ChatValue) {
    let name = config["event"].text
    guard !name.isEmpty else { return }
    let label = adminText("triggers.facts.event")
    guard let event = AutoTriggerEvent.named(name) else { return add(label, name) }
    let issue = name == "board.issue_arrived"
    add(label, event.label)
    add(adminText("triggers.facts.eventDoes"), event.about)
    let listens = adminText("triggers.facts.listensTo")
    if issue {
      add(listens, source.data?["name"].text ?? adminText("triggers.fields.issueSource"))
      add(adminText("triggers.fields.instructions"), config["instructions"]["general"].text)
    } else if !event.scoped {
      add(listens, event.listensTo ?? adminText("triggers.facts.wholeOrganisation"))
    }
    add(adminText("triggers.facts.threads"), adminText("triggers.facts.subjectThreads", ["subject": event.subject]))
    if !issue, let hour = event.perHour, let day = event.perDay {
      add(adminText("triggers.facts.wakeLimit"), adminText("triggers.facts.wakeLimitValue", [
        "perHour": String(hour), "perDay": String(day), "subject": event.subject
      ]))
    }
    if event.untrusted, !issue { add(adminText("triggers.facts.received"), adminText("triggers.facts.untrusted")) }
    switch config["mode"].text {
    case "suggest": add(adminText("triggers.facts.mode"), adminText("triggers.fields.modeSuggest"))
    case "automatic": add(adminText("triggers.facts.mode"), adminText("triggers.fields.modeAutomatic"))
    default: break
    }
  }

  private var unnamedMailbox: String {
    if mailboxes.failure != nil { return adminText("triggers.emailReceived.sourceError") }
    return mailboxes.data == nil ? "…" : adminText("triggers.emailReceived.sourceUnavailable")
  }

  private func email(_ trigger: ChatValue) {
    guard let email = AutoEmailForm(trigger: trigger) else { return }
    add(adminText("triggers.fields.internalEvent"), adminText("triggers.emailReceived.label"))
    add(
      adminText("triggers.emailReceived.mailbox"), email.choice(mailboxes.data)?["label"].text ?? unnamedMailbox)
    if email.sender != .null {
      let known = email.correspondent(mailboxes.data).map { AutoEmailForm.address($0["label"].text) }
      add(adminText("triggers.emailReceived.correspondent"), known ?? unnamedMailbox)
    }
    let action: String
    switch email.behavior {
    case "review": action = adminText("triggers.emailReceived.review")
    case "draft": action = adminText("triggers.emailReceived.draft")
    default: action = adminText("triggers.emailReceived.automatic")
    }
    add(adminText("triggers.emailReceived.action"), action)
  }

  private func watch(_ trigger: ChatValue) {
    let config = trigger["config"]
    let watch = config["watch"]
    guard ConversationTriggerFacts.isWatch(trigger), !watch["until"].text.isEmpty else { return }
    let mail = watch["source"].text == "email"
    let filter = config["filter"]
    add(adminText("triggers.watch.facts.source"), mail ? adminText("triggers.watch.source.email")
      : adminText("triggers.watch.source.slack"))
    if mail {
      let account = mailboxes.data?["accounts"].items.first {
        $0["account"].id == filter["connectionId"].text && !$0["account"].id.isEmpty
      }
      add(adminText("triggers.emailReceived.mailbox"), account?["label"].text ?? unnamedMailbox)
      add(adminText("triggers.watch.facts.from"), Auto.strings(watch["from"]).joined(separator: ", "))
    }
    let place = adminText("triggers.watch.facts.where")
    if !filter["threadId"].text.isEmpty {
      add(place, mail ? adminText("triggers.watch.where.emailThread")
        : adminText("triggers.watch.where.slackThread"))
    } else if !filter["conversationId"].text.isEmpty {
      add(place, adminText("triggers.watch.where.slackConversation"))
    }
    add(adminText("triggers.watch.facts.instructions"), config["prompt"].text)
    add(adminText("triggers.watch.facts.until"), Auto.stamp(watch["until"].text))
    add(adminText("triggers.watch.facts.wakes"), watch["repeat"].yes ? adminText("triggers.watch.wakes.every")
      : adminText("triggers.watch.wakes.first"))
  }
}

/// What a trigger's state allows.
enum AutoTriggerState {
  /// A ticket, document, catalogue event or email trigger has nothing of its own to run.
  static func canRun(_ trigger: ChatValue) -> Bool {
    let config = trigger["config"]
    let type = trigger["type"].text
    guard !trigger["done"].yes, !ConversationTriggerFacts.isWatch(trigger), trigger["status"].text == "active",
      !AutoTriggerForm.agentOnly.contains(type), !ConversationTriggerFacts.isEmailReceived(trigger)
    else { return false }
    if type == "event", !config["event"].text.isEmpty { return false }
    return ["sentry", "repositorySource", "untrustedInput"].allSatisfy { config[$0] == .null }
  }

  /// The sender signs what it sends, so there is no key of ours to copy.
  static func signed(_ trigger: ChatValue) -> Bool {
    trigger["config"]["sentry"] != .null || trigger["hasWebhookSigningSecret"].yes
  }

  /// The host has proved this very callback (`repositoryVerified`).
  static func verified(_ source: ChatValue) -> Bool {
    let filled = ["hookId", "proof", "callbackId"].allSatisfy { !source[$0].text.isEmpty }
    return filled && !source["subscribed"].items.isEmpty && source["proofGeneration"] == source["generation"]
      && source["proofHookId"] == source["hookId"] && source["proofCallbackId"] == source["callbackId"]
      && !source["needsRepair"].yes && source["pendingInstall"] == .null && source["setupUntil"] == .null
  }

  /// The address, as the repository's own settings list it (`repositoryCallbackLabel`).
  static func callback(_ source: ChatValue, _ trigger: String) -> String {
    let endpoint = source["callbackOrigin"].text + "/api/triggers/" + trigger + "/webhook"
    var marks: [String] = []
    for mark in [source["callbackId"].text, source["pendingInstall"]["target"].text]
    where !mark.isEmpty && !marks.contains(mark) { marks.append(mark) }
    let hook = source["hookId"].text
    return (hook.isEmpty ? "" : "#" + hook + " ")
      + (marks.isEmpty ? endpoint : marks.map { endpoint + "?attempt=" + $0 }.joined(separator: " / "))
  }
}
