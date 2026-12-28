import SwiftUI

/// Workflows of the version 2 engine: the team's own, and what one ticket waits for (`WorkflowV2.tsx`).
struct AutoPlan: View {
  let session: AdminSession
  @StateObject private var model: AutoPlanModel
  @State private var binding = false

  init(session: AdminSession) {
    self.session = session
    _model = StateObject(wrappedValue: AutoPlanModel(session: session))
  }

  /// Another workflow, ticket or run is another canvas, with nothing chosen on it.
  private var canvas: String {
    if model.isTicket { return (model.units == nil ? "" : "units") + model.ticket }
    return model.pinned?.id ?? (model.draft.id.isEmpty ? model.starter : model.draft.id)
  }

  var body: some View {
    content.task { model.begin() }
  }

  @ViewBuilder private var content: some View {
    if model.busy || model.canManage == nil {
      screen(waiting)
    } else if model.isTicket, model.plan == nil {
      screen(head)
    } else if let advanced = model.advanced, model.pinned == nil, model.canManage == true {
      screen(head + [
        .field("advanced-json", adminText("workflows.advancedJson"), AutoField(
          value: advanced, area: true, limit: 200_000, verbatim: true, change: { model.advanced = $0 }))
      ] + tail)
    } else {
      AutoPlanDiagram(session: session, model: model, head: head, tail: tail, over: sheet).id(canvas)
    }
  }

  private func screen(_ items: [AutoItem]) -> some View {
    AutoScreen(session: session, title: adminText("workflows.workflows"), items: items, sheet: sheet)
  }

  private var note: [AutoItem] {
    if !model.message.isEmpty { return [.notice("message", model.message)] }
    guard !model.busy, model.needsSaveForPublication else { return [] }
    return [.notice("message", adminText("workflows.editorV2.saveBeforePublish"))]
  }

  private var waiting: [AutoItem] {
    if model.busy || model.message.isEmpty { return note + [.loading("loading")] }
    return note + [.button("retry", adminText("common.retry"), run: model.initialise)]
  }

  private var head: [AutoItem] {
    var items = note
    if model.canManage == true {
      items.append(.tabs("view", adminText("workflows.workflows"), model.mode, ["team", "ticket"].map { id in
        AutoChoice(id, AutoPlanStarters.kindWord(id)) { model.choose(mode: id) }
      }))
    } else {
      items.append(.notice("read-only", adminText("workflows.editorV2.readOnly")))
    }
    items += model.isTicket ? ticket : team
    if model.isTicket, model.plan == nil { return items }
    guard model.canManage == true, model.pinned == nil else { return items }
    return items + [
      .button("save", adminText("workflows.v2.save"), primary: true, run: model.save),
      .toggle("advanced", adminText("workflows.advancedJson"), model.advanced != nil) {
        let shown = model.isTicket ? model.plan ?? .null : model.graph
        model.advanced = model.advanced == nil ? Auto.pretty(shown) : nil
      }
    ]
  }

  // MARK: A ticket

  private var ticket: [AutoItem] {
    var items: [AutoItem] = [
      .field("ticket", adminText("workflows.v2.ticket"), AutoField(
        value: model.ticket, verbatim: true, change: { model.choose(ticket: $0) })),
      .button("load", adminText("workflows.v2.load"), disabled: model.ticket.isEmpty, run: model.loadPlan)
    ]
    guard let plan = model.plan, model.advanced == nil else { return items }
    items.append(.toggle("units", adminText("workflows.v2.units"), model.showsUnits) { model.showsUnits.toggle() })
    if model.canManage == true {
      items.append(.select(
        "revision", adminText("workflows.v2.revisionId"), plan["revisionId"].text,
        [("", adminText("workflows.v2.publish"))] + model.revisions
      ) { model.load(revision: $0) })
    }
    return items
  }

  // MARK: The team

  private var choices: [(String, String)] {
    let ours = model.workflows.map { workflow -> (String, String) in
      let ill = workflow["revisions"].items.contains { revision in
        revision["installations"].items.contains { !$0["healthIssue"].text.isEmpty }
      }
      return (workflow.id, workflow["name"].text + (ill ? " ⚠" : ""))
    }
    return ours + AutoPlanStarters.all.map { ($0, AutoPlanStarters.word($0)) }
  }

  private var team: [AutoItem] {
    let published = model.published
    let version = published.map { "v" + String($0["version"].count) }
    var items: [AutoItem] = [
      .select(
        "workflow", adminText("workflows.workflows"), model.draft.id.isEmpty ? model.starter : model.draft.id, choices
      ) { model.choose(workflow: $0) },
      .field("name", adminText("workflows.workflowName"), AutoField(
        value: model.draft.name, detail: version ?? adminText("workflows.draft"), disabled: model.pinned != nil,
        change: { model.draft.name = $0 }))
    ]
    guard model.pinned == nil else { return items }
    if !model.draft.id.isEmpty {
      items.append(.button("publish", adminText("workflows.v2.publish"), disabled: !model.canPublish,
                           run: model.publish))
    }
    guard let published else { return items }
    items.append(.button("install", adminText("workflows.install"), run: model.install))
    let installations = published["installations"].items
    if !installations.isEmpty {
      items.append(.select(
        "installation", adminText("workflows.installations"), model.installation,
        installations.enumerated().map { index, row -> (String, String) in
          (row.id, Auto.joined([
            model.workflow?["name"].text, version,
            adminText("workflows.editorV2.installation", ["number": String(index + 1)]),
            row["revokedAt"].text.isEmpty ? nil : adminText("workflows.editorV2.revoked")
          ]))
        }
      ) { model.choose(installation: $0) })
    }
    return items
  }

  // MARK: Runs

  private var tail: [AutoItem] {
    guard !model.isTicket, !model.installation.isEmpty else { return [] }
    var items: [AutoItem] = []
    if let issue = model.issue {
      items.append(.notice("issue", issue == "destination" ? adminText("workflows.editorV2.destinationHealth")
        : adminText("workflows.editorV2.authHealth"), .danger))
    }
    let free = model.pinned == nil
    let manual = model.graph["nodes"].items.contains { $0["trigger"]["kind"].text == "manual" }
    if free, manual { items.append(.button("run", adminText("workflows.run"), run: model.start)) }
    items.append(.button("accept", adminText("workflows.v2.accept")) { model.grant(true) })
    items.append(.button("revoke", adminText("workflows.v2.revoke"), danger: true) { model.grant(false) })
    if free { items.append(.button("binding", adminText("workflows.v2.bind")) { binding = true }) }
    items.append(.field("run-id", adminText("workflows.v2.runId"), AutoField(
      value: model.runID, disabled: !free, verbatim: true, change: { model.choose(run: $0) })))
    items.append(.button(
      "refresh", adminText("workflows.v2.refresh"), disabled: model.runID.isEmpty, run: model.readRun))
    if let run = model.pinned { items += controls(run) }
    return items
  }

  private func hint(_ run: ChatValue) -> String? {
    switch run["status"].text {
    case "paused":
      return run["cursor"]["incident"]["recovery"].text == "reauthorize"
        ? adminText("workflows.editorV2.authHealth") : adminText("workflows.v2.pausedHint")
    case "reconciling": return adminText("workflows.editorV2.recover")
    case "failed": return adminText("workflows.editorV2.retryHint")
    default: return nil
    }
  }

  private func controls(_ run: ChatValue) -> [AutoItem] {
    let status = run["status"].text
    var items: [AutoItem] = [
      .row("run-status", AutoPlanStarters.kindWord(status), detail: hint(run)),
      .button("close-run", adminText("workflows.v2.closeRun"), run: model.closeRun)
    ]
    for (command, states) in AutoPlanModel.controls where states.contains(status) {
      items.append(.button(command, AutoPlanStarters.kindWord(command), danger: command == "workflow_cancel") {
        model.control(command)
      })
    }
    guard status == "waiting" else { return items }
    for (id, result) in Auto.fields(run["results"]).sorted(by: { $0.key < $1.key }) {
      let question = run["questions"][id].text
      let outcome = result["outcome"].text
      let asks = ["human_approval", "approval_requested", "hold"].contains(outcome)
      guard !question.isEmpty, result["state"].text == "waiting", asks else { continue }
      items.append(.row("question-" + id, question))
      items.append(.button("approved-" + id, adminText("workflows.v2.approved")) { model.decide(id, "approved") })
      if outcome != "hold" {
        items.append(.button("changes-" + id, adminText("workflows.v2.changes")) { model.decide(id, "changes") })
      }
    }
    return items
  }

  private var sheet: AutoSheet? {
    guard binding else { return nil }
    return AutoSheet(adminText("workflows.v2.bind"), close: { binding = false }) {
      AutoPlanBinding(session: session, model: model) { binding = false }
    }
  }
}

/// Which project, board and kind of ticket an installation works for.
private struct AutoPlanBinding: View {
  let session: AdminSession
  @ObservedObject var model: AutoPlanModel
  let close: () -> Void
  @StateObject private var projects = AutoQuery()
  @StateObject private var boards = AutoQuery()
  @StateObject private var types = AutoQuery()
  @State private var raw = false

  private static let base = "/api/v1/tasks/projects"

  private var selector: ChatValue? {
    guard let value = Auto.parse(model.binding), case .object = value else { return nil }
    return value
  }

  private var boardsPath: String? {
    Auto.filled(selector?["projectId"].text).map { Self.base + "/" + Auto.segment($0) + "/boards" }
  }

  private var typesPath: String? {
    guard let boardsPath, let board = Auto.filled(selector?["boardId"].text) else { return nil }
    return boardsPath + "/" + Auto.segment(board) + "/types"
  }

  var body: some View {
    AutoItems(items: items)
      .task { await projects.load(session, Self.base) }
      .task(id: boardsPath) { await boards.load(session, boardsPath) }
      .task(id: typesPath) { await types.load(session, typesPath) }
  }

  private func patch(_ patch: AutoClassifier.Patch) {
    model.binding = AutoJMESRun.compact(AutoPlanGraph.patched(selector ?? .object([:]), patch))
  }

  private func named(_ id: String) -> ChatValue? { id.isEmpty ? nil : .string(id) }

  private var items: [AutoItem] {
    let selector = self.selector
    var items: [AutoItem] = [.toggle("raw", adminText("workflows.advancedJson"), raw) { raw.toggle() }]
    if raw {
      items.append(.field("binding", adminText("workflows.v2.bind"), AutoField(
        value: model.binding, area: true, error: selector == nil ? adminText("workflows.invalidJson") : nil,
        verbatim: true, change: { model.binding = $0 })))
    } else if let selector {
      items += pickers(selector)
    }
    items.append(.button("bind", adminText("workflows.v2.bind"), primary: true, disabled: selector == nil) {
      close()
      model.bind()
    })
    return items
  }

  private func pickers(_ selector: ChatValue) -> [AutoItem] {
    let (project, board) = (selector["projectId"].text, selector["boardId"].text)
    let projectWord = adminText("workflows.editorV2.project")
    var items: [AutoItem] = [
      .select("project", projectWord, project, [("", projectWord)] + projects.rows(Self.base).map {
        ($0.id, $0["name"].text)
      }) { patch(["projectId": named($0), "boardId": nil, "ticketType": nil]) }
    ]
    if project.isEmpty { return items }
    let boardWord = adminText("workflows.editorV2.board")
    items.append(.select("board", boardWord, board, [("", boardWord)] + boards.rows(boardsPath).map {
      ($0.id, projectsBoardName($0))
    }) { patch(["boardId": named($0), "ticketType": nil]) })
    if board.isEmpty { return items }
    let typeWord = adminText("workflows.editorV2.workType")
    let listed = types.value(typesPath)?["types"].items ?? []
    items.append(.select("type", typeWord, selector["ticketType"].text, [("", typeWord)] + listed.map {
      ($0.id, $0["name"].text)
    }) { patch(["ticketType": named($0)]) })
    return items
  }
}
