import SwiftUI

/// The settings of one step (`WorkflowInspector.tsx`).
struct AutoStepInspector: View {
  let session: AdminSession
  @ObservedObject var model: AutoDesignerModel
  @ObservedObject var sources: AutoDesignerSources
  let step: AutoStep
  /// What the last test run made of it.
  let ran: ChatValue?
  let samples: ChatValue
  let outputs: [AutoItem]
  @State private var removing = false
  @State private var json: String?
  @State private var sample = ""
  @State private var expanded: Set<String> = []

  private static let result = "{{steps.<id>.output.result}}"

  var body: some View {
    AutoItems(items: removing ? removal : items)
  }

  private var removal: [AutoItem] {
    [
      .heading("question", adminText("workflows.removeStepQuestion", ["name": step.label])),
      .notice("warning", adminText("workflows.removeStepBody"), .warning),
      .button("confirm", adminText("workflows.removeStep"), primary: true, danger: true) { model.remove(step.id) },
      .button("cancel", adminText("common.cancel")) { removing = false }
    ]
  }

  private var items: [AutoItem] {
    let advanced = adminText("workflows.advancedJson")
    var items: [AutoItem] = [
      .toggle("raw", advanced, json != nil) {
        json = json == nil ? Auto.pretty(step.config) : nil
        model.unreadable = false
      }
    ]
    if let json {
      items.append(.field("json", advanced, AutoField(
        value: json, area: true, error: model.unreadable ? adminText("workflows.configJsonError") : nil,
        limit: 100_000, verbatim: true, change: write)))
    } else {
      items += settings
    }
    return items + outcome + tokens + outputs + [
      .button("remove", adminText("workflows.removeStep"), danger: true) { removing = true }
    ]
  }

  private func write(_ text: String) {
    json = text
    guard let config = Auto.parse(text), case .object = config else {
      model.unreadable = true
      return
    }
    model.unreadable = false
    model.edit(step: step.id) { $0.config = config }
  }

  private func patch(_ key: String, _ value: String) {
    model.patch(step.id, [key: .string(value)])
  }

  private func field(
    _ key: String, _ label: String, placeholder: String = "", area: Bool = false, warning: String? = nil
  ) -> AutoItem {
    let value = step.config[key].text
    return .field("config-" + key, label, AutoField(
      value: value, area: area, placeholder: placeholder, error: value.isEmpty ? warning : nil,
      verbatim: step.type == "transform" || step.type == "tool", change: { patch(key, $0) }))
  }

  // MARK: What it does

  private var settings: [AutoItem] {
    var items: [AutoItem] = [
      .field("name", adminText("workflows.stepName"), AutoField(
        value: step.label, change: { name in model.edit(step: step.id) { $0.label = name } }))
    ]
    let known = sources.options(step.type)
    var options = known.map { source -> (String, String) in
      let meta = step.type == "trigger" ? nil
        : step.type == "tool" ? source.meta.map(AutoDesignerSources.word) : source.meta
      return (source.id, Auto.joined([source.label, meta]))
    }
    if step.type != "classifier", !options.contains(where: { $0.0 == step.source }) {
      options.insert((step.source, step.source), at: 0)
    }
    if options.count > 1 {
      let label = step.type == "trigger" ? adminText("workflows.triggerTypeLabel")
        : AutoDesignerSources.word(step.type)
      items.append(.select("source", label, step.source, options) { id in
        if let source = known.first(where: { $0.id == id }) { model.turn(step.id, into: source) }
      })
    }
    switch step.type {
    case "agent": items += agent
    case "tool": items += tool
    case "classifier": items += AutoClassifier.items(step.config) { model.patch(step.id, $0) }
    case "trigger": items += trigger
    default: items += transform
    }
    return items
  }

  /// The room a step works in, with the warning its kind gives while none is chosen. A saved room that is no
  /// longer offered stays the shown value, with what is wrong with it, so it can be seen and changed.
  private func room(missing: String, offered: [ChatValue]) -> [AutoItem] {
    let channel = step.config["channelId"].text
    let name = { (row: ChatValue) in Auto.filled(row["label"].text) ?? row.label }
    let stale = !channel.isEmpty && sources.channelsRead && !offered.contains { $0.id == channel }
    let saved = stale ? sources.channels.first { $0.id == channel } : nil
    var rooms = offered.map { ($0.id, name($0)) }
    if stale { rooms.insert((channel, saved.map(name) ?? adminText("workflows.unavailableChannel")), at: 0) }
    var items: [AutoItem] = [
      .select(
        "channel", adminText("workflows.channel"), channel, [("", adminText("workflows.chooseChannel"))] + rooms
      ) { patch("channelId", $0) }
    ]
    if channel.isEmpty { items.append(.notice("channel-required", missing, .warning)) }
    if stale {
      let wrong = saved == nil
        ? adminText("workflows.channelUnavailable") : adminText("workflows.channelNotPostable")
      items.append(.notice("channel-stale", wrong, .warning))
    }
    return items
  }

  private var agent: [AutoItem] {
    var items = room(missing: adminText("workflows.agentNeedsChannel"), offered: sources.channels)
    items.append(field(
      "prompt", adminText("workflows.instruction"), placeholder: adminText("workflows.instructionPlaceholder"),
      area: true))
    items.append(field(
      "subject", adminText("workflows.subjectOptional"), placeholder: adminText("workflows.threadSubject")))
    return items
  }

  private var message: [AutoItem] {
    let label = adminText("workflows.messageBody")
    let body = step.config["body"].text
    return room(missing: adminText("workflows.messageNeedsChannel"), offered: sources.postableChannels) + [
      .field("config-body", label, AutoField(
        value: body, area: true, placeholder: adminText("workflows.messagePlaceholder"),
        error: body.isEmpty ? adminText("workflows.sourceRequired", ["label": label]) : nil,
        change: { patch("body", $0) }))
    ]
  }

  /// The settings each tool reads; it cannot run without the first.
  private var tool: [AutoItem] {
    let name = Auto.filled(step.config["toolName"].text) ?? step.source
    if name == "message_send" { return message }
    let price = adminText("workflows.exampleLastPrice")
    let state = ("key", adminText("workflows.stateKey"), price)
    let fields: [(String, String, String)]
    switch name {
    case "change_detect": fields = [state, ("value", adminText("workflows.valueCompare"), Self.result)]
    case "state_get": fields = [state]
    case "state_put": fields = [state, ("value", adminText("workflows.value"), Self.result)]
    case "web_fetch": fields = [("url", adminText("workflows.url"), "https://…")]
    case "web_search":
      fields = [("query", adminText("workflows.searchQuery"), adminText("workflows.searchPlaceholder"))]
    default: fields = []
    }
    return fields.enumerated().map { index, entry -> AutoItem in
      let missing = index == 0 ? adminText("workflows.sourceRequired", ["label": entry.1]) : nil
      return field(entry.0, entry.1, placeholder: entry.2, warning: missing)
    }
  }

  private var trigger: [AutoItem] {
    let type = Auto.filled(step.config["type"].text) ?? step.source
    let word = AutoStepGraph.triggerTypes.contains(type) ? AutoStepGraph.triggerWord(type)
      : adminText("workflows.trigger")
    return [
      .notice("intro", adminText("workflows.triggerIntro", ["label": step.label, "trigger": word])),
      .button("triggers", adminText("workflows.manageTriggers")) { session.open("/admin/automations") }
    ]
  }

  // MARK: Expressions

  private var upstream: [AutoStep] {
    step.type == "trigger" ? [] : AutoSteps.upstream(model.graph.steps, model.graph.edges, of: step.id)
  }

  private var transform: [AutoItem] {
    var items = [
      field(
        "expression", adminText("workflows.expression"), area: true,
        warning: adminText("workflows.expressionRequired")),
      field("source", adminText("workflows.sourceContext"))
    ]
    let ids = Set(upstream.map(\.id))
    let known = Auto.fields(samples).filter { ids.contains($0.key) }
    if known.isEmpty {
      return items + [.notice("samples", adminText("workflows.noSamples"))]
    }
    guard let context = AutoJMESPath.samples(known, source: Auto.fields(step.config)["source"]) else { return items }
    let available = upstream.filter { context.outputs[$0.id] != nil }
    guard let from = available.first(where: { $0.id == sample }) ?? available.first,
          let value = context.outputs[from.id] else { return items }
    items.append(.select(
      "samples", adminText("workflows.sampleData"), from.id, available.map { ($0.id, $0.label) }
    ) { sample = $0 })
    items += rows(AutoJMESPath.tree(from.id, value, relative: context.relative))
    switch AutoJMESPath.preview(step.config["expression"].text, context.document) {
    case .empty: break
    case .value(let found): items.append(.code("preview", adminText("workflows.preview"), Auto.pretty(found)))
    case .refused(let message): items.append(.notice("preview", message, .danger))
    }
    return items
  }

  private func rows(_ branch: AutoJMESPath.Branch) -> [AutoItem] {
    let expression = branch.expression
    var items: [AutoItem] = [
      .row(
        "sample-" + expression, adminText("workflows.insertExpression", ["expression": expression]),
        detail: branch.preview
      ) { patch("expression", expression) }
    ]
    if branch.children.isEmpty { return items }
    let open = expanded.contains(expression)
    items.append(.button(
      "expand-" + expression, open ? adminText("workflows.collapseTree") : adminText("workflows.expandTree")
    ) {
      if open { expanded.remove(expression) } else { expanded.insert(expression) }
    })
    if open { items += branch.children.flatMap(rows) }
    return items
  }

  // MARK: What it gave, and what it can use

  private var outcome: [AutoItem] {
    guard let ran else { return [] }
    var items: [AutoItem] = [
      .row(
        "status", adminText("workflows.lastTestRun"), detail: AutoWorkflowWords.stepStatus(ran["status"].text))
    ]
    if let failed = Auto.filled(ran["errorMessage"].text) { items.append(.notice("failed", failed, .danger)) }
    if !Auto.fields(ran["output"]).isEmpty {
      items.append(.code("output", adminText("workflows.output"), Auto.pretty(ran["output"])))
    }
    return items
  }

  private var tokens: [AutoItem] {
    if upstream.isEmpty { return [] }
    let help = AutoItem.row(
      "token-help", adminText("workflows.useEarlierOutput"), detail: adminText("workflows.tokenHelp"))
    return [help] + upstream.map { .code("token-" + $0.id, $0.label, "{{steps." + $0.id + ".output}}") }
  }
}
