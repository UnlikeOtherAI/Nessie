import Foundation

/// A workflow as its canvas holds it, read from the saved template and written back to it
/// (`template-parsing.ts`, `graph-serialization.ts`, `validate-nodes.ts`).
struct AutoStepGraph {
  var steps: [AutoStep] = []
  var edges: [AutoEdge] = []
  /// Steps this canvas cannot draw, kept as they are.
  var kept: [ChatValue] = []
  /// The order the template was loaded in.
  var order: [String] = []

  static let triggerTypes = ["event", "interval", "manual", "scheduled", "webhook"]
  private static let column = AutoStep.width + AutoStep.gapX

  static func triggerWord(_ type: String) -> String {
    Auto.word(Auto.adminKey("workflows.triggerType." + type), or: type)
  }

  private static func type(_ saved: String) -> String? {
    switch saved {
    case "agent", "agent_task": return "agent"
    case "tool", "tool_call": return "tool"
    case "transform", "trigger": return saved
    case "classify": return "classifier"
    default: return nil
    }
  }

  private static func trimmed(_ value: ChatValue) -> String? {
    Auto.filled(value.text.trimmingCharacters(in: .whitespacesAndNewlines))
  }

  private static func position(_ value: ChatValue) -> (x: Double, y: Double)? {
    guard let x = Auto.number(value["x"]), let y = Auto.number(value["y"]) else { return nil }
    return (x, y)
  }

  init() {}

  // MARK: Reading

  init(graph: ChatValue, triggers: ChatValue) {
    let saved = graph["steps"].items
    order = saved.map(\.id)
    kept = saved.filter { Self.type($0["type"].text) == nil }
    var next = (x: 0.0, y: 0.0)
    for step in saved {
      guard let type = Self.type(step["type"].text) else { continue }
      // A step without a place of its own follows the one before it.
      let place = Self.position(step["input"]["workflowDesigner"]["position"]) ?? next
      next = (place.x + Self.column, place.y)
      steps.append(Self.step(step, type, place))
    }
    let forks = saved.contains { $0["type"].text == "classify" }
    if forks {
      edges = Self.tree(saved, Set(steps.map(\.id)))
      let unplaced = saved.allSatisfy { Self.position($0["input"]["workflowDesigner"]["position"]) == nil }
      if unplaced { steps = AutoSteps.laidOut(steps, edges) }
    } else {
      edges = Self.drawn(saved, steps)
    }
    let markers = triggers.items.filter { !Self.kind($0).isEmpty }
    let named = markers.map { ($0, Auto.filled($0.id) ?? UUID().uuidString.lowercased()) }
    steps += Self.markers(named, steps)
    let known = Set(steps.map(\.id))
    for (marker, id) in named {
      for target in Auto.strings(marker["targetNodeIds"]) where known.contains(target) {
        edges.append(AutoEdge(from: id, target: target))
      }
    }
  }

  private static func step(_ saved: ChatValue, _ type: String, _ place: (x: Double, y: Double)) -> AutoStep {
    let designer = saved["input"]["workflowDesigner"]
    let input = Auto.fields(saved["input"]).filter { $0.key != "workflowDesigner" }
    var config = ChatValue.object(input)
    if input.isEmpty { config = .object(Auto.fields(designer["config"])) }
    let source: String
    switch type {
    case "agent": source = Auto.filled(config["agentId"].text) ?? saved.id
    case "tool": source = Auto.filled(config["toolName"].text) ?? saved.id
    case "transform": source = "transform"
    case "classifier": source = "classify"
    default: source = saved.id
    }
    return AutoStep(
      id: saved.id, label: trimmed(saved["title"]) ?? adminText("workflows.untitledNode"), config: config,
      meta: Auto.filled(designer["meta"].text),
      source: Auto.filled(designer["sourceId"].text) ?? source, type: type, when: Auto.filled(saved["when"].text),
      x: place.x, y: place.y)
  }

  private static func branch(_ step: ChatValue) -> ChatValue? {
    let branch = step["branch"]
    return branch["outcome"].text.isEmpty || branch["step"].text.isEmpty ? nil
      : .object(["outcome": branch["outcome"], "step": branch["step"]])
  }

  /// A classifier's paths come from the steps themselves, the facts the runner uses, never from the layout.
  private static func tree(_ saved: [ChatValue], _ known: Set<String>) -> [AutoEdge] {
    var last: [String: String] = [:]
    var edges: [AutoEdge] = []
    for step in saved where known.contains(step.id) {
      let branch = Self.branch(step)
      let (parent, outcome) = (branch?["step"].text ?? "", branch?["outcome"].text ?? "")
      let path = parent + "\n" + outcome
      if let previous = last[path] {
        edges.append(AutoEdge(from: previous, target: step.id))
      } else if known.contains(parent) {
        edges.append(AutoEdge(from: parent, port: outcome, target: step.id))
      }
      last[path] = step.id
    }
    return edges
  }

  /// What the author drew, and the saved sequence wherever nothing was drawn.
  private static func drawn(_ saved: [ChatValue], _ steps: [AutoStep]) -> [AutoEdge] {
    let known = Set(steps.map(\.id))
    var edges = saved.filter { known.contains($0.id) }.flatMap { step in
      Auto.strings(step["input"]["workflowDesigner"]["outgoingNodeIds"]).filter(known.contains)
        .map { AutoEdge(from: step.id, target: $0) }
    }
    let leaving = Set(edges.map(\.from))
    let entering = Set(edges.map(\.target))
    for (step, next) in zip(steps, steps.dropFirst())
    where !leaving.contains(step.id) && !entering.contains(next.id) {
      edges.append(AutoEdge(from: step.id, target: next.id))
    }
    return edges
  }

  private static func kind(_ trigger: ChatValue) -> String {
    Auto.filled(trigger["type"].text) ?? Auto.filled(trigger["sourceId"].text) ?? trigger["config"]["type"].text
  }

  /// Triggers are labelled entries: their schedules live with the installation.
  private static func markers(_ named: [(ChatValue, String)], _ steps: [AutoStep]) -> [AutoStep] {
    var rows: [String: Int] = [:]
    return named.map { trigger, id in
      let type = kind(trigger)
      let place: (x: Double, y: Double)
      if let saved = position(trigger["position"]) {
        place = saved
      } else {
        let targets = Auto.strings(trigger["targetNodeIds"])
        let target = steps.first { targets.contains($0.id) } ?? steps.first
        let row = rows[target?.id ?? ""] ?? 0
        rows[target?.id ?? ""] = row + 1
        place = (
          (target?.x ?? column) - column, (target?.y ?? 0) + Double(row) * (AutoStep.base + AutoStep.gapY))
      }
      var config = Auto.fields(trigger["config"])
      for key in ["description", "nextRunAt", "enabled"] where trigger[key] != .null { config[key] = trigger[key] }
      config["type"] = .string(type)
      let word = triggerTypes.contains(type) ? triggerWord(type) : adminText("workflows.untitledTrigger")
      return AutoStep(
        id: id, label: trimmed(trigger["title"]) ?? trimmed(trigger["name"]) ?? word, config: .object(config),
        meta: Auto.filled(trigger["meta"].text) ?? type, source: Auto.filled(trigger["sourceId"].text) ?? type,
        type: "trigger", x: place.x, y: place.y)
    }
  }

  // MARK: Writing

  /// The first thing that would be refused, and at which step.
  private func check() throws {
    let work = steps.filter { $0.type != "trigger" }
    if work.isEmpty, kept.isEmpty { throw AutoCanvasRefusal(message: adminText("workflows.testRunNeedsStep")) }
    for step in work {
      var problem: String?
      if step.type == "transform" {
        let expression = step.config["expression"].text.trimmingCharacters(in: .whitespacesAndNewlines)
        problem = expression.isEmpty ? adminText("workflows.expressionRequired") : AutoJMESPath.problem(expression)
      } else if step.type == "classifier" {
        problem = AutoClassifier.problems(step.config).first.map(AutoClassifier.problem)
      }
      if let problem { throw AutoCanvasRefusal(message: step.label + ": " + problem, step: step.id) }
    }
  }

  func body(name: String) throws -> [String: Any] {
    try check()
    return ["graph": ["steps": try written().map(Auto.raw)], "name": name, "triggers": triggers()]
  }

  private func written() throws -> [ChatValue] {
    let work = steps.filter { $0.type != "trigger" }
    let known = Set(steps.map(\.id))
    let drawn = edges.filter { known.contains($0.from) && known.contains($0.target) }
    let loose = work.first { step in
      !order.contains(step.id) && !drawn.contains { $0.from == step.id || $0.target == step.id }
    }
    if let loose, work.count > 1 {
      throw AutoCanvasRefusal(
        message: adminText("workflows.canvasError.disconnectedNamed", ["name": loose.label]), step: loose.id)
    }
    var ordered = work
    var branches: [String: ChatValue] = [:]
    switch AutoSteps.shape(work, drawn) {
    case .empty: break
    case .tree(let run, let taken): (ordered, branches) = (run, taken)
    case .broken(let refusal):
      // A loaded sequence nobody has wired keeps the order it was saved in.
      guard drawn.isEmpty, work.allSatisfy({ order.contains($0.id) }) else { throw refusal }
      ordered = work.sorted { (order.firstIndex(of: $0.id) ?? 0) < (order.firstIndex(of: $1.id) ?? 0) }
    }
    return spliced(ordered.map { written($0, branches[$0.id]) })
  }

  /// A step this canvas cannot draw goes back right after the step it followed.
  private func spliced(_ steps: [ChatValue]) -> [ChatValue] {
    let known = Set(steps.map(\.id))
    var after: [String: [ChatValue]] = [:]
    var anchor = ""
    for id in order {
      if known.contains(id) {
        anchor = id
      } else if let step = kept.first(where: { $0.id == id }) {
        after[anchor, default: []].append(step)
      }
    }
    return (after[""] ?? []) + steps.flatMap { [$0] + (after[$0.id] ?? []) }
  }

  private func written(_ step: AutoStep, _ branch: ChatValue?) -> ChatValue {
    var config = Auto.fields(step.config)
    var runs = step.type
    switch step.type {
    case "agent":
      runs = "agent_task"
      if Self.trimmed(step.config["agentId"]) == nil { config["agentId"] = .string(step.source) }
    case "tool":
      runs = "tool_call"
      if Self.trimmed(step.config["toolName"]) == nil { config["toolName"] = .string(step.source) }
    case "classifier": runs = "classify"
    default: if Self.trimmed(step.config["type"]) == nil { config["type"] = .string(step.source) }
    }
    var designer: [String: ChatValue] = [
      "config": .object(config), "outgoingNodeIds": .array(targets(step)), "position": place(step),
      "sourceId": .string(step.source)
    ]
    if let meta = step.meta { designer["meta"] = .string(meta) }
    var input = config
    input["workflowDesigner"] = .object(designer)
    var saved: [String: ChatValue] = [
      "id": .string(step.id), "input": .object(input), "title": .string(step.label), "type": .string(runs)
    ]
    if let branch { saved["branch"] = branch }
    if let when = step.when { saved["when"] = .string(when) }
    return .object(saved)
  }

  private func targets(_ step: AutoStep) -> [ChatValue] {
    edges.filter { $0.from == step.id }.map { .string($0.target) }
  }

  private func place(_ step: AutoStep) -> ChatValue {
    .object(["x": .number(step.x.rounded()), "y": .number(step.y.rounded())])
  }

  private func triggers() -> [Any] {
    steps.filter { $0.type == "trigger" }.map { step in
      var marker: [String: ChatValue] = [
        "config": .object([:]), "id": .string(step.id), "name": .string(step.label), "position": place(step),
        "sourceId": .string(step.source), "targetNodeIds": .array(targets(step)), "title": .string(step.label),
        "type": .string(step.source)
      ]
      if let meta = step.meta { marker["meta"] = .string(meta) }
      return Auto.raw(.object(marker))
    }
  }
}

/// A workflow somebody has started and not created yet, kept on this phone for its own person and team.
enum AutoStepDraft {
  @MainActor private static func key(_ session: AdminSession) -> String {
    PersonStore.key(
      "workflow-designer.draft." + session.viewer.organizationID + "." + session.viewer.teamID,
      user: session.viewer.userID)
  }

  @MainActor static func load(_ session: AdminSession) -> (name: String, graph: AutoStepGraph)? {
    guard let text = UserDefaults.standard.string(forKey: key(session)), let saved = Auto.parse(text) else {
      return nil
    }
    var graph = AutoStepGraph()
    graph.steps = saved["nodes"].items.compactMap { node in
      let type = node["type"].text
      guard ["agent", "classifier", "tool", "transform", "trigger"].contains(type), !node.id.isEmpty else {
        return nil
      }
      return AutoStep(
        id: node.id, label: node["label"].text, config: .object(Auto.fields(node["config"])),
        meta: Auto.filled(node["meta"].text), source: Auto.filled(node["sourceId"].text) ?? node.id, type: type,
        x: Auto.number(node["x"]) ?? 0, y: Auto.number(node["y"]) ?? 0)
    }
    graph.edges = saved["connections"].items.compactMap { edge in
      let (from, target) = (edge["fromNodeId"].text, edge["toNodeId"].text)
      guard !edge.id.isEmpty, !from.isEmpty, !target.isEmpty else { return nil }
      return AutoEdge(id: edge.id, from: from, port: Auto.filled(edge["fromPort"].text), target: target)
    }
    return (saved["workflowName"].text, graph)
  }

  @MainActor static func store(_ session: AdminSession, name: String, _ graph: AutoStepGraph) {
    let nodes = graph.steps.map { step -> ChatValue in
      var node: [String: ChatValue] = [
        "id": .string(step.id), "label": .string(step.label), "config": step.config,
        "sourceId": .string(step.source), "type": .string(step.type), "x": .number(step.x), "y": .number(step.y)
      ]
      if let meta = step.meta { node["meta"] = .string(meta) }
      return .object(node)
    }
    let edges = graph.edges.map { edge -> ChatValue in
      var saved: [String: ChatValue] = [
        "id": .string(edge.id), "fromNodeId": .string(edge.from), "toNodeId": .string(edge.target)
      ]
      if let port = edge.port { saved["fromPort"] = .string(port) }
      return .object(saved)
    }
    let draft = ChatValue.object([
      "workflowName": .string(name), "nodes": .array(nodes), "connections": .array(edges)
    ])
    UserDefaults.standard.set(Auto.pretty(draft), forKey: key(session))
  }

  @MainActor static func clear(_ session: AdminSession) {
    UserDefaults.standard.removeObject(forKey: key(session))
  }
}
