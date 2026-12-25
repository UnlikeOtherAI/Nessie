import SwiftUI

/// A version 2 graph on the canvas, or a ticket's work units (`WorkflowDiagram.tsx`).
struct AutoPlanDiagram: View {
  struct Origin {
    let id: String
    let outcome: String?
  }

  let session: AdminSession
  @ObservedObject var model: AutoPlanModel
  let head: [AutoItem]
  let tail: [AutoItem]
  /// What the screen around the canvas shows over it.
  let over: AutoSheet?
  @State private var selected: String?
  @State private var origin: Origin?
  @State private var link: String?
  @State private var adding = false
  @State private var circular = false
  @State private var required = "completed"
  @State private var center = CGPoint.zero

  private static let states = ["completed", "approved", "merged", "deployed"]

  private var graph: ChatValue { model.diagram }
  private var units: Bool { model.units != nil }
  private var nodes: [ChatValue] { graph["nodes"].items }
  private var full: Bool { units && nodes.count >= 64 }

  var body: some View {
    let cards = AutoPlanGraph.cards(graph)
    let edges = AutoPlanGraph.connections(graph)
    AutoScreen(
      session: session, title: adminText("workflows.workflows"), items: items(cards, edges),
      sheet: over ?? sheet(cards, edges))
  }

  // MARK: Words

  private func describe(_ card: AutoStep) -> String {
    guard let node = AutoPlanGraph.node(graph, card.id) else { return adminText("workflows.v2.monitor_progress") }
    return units ? adminText("workflows.v2.workUnit") : AutoPlanStarters.kindWord(node["type"].text)
  }

  private func title(_ edge: AutoEdge, _ cards: [AutoStep]) -> String {
    func name(_ id: String) -> String? { cards.first { $0.id == id }?.label }
    return Auto.joined([name(edge.from), edge.port, name(edge.target)], " → ")
  }

  private func state(_ edge: AutoEdge) -> String {
    if edge.id.hasPrefix("return:") { return adminText("workflows.mobile.loop") }
    if AutoPlanGraph.monitor(graph, edge.from) != nil { return adminText("workflows.v2.watches") }
    let saved = graph["edges"].items.first { $0.id == edge.id }?["requiredState"].text
    return AutoPlanStarters.kindWord("state_" + (Auto.filled(saved) ?? "completed"))
  }

  // MARK: The screen

  private func items(_ cards: [AutoStep], _ edges: [AutoEdge]) -> [AutoItem] {
    var items = head
    items.append(.custom("canvas") {
      AutoCanvas(
        steps: cards, edges: edges, monitors: Set(graph["monitors"].items.map(\.id)), selected: selected,
        link: link, locked: model.locked, describe: describe, select: select, selectLink: open,
        move: { model.change(AutoPlanGraph.placed(graph, $0, x: Double($1.x), y: Double($1.y))) },
        center: { center = $0 }, connect: start)
    })
    if circular { items.append(.notice("cycle", adminText("workflows.v2.cycle"), .danger)) }
    if !model.locked {
      let label = units ? "+ " + adminText("workflows.v2.workUnit") : adminText("workflows.addStep")
      items.append(.button("add", label, disabled: full) {
        if units { add("t3_session", cards) } else { adding = true }
      })
    }
    items += cards.map { card -> AutoItem in
      .row("step-" + card.id, card.label, detail: describe(card)) { select(card.id) }
    }
    items += edges.map { edge -> AutoItem in
      .row("edge-" + edge.id, title(edge, cards), detail: state(edge)) { open(edge.id) }
    }
    return items + tail
  }

  private func close() {
    selected = nil
    adding = false
    link = nil
    origin = nil
    required = "completed"
    circular = false
  }

  private func select(_ id: String?) {
    close()
    selected = id
  }

  private func open(_ id: String) {
    close()
    link = id
  }

  // MARK: Changing it

  private func start(_ id: String, _ outcome: String?, _ target: String?) {
    if let target {
      _ = connect(id, target, "completed", outcome)
    } else {
      origin = Origin(id: id, outcome: outcome)
      selected = nil
      link = nil
    }
  }

  private func connect(_ from: String, _ target: String, _ state: String, _ outcome: String? = nil) -> Bool {
    let known = nodes.contains { $0.id == target && $0["type"].text != "trigger" }
    guard !model.locked, known, AutoPlanGraph.node(graph, from) != nil else { return false }
    if units, joined(from, target) { return false }
    var edge: [String: ChatValue] = [
      "id": .string(UUID().uuidString.lowercased()), "from": .string(from), "to": .string(target),
      "requiredState": .string(state)
    ]
    if let outcome { edge["outcome"] = .string(outcome) }
    let edges = graph["edges"].items + [.object(edge)]
    guard AutoPlanGraph.order(nodes.map(\.id), edges) != nil else {
      circular = true
      return false
    }
    model.change(Auto.setting(graph, "edges", .array(edges)))
    circular = false
    origin = nil
    return true
  }

  private func joined(_ from: String, _ target: String) -> Bool {
    graph["edges"].items.contains { $0["from"].text == from && $0["to"].text == target }
  }

  private func add(_ kind: String, _ cards: [AutoStep]) {
    if model.locked || full { return }
    var node = AutoPlanStarters.step(kind)
    if units { node = Auto.setting(node, "id", .string(UUID().uuidString.lowercased())) }
    let place = AutoSteps.place(center, among: cards, type: kind)
    let next = Auto.setting(graph, "nodes", .array(nodes + [node]))
    model.change(AutoPlanGraph.placed(next, node.id, x: place.x, y: place.y))
    select(node.id)
  }

  private func watch(_ id: String) {
    let monitor = AutoPlanStarters.monitor(
      UUID().uuidString.lowercased(), adminText("workflows.v2.monitor_progress"), id)
    model.change(Auto.setting(graph, "monitors", .array(graph["monitors"].items + [monitor])))
    select(monitor.id)
  }

  // MARK: Over the canvas

  private var done: AutoItem { .button("close", adminText("common.close"), run: close) }
  private var failure: [AutoItem] {
    circular ? [.notice("error", adminText("workflows.v2.cycle"), .danger)] : []
  }

  private func sheet(_ cards: [AutoStep], _ edges: [AutoEdge]) -> AutoSheet? {
    if let edge = edges.first(where: { $0.id == link }) { return linkSheet(edge, cards) }
    if adding, !model.locked {
      return AutoSheet(adminText("workflows.addStep"), items: AutoPlanStarters.kinds.map { kind -> AutoItem in
        .row(kind, AutoPlanStarters.kindWord(kind)) {
          adding = false
          add(kind, cards)
        }
      } + [done], close: close)
    }
    if let origin, !model.locked { return originSheet(origin, cards) }
    guard let selected, let card = cards.first(where: { $0.id == selected }) else { return nil }
    let name = Auto.filled(card.label) ?? adminText("workflows.stepSettings")
    if model.locked {
      let near = edges.filter { $0.from == selected || $0.target == selected }
      return AutoSheet(name, items: near.map { edge -> AutoItem in
        .row(edge.id, title(edge, cards), detail: state(edge))
      } + [done], close: close)
    }
    let controls = failure + self.controls(card)
    return AutoSheet(name, close: close) {
      if let node = AutoPlanGraph.node(graph, selected), !units {
        AutoPlanInspector(session: session, model: model, node: node, tail: controls).id(selected)
      } else if let monitor = AutoPlanGraph.monitor(graph, selected) {
        AutoItems(items: watcher(monitor) + controls)
      } else {
        AutoItems(items: unit(selected) + controls)
      }
    }
  }

  private func linkSheet(_ edge: AutoEdge, _ cards: [AutoStep]) -> AutoSheet {
    var items: [AutoItem] = [.row(edge.id, title(edge, cards), detail: state(edge))]
    if !model.locked {
      items.append(.button("disconnect", adminText("workflows.removeConnection"), danger: true) {
        model.change(AutoPlanGraph.disconnected(graph, edge.id))
        close()
      })
    }
    return AutoSheet(adminText("workflows.v2.waits"), items: items + [done], close: close)
  }

  private func originSheet(_ origin: Origin, _ cards: [AutoStep]) -> AutoSheet {
    let name = cards.first { $0.id == origin.id }?.label ?? ""
    let targets = nodes.filter { node in
      node["type"].text != "trigger" && node.id != origin.id && !(units && joined(origin.id, node.id))
    }
    let rows = targets.map { node -> AutoItem in
      .row(node.id, node["title"].text) {
        if connect(origin.id, node.id, "completed", origin.outcome) { close() }
      }
    }
    return AutoSheet(
      adminText("workflows.connectFrom", ["node": name]), items: failure + rows + [done], close: close)
  }

  /// What can be done to any chosen card: watch it, connect it both ways, take it off.
  private func controls(_ card: AutoStep) -> [AutoItem] {
    var items: [AutoItem] = []
    let node = AutoPlanGraph.node(graph, card.id)
    if let node {
      if !units {
        items.append(.button("monitor", "+ " + adminText("workflows.v2.monitor_progress")) { watch(node.id) })
      }
      if node["type"].text != "trigger" { items += waits(node) }
      let ports: [(id: String?, name: String)] = card.type == "classifier"
        ? AutoClassifier.ports(card.config).map { ($0.id, $0.name) } : [(nil, card.label)]
      items += ports.map { port -> AutoItem in
        .button("port-" + (port.id ?? "out"), adminText("workflows.connectFrom", ["node": port.name])) {
          start(card.id, port.id, nil)
        }
      }
    }
    let label = node == nil || units ? adminText("workflows.v2.remove") : adminText("workflows.removeStep")
    items.append(.button("remove", label, danger: true) {
      model.change(AutoPlanGraph.without(graph, card.id))
      close()
    })
    return items
  }

  private func waits(_ node: ChatValue) -> [AutoItem] {
    var items: [AutoItem] = []
    if !units {
      items.append(.select(
        "required", adminText("workflows.v2.requiredState"), required,
        Self.states.map { ($0, AutoPlanStarters.kindWord("state_" + $0)) }) { required = $0 })
    }
    let eligible = nodes.filter { $0.id != node.id && !(units && joined($0.id, node.id)) }
    if !eligible.isEmpty {
      let label = adminText("workflows.v2.waits")
      items.append(.select(
        "waits", label, "", [("", label)] + eligible.map { ($0.id, $0["title"].text) }
      ) { if !$0.isEmpty { _ = connect($0, node.id, units ? "completed" : required) } })
    }
    return items
  }

  // MARK: A watcher

  private func watcher(_ monitor: ChatValue) -> [AutoItem] {
    func patch(_ key: String, _ value: ChatValue?) {
      model.change(AutoPlanGraph.editing(graph, "monitors", monitor.id) { Auto.setting($0, key, value) })
    }
    let limits = [
      ("intervalSeconds", 60, 86_400), ("tailMessages", 3, 5), ("maxCharsPerMessage", 50, 1000),
      ("afterPosition", 0, 9_007_199_254_740_991)
    ]
    var items = limits.map { key, low, high -> AutoItem in
      AutoPlanInspector.number(
        key, AutoPlanStarters.kindWord(key), monitor[key], detail: String(low) + " – " + String(high)
      ) { patch(key, $0) }
    }
    items.append(.heading("watches", adminText("workflows.v2.watches")))
    let watches = Auto.strings(monitor["watches"])
    items += nodes.map { node -> AutoItem in
      .toggle("watch-" + node.id, node["title"].text, watches.contains(node.id)) {
        let next = Auto.toggled(watches, node.id, !watches.contains(node.id))
        patch("watches", .array(next.map { .string($0) }))
      }
    }
    return items
  }

  // MARK: A work unit

  private func unit(_ id: String) -> [AutoItem] {
    guard let plan = model.units, let unit = plan["workUnits"].items.first(where: { $0.id == id }) else { return [] }
    var items = ["repository", "branch", "workspace"].map { key -> AutoItem in
      .field("unit-" + key, AutoPlanStarters.kindWord(key), AutoField(
        value: unit[key].text, verbatim: true, change: { text in
          model.plan = AutoPlanGraph.editing(plan, "workUnits", id) { Auto.setting($0, key, .string(text)) }
        }))
    }
    for edge in plan["dependencies"].items where edge["to"].text == id {
      let from = edge["from"].text
      let branch = plan["workUnits"].items.first { $0.id == from }?["branch"].text
      let label = Auto.filled(branch) ?? from
      items.append(.select(
        "state-" + from, label + " · " + adminText("workflows.v2.requiredState"), edge["requiredState"].text,
        Self.states.map { ($0, AutoPlanStarters.kindWord("state_" + $0)) }
      ) { state in
        let next = plan["dependencies"].items.map { row in
          row == edge ? Auto.setting(row, "requiredState", .string(state)) : row
        }
        model.plan = Auto.setting(plan, "dependencies", .array(next))
      })
      items.append(.button("remove-" + from, adminText("workflows.v2.remove") + " · " + label) {
        model.plan = AutoPlanGraph.filtering(plan, "dependencies") { $0 != edge }
      })
    }
    return items
  }
}
