import SwiftUI

/// One installation of a workflow: its triggers and its runs (`WorkflowRun.tsx`, Installation).
struct AutoInstallation: View {
  let session: AdminSession
  let id: String
  let head: [AutoItem]
  let open: (String) -> Void
  @StateObject private var query = AutoQuery()
  @StateObject private var template = AutoQuery()
  @StateObject private var channels = AutoQuery()
  @StateObject private var triggers = AutoQuery()
  @StateObject private var runs = AutoPages()
  @StateObject private var work = AutoWork()
  @StateObject private var registry = AutoTriggerRegistry()
  @State private var adding = false

  private var path: String { "/api/v1/workflows/workflow-installations?installationId=" + Auto.query(id) }
  private var base: String { "/api/v1/workflows/workflow-installations/" + Auto.segment(id) }
  private var runsPath: String { runs.path(base + "/runs") }
  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  private var installation: ChatValue? { query.data?.items.first { $0.id == id } }
  private var templateID: String { installation?["workflowTemplateId"].text ?? "" }

  var body: some View {
    AutoScreen(
      session: session, title: adminText("triggers.automations.title"), items: items, sheet: sheet,
      refresh: {
        await query.load(session, path)
        await triggers.load(session, base + "/triggers")
        await runs.load(session, runsPath)
      }
    )
    .task {
      await query.load(session, path)
      await triggers.load(session, base + "/triggers")
      await channels.load(session, "/api/v1/messaging/channels")
    }
    .task(id: templateID) {
      if admin, !templateID.isEmpty {
        await template.load(session, "/api/v1/workflows/" + Auto.segment(templateID))
      }
    }
    .task(id: runsPath) { await runs.load(session, runsPath) }
    .task(id: adding) { if adding { await registry.load(session) } }
  }

  private var items: [AutoItem] {
    let failed = adminText("workflows.loadWorkflowsError")
    if let pending = query.state(session, failed) { return head + pending }
    guard let installation else { return head + [.empty("missing", failed)] }
    return head + facts(installation) + triggerRows + runRows
  }

  private func facts(_ row: ChatValue) -> [AutoItem] {
    let status = AutoWorkflowWords.installation(row["status"].text)
    let startable = row["active"].yes && row["status"].text != "disabled"
    var items: [AutoItem] = [
      .row(
        "installation", Auto.filled(template.data?["name"].text) ?? AutoWorkflowWords.short(templateID),
        detail: adminText("workflows.installation", ["id": AutoWorkflowWords.short(id)]), meta: status),
      .button(
        "start", work.busy ? adminText("workflows.starting") : adminText("workflows.startRun"), primary: true,
        disabled: !startable || work.busy
      ) {
        work.run("start", session) {
          try await session.post(base + "/run", ["input": [String: Any]()])
          await runs.load(session, runsPath)
        }
      }
    ]
    if !startable { items.append(.notice("blocked", adminText("workflows.installationBlocked", ["status": status]))) }
    if let error = work.error { items.append(.notice("start-error", error, .danger)) }
    items.append(.row("channel", adminText("workflows.channel"), detail: channel(row["channelId"].text)))
    items.append(.row(
      "version", adminText("workflows.templateVersion"), detail: "v" + String(row["workflowTemplateVersion"].count)))
    items.append(.row("created", adminText("workflows.created"), detail: Auto.stamp(row["createdAt"].text)))
    items.append(.row("updated", adminText("workflows.updated"), detail: Auto.stamp(row["updatedAt"].text)))
    return items
  }

  private func channel(_ id: String) -> String {
    if id.isEmpty { return adminText("workflows.notBound") }
    return Auto.filled(channels.data?.items.first { $0.id == id }?["label"].text) ?? AutoWorkflowWords.short(id)
  }

  private var triggerRows: [AutoItem] {
    var items: [AutoItem] = [.heading("triggers", adminText("workflows.triggers"))]
    if admin { items.append(.button("add-trigger", adminText("workflows.addTrigger")) { adding = true }) }
    if let pending = triggers.state(session, prefix: "triggers-") { return items + pending }
    let rows = (triggers.data?.items ?? []).sorted { name($0).localizedStandardCompare(name($1)) == .orderedAscending }
    if rows.isEmpty { items.append(.empty("no-triggers", adminText("workflows.noTriggers"))) }
    return items + rows.map { trigger in
      .row(
        trigger.id, name(trigger),
        detail: Auto.joined([
          ConversationTriggerFacts.summary(trigger, locale: chatLocale()),
          ConversationTriggerFacts.relative(trigger["nextRunAt"].text, now: Date())
        ]),
        meta: ConversationTriggerFacts.state(trigger).label
      ) { session.open(Auto.trigger(trigger.id)) }
    }
  }

  private func name(_ trigger: ChatValue) -> String {
    Auto.filled(trigger["name"].text)
      ?? Auto.word(Auto.adminKey("workflows.triggerType." + trigger["type"].text), or: trigger["type"].text)
  }

  private var runRows: [AutoItem] {
    let heading: [AutoItem] = [.heading("runs", adminText("workflows.runs"))]
    if let pending = runs.state(session, adminText("workflows.runsError"), prefix: "runs-") {
      return heading + pending
    }
    if runs.rows.isEmpty { return heading + [.empty("no-runs", adminText("workflows.noRuns"))] + runs.pager() }
    return heading + runs.rows.map { run in
      let start = Auto.filled(run["startedAt"].text) ?? run["createdAt"].text
      let said = Auto.filled(run["errorMessage"].text) ?? run["summary"].text
      return .row(
        run.id, adminText("workflows.runTitle", ["id": AutoWorkflowWords.short(run.id)]),
        detail: Auto.joined([
          AutoWorkflowWords.when(start), AutoWorkflowWords.duration(start, run["finishedAt"].text),
          AutoWorkflowWords.reason(said)
        ]),
        meta: AutoWorkflowWords.run(run["status"].text)) { open(run.id) }
    } + runs.pager()
  }

  private var sheet: AutoSheet? {
    guard adding, admin, let installation else { return nil }
    let close = { adding = false }
    return AutoSheet(adminText("triggers.editor.createTitle"), close: close, content: {
      AutoTriggerEditor(
        session: session, registry: registry, trigger: nil, target: .installation(installation.id),
        close: close
      ) { _ in
        adding = false
        Task { await triggers.load(session, base + "/triggers") }
      }
    })
  }
}

/// One run of a workflow, step by step (`WorkflowRun.tsx`, WorkflowRun).
struct AutoWorkflowRun: View {
  let session: AdminSession
  let id: String
  let head: [AutoItem]
  @StateObject private var query = AutoQuery()
  @StateObject private var work = AutoWork()
  @State private var opened = ""

  private var path: String { "/api/v1/workflows/workflow-runs/" + Auto.segment(id) }
  private var admin: Bool { session.viewer.isOwnerOrAdmin }

  var body: some View {
    AutoScreen(
      session: session, title: adminText("triggers.automations.title"), items: items,
      refresh: { await query.load(session, path) }
    )
    .task { await query.load(session, path) }
  }

  private func act(_ name: String, _ address: String) {
    work.run(name, session) {
      try await session.post(address)
      await query.load(session, path)
    }
  }

  private var items: [AutoItem] {
    let failed = adminText("workflows.thisRunError")
    if let pending = query.state(session, failed) { return head + pending }
    guard let answer = query.data, answer["run"].id == id else { return head + [.empty("missing", failed)] }
    let run = answer["run"]
    return head + facts(run) + commands(run) + record(run) + steps(answer["steps"].items, run["status"].text)
  }

  private func facts(_ run: ChatValue) -> [AutoItem] {
    let start = Auto.filled(run["startedAt"].text) ?? run["createdAt"].text
    let end = run["finishedAt"].text
    var items: [AutoItem] = [.row(
      "run", adminText("workflows.runTitle", ["id": AutoWorkflowWords.short(id)]),
      detail: Auto.joined([
        adminText("workflows.started") + " " + Auto.stamp(start),
        end.isEmpty ? nil : adminText("workflows.finished") + " " + Auto.stamp(end),
        AutoWorkflowWords.duration(start, end)
      ]),
      meta: AutoWorkflowWords.run(run["status"].text))]
    if run["privateManualStart"].yes, let trigger = Auto.filled(run["triggerId"].text) {
      items.append(.row("trigger", adminText("triggers.detail.privateManualStart")) {
        session.open(Auto.trigger(trigger))
      })
    }
    if let first = Auto.filled(run["retriedFromWorkflowRunId"].text) {
      items.append(.row("retry-of", adminText("workflows.retryOf"), detail: AutoWorkflowWords.short(first)))
    }
    return items
  }

  private func commands(_ run: ChatValue) -> [AutoItem] {
    let status = run["status"].text
    let busy = work.busy || query.fetching
    var items: [AutoItem] = []
    if admin, ["pending", "running"].contains(status) {
      items.append(.button(
        "cancel", work.running == "cancel" ? adminText("workflows.cancelling") : adminText("workflows.cancel"),
        danger: true, disabled: busy
      ) { act("cancel", path + "/cancel") })
    }
    if admin, ["cancelled", "completed", "failed"].contains(status) {
      items.append(.button(
        "retry-run", work.running == "retry" ? adminText("workflows.retrying") : adminText("workflows.retry"),
        disabled: busy
      ) { act("retry", path + "/retry") })
    }
    if let error = work.error { items.append(.notice("action-error", error, .danger)) }
    return items
  }

  private func record(_ run: ChatValue) -> [AutoItem] {
    var items: [AutoItem] = []
    if let error = Auto.filled(run["errorMessage"].text) {
      items.append(.notice("run-error", AutoWorkflowWords.reason(error), .danger))
    }
    return items + json("run-input", adminText("workflows.runInput"), run["input"])
      + json("run-output", adminText("workflows.runOutput"), run["output"])
  }

  /// What went in or came out: a line that opens to the value itself.
  private func json(_ name: String, _ label: String, _ value: ChatValue) -> [AutoItem] {
    if Auto.isEmpty(value) { return [] }
    let expanded = opened == name
    let row = AutoItem.row(name, label, detail: expanded ? Auto.pretty(value) : nil) {
      opened = expanded ? "" : name
    }
    return [row]
  }

  private func steps(_ steps: [ChatValue], _ status: String) -> [AutoItem] {
    var items: [AutoItem] = [.heading("steps", adminText("workflows.steps"))]
    if steps.isEmpty { items.append(.empty("empty", adminText("workflows.noStepRuns"))) }
    let active = admin && ["pending", "running"].contains(status)
    for step in steps {
      let agent = Auto.filled(step["agentRunId"].text)
      let task = Auto.filled(step["taskId"].text)
      items.append(.row(
        step.id, "\(step["sequence"].count + 1). " + step["title"].text,
        detail: Auto.joined([
          AutoWorkflowWords.step(step["stepType"].text),
          AutoWorkflowWords.duration(step["startedAt"].text, step["finishedAt"].text),
          agent.map { adminText("workflows.agentRun", ["id": AutoWorkflowWords.short($0)]) },
          task.map { adminText("workflows.task", ["id": AutoWorkflowWords.short($0)]) },
          AutoWorkflowWords.reason(step["errorMessage"].text)
        ]),
        meta: AutoWorkflowWords.stepStatus(step["status"].text)))
      if active { items += moves(step) }
      items += json("input-" + step.id, adminText("workflows.input"), step["input"])
      items += json("output-" + step.id, adminText("workflows.output"), step["output"])
    }
    return items
  }

  private func moves(_ step: ChatValue) -> [AutoItem] {
    let status = step["status"].text
    guard status == "pending" || status == "blocked" else { return [] }
    let second = status == "pending" ? ("block", adminText("workflows.block"))
      : ("unblock", adminText("workflows.unblock"))
    return [("skip", adminText("workflows.skip")), second].map { move in
      .button(move.0 + "-" + step.id, move.1, disabled: work.busy || query.fetching) {
        act(move.0, "/api/v1/workflows/workflow-step-runs/" + Auto.segment(step.id) + "/" + move.0)
      }
    }
  }
}
