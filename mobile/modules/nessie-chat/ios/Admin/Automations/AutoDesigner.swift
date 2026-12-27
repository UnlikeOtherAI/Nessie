import SwiftUI

/// The workflow designer. Version 2 of the workflow engine has a canvas of its own (`WorkflowDesigner.tsx`).
struct AutoDesigner: View {
  let session: AdminSession
  let id: String?

  var body: some View {
    if session.query["schema"] == "2" {
      AutoPlan(session: session).id((session.query["ticket"] ?? "") + "/" + (session.query["run"] ?? ""))
    } else if session.viewer.isOwnerOrAdmin {
      AutoStepDesigner(session: session, id: id)
    } else {
      AutoScreen(session: session, title: adminText("workflows.designer"), items: [
        .empty("denied", adminText("common.adminAccessRequired"))
      ])
    }
  }
}

/// Steps one after another, forking only at a classifier.
private struct AutoStepDesigner: View {
  struct Source {
    let id: String
    let port: String?
  }

  enum Panel {
    case add(after: Source?)
    case connect(Source)
    case link(String)
  }

  let session: AdminSession
  @StateObject private var model: AutoDesignerModel
  @StateObject private var sources = AutoDesignerSources()
  @StateObject private var test = AutoDesignerTest()
  @State private var panel: Panel?

  init(session: AdminSession, id: String?) {
    self.session = session
    _model = StateObject(wrappedValue: AutoDesignerModel(session: session, id: id))
  }

  private var steps: [AutoStep] { model.graph.steps }
  private var edges: [AutoEdge] { model.graph.edges }

  var body: some View {
    AutoScreen(
      session: session, title: adminText("workflows.designer"), items: items, sheet: sheet,
      refresh: { await sources.load(session) }
    )
    .task {
      await model.load()
      await sources.load(session)
      await test.load(model)
    }
    .task(id: test.runID) { await test.follow(model) }
    // What was typed a moment ago is saved, not lost, when the person leaves.
    .onDisappear { Task { await model.settle() } }
  }

  // MARK: The screen

  private var items: [AutoItem] {
    if model.failed {
      return [
        .notice("error", adminText("workflows.loadWorkflowsError"), .danger),
        .button("retry", adminText("common.retry")) { Task { await model.read() } }
      ]
    }
    guard model.ready else { return [.loading("loading", adminText("workflows.loadingWorkflow"))] }
    var items: [AutoItem] = [
      .field("name", adminText("workflows.workflowName"), AutoField(value: model.name, change: model.rename)),
      .custom("canvas") { canvas }
    ]
    if steps.isEmpty {
      items.append(.empty("empty", adminText("workflows.emptyTitle"), detail: adminText("workflows.emptyHelp")))
    }
    items.append(.button("add", adminText("workflows.addStep"), primary: true) { panel = .add(after: nil) })
    items += standing
    items += steps.map { step in
      .row("step-" + step.id, step.label, detail: describe(step)) { select(step.id) }
    }
    return items
  }

  private var canvas: some View {
    var link: String?
    if case .link(let id) = panel { link = id }
    return AutoCanvas(
      steps: steps, edges: edges, selected: model.selected, link: link, describe: describe, select: select,
      selectLink: { panel = .link($0) },
      move: { id, point in
        model.edit(step: id) { step in
          step.x = Double(point.x)
          step.y = Double(point.y)
        }
      },
      center: { model.center = $0 }, connect: connect)
  }

  /// Whether it is saved, whose version wins, and how the test run went.
  private var standing: [AutoItem] {
    let error = model.error ?? test.error
    var items: [AutoItem] = []
    if let error { items.append(.notice("error", error, .danger)) }
    if model.conflict {
      return items + [
        .notice("stale", adminText("workflows.staleWorkflow"), .warning),
        .button("theirs", adminText("workflows.takeTheirs")) { Task { await model.read() } },
        .button("mine", adminText("workflows.keepMine")) { Task { _ = await model.save(.overwrite) } }
      ]
    }
    if model.saving {
      items.append(.loading("saving", adminText("workflows.saving")))
    } else if let message = model.message, error == nil {
      items.append(.notice("saved", message))
    }
    let blocked = !model.savable || model.saving
    if model.canRetrySave {
      items.append(.button("retry-save", adminText("common.autosave.retry")) {
        Task { _ = await model.save(.manual) }
      })
    }
    if model.id == nil {
      items.append(.button("create", adminText("workflows.createWorkflow"), disabled: blocked) {
        Task { _ = await model.save(.manual) }
      })
    }
    let label = test.starting ? adminText("workflows.starting")
      : test.running ? adminText("workflows.running") : adminText("workflows.testRun")
    items.append(.button("test", label, disabled: blocked || test.starting || test.running) { test.start(model) })
    if !test.status.isEmpty {
      items.append(.row("result", adminText("workflows.lastTestRun"), detail: AutoWorkflowWords.run(test.status)))
    }
    return items
  }

  private func describe(_ step: AutoStep) -> String {
    let name = sources.name(step)
    let kind = name == nil || name == step.label ? AutoDesignerSources.word(step.type) : name
    let status = test.step(step.id).map { AutoWorkflowWords.stepStatus($0["status"].text) }
    return Auto.joined([kind == step.label ? nil : kind, status])
  }

  // MARK: Over the screen

  private func select(_ id: String?) {
    panel = nil
    model.unreadable = false
    model.selected = id
  }

  private func close() { select(nil) }

  private func connect(_ id: String, _ port: String?, _ target: String?) {
    if let existing = edges.first(where: { $0.from == id && $0.port == port }) {
      model.selected = nil
      panel = .link(existing.id)
    } else if let target, model.connect(AutoEdge(from: id, port: port, target: target)) {
      close()
    } else {
      model.selected = nil
      panel = .connect(Source(id: id, port: port))
    }
  }

  private var sheet: AutoSheet? {
    switch panel {
    case .link(let id): return linkSheet(id)
    case .connect(let source): return connectSheet(source)
    case .add(let after): return addSheet(after)
    case nil: break
    }
    guard let step = model.step else { return nil }
    return AutoSheet(adminText("workflows.stepSettings"), close: close) {
      AutoStepInspector(
        session: session, model: model, sources: sources, step: step, ran: test.step(step.id),
        samples: test.samples, outputs: outputs(step)
      )
      .id(step.id)
    }
  }

  private var cancel: AutoItem { .button("close", adminText("common.cancel"), run: close) }

  private func named(_ id: String) -> String? { steps.first { $0.id == id }?.label }

  private func linkSheet(_ id: String) -> AutoSheet? {
    guard let edge = edges.first(where: { $0.id == id }) else { return nil }
    let title = adminText("workflows.removeConnection")
    return AutoSheet(title, items: [
      .row("edge", Auto.joined([named(edge.from), named(edge.target)], " → ")),
      .button("disconnect", title, danger: true) {
        model.edit { $0.edges.removeAll { $0.id == edge.id } }
        close()
      },
      cancel
    ], close: close)
  }

  private func connectSheet(_ source: Source) -> AutoSheet? {
    guard let from = steps.first(where: { $0.id == source.id }) else { return nil }
    let targets = steps.filter { target in
      target.type != "trigger"
        && AutoSteps.allows(AutoEdge(from: from.id, port: source.port, target: target.id), edges)
    }
    var items = targets.map { target -> AutoItem in
      .row("to-" + target.id, target.label, detail: describe(target)) {
        connect(from.id, source.port, target.id)
      }
    }
    items.append(.button("after", adminText("workflows.addStepAfter", ["node": from.label])) {
      panel = .add(after: source)
    })
    return AutoSheet(
      adminText("workflows.connectFrom", ["node": from.label]), items: items + [cancel], close: close)
  }

  private func addSheet(_ after: Source?) -> AutoSheet {
    let previous = after.flatMap { after in steps.contains { $0.id == after.id } ? after : nil }
    var items: [AutoItem] = []
    for group in sources.groups where previous == nil || group.id != "trigger" {
      items.append(.heading("group-" + group.id, group.label, detail: group.sources.isEmpty ? group.empty : nil))
      for (index, source) in group.sources.enumerated() {
        items.append(.row(
          group.id + "-" + String(index) + "-" + source.id, source.label,
          detail: source.detail == source.label ? nil : source.detail
        ) {
          panel = nil
          model.add(source, after: previous.map { ($0.id, $0.port) })
        })
      }
      if group.id == "agents" {
        items.append(.button("new-agent", adminText("workflows.newAgent")) {
          close()
          session.open("/admin/agents/new")
        })
      }
    }
    return AutoSheet(adminText("workflows.addStep"), items: items + [cancel], close: close)
  }

  /// Where each way out of the step leads.
  private func outputs(_ step: AutoStep) -> [AutoItem] {
    let ports: [(id: String?, name: String)] = step.type == "classifier"
      ? AutoClassifier.ports(step.config).map { ($0.id, $0.name) } : [(nil, step.label)]
    return ports.map { port -> AutoItem in
      let edge = edges.first { $0.from == step.id && $0.port == port.id }
      let target = edge.flatMap { named($0.target) }
      return .row(
        "link-" + (port.id ?? "out"), adminText("workflows.connectFrom", ["node": port.name]),
        detail: target.map { $0 + " · " + adminText("workflows.removeConnection") }
      ) { connect(step.id, port.id, nil) }
    }
  }
}
