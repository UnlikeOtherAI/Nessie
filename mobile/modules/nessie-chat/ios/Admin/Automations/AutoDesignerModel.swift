import CoreGraphics
import Foundation

/// The workflow on the canvas: reading it, changing it, and saving it as it changes (`useWorkflowGraphIO.ts`).
@MainActor final class AutoDesignerModel: ObservableObject {
  enum Mode { case auto, manual, overwrite }

  /// What a save would write, to tell a change from none.
  private struct Stand: Equatable {
    let name: String
    let steps: [AutoStep]
    let edges: [AutoEdge]
  }

  private static let untitled = "Untitled workflow"

  let session: AdminSession
  @Published private(set) var id: String?
  @Published private(set) var name = ""
  @Published private(set) var graph = AutoStepGraph()
  @Published private(set) var ready = false
  @Published private(set) var failed = false
  @Published private(set) var saving = false
  @Published private(set) var conflict = false
  @Published private(set) var message: String?
  @Published private(set) var error: String?
  @Published var selected: String?
  /// The settings somebody is writing as JSON do not read as JSON yet.
  @Published var unreadable = false
  /// The middle of the visible canvas, where the next step goes.
  var center = CGPoint.zero

  private var version: Int?
  private var saved: Stand?
  private var refused: Stand?
  private var retryable = false
  private var timer: Task<Void, Never>?
  private var fading: Task<Void, Never>?

  init(session: AdminSession, id: String?) {
    self.session = session
    self.id = id
  }

  private var stand: Stand {
    Stand(name: name.trimmingCharacters(in: .whitespacesAndNewlines), steps: graph.steps, edges: graph.edges)
  }

  var savable: Bool { !graph.steps.isEmpty && !stand.name.isEmpty }
  var canRetrySave: Bool {
    retryable && ready && !saving && !conflict && error != nil && stand == refused
  }
  var step: AutoStep? { graph.steps.first { $0.id == selected } }
  private var path: String { "/api/v1/workflows/" + Auto.segment(id ?? "") }

  // MARK: Reading

  func load() async {
    if ready { return }
    guard id != nil else {
      let draft = AutoStepDraft.load(session)
      name = draft?.name ?? adminText("workflows.untitledWorkflow")
      if let draft { graph = draft.graph }
      saved = stand
      ready = true
      return
    }
    await read()
  }

  /// Reads what the server has. When a canvas is already here, a failed read leaves it as it is.
  func read() async {
    guard !saving else { return }
    let kept = saved != nil
    failed = false
    ready = false
    do {
      let template = try await session.get(path)
      graph = AutoStepGraph(graph: template["graph"], triggers: template["triggers"])
      name = template["name"].text
      version = template["version"].count
      saved = stand
      refused = nil
      selected = nil
      unreadable = false
      conflict = false
      error = nil
      ready = true
    } catch {
      failed = !kept && !Task.isCancelled
      ready = kept
      if kept { self.error = adminText("workflows.loadWorkflowsError") }
    }
  }

  // MARK: Changing

  func rename(_ next: String) {
    name = next
    changed()
  }

  func edit(_ change: (inout AutoStepGraph) -> Void) {
    var next = graph
    change(&next)
    // An outcome that is gone, or stops now, takes its connection with it.
    next.edges = AutoSteps.pruned(next.edges, next.steps)
    guard next.edges != graph.edges || next.steps != graph.steps else { return }
    graph = next
    changed()
  }

  func edit(step id: String, _ change: (inout AutoStep) -> Void) {
    edit { graph in
      guard let index = graph.steps.firstIndex(where: { $0.id == id }) else { return }
      change(&graph.steps[index])
    }
  }

  /// Sets settings of a step. An empty one is taken away, so what is kept stays short.
  func patch(_ id: String, _ patch: AutoClassifier.Patch) {
    edit(step: id) { step in
      var fields = Auto.fields(step.config)
      for (key, value) in patch { fields[key] = value }
      step.config = .object(fields.filter { $0.value != .string("") && $0.value != .null })
    }
  }

  /// Places a step in the middle of the view, or one column after the step it follows.
  func add(_ source: AutoStepSource, after: (id: String, port: String?)?) {
    let previous = after.flatMap { after in graph.steps.first { $0.id == after.id } }
    var middle = center
    if let previous {
      let exit = previous.output(after?.port)
      middle = CGPoint(x: exit.x + AutoStep.gapX + AutoStep.width / 2, y: exit.y)
    }
    let place = AutoSteps.place(middle, among: graph.steps, type: source.type)
    let step = AutoStep(
      id: UUID().uuidString.lowercased(), label: source.name ?? source.label, config: source.config,
      meta: source.meta, source: source.id, type: source.type, x: place.x, y: place.y)
    edit { graph in
      graph.steps.append(step)
      guard let previous else { return }
      let edge = AutoEdge(from: previous.id, port: after?.port, target: step.id)
      if !graph.edges.contains(where: { $0.from == edge.from && $0.port == edge.port }) { graph.edges.append(edge) }
    }
    selected = step.id
  }

  func turn(_ id: String, into source: AutoStepSource) {
    edit(step: id) { step in
      step.config = source.config
      step.label = source.label
      step.meta = source.meta
      step.source = source.id
    }
  }

  func remove(_ id: String) {
    edit { graph in
      graph.edges.removeAll { $0.from == id || $0.target == id }
      graph.steps.removeAll { $0.id == id }
    }
    if selected == id { selected = nil }
  }

  /// False when the canvas has no such connection to give.
  func connect(_ edge: AutoEdge) -> Bool {
    guard AutoSteps.allows(edge, graph.edges) else { return false }
    edit { $0.edges.append(edge) }
    return true
  }

  // MARK: Saving

  private func changed() {
    if error != nil, stand != refused { error = nil }
    schedule()
  }

  private func schedule() {
    timer?.cancel()
    guard ready, stand != saved else { return }
    let wait = id == nil ? 450 : 700
    timer = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(wait))
      guard !Task.isCancelled, let self else { return }
      // settle() cancels an outstanding delay. This task is now the writer.
      self.timer = nil
      await self.settle()
    }
  }

  /// Saves what waits: a workflow of this team on the server, one nobody has created yet on this phone.
  func settle() async {
    timer?.cancel()
    guard ready, stand != saved else { return }
    if id != nil {
      if stand != refused { _ = await save(.auto) }
    } else if graph.steps.isEmpty, [Self.untitled, adminText("workflows.untitledWorkflow")].contains(stand.name) {
      AutoStepDraft.clear(session)
      saved = stand
    } else {
      AutoStepDraft.store(session, name: name, graph)
      saved = stand
      say(adminText("workflows.draftCached"))
    }
  }

  private func say(_ text: String) {
    message = text
    fading?.cancel()
    fading = Task { [weak self] in
      try? await Task.sleep(for: .milliseconds(2200))
      if !Task.isCancelled { self?.message = nil }
    }
  }

  /// The saved workflow's id. Nil when nothing was saved; `error` or `conflict` says why.
  func save(_ mode: Mode) async -> String? {
    guard ready, !saving, mode == .overwrite || !conflict else { return nil }
    timer?.cancel()
    let written = stand
    guard savable else {
      if mode != .auto { error = adminText("workflows.testRunNeedsStep") }
      return nil
    }
    error = nil
    retryable = false
    let body: [String: Any]
    do {
      if unreadable { throw AutoCanvasRefusal(message: adminText("workflows.configJsonError"), step: selected) }
      body = try graph.body(name: written.name)
    } catch {
      refused = written
      let refusal = error as? AutoCanvasRefusal
      self.error = refusal?.message ?? adminText("workflows.saveError")
      if mode != .auto, let step = refusal?.step { selected = step }
      return nil
    }
    saving = true
    defer { saving = false }
    do {
      let answer = try await send(body, mode)
      version = answer["version"].count
      saved = written
      refused = nil
      conflict = false
      if id == nil {
        AutoStepDraft.clear(session)
        id = answer.id
      }
      say(mode == .auto ? adminText("workflows.draftSaved") : adminText("workflows.workflowSaved"))
      // What changed while this was being written follows it.
      schedule()
      return answer.id
    } catch {
      refused = written
      if (error as? ChatFailure)?.code == "WORKFLOW_TEMPLATE_VERSION_CONFLICT" {
        conflict = true
      } else {
        retryable = id != nil && version != nil && mode != .overwrite && !Task.isCancelled
          && (error as? ChatFailure)?.refusedDefinitively != true
        self.error = Self.reason(error, session)
      }
      return nil
    }
  }

  private func send(_ body: [String: Any], _ mode: Mode) async throws -> ChatValue {
    guard id != nil else { return try await session.post("/api/v1/workflows", body) }
    // Keeping mine is a person's own decision to overwrite, so it names no version.
    var headers: [String: String] = [:]
    if mode != .overwrite, let version { headers["If-Match"] = String(version) }
    return try await session.api.get(path, "PUT", body, forceNetwork: true, headers: headers)
  }

  /// The most precise thing the server said about a workflow it refused (`save-error.ts`).
  private static func reason(_ error: Error, _ session: AdminSession) -> String {
    let fallback = adminText("workflows.saveError")
    guard let failure = error as? ChatFailure else { return session.errorMessage(error, fallback: fallback) }
    if failure.status == 400, failure.code != "WORKFLOW_TEMPLATE_INVALID" {
      let fields = Auto.fields(failure.details["fieldErrors"]).sorted { $0.key < $1.key }
      let said = Auto.strings(failure.details["formErrors"]) + fields.flatMap { Auto.strings($0.value) }
      if !said.isEmpty { return said.joined(separator: " ") }
      if failure.message == "Invalid request payload" { return fallback }
    }
    if failure.status == 403, failure.code == "FORBIDDEN" { return adminText("common.adminAccessRequired") }
    return session.errorMessage(error, fallback: fallback)
  }
}
