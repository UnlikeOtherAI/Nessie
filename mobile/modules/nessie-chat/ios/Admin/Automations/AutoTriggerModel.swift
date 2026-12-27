import Combine
import SwiftUI

/// One trigger being made or edited (`useTriggerEditor`): its form, what the form reads, and how it is saved.
/// A saved trigger saves as it changes; a new one is created with a button.
@MainActor final class AutoTriggerModel: ObservableObject {
  let session: AdminSession
  let registry: AutoTriggerRegistry
  let target: AutoTriggerTarget?
  let creating: Bool
  let saver = AutoSaver()
  let work = AutoWork()
  let boards = AutoQuery()
  let types = AutoQuery()
  let sources = AutoQuery()
  let endpoints = AutoQuery()
  let spaces = AutoQuery()
  let space = AutoQuery()
  let pages = AutoQuery()
  let mailboxes = AutoQuery()
  let mailRouting = AutoQuery()
  let tools = AutoQuery()
  let rules = AutoQuery()
  let epics = AutoQuery()
  let epic = AutoQuery()

  @Published var form = AutoTriggerForm()
  @Published private(set) var trigger: ChatValue?
  private(set) var acceptedFirstRunEdit = 0
  @Published private(set) var ready = false
  @Published var errors: [String: String] = [:]
  @Published var formError: String?
  /// The room a person must join before an email can be posted there.
  @Published var joinID = ""
  /// The form breaks a rule, so nothing was sent.
  @Published private(set) var held = false
  /// Typed secrets live here only while the editor is open.
  @Published var secret = ""
  @Published var secretError: String?
  @Published var secretResult: String?
  @Published private(set) var reconnect: String?
  // What the pickers are filtered by.
  @Published var pageFilter = ""
  @Published var labelDraft = ""
  @Published var epicRoute: Int?
  @Published var epicText = ""
  var finished: (ChatValue) -> Void = { _ in }
  var close: () -> Void = {}
  private var links: [AnyCancellable] = []

  init(session: AdminSession, registry: AutoTriggerRegistry, trigger: ChatValue?, target: AutoTriggerTarget?) {
    self.session = session
    self.registry = registry
    self.trigger = trigger
    self.target = target
    creating = trigger == nil
    let reads = [
      boards, types, sources, endpoints, spaces, space, pages, mailboxes, mailRouting, tools, rules, epics, epic
    ]
    links = (reads.map { $0.objectWillChange } + [saver.objectWillChange, work.objectWillChange]).map { change in
      change.sink { [weak self] _ in self?.objectWillChange.send() }
    }
  }

  /// Fills the form once the names it chooses from are here.
  func begin() {
    guard registry.loaded, !ready else { return }
    if let trigger {
      form = AutoTriggerForm(trigger, channels: registry.channels)
    } else {
      form = AutoTriggerForm()
      form.workflow = target.map { $0.agentID.isEmpty } ?? !registry.installations.isEmpty
      if registry.agents.isEmpty, !registry.installations.isEmpty { form.workflow = true }
      form.agentID = Auto.filled(target?.agentID) ?? Self.first(registry.agents)
      form.installationID = Auto.filled(target?.installationID) ?? registry.installations.first?.id ?? ""
      form.channelID = target?.channelID ?? ""
      form.name = target?.name ?? ""
      if let document = target?.document {
        form.type = "document_changed"
        form.document = document
      }
    }
    ready = true
    settle()
  }

  private static func first(_ agents: [ChatValue]) -> String {
    (agents.first { !$0["channelIds"].items.isEmpty } ?? agents.first)?.id ?? ""
  }

  // MARK: What the form means

  var pinned: AutoTriggerTarget? { target?.locked == true ? target : nil }
  var agent: ChatValue? { form.workflow ? nil : registry.agent(form.agentID) }
  var assistant: Bool { agent?["agentKind"].text == "personal_assistant" }
  var agentName: String { agent.map(AutoTriggerRegistry.agentName) ?? "" }
  var isEmail: Bool { form.type == "event" && !form.workflow && form.email != nil }
  /// The catalogue is an ordinary agent's.
  var catalogueOffered: Bool { form.type == "event" && !form.workflow && !assistant }
  var event: AutoTriggerEvent? { catalogueOffered && !isEmail ? AutoTriggerEvent.named(form.event) : nil }
  var ownsChannel: Bool { event.map { !$0.inProject } ?? false }
  var worksInProject: Bool { AutoTriggerForm.agentOnly.contains(form.type) || event?.inProject == true }
  var privateTicket: Bool { form.type == "ticket_changed" && agent?["visibility"].text == "private" }
  /// An email an agent answers belongs to Clients: it posts nowhere.
  var clientsEmail: Bool { isEmail && !assistant && form.email?.behavior != "review" }
  var channel: ChatValue? { registry.channel(form.channelID) }
  var signed: Bool { trigger?["hasWebhookSigningSecret"].yes == true }

  var targetPinned: Bool {
    !creating || pinned != nil || registry.installations.isEmpty || registry.agents.isEmpty
  }

  var eligibleAgents: [ChatValue] {
    guard AutoTriggerForm.agentOnly.contains(form.type) else { return registry.agents }
    return registry.agents.filter { $0["agentKind"].text != "personal_assistant" }
  }

  /// The rooms this trigger may report in: the agent's own, and for project work its public project channels.
  var channels: [ChatValue] {
    let bound = Set(Auto.strings(agent?["channelIds"] ?? .null))
    return registry.channels.filter { room in
      guard bound.contains(room.id) else { return false }
      if privateTicket {
        return room["type"].text == "dm" && room["visibility"].text == "private" && !room["isGroupDm"].yes
      }
      return !worksInProject || AutoTriggerRegistry.isProjectRoom(room)
    }
  }

  var visibilityIsChosen: Bool {
    guard let agent, !assistant, agent["visibility"].text != "private" else { return false }
    let source = form.webhook.source
    switch form.type {
    case "manual", "scheduled", "interval": return true
    case "event": return form.email == nil && form.event == AutoTriggerForm.openEvent
    case "webhook": return source == "generic"
    default: return false
    }
  }

  var visibility: String {
    if let chosen = form.visibility { return chosen }
    if let trigger { return Auto.filled(trigger["visibility"].text) ?? "team" }
    return ["scheduled", "interval"].contains(form.type) ? "private" : "team"
  }

  /// A team webhook with a signature becomes private only with a new secret.
  var convertsSigned: Bool { convertsWebhook && signed }
  private var convertsWebhook: Bool {
    guard let trigger, visibilityIsChosen else { return false }
    return trigger["type"].text == "webhook" && trigger["visibility"].text == "team" && form.visibility == "private"
  }

  /// A standing trigger set up in a person's own chat with an agent reports in a conversation of its own.
  var reportsAlone: Bool {
    guard creating, !form.workflow, !clientsEmail else { return false }
    guard let channel, channel["type"].text == "dm", !channel["isGroupDm"].yes else { return false }
    switch form.type {
    case "scheduled": return form.repeats
    case "interval": return true
    case "event": return isEmail || event == nil
    case "webhook": return form.webhook.source != "untrusted"
    default: return false
    }
  }

  // MARK: Addresses the form reads

  private static let projects = "/api/v1/tasks/projects/"

  var workProject: String {
    switch form.type {
    case "ticket_changed": return privateTicket ? form.ticket.projectID : channel?["projectId"].text ?? ""
    case "webhook": return form.webhook.source == "sentry" ? form.webhook.sentry["projectId"].text : ""
    case "event": return event?.inProject == true ? form.values["projectId"]?.text ?? "" : ""
    default: return ""
    }
  }

  private var workBoard: String {
    let id = form.type == "ticket_changed" ? form.ticket.boardID : form.webhook.sentry["boardId"].text
    return boardRows.contains { $0.id == id } ? id : ""
  }

  var boardsPath: String? {
    workProject.isEmpty ? nil : Self.projects + Auto.segment(workProject) + "/boards"
  }
  var boardRows: [ChatValue] { boards.rows(boardsPath) }
  var typesPath: String? {
    guard ["ticket_changed", "webhook"].contains(form.type), let boardsPath, !workBoard.isEmpty else { return nil }
    return boardsPath + "/" + Auto.segment(workBoard) + "/types"
  }
  var typeRows: [ChatValue] { types.value(typesPath)?["types"].items ?? [] }
  var sourcesPath: String? {
    guard !workProject.isEmpty else { return nil }
    let base = Self.projects + Auto.segment(workProject) + "/sources"
    if event?.name == "board.issue_arrived" { return base }
    guard form.type == "ticket_changed", !workBoard.isEmpty else { return nil }
    return base + "?boardId=" + Auto.query(workBoard)
  }
  var endpointsPath: String? {
    ["social.page_comment", "clients.support_triage"].contains(event?.name ?? "") ? "/api/v1/comms/endpoints" : nil
  }
  var spacesPath: String? {
    guard form.type == "document_changed", let project = Auto.filled(channel?["projectId"].text) else { return nil }
    return "/api/v1/knowledge/spaces?limit=100&projectId=" + Auto.query(project)
  }
  private var spaceBase: String? {
    guard form.type == "document_changed", !form.document.spaceID.isEmpty else { return nil }
    return "/api/v1/knowledge/spaces/" + Auto.segment(form.document.spaceID)
  }
  var spacePath: String? {
    guard spaces.value(spacesPath) != nil, !spaces.rows(spacesPath).contains(where: { $0.id == form.document.spaceID })
    else { return nil }
    return spaceBase
  }
  var pagesPath: String? { spaceBase.map { $0 + "/page-summaries" } }
  var mailboxesPath: String? {
    guard isEmail, !form.agentID.isEmpty else { return nil }
    return "/api/v1/workflows/agents/" + Auto.segment(form.agentID) + "/email-trigger-options"
  }
  var research: ChatValue? { form.ticket.research.flatMap { $0 == .null ? nil : $0 } }
  var toolsPath: String? {
    guard form.type == "ticket_changed", research != nil, !form.agentID.isEmpty else { return nil }
    return "/api/v1/integrations/products/deep-crm/agent-tools?agentId=" + Auto.query(form.agentID)
  }
  var rulesPath: String? {
    guard form.type == "ticket_changed", let id = Auto.filled(research?["coordinatorAgentId"].text) else { return nil }
    return "/api/v1/workflows/agents/" + Auto.segment(id) + "/triggers?state=live"
  }
  var epicsPath: String? {
    guard epicRoute != nil, form.type == "webhook", !workBoard.isEmpty else { return nil }
    return "/api/v1/tasks/search?isEpic=true&limit=25&boardId=" + Auto.query(workBoard)
      + (epicText.isEmpty ? "" : "&query=" + Auto.query(epicText.trimmingCharacters(in: .whitespaces)))
  }
  var epicPath: String? {
    guard let epicRoute, let route = self.route(epicRoute), !route["epicId"].text.isEmpty else { return nil }
    return "/api/v1/tasks/" + Auto.segment(route["epicId"].text)
  }

  func route(_ index: Int) -> ChatValue? {
    let routes = form.webhook.sentry["routes"].items
    return routes.indices.contains(index) ? routes[index] : nil
  }

  // MARK: Changes

  /// A person's change: it saves a trigger that exists.
  func change(typed: Bool = false, _ edit: (inout AutoTriggerForm) -> Void) {
    let previous = form.nextRun
    edit(&form)
    if form.nextRun != previous { form.firstRunEdit += 1 }
    settle()
    guard !creating else { return }
    let sent = form
    // The saver keeps the editor until this is written, also after the sheet has closed.
    saver.save(typed: typed) { try await self.save(sent, secret: "") }
  }

  /// What the form corrects by itself rides along with the person's next change.
  func settle() {
    guard ready else { return }
    var next = form
    if creating, pinned == nil {
      if registry.installations.isEmpty {
        next.workflow = false
      } else if registry.agents.isEmpty {
        next.workflow = true
      }
    }
    if next.workflow, AutoTriggerForm.agentOnly.contains(next.type) { next.type = "manual" }
    if next.workflow {
      if creating, pinned?.installationID.isEmpty ?? true,
        !registry.installations.contains(where: { $0.id == next.installationID }) {
        next.installationID = registry.installations.first?.id ?? ""
      }
    } else if creating, pinned?.agentID.isEmpty ?? true, !eligibleAgents.contains(where: { $0.id == next.agentID }) {
      next.agentID = Self.first(eligibleAgents)
    }
    if next != form { form = next }
    if !form.workflow, !channels.contains(where: { $0.id == form.channelID }) {
      form.channelID = channels.first?.id ?? ""
    }
    settleTicket()
    settleSentry()
    settleDocument()
  }

  private func settleTicket() {
    guard form.type == "ticket_changed" else { return }
    let usual = boardRows.first(where: { $0["isDefault"].yes }) ?? boardRows.first
    if let usual, !boardRows.contains(where: { $0.id == form.ticket.boardID }) { chooseBoard(usual) }
    let ticket = form.ticket
    if privateTicket, !(ticket.admission.isEmpty && ticket.onAssignment && ticket.pickup.isEmpty) {
      form.ticket.admission = ""
      form.ticket.onAssignment = true
      form.ticket.pickup = []
    }
  }

  /// Another board: its own columns and types, with its work starting where work usually does.
  func chooseBoard(_ board: ChatValue) {
    let start = privateTicket || form.ticket.admission == "manual" ? [] : board["columns"].items
      .filter { $0["category"].text == "in_progress" }.map(\.id)
    form.ticket.boardID = board.id
    form.ticket.research = .null
    form.ticket.types = []
    form.ticket.endColumns = []
    form.ticket.pickup = start
  }

  private func settleSentry() {
    guard form.type == "webhook", form.webhook.source == "sentry" else { return }
    let sentry = form.webhook.sentry
    if !boardRows.isEmpty, !boardRows.contains(where: { $0.id == sentry["boardId"].text }),
      let board = boardRows.first(where: { $0["isDefault"].yes && $0["managedSourceId"].text.isEmpty }) {
      form.webhook.sentry = AutoTriggerModel.placed(sentry, ["boardId": board.id])
    } else if sentry["bugTypeId"].text.isEmpty,
      let bug = typeRows.first(where: { $0["systemNameKey"].text == "bug" && $0["role"].text == "standard" }) {
      form.webhook.sentry = Auto.setting(sentry, "bugTypeId", .string(bug.id))
    }
  }

  /// Sentry's settings on another project or board, whose types and epics are its own.
  static func placed(_ settings: ChatValue, _ values: [String: String]) -> ChatValue {
    var next = settings
    for (key, value) in values { next = Auto.setting(next, key, .string(value)) }
    next = Auto.setting(next, "bugTypeId", .string(""))
    let routes = settings["routes"].items.map { Auto.setting($0, "epicId", .string("")) }
    return Auto.setting(next, "routes", .array(routes))
  }

  private func settleDocument() {
    guard form.type == "document_changed", let listed = spaces.value(spacesPath)?.items else { return }
    let current = form.document.spaceID
    if !current.isEmpty {
      if listed.contains(where: { $0.id == current }) { return }
      guard let known = space.value(spacePath), known.id == current,
        known["projectId"].text != channel?["projectId"].text else { return }
    }
    let first = listed.first { $0["metadata"]["projectDocuments"].yes }
      ?? listed.first { Self.narrower($0) == nil } ?? listed.first
    guard let next = first?.id, next != current else { return }
    form.document.spaceID = next
    form.document.folderID = ""
    form.document.pages = []
  }

  /// Why fewer people read a space than the trigger's channel, or nil when everybody there does.
  static func narrower(_ space: ChatValue) -> String? {
    if space["sensitivityTier"].text == "restricted" {
      return adminText("triggers.document.spaceRestriction.restricted")
    }
    if !space["ownerAgentId"].text.isEmpty || !space["privateToAgentId"].text.isEmpty {
      return adminText("triggers.document.spaceRestriction.agentOwned")
    }
    let shown = space["visibility"].text
    if shown == "project" || shown == "organization" { return nil }
    let audience = Auto.word(
      Auto.adminKey("triggers.document.visibility." + (shown == "private" ? "owner" : shown)), or: shown)
    return adminText("triggers.document.spaceRestriction.visibility", ["audience": audience])
  }

  // MARK: Saved state, written by `AutoTriggerSave`

  func show(_ refusal: AutoFormRefusal) {
    held = !creating
    errors = [:]
    formError = nil
    if let field = refusal.field { errors[field] = refusal.message } else { formError = refusal.message }
  }

  func settled(_ saved: ChatValue?, firstRunEdit: Int, reconnect: String?) {
    held = false
    errors = [:]
    formError = nil
    joinID = ""
    if let saved {
      trigger = saved
      acceptedFirstRunEdit = firstRunEdit
      let current = form.withCurrentFirstRun(saved, acceptedEdit: firstRunEdit)
      if current != form { form = current }
    }
    if let reconnect { self.reconnect = reconnect }
    if saved?["visibility"].text == "team" { self.reconnect = nil }
  }

  func trying() { held = false }
}
