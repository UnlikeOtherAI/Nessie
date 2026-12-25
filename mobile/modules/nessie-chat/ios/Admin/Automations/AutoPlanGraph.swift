import CoreGraphics
import Foundation

/// Reading and changing a version 2 graph. It stays the JSON the server keeps, so nothing this phone does not
/// know is lost (`graph-v2.ts`, `WorkflowDiagramEditor.tsx`, `WorkflowUnitInspector.tsx`).
enum AutoPlanGraph {
  static let fields: [String] = [
    ("ticket", [
      "id", "title", "priority", "detail", "comments", "board", "column", "columns", "type", "epic", "labels",
      "checklist", "evals", "attachments", "documents", "dependencies", "workUnits", "sessions", "pullRequests",
      "revision", "observedAt"
    ]),
    ("current", ["workUnit", "session", "repository", "branch", "pullRequest", "headSha", "staging"]),
    ("trigger", [
      "kind", "provider", "projectId", "boardId", "repository", "action", "agentId", "userId", "role", "columnId",
      "cron", "issueId", "fingerprint", "dedupKey", "headSha", "regression", "message", "payload"
    ]),
    ("run", ["id", "workflowRevision", "loops"])
  ].flatMap { (root: String, keys: [String]) -> [String] in keys.map { root + "." + $0 } }
  /// What a classifier may read, in bytes.
  static let sourceLimit = 24 * 1024

  static func node(_ graph: ChatValue, _ id: String?) -> ChatValue? {
    graph["nodes"].items.first { $0.id == id }
  }

  static func monitor(_ graph: ChatValue, _ id: String?) -> ChatValue? {
    graph["monitors"].items.first { $0.id == id }
  }

  /// One entry of a list of the graph, changed.
  static func editing(
    _ graph: ChatValue, _ list: String, _ id: String, _ change: (ChatValue) -> ChatValue
  ) -> ChatValue {
    Auto.setting(graph, list, .array(graph[list].items.map { $0.id == id ? change($0) : $0 }))
  }

  /// Settings merged into an entry; nil takes one away.
  static func patched(_ entry: ChatValue, _ patch: AutoClassifier.Patch) -> ChatValue {
    var fields = Auto.fields(entry)
    for (key, value) in patch { fields[key] = value }
    return .object(fields)
  }

  static func filtering(_ graph: ChatValue, _ list: String, _ keep: (ChatValue) -> Bool) -> ChatValue {
    Auto.setting(graph, list, .array(graph[list].items.filter(keep)))
  }

  // MARK: Order

  /// The steps in the order they can run, or nil when they go in a circle.
  static func order(_ ids: [String], _ edges: [ChatValue]) -> [String]? {
    var incoming = Dictionary(ids.map { ($0, 0) }, uniquingKeysWith: { first, _ in first })
    guard incoming.count == ids.count else { return nil }
    var children: [String: [String]] = [:]
    for edge in edges {
      let (from, target) = (edge["from"].text, edge["to"].text)
      guard incoming[from] != nil, let count = incoming[target] else { return nil }
      incoming[target] = count + 1
      children[from, default: []].append(target)
    }
    var order = ids.filter { incoming[$0] == 0 }
    var at = 0
    while at < order.count {
      for child in children[order[at]] ?? [] {
        let left = (incoming[child] ?? 0) - 1
        incoming[child] = left
        if left == 0 { order.append(child) }
      }
      at += 1
    }
    return order.count == ids.count ? order : nil
  }

  // MARK: On the canvas

  private static func options(_ entries: [(String, String)]) -> ChatValue {
    .object(["kind": .string("choice"), "options": .array(entries.map {
      .object(["id": .string($0.0), "label": .string($0.1)])
    })])
  }

  /// A card's looks. Anything that can end more ways than one is drawn with a way out for each.
  private static func card(_ node: ChatValue) -> (type: String, config: ChatValue) {
    switch node["type"].text {
    case "trigger": return ("trigger", .object([:]))
    case "agent", "t3_session": return ("agent", .object([:]))
    case "classify":
      if node["config"]["optionsFrom"].text.isEmpty { return ("classifier", node["config"]) }
      return ("classifier", options([
        ("selected", adminText("workflows.editorV2.selected")), ("unsure", adminText("workflows.v2.unsure"))
      ]))
    case "gate":
      let all = node["cases"].items.map { $0["outcome"].text } + [node["defaultOutcome"].text]
      var seen: Set<String> = []
      return ("classifier", options(all.filter { seen.insert($0).inserted }.map { ($0, $0) }))
    case "human_approval": return ("classifier", options([("approved", "approved"), ("changes", "changes")]))
    default: return ("tool", .object([:]))
    }
  }

  private static func position(_ graph: ChatValue, _ id: String, _ usual: CGPoint) -> CGPoint {
    let saved = graph["layout"][id]
    guard let x = Auto.number(saved["x"]), let y = Auto.number(saved["y"]) else { return usual }
    return CGPoint(x: x, y: y)
  }

  static func returning(_ loop: ChatValue) -> String { "return:" + loop["loopId"].text }

  static func cards(_ graph: ChatValue) -> [AutoStep] {
    let nodes = graph["nodes"].items
    let edges = graph["edges"].items
    var levels: [String: Int] = [:]
    var rows: [Int: Int] = [:]
    var cards: [AutoStep] = []
    // A graph that goes in a circle is still shown, so it can be mended.
    for id in order(nodes.map(\.id), edges) ?? nodes.map(\.id) {
      guard let node = Self.node(graph, id) else { continue }
      let depth = edges.filter { $0["to"].text == id }.map { 1 + (levels[$0["from"].text] ?? 0) }.max() ?? 0
      levels[id] = depth
      let row = rows[depth] ?? 0
      rows[depth] = row + 1
      let place = position(graph, id, CGPoint(x: depth * 288, y: row * 180))
      let card = Self.card(node)
      cards.append(AutoStep(
        id: id, label: node["title"].text, config: card.config, source: id, type: card.type, x: Double(place.x),
        y: Double(place.y)))
    }
    for (index, monitor) in graph["monitors"].items.enumerated() {
      let place = position(graph, monitor.id, CGPoint(x: index * 288, y: -144))
      cards.append(AutoStep(
        id: monitor.id, label: monitor["title"].text, config: .object([:]), source: monitor.id, type: "agent",
        x: Double(place.x), y: Double(place.y)))
    }
    return cards
  }

  static func connections(_ graph: ChatValue) -> [AutoEdge] {
    let edges = graph["edges"].items.map { edge in
      AutoEdge(
        id: edge.id, from: edge["from"].text, port: Auto.filled(edge["outcome"].text), target: edge["to"].text)
    }
    let watches = graph["monitors"].items.flatMap { monitor in
      Auto.strings(monitor["watches"]).map { AutoEdge(id: monitor.id + ":" + $0, from: monitor.id, target: $0) }
    }
    let loops = graph["loops"].items.map { loop in
      AutoEdge(
        id: returning(loop), from: loop["returnFromNodeId"].text, target: loop["entryNodeId"].text)
    }
    return edges + watches + loops
  }

  // MARK: Changing

  static func placed(_ graph: ChatValue, _ id: String, x: Double, y: Double) -> ChatValue {
    let point = ChatValue.object(["x": .number(x), "y": .number(y)])
    return Auto.setting(graph, "layout", Auto.setting(graph["layout"], id, point))
  }

  /// A connection, a return path or a watch, by the id the canvas draws it under.
  static func disconnected(_ graph: ChatValue, _ key: String) -> ChatValue {
    var next = filtering(graph, "edges") { $0.id != key }
    next = filtering(next, "loops") { returning($0) != key }
    let monitors = next["monitors"].items.map { monitor in
      let watches = monitor["watches"].items.filter { monitor.id + ":" + $0.text != key }
      return Auto.setting(monitor, "watches", .array(watches))
    }
    return Auto.setting(next, "monitors", .array(monitors.filter { !$0["watches"].items.isEmpty }))
  }

  /// The graph without a step or a watcher, and without every mention of it.
  static func without(_ graph: ChatValue, _ id: String) -> ChatValue {
    func kept(_ list: ChatValue) -> ChatValue { .array(list.items.filter { $0.text != id }) }
    var next = filtering(graph, "nodes") { $0.id != id }
    next = filtering(next, "edges") { $0["from"].text != id && $0["to"].text != id }
    next = filtering(next, "loops") { loop in
      !["entryNodeId", "returnFromNodeId", "exhaustedGateNodeId"].contains { loop[$0].text == id }
    }
    next = Auto.setting(next, "loops", .array(next["loops"].items.map {
      Auto.setting($0, "invalidateNodesOnReturn", kept($0["invalidateNodesOnReturn"]))
    }))
    next = Auto.setting(next, "nodes", .array(next["nodes"].items.map { node in
      if node["type"].text == "board_action", node["fromStepId"].text == id {
        return Auto.setting(node, "fromStepId", nil)
      }
      let plan = node["modelPlan"]
      if plan == .null { return node }
      let rails = plan["guardRails"]
      let list = kept(rails["crossFamilyAgainstStepIds"])
      let policy = Auto.setting(rails, "crossFamilyAgainstStepIds", list)
      return Auto.setting(node, "modelPlan", Auto.setting(plan, "guardRails", policy))
    }))
    let monitors = next["monitors"].items.map { Auto.setting($0, "watches", kept($0["watches"])) }
    next = Auto.setting(next, "monitors", .array(monitors.filter { $0.id != id && !$0["watches"].items.isEmpty }))
    if next["layout"] == .null { return next }
    let visible = Set((next["nodes"].items + next["monitors"].items).map(\.id))
    let layout = Auto.fields(next["layout"]).filter { visible.contains($0.key) }
    return Auto.setting(next, "layout", .object(layout))
  }

  // MARK: Work units

  /// A ticket plan's work units, drawn as steps that wait for each other.
  static func units(_ plan: ChatValue) -> ChatValue {
    let nodes = plan["workUnits"].items.map { unit in
      let title = Auto.joined([unit["repository"].text, unit["branch"].text])
      return AutoPlanStarters.value([
        "type": "t3_session", "id": unit.id, "title": title.isEmpty ? adminText("workflows.v2.workUnit") : title,
        "access": "writer", "prompt": ""
      ] as [String: Any])
    }
    let edges = plan["dependencies"].items.map { edge in
      Auto.setting(edge, "id", .string(edge["from"].text + "_" + edge["to"].text))
    }
    var graph: [String: ChatValue] = [
      "schemaVersion": .number(2), "monitors": .array([]), "loops": .array([]), "nodes": .array(nodes),
      "edges": .array(edges)
    ]
    if plan["unitLayout"] != .null { graph["layout"] = plan["unitLayout"] }
    return .object(graph)
  }

  static func plan(_ plan: ChatValue, units graph: ChatValue) -> ChatValue {
    let known = plan["workUnits"].items
    let units = graph["nodes"].items.map { node in
      known.first { $0.id == node.id }
        ?? .object(["id": .string(node.id), "repository": .string(""), "branch": .string(""), "workspace": .string("")])
    }
    let dependencies = graph["edges"].items.map { edge in
      ChatValue.object([
        "from": edge["from"], "to": edge["to"],
        "requiredState": edge["requiredState"] == .null ? .string("completed") : edge["requiredState"]
      ])
    }
    return patched(plan, [
      "unitLayout": graph["layout"] == .null ? nil : graph["layout"], "workUnits": .array(units),
      "dependencies": .array(dependencies)
    ])
  }
}
