import Foundation

/// A trigger while it is made or edited (`TriggerFormState`). A webhook's secret is never part of it.
struct AutoTriggerForm: Equatable {
  static let agentOnly = ["ticket_changed", "document_changed"]
  static let openEvent = "open"

  var name = ""
  var description = ""
  var prompt = ""
  var enabled = true
  /// It starts a workflow rather than waking an agent.
  var workflow = false
  var agentID = ""
  var installationID = ""
  var channelID = ""
  var type = "manual"
  /// A schedule that repeats, or one that runs once.
  var repeats = false
  var nextRun: Date?
  var firstRunEdit = 0
  var until: Date?
  var rolling = false
  var cron = ""
  var zone = TimeZone.current.identifier
  var minutes = "60"
  var events = ""
  var filter = ""
  var ticket = AutoTicketForm()
  var document = AutoDocumentForm()
  var webhook = AutoWebhookForm()
  /// A catalogue event and its settings, or `open` for event names a person types.
  var event = AutoTriggerEvent.all.first?.name ?? Self.openEvent
  var values: [String: ChatValue] = [:]
  var email: AutoEmailForm? = AutoEmailForm()
  /// Set once a person chooses it; until then the default for its type.
  var visibility: String?

  init() {}

  init(_ trigger: ChatValue, channels: [ChatValue]) {
    let config = trigger["config"]
    name = trigger["name"].text
    description = trigger["description"].text
    prompt = config["prompt"].text
    enabled = trigger["enabled"].yes
    agentID = trigger["agentId"].text
    workflow = agentID.isEmpty
    installationID = trigger["workflowInstallationId"].text
    let room = trigger["targetChannelId"].text
    channelID = channels.contains { $0.id == room } ? room : ""
    type = trigger["type"].text
    cron = config["cron"].text
    repeats = !cron.trimmingCharacters(in: .whitespaces).isEmpty
    nextRun = Self.date(trigger["nextRunAt"].text)
    until = Self.date(config["until"].text)
    rolling = config["rollingStatus"].yes
    zone = Auto.filled(config["timezone"].text) ?? zone
    if let every = Auto.number(config["interval_minutes"]) { minutes = String(Int(every)) }
    events = Auto.strings(config["events"]).joined(separator: "\n")
    if case .object = config["filter"] { filter = Auto.pretty(config["filter"]) }
    if type == "ticket_changed" {
      ticket = AutoTicketForm(config)
      ticket.projectID = trigger["scopeProjectId"].text
    }
    if type == "document_changed" { document = AutoDocumentForm(config) }
    webhook = AutoWebhookForm(config)
    event = Self.openEvent
    if type == "event", !config["event"].text.isEmpty {
      event = config["event"].text
      values = Auto.fields(config).filter { $0.key != "event" }
    }
    email = AutoEmailForm(trigger: trigger)
  }

  static func date(_ raw: String) -> Date? { raw.isEmpty ? nil : chatDate(raw) }

  /// A cadence change may move the clock while another edit is queued.
  func withCurrentFirstRun(_ saved: ChatValue, acceptedEdit: Int) -> Self {
    guard type == "interval", firstRunEdit <= acceptedEdit else { return self }
    var current = self
    current.nextRun = Self.date(saved["nextRunAt"].text)
    return current
  }

  // MARK: What is sent

  private var trimmedCron: String { cron.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var trimmedZone: String {
    Auto.filled(zone.trimmingCharacters(in: .whitespacesAndNewlines)) ?? TimeZone.current.identifier
  }

  /// The body of a create or an edit, or why the form cannot be sent. `saved` is the trigger being edited.
  func payload(saved: ChatValue?, event: String, changesVisibility: Bool, secret: String) throws -> [String: Any] {
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if title.isEmpty { throw AutoFormRefusal(adminText("triggers.errors.nameRequired"), field: "name") }
    let text = description.trimmingCharacters(in: .whitespacesAndNewlines)
    var body: [String: Any] = ["name": title, "enabled": enabled]
    if !text.isEmpty { body["description"] = text }
    switch type {
    case "scheduled": try schedule(&body, saved, changesVisibility)
    case "interval": try interval(&body, saved)
    case "webhook": try hook(&body, creating: saved == nil, secret)
    case "ticket_changed": body["config"] = try ticket.config()
    case "document_changed": body["config"] = try document.config(editing: saved != nil)
    case "event":
      if event == Self.openEvent {
        body["config"] = try openEventConfig()
      } else {
        var config = Auto.body(.object(values))
        config["event"] = event
        body["config"] = config
      }
    default: break
    }
    return body
  }

  /// Only what changed: a time shown to the minute never rewrites the saved clock.
  private func schedule(_ body: inout [String: Any], _ saved: ChatValue?, _ changesVisibility: Bool) throws {
    guard repeats else {
      guard let nextRun else {
        if saved?["done"].yes == true, changesVisibility { return }
        throw AutoFormRefusal(adminText("triggers.errors.oneOffTimeRequired"))
      }
      if nextRun != saved.flatMap({ Self.date($0["nextRunAt"].text) }) { body["nextRunAt"] = Auto.wire(nextRun) }
      return
    }
    if trimmedCron.isEmpty { throw AutoFormRefusal(adminText("triggers.fields.chooseRepeat")) }
    var config: [String: Any] = ["rollingStatus": rolling]
    let prior = saved?["config"] ?? .null
    if trimmedCron != prior["cron"].text.trimmingCharacters(in: .whitespaces) { config["cron"] = trimmedCron }
    let zone = Auto.filled(prior["timezone"].text) ?? TimeZone.current.identifier
    if saved == nil || trimmedZone != zone { config["timezone"] = trimmedZone }
    body["config"] = config
  }

  private func interval(_ body: inout [String: Any], _ saved: ChatValue?) throws {
    guard let every = Int(minutes.trimmingCharacters(in: .whitespaces)), every > 0 else {
      throw AutoFormRefusal(adminText("triggers.errors.intervalWholeMinutes"))
    }
    var config: [String: Any] = ["rollingStatus": rolling]
    let prior = saved?["config"] ?? .null
    if Auto.number(prior["interval_minutes"]) != Double(every) { config["interval_minutes"] = every }
    if until != Self.date(prior["until"].text) { config["until"] = until.map { Auto.wire($0) as Any } ?? NSNull() }
    body["config"] = config
    if let nextRun, nextRun != saved.flatMap({ Self.date($0["nextRunAt"].text) }) {
      body["nextRunAt"] = Auto.wire(nextRun)
    }
  }

  private func hook(_ body: inout [String: Any], creating: Bool, _ secret: String) throws {
    switch webhook.source {
    case "repository": throw AutoFormRefusal(adminText("triggers.repository.connect"))
    case "untrusted":
      if workflow { throw AutoFormRefusal(adminText("triggers.intake.invalid")) }
      guard creating else { return }
      body["visibility"] = "private"
      body["config"] = ["untrustedInput": try webhook.intake()]
    case "sentry":
      if workflow { throw AutoFormRefusal(adminText("triggers.sentry.invalid")) }
      body["config"] = ["sentry": try webhook.sentrySettings()]
      guard creating else { return }
      if secret.count < 16 { throw AutoFormRefusal(adminText("triggers.sentry.secretRequired")) }
      body["webhookSigningSecret"] = secret
    default: return
    }
  }

  private func openEventConfig() throws -> [String: Any] {
    let names = events.components(separatedBy: .newlines).map { $0.trimmingCharacters(in: .whitespaces) }
      .filter { !$0.isEmpty }
    if names.isEmpty { throw AutoFormRefusal(adminText("triggers.errors.eventNameRequired")) }
    var config: [String: Any] = ["events": names]
    if !filter.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty {
      guard let parsed = Auto.parse(filter) else {
        throw AutoFormRefusal(adminText("triggers.errors.eventFilterJson"))
      }
      guard case .object = parsed else { throw AutoFormRefusal(adminText("triggers.errors.eventFilterObject")) }
      config["filter"] = Auto.raw(parsed)
    }
    // The server merges what it is sent, so empty instructions take the saved ones away.
    if !workflow { config["prompt"] = prompt.trimmingCharacters(in: .whitespacesAndNewlines) }
    return config
  }
}

/// An event an agent can listen to by name (`internal-events` in the shared schemas).
struct AutoTriggerEvent {
  let name: String
  /// Its threads open in a public project channel a person picks, rather than a channel of its own.
  let inProject: Bool
  let perHour: Int?
  let perDay: Int?
  let untrusted: Bool
  let scoped: Bool
  /// What a refusal can name.
  let fields: [String]

  static let all = [
    AutoTriggerEvent(
      name: "social.page_comment", inProject: false, perHour: 12, perDay: 40, untrusted: true, scoped: true,
      fields: ["endpointId", "mode", "instructions"]),
    AutoTriggerEvent(
      name: "newsletter.activity", inProject: false, perHour: nil, perDay: nil, untrusted: false, scoped: false,
      fields: ["instructions"]),
    AutoTriggerEvent(
      name: "board.issue_arrived", inProject: true, perHour: 1, perDay: 1, untrusted: true, scoped: true,
      fields: ["projectId", "sourceId", "instructions"]),
    AutoTriggerEvent(
      name: "clients.support_triage", inProject: true, perHour: 6, perDay: 20, untrusted: true, scoped: true,
      fields: ["endpointId", "projectId", "boardId", "instructions"])
  ]

  static func named(_ name: String) -> AutoTriggerEvent? { all.first { $0.name == name } }

  var label: String { word("label", name) }
  var about: String { word("description", name) }
  var subject: String { word("subject", name) }
  var listensTo: String? {
    let text = word("listensTo", "")
    return text.isEmpty ? nil : text
  }

  func skip(_ reason: String) -> String? { Auto.filled(word("skip." + reason, "")) }

  private func word(_ key: String, _ fallback: String) -> String {
    Auto.word(Auto.adminKey("triggers.internalEvents." + name + "." + key), or: fallback)
  }
}
