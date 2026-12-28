import Foundation

/// The version 2 designer: a team's workflows with their versions, installations and runs, and one ticket's own
/// plan (`useWorkflowV2`). Everything is one command at a time.
@MainActor final class AutoPlanModel: ObservableObject {
  struct Draft: Equatable {
    var name: String
    var id = ""
    var version = 0
    var graph: ChatValue
  }

  /// JSON that does not read, or an answer that is not the one asked for.
  private enum Refusal: Error { case json, answer }

  /// What can be done to a run in each of its states.
  static let controls: [(String, [String])] = [
    ("workflow_pause", ["pending", "waiting"]),
    ("workflow_resume", ["paused", "waiting", "reconciling"]),
    ("workflow_retry", ["failed"]),
    ("workflow_cancel", ["pending", "waiting", "paused", "failed", "reconciling"])
  ]

  let session: AdminSession
  @Published private(set) var canManage: Bool?
  @Published private(set) var busy = false
  @Published private(set) var message = ""
  @Published private(set) var mode: String
  @Published private(set) var workflows: [ChatValue] = []
  @Published private(set) var starter = AutoPlanStarters.all[0]
  @Published var draft: Draft {
    didSet { if !busy { message = "" } }
  }
  private var savedDraft: Draft?
  private var lastPublication: (id: String, version: Int)?
  @Published private(set) var installation = ""
  @Published private(set) var runID = ""
  @Published private(set) var execution: ChatValue?
  @Published private(set) var ticket: String
  @Published var plan: ChatValue?
  @Published private(set) var preview = ChatValue.null
  @Published var showsUnits = false
  /// The graph or plan somebody is writing as JSON.
  @Published var advanced: String? {
    didSet { if !busy { message = "" } }
  }
  @Published var binding = "{}"
  private var planVersion = 0
  private var begun = false

  init(session: AdminSession) {
    self.session = session
    mode = session.query["view"] == "ticket" ? "ticket" : "team"
    ticket = session.query["ticket"] ?? ""
    draft = Self.fresh(AutoPlanStarters.all[0])
  }

  private static func fresh(_ starter: String) -> Draft {
    Draft(name: AutoPlanStarters.word(starter), graph: AutoPlanStarters.graph(starter))
  }

  // MARK: What is on screen

  var isTicket: Bool { canManage == false || mode == "ticket" }
  var workflow: ChatValue? { draft.id.isEmpty ? nil : workflows.first { $0.id == draft.id } }
  private var latest: ChatValue? { workflow?["revisions"].items.first }

  // Publish carries a saved version, never the name or graph on the screen.
  var needsSaveForPublication: Bool {
    guard !isTicket, pinned == nil, !draft.id.isEmpty else { return false }
    if draft != savedDraft { return true }
    return advanced.map { $0 != Auto.pretty(draft.graph) } ?? false
  }

  var canPublish: Bool {
    guard canManage == true, !isTicket, pinned == nil, !draft.id.isEmpty, !needsSaveForPublication else {
      return false
    }
    if lastPublication?.id == draft.id, lastPublication?.version == draft.version { return false }
    return workflow?["revisions"].items.contains { $0["version"].count == draft.version } != true
  }

  var published: ChatValue? {
    let running = execution?["revisionId"].text ?? ""
    return workflow?["revisions"].items.first { $0.id == running } ?? latest
  }

  /// The run being looked at. While it is, nothing of the workflow can be changed.
  var pinned: ChatValue? {
    guard !isTicket, let execution, execution["installationId"].text == installation else { return nil }
    return execution
  }

  var issue: String? {
    published?["installations"].items.first { $0.id == installation }.flatMap { Auto.filled($0["healthIssue"].text) }
  }

  var revisions: [(String, String)] {
    workflows.flatMap { workflow in
      workflow["revisions"].items.map {
        ($0.id, workflow["name"].text + " · v" + String($0["version"].count))
      }
    }
  }

  /// The ticket's plan, while its work units are shown in place of its steps.
  var units: ChatValue? { isTicket && showsUnits ? plan : nil }
  var graph: ChatValue { isTicket ? plan?["graph"] ?? draft.graph : draft.graph }
  var diagram: ChatValue { units.map(AutoPlanGraph.units) ?? pinned?["graph"] ?? graph }
  var locked: Bool { canManage != true || pinned != nil || busy || isTicket && plan == nil }

  func change(_ next: ChatValue) {
    if locked { return }
    if let units {
      plan = AutoPlanGraph.plan(units, units: next)
    } else if isTicket, let plan {
      self.plan = Auto.setting(plan, "graph", next)
    } else {
      draft.graph = next
    }
  }

  // MARK: Commands

  private func call(_ command: String, _ args: [String: Any] = [:]) async throws -> ChatValue {
    try await session.post("/api/v1/workflows/v2/" + command, args)
  }

  private static var once: String { UUID().uuidString.lowercased() }

  private func perform(_ work: @escaping @MainActor () async throws -> Void) {
    if busy { return }
    busy = true
    message = ""
    Task {
      defer { busy = false }
      do {
        try await work()
      } catch Refusal.json {
        message = adminText("workflows.invalidJson")
      } catch {
        let refused = (error as? ChatFailure)?.code == "WORKFLOW_INVALID"
        message = refused ? adminText("workflows.editorV2.retryHint") : adminText("workflows.editorV2.unavailable")
      }
    }
  }

  private func refresh() async throws {
    workflows = try await call("workflow_list", ["version": 2]).items
  }

  private func loadDefinition(_ row: ChatValue) {
    draft = Draft(name: row["name"].text, id: row.id, version: row["version"].count, graph: row["graph"])
    savedDraft = draft
  }

  func begin() {
    if begun { return }
    begun = true
    initialise()
  }

  func initialise() {
    perform { [self] in
      let manage = try await call("workflow_capabilities_list")["canManage"].yes
      if manage { try await refresh() }
      if !ticket.isEmpty { try await readPlan(manage) }
      if manage, let requested = Auto.filled(session.query["run"]) {
        let run = try await call("workflow_run_get", ["runId": requested])
        let revision = try await call("workflow_revision_get", ["revisionId": run["revisionId"].text])
        loadDefinition(try await call("workflow_get", ["definitionId": revision["definitionId"].text]))
        installation = run["installationId"].text
        runID = run.id
        execution = run
      }
      // Until every requested read succeeds, keep Retry in place of the starter.
      canManage = manage
    }
  }

  // MARK: The team's workflows

  func choose(mode next: String) {
    mode = next
    advanced = nil
    message = ""
  }

  /// A workflow of the team, or a starter by its name.
  func choose(workflow value: String) {
    perform { [self] in
      if AutoPlanStarters.all.contains(value) {
        starter = value
        savedDraft = nil
        draft = Self.fresh(value)
      } else {
        loadDefinition(try await call("workflow_get", ["definitionId": value]))
      }
      installation = latest?["installations"].items.first?.id ?? ""
      binding = "{}"
      execution = nil
      runID = ""
      advanced = nil
      plan = nil
      preview = .null
    }
  }

  func choose(installation next: String) {
    installation = next
    binding = "{}"
    runID = ""
    execution = nil
  }

  func choose(run next: String) {
    runID = next
    execution = nil
  }

  func save() {
    perform { [self] in
      guard canManage == true, pinned == nil else { return }
      if isTicket { try await savePlan() } else { try await saveGraph() }
      advanced = nil
      message = adminText("workflows.savedWorkflow")
    }
  }

  private func written(_ value: ChatValue) throws -> ChatValue {
    guard let advanced else { return value }
    guard let next = Auto.parse(advanced), case .object = next else { throw Refusal.json }
    return next
  }

  private func saveGraph() async throws {
    var args: [String: Any] = [
      "name": draft.name, "graph": Auto.body(try written(graph)), "idempotencyKey": Self.once
    ]
    if !draft.id.isEmpty {
      args["definitionId"] = draft.id
      args["expectedVersion"] = draft.version
    }
    loadDefinition(try await call(draft.id.isEmpty ? "workflow_create" : "workflow_update", args))
    try await refresh()
  }

  func publish() {
    perform { [self] in
      guard canPublish else { return }
      _ = try await call("workflow_publish", [
        "definitionId": draft.id, "expectedVersion": draft.version, "idempotencyKey": Self.once
      ])
      lastPublication = (draft.id, draft.version)
      installation = ""
      try await refresh()
    }
  }

  func install() {
    perform { [self] in
      guard canManage == true, let published, pinned == nil else { return }
      let saved = try await call("workflow_install", ["revisionId": published.id, "idempotencyKey": Self.once])
      try await refresh()
      installation = saved.id
    }
  }

  /// Lets the workflow run with this person's own access when nobody is there, or takes that back.
  func grant(_ accept: Bool) {
    perform { [self] in
      guard canManage == true, !installation.isEmpty else { return }
      _ = try await call("grants/decision", ["installationId": installation, "accept": accept])
      try await refresh()
      message = accept ? adminText("workflows.active") : adminText("workflows.v2.revoke")
    }
  }

  func bind() {
    perform { [self] in
      guard canManage == true, !installation.isEmpty, pinned == nil else { return }
      guard let selector = Auto.parse(binding), case .object = selector else { throw Refusal.json }
      _ = try await call("workflow_binding_set", [
        "installationId": installation, "selector": Auto.body(selector), "idempotencyKey": Self.once
      ])
      message = adminText("workflows.savedWorkflow")
    }
  }

  // MARK: Runs

  func start() {
    perform { [self] in
      guard canManage == true, !installation.isEmpty, pinned == nil else { return }
      var args: [String: Any] = ["installationId": installation, "idempotencyKey": Self.once]
      if !ticket.isEmpty { args["ticketId"] = ticket }
      runID = try await call("workflow_run", args).id
      execution = nil
      message = adminText("workflows.v2.pending")
    }
  }

  func readRun() {
    perform { [self] in
      guard canManage == true, !installation.isEmpty, !runID.isEmpty else { return }
      let run = try await call("workflow_run_get", ["runId": runID])
      guard run["installationId"].text == installation else { throw Refusal.answer }
      execution = run
    }
  }

  func closeRun() {
    execution = nil
    choose(installation: latest?["installations"].items.first?.id ?? "")
  }

  func control(_ command: String) {
    perform { [self] in
      guard canManage == true, let pinned else { return }
      let receipt = try await call(command, [
        "runId": pinned.id, "expectedVersion": pinned["version"].count, "idempotencyKey": Self.once
      ])
      execution = AutoPlanGraph.patched(pinned, ["status": receipt["status"], "version": receipt["version"]])
      execution = try await call("workflow_run_get", ["runId": pinned.id])
    }
  }

  func decide(_ node: String, _ outcome: String) {
    perform { [self] in
      guard canManage == true, let pinned, pinned["status"].text == "waiting" else { return }
      _ = try await call("approvals/decision", [
        "runId": pinned.id, "nodeId": node, "outcome": outcome, "expectedVersion": pinned["version"].count
      ])
      execution = try await call("workflow_run_get", ["runId": pinned.id])
    }
  }

  // MARK: One ticket's plan

  func choose(ticket next: String) {
    ticket = next
    preview = .null
    plan = nil
    advanced = nil
  }

  func loadPlan() {
    perform { [self] in try await readPlan(canManage == true) }
  }

  private func readPlan(_ manage: Bool) async throws {
    let live: ChatValue = try await manage ? call("workflow_context_preview", ["ticketId": ticket]) : .null
    let saved = try await call("workflow_plan_get", ["ticketId": ticket])
    preview = live
    planVersion = saved["version"].count
    if saved["plan"] != .null {
      plan = saved["plan"]
    } else if manage {
      plan = .object([
        "ticketId": .string(ticket), "revisionId": .string(published?.id ?? ""), "graph": draft.graph,
        "dependencies": .array([]), "workUnits": .array([])
      ])
    } else {
      plan = nil
      message = adminText("workflows.editorV2.noPlan")
    }
  }

  private func savePlan() async throws {
    guard let plan else { throw Refusal.answer }
    let next = try written(plan)
    guard next["ticketId"].text == ticket else { throw Refusal.answer }
    let saved = try await call("workflow_plan_update", [
      "plan": Auto.body(next), "expectedVersion": planVersion, "idempotencyKey": Self.once
    ])
    planVersion = saved["version"].count
    self.plan = next
  }

  func load(revision: String) {
    if revision.isEmpty { return }
    perform { [self] in
      guard canManage == true, let plan else { return }
      let found = try await call("workflow_revision_get", ["revisionId": revision])
      self.plan = AutoPlanGraph.patched(plan, ["revisionId": .string(revision), "graph": found["graph"]])
      advanced = nil
    }
  }
}
