import SwiftUI

/// The settings of one version 2 step (`WorkflowV2Inspector.tsx`).
struct AutoPlanInspector: View {
  let session: AdminSession
  @ObservedObject var model: AutoPlanModel
  let node: ChatValue
  let tail: [AutoItem]
  @StateObject private var entities = AutoPlanEntities()

  private var type: String { node["type"].text }
  private var graph: ChatValue { model.graph }
  private var trigger: ChatValue { node["trigger"] }
  private var prompts: Bool { type == "agent" || type == "t3_session" }
  private var creates: Bool { type == "board_action" && node["action"].text == "create_ticket" }
  private var assigned: Bool { type == "trigger" && trigger["kind"].text == "ticket_assigned" }
  private var column: Bool { type == "trigger" && trigger["kind"].text == "board_column_entered" }
  /// The columns of the ticket somebody loaded.
  private var liveColumns: [ChatValue] { model.preview["ticket"]["columns"].items }

  private var wants: Set<String> {
    var wants: Set<String> = []
    if type == "agent" || creates || assigned { wants.insert("agents") }
    if assigned { wants.insert("people") }
    if column || creates { wants.insert("projects") }
    if node["tool"].text == "dev_thread_group", node["args"]["action"].text == "group" { wants.insert("groups") }
    return wants
  }

  var body: some View {
    AutoItems(items: items + tail)
      .task(id: wants) { await entities.load(session, for: wants) }
      .task(id: entities.project) { await entities.loadBoards(session) }
  }

  // MARK: Changing it

  private func patch(_ patch: AutoClassifier.Patch) {
    model.change(AutoPlanGraph.editing(graph, "nodes", node.id) { AutoPlanGraph.patched($0, patch) })
  }

  private func patch(trigger key: String, _ value: String) {
    patch(["trigger": Auto.setting(trigger, key, Self.filled(value))])
  }

  private static func filled(_ text: String) -> ChatValue? { text.isEmpty ? nil : .string(text) }

  private static func words(_ names: [String], prefix: String = "") -> [(String, String)] {
    names.map { ($0, AutoPlanStarters.kindWord(prefix + $0)) }
  }

  /// A number somebody types. Empty takes the setting away; anything else that is no number is not taken.
  static func number(
    _ id: String, _ label: String, _ value: ChatValue, detail: String? = nil,
    change: @escaping (ChatValue?) -> Void
  ) -> AutoItem {
    let shown = Auto.number(value).map { Int(exactly: $0).map(String.init) ?? String($0) } ?? ""
    return .field(id, label, AutoField(value: shown, detail: detail, verbatim: true, change: { text in
      if text.isEmpty {
        change(nil)
      } else if let number = Int(text) {
        change(.number(Double(number)))
      }
    }))
  }

  private func field(_ key: String, _ label: String? = nil, area: Bool = false) -> AutoItem {
    .field("node-" + key, label ?? AutoPlanStarters.kindWord(key), AutoField(
      value: node[key].text, area: area, change: { patch([key: Self.filled($0)]) }))
  }

  // MARK: Its lines

  private var items: [AutoItem] {
    var items = [field("title", adminText("workflows.stepName"))]
    switch type {
    case "trigger": items += triggerItems
    case "gate": items += gate
    case "classify": items += classify
    case "board_action": items += boardAction
    default: break
    }
    items += entityItems
    switch type {
    case "tool":
      items.append(.select("tool", adminText("workflows.tool"), node["tool"].text, Self.words([
        "web_search", "web_fetch", "dev_thread_publish", "dev_thread_organize", "dev_thread_group"
      ], prefix: "tool_")) { patch(["tool": .string($0), "args": .object([:])]) })
      items += entities.organize(node["tool"].text, node["args"]) { patch(["args": $0]) }
    case "t3_session":
      items.append(.select(
        "access", adminText("workflows.v2.t3_session"), node["access"].text, Self.words(["read_only", "writer"])
      ) { patch(["access": .string($0)]) })
    case "notify": items.append(field("message", adminText("workflows.v2.notify"), area: true))
    case "human_approval": items.append(field("question", adminText("workflows.classify.question")))
    case "hold": items.append(field("reason", adminText("workflows.v2.hold")))
    default: break
    }
    if prompts { items.append(field("prompt", adminText("workflows.input"), area: true)) }
    items.append(insertion)
    if prompts {
      let others = graph["nodes"].items.filter {
        ["agent", "t3_session"].contains($0["type"].text) && $0.id != node.id
      }
      items += AutoPlanScenarios(plan: node["modelPlan"], upstream: others) { patch(["modelPlan": $0]) }.items
    }
    return type == "trigger" ? items : items + joining
  }

  private var triggerItems: [AutoItem] {
    let kind = trigger["kind"].text
    var items: [AutoItem] = [
      .select("trigger", adminText("workflows.trigger"), kind, Self.words(AutoPlanStarters.triggers)) {
        patch(["trigger": AutoPlanStarters.trigger($0)])
      }
    ]
    let typed = ["ticket_assigned": "role", "schedule": "cron", "error_alert": "provider"]
    if let key = typed[kind] {
      items.append(.field(key, AutoPlanStarters.kindWord(key), AutoField(
        value: trigger[key].text, verbatim: key == "cron", change: { patch(trigger: key, $0) })))
    }
    if kind == "pr_event" {
      items.append(.select(
        "pr-event", adminText("workflows.v2.pr_event"), trigger["action"].text,
        Self.words(["opened", "synchronized", "checks_completed", "review_requested"])
      ) { patch(trigger: "action", $0) })
    }
    return items
  }

  private var gate: [AutoItem] {
    let cases = node["cases"].items
    var items: [AutoItem] = []
    for (index, entry) in cases.enumerated() {
      let number = ["number": String(index + 1)]
      for key in ["match", "outcome"] {
        let label = key == "match" ? "workflows.editorV2.condition" : "workflows.editorV2.conditionOutcome"
        items.append(.field(key + "-" + String(index), adminText(label, number), AutoField(
          value: entry[key].text, verbatim: true, change: { text in
            var next = cases
            next[index] = Auto.setting(entry, key, .string(text))
            patch(["cases": .array(next)])
          })))
      }
      let remove = adminText("workflows.editorV2.removeCondition", number)
      items.append(.button("case-" + String(index), remove, danger: true) {
        var next = cases
        next.remove(at: index)
        patch(["cases": .array(next)])
      })
    }
    items.append(.button("add-case", "+ " + adminText("workflows.editorV2.jmes")) {
      let fresh = ChatValue.object(["match": .string(""), "outcome": .string("")])
      patch(["cases": .array(cases + [fresh])])
    })
    return items + [field("defaultOutcome")]
  }

  // MARK: A classifier

  private var classify: [AutoItem] {
    let config = node["config"]
    let columns = !config["optionsFrom"].text.isEmpty
    var items: [AutoItem] = [
      .toggle("columns", adminText("workflows.v2.columns"), columns) {
        let next = columns ? AutoClassifier.preset("choice") : AutoPlanStarters.columns("")
        patch(["config": Auto.setting(next, "instructions", .string(config["instructions"].text))])
      }
    ]
    if columns {
      let sure = String(config["minimumConfidence"].count)
      items.append(.field("question", adminText("workflows.classify.question"), AutoField(
        value: config["instructions"].text, area: true,
        change: { patch(["config": Auto.setting(config, "instructions", .string($0))]) })))
      items.append(.select(
        "confidence", adminText("workflows.classify.minimumConfidence"), sure,
        (1...100).map { (String($0), String($0) + "%") }
      ) { patch(["config": Auto.setting(config, "minimumConfidence", .number(Double($0) ?? 75))]) })
      items.append(.row(
        "available", adminText("workflows.classify.outcomes"),
        detail: Auto.joined(liveColumns.map(projectsColumnName) + [adminText("workflows.v2.unsure")])))
    } else {
      items += AutoClassifier.items(config, projected: true) { values in
        patch(["config": Auto.setting(AutoPlanGraph.patched(config, values), "source", nil)])
      }
    }
    return items + sources
  }

  /// The ticket fields it reads, and how much of them there is on the ticket somebody loaded.
  private var sources: [AutoItem] {
    let paths = Auto.strings(node["source"])
    var items = paths.map { path -> AutoItem in
      .button("source-" + path, path + " ×") {
        patch(["source": .array(paths.filter { $0 != path }.map { .string($0) })])
      }
    }
    var values: [String: ChatValue] = [:]
    for path in paths {
      let parts = path.split(separator: ".").map(String.init)
      if parts.count == 2, let value = Auto.fields(model.preview[parts[0]])[parts[1]] { values[path] = value }
    }
    let size = values.count == paths.count ? String(AutoJMESRun.compact(.object(values)).utf8.count) : "—"
    items.append(.row(
      "size", adminText("workflows.input"), meta: size + " / " + String(AutoPlanGraph.sourceLimit) + " B"))
    return items
  }

  // MARK: The board

  private var boardAction: [AutoItem] {
    var items: [AutoItem] = [
      .select("action", adminText("workflows.v2.board_action"), node["action"].text, [
        ("move_to_column", adminText("workflows.v2.move")), ("create_ticket", adminText("workflows.v2.create"))
      ]) { patch(["action": .string($0)]) }
    ]
    if creates { return items + [field("titleTemplate"), field("detail", area: true)] }
    let overrides = node["overruleUncheckedEvals"].yes
    items.append(.toggle("override", adminText("workflows.v2.override"), overrides) {
      patch(["overruleUncheckedEvals": .flag(!overrides)])
    })
    if overrides { items.append(field("overruleReason", adminText("workflows.v2.reason"))) }
    let choosers = graph["nodes"].items.filter { !$0["config"]["optionsFrom"].text.isEmpty }
    let input = adminText("workflows.input")
    items.append(.select(
      "from-step", input, node["fromStepId"].text, [("", input)] + choosers.map { ($0.id, $0["title"].text) }
    ) { patch(["fromStepId": Self.filled($0)]) })
    return items
  }

  private var entityItems: [AutoItem] {
    var items: [AutoItem] = []
    if type == "agent" || creates || assigned {
      let key = creates ? "assigneeAgentId" : "agentId"
      let value = assigned ? trigger[key].text : node[key].text
      let options = entities.agents.map { ($0.id, $0["name"].text) }
      items.append(AutoPlanEntities.select("agent", adminText("workflows.agent"), options, value) { id in
        if assigned { patch(trigger: key, id) } else { patch([key: Self.filled(id)]) }
      })
    }
    if assigned {
      let options = entities.people.map { person -> (String, String) in
        let name = Auto.filled(person["displayName"].text) ?? Auto.filled(person["email"].text)
        return (person["userId"].text, name ?? person["uoaSub"].text)
      }
      items.append(AutoPlanEntities.select(
        "person", adminText("workflows.v2.userId"), options, trigger["userId"].text
      ) { patch(trigger: "userId", $0) })
    }
    if column || creates { items += places }
    if type == "subworkflow" {
      items.append(AutoPlanEntities.select(
        "revision", adminText("workflows.v2.revisionId"), model.revisions, node["revisionId"].text
      ) { patch(["revisionId": .string($0)]) })
    }
    return items
  }

  /// A project leads to its boards, and a board to its columns.
  private var places: [AutoItem] {
    let projects = entities.projects.map { ($0.id, $0["name"].text) }
    let boards = entities.boards.map { ($0.id, projectsBoardName($0)) }
    var items = [
      AutoPlanEntities.select("project", adminText("workflows.editorV2.project"), projects, entities.project) { id in
        entities.project = id
        entities.board = ""
        if column { patch(["trigger": Auto.setting(trigger, "columnId", .string(""))]) } else {
          patch(["boardId": nil])
        }
      },
      AutoPlanEntities.select(
        "board", adminText("workflows.editorV2.board"), boards, column ? entities.board : node["boardId"].text
      ) { id in
        if column {
          entities.board = id
          patch(["trigger": Auto.setting(trigger, "columnId", .string(""))])
        } else {
          patch(["boardId": Self.filled(id)])
        }
      }
    ]
    if column {
      let listed = entities.boards.first { $0.id == entities.board }?["columns"].items ?? liveColumns
      items.append(AutoPlanEntities.select(
        "column", adminText("workflows.editorV2.column"), listed.map { ($0.id, projectsColumnName($0)) },
        trigger["columnId"].text
      ) { patch(["trigger": Auto.setting(trigger, "columnId", .string($0))]) })
    }
    return items
  }

  // MARK: What it reads, and what it waits for

  /// Puts a field of the ticket where this step reads its input.
  private var insertion: AutoItem {
    let label = adminText("workflows.v2.insert")
    let options = [("", label)] + AutoPlanGraph.fields.map { ($0, "{{" + $0 + "}}") }
    return .select("insert", label, "", options) { path in
      if path.isEmpty { return }
      if type == "classify" {
        let paths = Auto.strings(node["source"])
        if !paths.contains(path) { patch(["source": .array((paths + [path]).map { .string($0) })]) }
        return
      }
      let key = prompts ? "prompt" : type == "notify" ? "message" : node["detail"] != .null ? "detail" : "waitUntil"
      patch([key: .string(node[key].text + (key == "waitUntil" ? path : "{{" + path + "}}"))])
    }
  }

  private var joining: [AutoItem] {
    let mode = Auto.filled(node["joinMode"].text) ?? "all_active"
    var items: [AutoItem] = [
      .select(
        "join", adminText("workflows.v2.joinMode"), mode,
        Self.words(["all_active", "all", "any", "quorum", "settled"])
      ) { patch(["joinMode": .string($0)]) }
    ]
    if mode == "quorum" {
      items.append(Self.number("quorum", adminText("workflows.v2.quorum"), node["quorum"]) { patch(["quorum": $0]) })
    }
    return items + ["when", "waitUntil", "assert"].map { key -> AutoItem in
      .field("node-" + key, AutoPlanStarters.kindWord(key), AutoField(
        value: node[key].text, verbatim: true, change: { patch([key: Self.filled($0)]) }))
    }
  }
}
