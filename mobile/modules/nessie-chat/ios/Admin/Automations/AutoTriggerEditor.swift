import NessieUI
import SwiftUI

/// Makes a trigger, or edits a saved one that saves as it changes (`TriggerEditor.tsx`). It is a sheet's content.
struct AutoTriggerEditor: View {
  @ObservedObject var registry: AutoTriggerRegistry
  @StateObject private var model: AutoTriggerModel
  @Environment(\.scenePhase) private var phase
  private let close: () -> Void
  private let saved: (ChatValue) -> Void

  init(
    session: AdminSession, registry: AutoTriggerRegistry, trigger: ChatValue?, target: AutoTriggerTarget?,
    close: @escaping () -> Void, saved: @escaping (ChatValue) -> Void
  ) {
    self.registry = registry
    self.close = close
    self.saved = saved
    _model = StateObject(wrappedValue: AutoTriggerModel(
      session: session, registry: registry, trigger: trigger, target: target))
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) { AutoItems(items: items) }
      .interactiveDismissDisabled(model.creating && model.work.busy)
      .task(id: registry.loaded) {
        model.close = close
        model.finished = saved
        model.begin()
      }
      .modifier(AutoTriggerReads(model: model))
      .onChange(of: phase) { _, next in
        guard next != .active else { return }
        model.secret = ""
        model.saver.flush()
      }
      .onDisappear {
        model.secret = ""
        model.saver.flush()
      }
  }

  private var items: [AutoItem] {
    if model.ready { return model.items(close: close) }
    if registry.failed {
      return [
        .notice("error", adminText("common.forms.actionFailed"), .danger),
        .button("retry", adminText("common.retry")) { Task { await registry.load(model.session) } }
      ]
    }
    return [.loading("loading")]
  }
}

/// Reads what the form's present choices need, each when its address changes.
private struct AutoTriggerReads: ViewModifier {
  @ObservedObject var model: AutoTriggerModel

  func body(content: Content) -> some View {
    content
      .task(id: model.boardsPath) { await read(model.boards, model.boardsPath) }
      .task(id: model.typesPath) { await read(model.types, model.typesPath) }
      .task(id: model.sourcesPath) { await read(model.sources, model.sourcesPath) }
      .task(id: model.endpointsPath) { await read(model.endpoints, model.endpointsPath) }
      .task(id: model.spacesPath) { await read(model.spaces, model.spacesPath) }
      .task(id: model.spacePath) { await read(model.space, model.spacePath) }
      .task(id: model.pagesPath) { await read(model.pages, model.pagesPath) }
      .modifier(AutoTriggerMoreReads(model: model))
  }

  private func read(_ query: AutoQuery, _ path: String?) async {
    await query.load(model.session, path)
    if !Task.isCancelled { model.settle() }
  }
}

private struct AutoTriggerMoreReads: ViewModifier {
  @ObservedObject var model: AutoTriggerModel

  func body(content: Content) -> some View {
    content
      .task(id: model.mailboxesPath) { await model.mailboxes.load(model.session, model.mailboxesPath) }
      .task(id: model.mailRoutingPath) { await model.mailRouting.load(model.session, model.mailRoutingPath) }
      .task(id: model.toolsPath) { await model.tools.load(model.session, model.toolsPath) }
      .task(id: model.rulesPath) { await model.rules.load(model.session, model.rulesPath) }
      .task(id: model.epicPath) { await model.epic.load(model.session, model.epicPath) }
      .task(id: model.epicsPath) {
        guard let path = model.epicsPath else { return model.epics.clear() }
        // A person is still typing.
        try? await Task.sleep(for: .milliseconds(250))
        if !Task.isCancelled { await model.epics.load(model.session, path) }
      }
  }
}

extension AutoTriggerModel {
  /// The whole sheet: who and what, then what the type needs, then how it is saved.
  func items(close: @escaping () -> Void) -> [AutoItem] {
    if form.type == "webhook", form.webhook.source == "sentry", let epicRoute, let route = self.route(epicRoute) {
      return epicPicker(epicRoute, route["epicId"].text)
    }
    var items = head
    switch form.type {
    case "webhook": items += webhookItems
    case "ticket_changed": items += ticketItems
    case "document_changed": items += documentItems
    case "event": items += eventItems
    default: items += scheduleItems
    }
    return items + foot(close: close)
  }

  /// A server refusal, beside the field it names.
  func refused(_ field: String) -> [AutoItem] {
    guard let text = errors[field] else { return [] }
    return [.notice("error-" + field, text, .danger)]
  }

  // MARK: Who and what

  private var typeName: String {
    if isEmail { return adminText("triggers.emailReceived.label") }
    switch form.type {
    case "manual": return adminText("triggers.typeLabels.manual")
    case "scheduled":
      return form.repeats ? adminText("triggers.typeLabels.cron") : adminText("triggers.typeLabels.oneOff")
    case "interval": return adminText("triggers.typeLabels.interval")
    case "webhook": return adminText("triggers.typeLabels.webhook")
    case "ticket_changed": return adminText("triggers.typeLabels.ticketChanged")
    case "document_changed": return adminText("triggers.typeLabels.documentChanged")
    default: return adminText("triggers.typeLabels.event")
    }
  }

  private var typeChoices: [(String, String, String)] {
    var choices = [
      ("manual", adminText("triggers.types.manual"), adminText("triggers.picker.manual")),
      ("scheduled", adminText("triggers.types.schedule"), adminText("triggers.picker.schedule")),
      ("interval", adminText("triggers.types.interval"), adminText("triggers.picker.interval")),
      ("webhook", adminText("triggers.types.webhook"), adminText("triggers.picker.webhook")),
      ("event", adminText("triggers.types.event"), adminText("triggers.picker.event"))
    ]
    if !form.workflow, agent != nil, !assistant {
      choices.append((
        "ticket_changed", adminText("triggers.types.ticketChange"), adminText("triggers.picker.ticketChange")))
      choices.append((
        "document_changed", adminText("triggers.types.documentChange"), adminText("triggers.picker.documentChange")))
    }
    return choices
  }

  private var intro: String {
    if !creating { return adminText("triggers.editor.editDescription", ["type": typeName]) }
    guard let target = pinned else { return adminText("triggers.editor.createDescription") }
    let workflow = registry.installations.first { $0.id == target.installationID }
    let template = registry.templates.first { $0.id == workflow?["workflowTemplateId"].text }
    let name = target.agentID.isEmpty ? template?["name"].text ?? "" : agent?["name"].text ?? ""
    return name.isEmpty ? adminText("triggers.editor.createDescription")
      : adminText("triggers.editor.createDescriptionFor", ["name": name])
  }

  private var head: [AutoItem] {
    var items: [AutoItem] = [.notice("help", intro)]
    if !(creating && clientsEmail) {
      items.append(.field("name", adminText("triggers.meta.triggerName"), AutoField(
        value: form.name, placeholder: adminText("triggers.meta.nameExample"), error: errors["name"], required: true,
        change: { [weak self] name in self?.change(typed: true) { $0.name = name } })))
    }
    if creating, target?.document == nil {
      items.append(.select(
        "type", adminText("triggers.picker.triggerType"), form.type, typeChoices.map { ($0.0, $0.1) }
      ) { [weak self] type in self?.change { $0.type = type } })
      if let help = typeChoices.first(where: { $0.0 == form.type })?.2 { items.append(.notice("type-help", help)) }
    } else {
      items.append(.row("type", adminText("triggers.picker.triggerType"), detail: typeName))
    }
    items += whom
    if !form.workflow { items += room }
    if visibilityIsChosen {
      let own = visibility == "private"
      items.append(.select("visibility", adminText("triggers.visibility.label"), visibility, [
        ("private", adminText("triggers.visibility.private")), ("team", adminText("triggers.visibility.team"))
      ]) { [weak self] next in
        guard let self, next != visibility else { return }
        change { $0.visibility = next }
      })
      let teamHelp = form.type == "manual"
        ? adminText("triggers.visibility.teamManualHelp") : adminText("triggers.visibility.teamHelp")
      items.append(.notice("access", own ? adminText("triggers.visibility.privateHelp") : teamHelp))
    }
    return items
  }

  private var whom: [AutoItem] {
    var items: [AutoItem] = []
    let workflow = registry.installations.first { $0.id == form.installationID }
    if !creating {
      let name = form.workflow ? workflow.map(registry.installationName) : agent?["name"].text
      return [.row(
        "saved", adminText("triggers.facts.target"), detail: Auto.filled(name) ?? adminText("triggers.meta.unknown"))]
    }
    if !targetPinned {
      items.append(.select("target", adminText("triggers.meta.targetKind"), form.workflow ? "workflow" : "agent", [
        ("agent", adminText("triggers.meta.agent")), ("workflow", adminText("triggers.meta.workflow"))
      ]) { [weak self] kind in self?.change { $0.workflow = kind == "workflow" } })
    }
    guard pinned == nil else { return items }
    if form.workflow {
      items.append(.select(
        "workflow", adminText("triggers.meta.workflow"), form.installationID,
        registry.installations.map { ($0.id, registry.installationName($0)) },
        empty: adminText("triggers.meta.noWorkflows")
      ) { [weak self] id in self?.change { $0.installationID = id } })
    } else {
      items.append(.select(
        "agent", adminText("triggers.meta.agent"), form.agentID,
        eligibleAgents.map { agent in
          let shown = agent["visibility"].text == "private" ? adminText("agents.visibility.private")
            : adminText("agents.visibility.shared")
          return (agent.id, agent["name"].text + " — " + shown)
        },
        empty: adminText("triggers.meta.noAgents")
      ) { [weak self] id in self?.change { $0.agentID = id } })
    }
    return items
  }

  private var room: [AutoItem] {
    if ownsChannel || isEmail && (assistant || clientsEmail) { return [] }
    let empty = !worksInProject ? adminText("triggers.meta.bindAgentChannel")
      : privateTicket ? adminText("triggers.meta.privateHomeUnavailable")
      : adminText("triggers.meta.addAgentToPublicChannel")
    var choices = channels.map { ($0.id, AutoTriggerRegistry.channelName($0)) }
    if !creating, !choices.contains(where: { $0.0 == form.channelID }) {
      choices.insert((form.channelID, adminText("workflows.unavailableChannel")), at: 0)
    }
    var items: [AutoItem] = [.select(
      "channel", adminText("triggers.meta.channel"), form.channelID, choices, empty: empty
    ) { [weak self] id in self?.change { $0.channelID = id } }]
    if worksInProject {
      let help = privateTicket ? adminText("triggers.meta.privateTicketHomeHint")
        : event.map { adminText("triggers.meta.internalEventChannelHint", ["subject": $0.subject]) }
        ?? (form.type == "document_changed" ? adminText("triggers.meta.documentChannelHint")
          : adminText("triggers.meta.ticketChannelHint"))
      items.append(.notice("channel-help", help))
    }
    return items + refused("targetChannelId")
  }

  // MARK: When

  private static let presets = [
    ("hourly", "0 * * * *"), ("daily", "0 9 * * *"), ("weekdays", "0 9 * * 1-5"), ("weekly", "0 9 * * 1"),
    ("monthly", "0 9 1 * *")
  ]

  private func moment(
    _ id: String, _ label: String, _ path: WritableKeyPath<AutoTriggerForm, Date?>, optional: Bool
  ) -> [AutoItem] {
    let value = form[keyPath: path]
    var items: [AutoItem] = []
    // Showing the picker sets nothing: a first or a last run is a person's to ask for.
    if value == nil || optional {
      items.append(.toggle("use-" + id, label, value != nil) { [weak self] in
        guard let self else { return }
        let start = path == \.until ? (form.nextRun ?? Date()).addingTimeInterval(86_400) : Date() + 3_600
        change { $0[keyPath: path] = value == nil ? start : nil }
      })
    }
    if let value {
      items.append(.date(id, label, value) { [weak self] next in
        self?.change(typed: true) { $0[keyPath: path] = next }
      })
    }
    return items
  }

  private var scheduleItems: [AutoItem] {
    var items: [AutoItem] = []
    if form.type == "scheduled" {
      if creating {
        items.append(.select("schedule", adminText("triggers.fields.scheduleMode"), form.repeats ? "cron" : "once", [
          ("once", adminText("triggers.fields.oneOff")), ("cron", adminText("triggers.fields.cron"))
        ]) { [weak self] mode in self?.change { $0.repeats = mode == "cron" } })
      }
      if !form.repeats {
        return items + moment("run-at", adminText("triggers.fields.runAt"), \.nextRun, optional: false)
      }
      items += repeating
    } else if form.type == "interval" {
      items.append(typed("minutes", adminText("triggers.fields.everyNMinutes"), \.minutes))
      items += moment("first-run", adminText("triggers.fields.firstRun"), \.nextRun, optional: true)
      items += moment("until", adminText("triggers.fields.stopAfter"), \.until, optional: true)
      items.append(.notice("end-hint", adminText("triggers.fields.stopAfterHelp")))
    } else {
      return []
    }
    items.append(.toggle(
      "rolling", adminText("triggers.summary.rolling"), form.rolling, detail: adminText("triggers.fields.rollingHelp")
    ) { [weak self] in self?.change { $0.rolling.toggle() } })
    return items
  }

  private var repeating: [AutoItem] {
    let expression = form.cron.trimmingCharacters(in: .whitespaces)
    let summary = expression.isEmpty ? adminText("triggers.fields.chooseRepeat")
      : adminText("triggers.fields.runsSummary", [
        "summary": ConversationTriggerFacts.schedule(expression, zone: nil, locale: chatLocale())
      ])
    return [
      .select("preset", adminText("triggers.fields.repeats"), form.cron, Self.presets.map {
        ($0.1, Auto.word(Auto.adminKey("triggers.fields.presets." + $0.0), or: $0.0))
      }) { [weak self] cron in self?.change { $0.cron = cron } },
      .notice("summary", summary),
      typed("cron", adminText("triggers.fields.timingExpression"), \.cron, help: adminText("triggers.fields.cronHelp")),
      typed("zone", adminText("triggers.fields.timezone"), \.zone, placeholder: "Europe/London")
    ]
  }

  /// A line of the form a person types: codes and names, never corrected.
  func typed(
    _ id: String, _ label: String, _ path: WritableKeyPath<AutoTriggerForm, String>, area: Bool = false,
    placeholder: String = "", help: String? = nil, verbatim: Bool = true
  ) -> AutoItem {
    .field(id, label, AutoField(
      value: form[keyPath: path], area: area, placeholder: placeholder, detail: help, verbatim: verbatim,
      change: { [weak self] text in self?.change(typed: true) { $0[keyPath: path] = text } }))
  }

  // MARK: How it is saved

  private var repository: Bool { form.type == "webhook" && !form.workflow && form.webhook.source == "repository" }

  private var incomplete: Bool {
    let needed: [String]
    switch event?.name {
    case "board.issue_arrived": needed = ["sourceId"]
    case "clients.support_triage": needed = ["endpointId", "projectId", "boardId"]
    default: needed = []
    }
    return mailboxBlocked || needed.contains { form.values[$0]?.text.isEmpty ?? true }
  }

  private func foot(close: @escaping () -> Void) -> [AutoItem] {
    var items: [AutoItem] = []
    if reportsAlone { items.append(.notice("where", adminText("triggers.editor.reportOwn"))) }
    if repository {
      if AutoTriggerRegistry.isRepositoryRoom(channel), !form.agentID.isEmpty {
        items.append(.button("setup", adminText("triggers.repository.open"), primary: true) { [weak self] in
          guard let self else { return }
          session.open(
            "/channels/" + Auto.segment(form.channelID) + "?repositorySetup=" + Auto.query(form.agentID))
        })
      } else {
        items.append(.notice("choose-channel", adminText("triggers.repository.chooseChannel")))
      }
    } else if !(creating && isEmail) {
      items.append(typed(
        "description", adminText("triggers.editor.description"), \.description, area: true,
        placeholder: adminText("triggers.editor.notesPlaceholder"), verbatim: false))
      items.append(.toggle("enabled", adminText("triggers.editor.enabled"), form.enabled) { [weak self] in
        self?.change { $0.enabled.toggle() }
      })
    }
    if let formError, creating || held { items.append(.notice("form-error", formError, .danger)) }
    if !joinID.isEmpty {
      items.append(.button("join", adminText("triggers.emailReceived.openChannelToJoin")) { [weak self] in
        guard let self else { return }
        session.open("/channels/" + Auto.segment(joinID))
      })
    }
    if !creating, !held { items += saver.status(session, message: formError) }
    if creating, !repository {
      let busy = work.busy
      items.append(.button(
        "create", busy ? adminText("triggers.editor.creating") : adminText("triggers.editor.createTrigger"),
        primary: true, disabled: busy || incomplete
      ) { [weak self] in self?.create() })
    }
    items.append(.button(
      "close", creating ? adminText("triggers.editor.cancel") : adminText("common.close"),
      disabled: creating && work.busy
    ) { [weak self] in
      self?.saver.flush()
      close()
    })
    return items
  }
}
