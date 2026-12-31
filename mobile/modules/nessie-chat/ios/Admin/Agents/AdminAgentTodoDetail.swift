import NessieUI
import SwiftUI

/// One to-do of an agent, or one template, on a page of its own.
struct AdminAgentTodoPage: View {
  enum Kind { case todo, template }

  let session: AdminSession
  let agentID: String
  let kind: Kind
  let itemID: String
  @StateObject private var actions = AdminAgentActions()
  @State private var title = ""

  private var path: String {
    AdminAgentPath.agent(agentID, kind == .todo ? "/todos/" : "/todo-templates/") + AdminAgentPath.part(itemID)
  }

  var body: some View {
    AdminScreen(
      title: title.isEmpty ? adminText("agents.todos.detail.title") : title, path: session.route.path,
      onRefresh: { await reload() }
    ) {
      let failure = adminText("agents.todos.detail.loadFailed")
      let missing = adminText("agents.todos.detail.notFound")
      AdminAgentLoad(
        session: session, path: AdminAgentPath.agent(agentID), version: actions.version, failure: failure,
        missing: missing
      ) { agent in
        AdminAgentLoad(
          session: session, path: path, version: actions.version, poll: kind == .todo ? 10 : nil,
          failure: failure, missing: missing
        ) { item in
          AdminAgentLoad(session: session, path: "/api/v1/messaging/channels", failure: failure) { channels in
            let rules = AdminAgentTodoRules(
              agent: AdminAgentRecord(agent["data"]), channels: channels["data"].items)
            VStack(alignment: .leading, spacing: NessieSpace.s16) {
              if kind == .todo {
                AdminAgentTodoView(session: session, todo: item["data"], rules: rules, actions: actions)
                  .id(item["data"].id)
              } else {
                AdminAgentTemplateView(
                  session: session, template: item["data"], rules: rules, actions: actions)
              }
            }
          }
          .onAppear { name(item["data"]) }
          .onChange(of: item) { name(item["data"]) }
        }
      }
    }
  }

  private func name(_ item: ChatValue) { title = item[kind == .todo ? "title" : "name"].text }
  @MainActor private func reload() async { actions.refresh() }
}

/// A checklist being worked through, and how to start, steer and stop it.
private struct AdminAgentTodoView: View {
  let session: AdminSession
  let todo: ChatValue
  let rules: AdminAgentTodoRules
  @ObservedObject var actions: AdminAgentActions
  @State private var room = ""
  @State private var linkedRoom: String?
  @State private var making = false

  private var path: String {
    AdminAgentPath.agent(rules.agent.id, "/todos/") + AdminAgentPath.part(todo.id)
  }
  private var active: Bool { ["open", "running"].contains(todo["status"].text) }
  private var editable: Bool {
    rules.canChange(todo, session.viewer) && todo["status"].text != "cancelled"
  }
  private var canMake: Bool { session.viewer.isOwnerOrAdmin || rules.hasHome }

  var body: some View {
    overview
    if active, todo["activeRunId"].text.isEmpty { running }
    if active, editable {
      AdminAgentButton(
        adminText("agents.todos.instances.cancelTodo"), icon: .close, destructive: true,
        busy: actions.busy == "cancel", enabled: actions.busy == nil
      ) { act("cancel", "/cancel", adminText("agents.todos.cancelFailed")) }
    }
    AdminAgentProblem(actions: actions)
    steps
    AdminAgentButton(
      adminText("agents.todos.detail.makeTemplate"), icon: .copy, enabled: canMake && actions.busy == nil
    ) { making = true }
    .nessieSheet(adminText("agents.todos.editor.templateDialogTitle"), isPresented: $making, size: .large) {
      AdminAgentTodoEditor(session: session, agent: rules.agent, mode: .make(todo), hasHome: rules.hasHome) { _ in
        making = false
      }
    }
    if !canMake { AdminAgentLine(adminText("agents.todos.ownerOnly")) }
  }

  @ViewBuilder private var overview: some View {
    let status = todo["status"].text
    let thread = todo["threadId"].text
    NessieSection {
      NessieListRow(
        adminText(
          "agents.todos.instances.progress",
          [
            "done": AdminAgentWords.number(AdminAgentTodoRules.done(todo)),
            "total": AdminAgentWords.number(todo["steps"].items.count),
            "date": AdminAgentWords.date(todo["createdAt"].text),
          ]),
        subtitle: AdminAgentWords.joined([
          AdminAgentTodoRules.visibility(todo["visibility"].text),
          adminText("agents.todos.table.updatedAt", ["date": AdminAgentWords.date(todo["updatedAt"].text)]),
        ]),
        leading: .icon(.checklist),
        accessory: .pill(adminText("agents.todos.status." + status), tone: AdminAgentTodoRules.tone(status)))
    }
    if !thread.isEmpty {
      AdminAgentLoad(
        session: session, path: "/api/v1/agents/threads/" + AdminAgentPath.part(thread) + "/conversation",
        quiet: true
      ) { answer in
        let channel = answer["data"]["channel"].id
        if answer["data"].id == thread, !channel.isEmpty {
          NessieSection {
            NessieListRow(
              adminText("agents.todos.instances.openThread"), leading: .icon(.message), accessory: .chevron
            ) {
              session.open(
                "/channels/" + AdminAgentPath.part(channel) + "/threads/" + AdminAgentPath.part(thread))
            }
          }
          .onChange(of: channel, initial: true) { linkedRoom = channel }
          .onDisappear { linkedRoom = nil }
        }
      }
    }
  }

  @ViewBuilder private var running: some View {
    let rooms = rules.rooms(todo["visibility"].text).filter { $0["viewerIsMember"].yes }
    if !rooms.isEmpty {
      let suggested = rooms.first(where: { $0.id == linkedRoom }) ?? (rooms.count == 1 ? rooms.first : nil)
      let target = room.isEmpty ? suggested : rooms.first(where: { $0.id == room })
      AdminAgentField(adminText("agents.todos.instances.channelForRun")) {
        NessieSelect(
          adminText("agents.todos.instances.channelForRun"),
          selection: Binding(get: { target?.id ?? "" }, set: { room = $0 }),
          options: rooms.map {
            NessieOption($0.id, ($0["type"].text == "dm" ? "" : "#") + $0["label"].text)
          })
          .disabled(actions.busy != nil)
      }
      AdminAgentButton(
        adminText("agents.todos.instances.runNow"), icon: .play, variant: .primary,
        busy: actions.busy == "run", enabled: actions.busy == nil && target != nil
      ) {
        if let target { act("run", "/run", adminText("agents.todos.startFailed"), ["channelId": target.id]) }
      }
    } else {
      AdminAgentNote(adminText("agents.todos.instances.noChannel"))
    }
  }

  private var steps: some View {
    ForEach(Array(todo["steps"].items.enumerated()), id: \.offset) { index, step in
      let status = step["status"].text
      let number = String(index + 1)
      NessieSection {
        NessieListRow(
          number + ". " + step["title"].text,
          subtitle: AdminAgentWords.joined([step["note"].text, step["instructions"].text, changed(step)], "\n"),
          accessory: .pill(adminText("agents.todos.stepStatus." + status), tone: AdminAgentTodoRules.tone(status)),
          titleLines: 4, subtitleLines: 40)
      }
      if editable {
        let label = adminText(
          "agents.todos.instances.stepStatusLabel", ["number": number, "title": step["title"].text])
        AdminAgentField(label) {
          NessieSelect(
            label,
            selection: Binding(get: { status }, set: { if $0 != status { move(step, $0) } }),
            options: AdminAgentTodoRules.statuses.map {
              NessieOption($0, adminText("agents.todos.stepStatus." + $0))
            })
        }
        .disabled(actions.busy != nil)
      }
    }
  }

  private func changed(_ step: ChatValue) -> String {
    switch step["updatedByActorType"].text {
    case "": return adminText("agents.todos.instances.notChangedYet")
    case "agent": return adminText("agents.todos.instances.changedByAgent")
    default: return adminText("agents.todos.instances.changedByPerson")
    }
  }

  private func move(_ step: ChatValue, _ status: String) {
    act(
      "step", "/steps/" + AdminAgentPath.part(step["key"].text), adminText("agents.todos.updateStepFailed"),
      ["status": status])
  }

  private func act(_ id: String, _ tail: String, _ failure: String, _ body: [String: Any] = [:]) {
    actions.run(id, session, fallback: failure) {
      try await session.post(path + tail, body)
      actions.refresh()
    }
  }
}

/// A reusable checklist: starting from it, changing it, and running it on a schedule.
private struct AdminAgentTemplateView: View {
  private enum Panel: String { case copy, edit, schedule }

  let session: AdminSession
  let template: ChatValue
  let rules: AdminAgentTodoRules
  @ObservedObject var actions: AdminAgentActions
  @State private var panel: Panel?

  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  private var status: String { template["status"].text }
  private var canManage: Bool { template["visibility"].text == "private" || admin }
  private var canSchedule: Bool {
    admin && status == "active" && (!rules.agent.builtIn || rules.agent.isAssistant)
  }

  var body: some View {
    overview
    AdminAgentButton(
      adminText("agents.todos.detail.createFromTemplate"), icon: .plus, variant: .primary,
      enabled: status == "active" && actions.busy == nil
    ) { panel = .copy }
    if canManage {
      AdminAgentButton(
        adminText("agents.todos.templates.edit"), icon: .pencil, enabled: actions.busy == nil
      ) { panel = .edit }
      if status != "archived" {
        AdminAgentButton(
          adminText("agents.todos.templates.archive"), icon: .archive, destructive: true,
          busy: actions.busy == "archive", enabled: actions.busy == nil
        ) { archive() }
      }
    } else {
      AdminAgentLine(adminText("agents.todos.ownerOnly"))
    }
    AdminAgentProblem(actions: actions)
    if canSchedule { schedule }
    NessieSection(adminText("agents.todos.editor.orderedSteps")) {
      ForEach(Array(template["steps"].items.enumerated()), id: \.offset) { index, step in
        NessieListRow(
          String(index + 1) + ". " + step["title"].text, subtitle: step["instructions"].text, titleLines: 4,
          subtitleLines: 40)
      }
    }
    .nessieSheet(title, isPresented: $panel.adminAgentShown(), size: panel == .schedule ? .medium : .large) {
      sheet
    }
  }

  private var title: String {
    switch panel {
    case .edit: return adminText("agents.todos.editor.editTitle")
    case .schedule: return adminText("agents.todos.repeatSchedule")
    default: return adminText("agents.todos.editor.todoDialogTitle")
    }
  }

  @ViewBuilder private var sheet: some View {
    switch panel {
    case .edit:
      AdminAgentTodoEditor(
        session: session, agent: rules.agent, mode: .edit(template), hasHome: rules.hasHome
      ) { _ in panel = nil }
      .onDisappear { actions.refresh() }
    case .copy:
      AdminAgentTodoEditor(
        session: session, agent: rules.agent, mode: .copy(template), hasHome: rules.hasHome
      ) { made in
        panel = nil
        if let made {
          session.open(
            "/admin/agents/" + AdminAgentPath.part(rules.agent.id) + "/todos/" + AdminAgentPath.part(made)
              + "?tab=todos")
        }
      }
    case .schedule:
      AdminAgentTodoRepeat(
        session: session, agentID: rules.agent.id, template: template,
        rooms: rules.rooms(template["visibility"].text)
      ) {
        panel = nil
        actions.refresh()
      }
    case nil: EmptyView()
    }
  }

  @ViewBuilder private var overview: some View {
    if status == "draft", template["authorType"].text == "agent" {
      let path = "/api/v1/workflows/approvals?agentId=" + AdminAgentPath.part(rules.agent.id)
        + "&todoTemplateId=" + AdminAgentPath.part(template.id) + "&limit=1"
      AdminAgentLoad(session: session, path: path) { answer in
        let proposal = answer["data"].items.first {
          $0["action"].text == "agent.todo_template.publish" && $0["agentId"].text == rules.agent.id
            && $0["context"]["templateId"].text == template.id && template["version"].count > 0
            && $0["context"]["version"] == template["version"]
        }
        summary(proposal?["status"].text)
      }
    } else {
      summary(nil)
    }
  }

  private func summary(_ proposal: String?) -> some View {
    NessieSection {
      NessieListRow(
        AdminAgentWords.adminCount("agents.todos.templates.stepCount", template["steps"].items.count),
        subtitle: AdminAgentWords.joined(
          [
            AdminAgentTodoRules.visibility(template["visibility"].text), template["description"].text,
            template["authorType"].text == "agent"
              ? adminText("agents.todos.templates.proposedByAgent") : nil,
            proposal == "rejected" ? adminText("agents.todos.templates.rejected") : nil,
            proposal == "pending" ? adminText("agents.todos.templates.awaitingApproval") : nil,
          ], "\n"),
        leading: .icon(.copy),
        accessory: .pill(
          adminText("agents.todos.templateStatus." + status), tone: AdminAgentTodoRules.tone(status)),
        subtitleLines: 12)
    }
  }

  private func archive() {
    actions.run("archive", session, fallback: adminText("agents.todos.archiveFailed")) {
      let path = AdminAgentPath.agent(rules.agent.id, "/todo-templates/") + AdminAgentPath.part(template.id)
      try await session.post(path + "/archive")
      actions.refresh()
    }
  }

  private var schedule: some View {
    AdminAgentLoad(
      session: session,
      path: "/api/v1/workflows/agents/" + AdminAgentPath.part(rules.agent.id) + "/triggers?state=live",
      version: actions.version, failure: adminText("agents.todos.detail.loadFailed")
    ) { answer in
      let trigger = answer["data"].items.first { $0["config"]["todoTemplateId"].text == template.id }
      if let trigger {
        let state = ConversationTriggerFacts.state(trigger).label
        let broken = ["error", "needs_reauthorization"].contains(trigger["status"].text)
        let given = trigger["name"].text
        let name = given.isEmpty ? adminText("agents.todos.schedule") : given
        NessieSection {
          NessieListRow(
            broken ? adminText("agents.todos.scheduleNeedsRepair", ["status": state])
              : adminText("agents.todos.scheduleRepeats", ["name": name, "status": state]),
            leading: .icon(.calendarClock, tone: broken ? .warning : .neutral), accessory: .chevron
          ) { session.open("/admin/automations/triggers/" + AdminAgentPath.part(trigger.id)) }
        }
      } else {
        AdminAgentButton(adminText("agents.todos.repeatSchedule"), icon: .calendarClock) { panel = .schedule }
      }
    }
  }
}

/// Runs a template again every so many hours.
private struct AdminAgentTodoRepeat: View {
  let session: AdminSession
  let agentID: String
  let template: ChatValue
  let rooms: [ChatValue]
  let close: () -> Void
  @StateObject private var actions = AdminAgentActions()
  @State private var room = ""
  @State private var hours = "24"

  var body: some View {
    if let target = rooms.first(where: { $0.id == room }) ?? rooms.first {
      AdminAgentField(adminText("agents.todos.scheduleChannel")) {
        NessieSelect(
          adminText("agents.todos.scheduleChannel"),
          selection: Binding(get: { target.id }, set: { room = $0 }),
          options: rooms.map { NessieOption($0.id, $0["label"].text) })
      }
      AdminAgentField(adminText("agents.todos.scheduleEveryHours"), required: true) {
        NessieTextField("24", text: $hours).keyboardType(.decimalPad)
      }
      AdminAgentProblem(actions: actions)
      AdminAgentButton(
        actions.busy == nil ? adminText("agents.todos.createSchedule") : adminText("agents.todos.scheduling"),
        variant: .primary, busy: actions.busy != nil
      ) { create(target.id) }
    } else {
      AdminAgentNote(adminText("agents.todos.instances.noChannel"))
    }
  }

  private func create(_ channel: String) {
    let failure = adminText("agents.todos.scheduleCreateFailed")
    // A decimal pad writes the reader's own separator.
    let amount = Double(hours.trimmingCharacters(in: .whitespaces).replacingOccurrences(of: ",", with: ".")) ?? 0
    guard amount.isFinite, amount > 0, amount < 100_000, (amount * 60).rounded() >= 1 else {
      actions.fail("create", failure)
      return
    }
    let count = AdminAgentWords.number(.number(amount))
    let name = AdminAgentWords.adminCount(
      "agents.todos.scheduledTriggerName", amount == amount.rounded() ? Int(amount) : 2, ["count": count])
    let config: [String: Any] = [
      "interval_minutes": Int((amount * 60).rounded()), "todoTemplateId": template.id,
    ]
    let body: [String: Any] = [
      "type": "interval", "targetChannelId": channel, "name": name,
      "description": adminText("agents.todos.scheduledTriggerDescription"), "config": config,
    ]
    actions.run("create", session, fallback: failure) {
      try await session.post("/api/v1/workflows/agents/" + AdminAgentPath.part(agentID) + "/triggers", body)
      close()
    }
  }
}
