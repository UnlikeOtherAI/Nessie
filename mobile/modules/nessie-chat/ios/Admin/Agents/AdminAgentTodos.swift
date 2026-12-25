import NessieUI
import SwiftUI

/// The words and rules every to-do screen of an agent shares.
struct AdminAgentTodoRules {
  static let steps = 50
  static let stepTitle = 200
  static let stepWords = 2000
  static let name = 120
  static let description = 500
  static let statuses = ["pending", "running", "completed", "failed", "skipped"]

  let agent: AdminAgentRecord
  let channels: [ChatValue]

  /// The Personal Assistant and the built-in agents keep each person's to-dos to that person.
  var personal: Bool { agent.isAssistant || !agent.slug.isEmpty }

  private var bound: [ChatValue] {
    let joined = Set(agent.value["channelIds"].items.map(\.text))
    return channels.filter { joined.contains($0.id) }
  }

  private func isHome(_ channel: ChatValue) -> Bool {
    channel["type"].text == "dm" && channel["visibility"].text == "private" && !channel["isGroupDm"].yes
      && channel["dmUserId"].text.isEmpty
  }

  var hasHome: Bool { personal || bound.contains(where: isHome) }

  /// The rooms a to-do may run in: a private one only in the reader's own conversation with the agent.
  func rooms(_ visibility: String) -> [ChatValue] {
    let own = agent.isAssistant ? "personal_assistant" : "system_agent"
    return bound.filter { channel in
      (visibility != "private" || isHome(channel)) && (!personal || channel["systemChannelType"].text == own)
    }
  }

  func canChange(_ todo: ChatValue, _ viewer: AdminViewer) -> Bool {
    if viewer.isOwnerOrAdmin { return true }
    guard !viewer.userID.isEmpty else { return false }
    return personal || todo["createdByUserId"].text == viewer.userID || agent.owner == viewer.userID
  }

  static func visibility(_ value: String) -> String {
    value == "private" ? adminText("agents.todos.visibility.private") : adminText("agents.todos.visibility.team")
  }

  static func tone(_ status: String) -> NessieTone {
    switch status {
    case "running", "open": return .info
    case "completed", "active": return .success
    case "failed": return .danger
    case "draft": return .warning
    default: return .neutral
    }
  }

  static func done(_ todo: ChatValue) -> Int {
    todo["steps"].items.filter { $0["status"].text == "completed" }.count
  }
}

/// An agent's to-dos and the templates they start from.
struct AdminAgentTodos: View {
  let session: AdminSession
  let agent: AdminAgentRecord
  let reload: () -> Void
  @State private var version = 0
  @State private var creating = false

  private var personal: Bool { AdminAgentTodoRules(agent: agent, channels: []).personal }
  private var base: String { "/admin/agents/" + AdminAgentPath.part(agent.id) }

  var body: some View {
    if agent.todosEnabled {
      VStack(alignment: .leading, spacing: NessieSpace.s16) {
        AdminAgentLine(
          personal ? adminText("agents.todos.templates.privateDescription")
            : adminText("agents.todos.table.description"))
        AdminAgentButton(adminText("agents.todos.table.newItem"), icon: .plus) { creating = true }
        list
      }
      .nessieSheet(adminText("agents.todos.editor.todoDialogTitle"), isPresented: $creating, size: .large) {
        AdminAgentTodoEditor(session: session, agent: agent, mode: .new, hasHome: personal) { _ in
          creating = false
          version += 1
        }
      }
    } else {
      AdminAgentTodosSwitch(session: session, agent: agent, reload: reload)
    }
  }

  private var list: some View {
    AdminAgentFeed(
      session: session, path: AdminAgentPath.agent(agent.id, "/todo-items"), version: version,
      failure: adminText("agents.todos.loadFailed")
    ) { rows in
      if rows.isEmpty {
        NessieEmptyState(adminText("agents.todos.table.empty"), icon: .checklist)
      } else {
        NessieSection {
          ForEach(rows, id: \.agentTodoID) { row in
            if row["kind"].text == "todo" { todo(row["todo"]) } else { template(row["template"]) }
          }
        }
      }
    }
  }

  private func todo(_ todo: ChatValue) -> some View {
    let status = todo["status"].text
    let progress = [
      "done": AdminAgentWords.number(AdminAgentTodoRules.done(todo)),
      "total": AdminAgentWords.number(todo["steps"].items.count),
    ]
    return NessieListRow(
      todo["title"].text,
      subtitle: AdminAgentWords.joined([
        AdminAgentTodoRules.visibility(todo["visibility"].text),
        adminText("agents.todos.table.progressValue", progress), AdminAgentWords.date(todo["updatedAt"].text),
      ]),
      leading: .icon(.checklist),
      accessory: .pill(adminText("agents.todos.status." + status), tone: AdminAgentTodoRules.tone(status))
    ) { session.open(base + "/todos/" + AdminAgentPath.part(todo.id) + "?tab=todos") }
  }

  private func template(_ template: ChatValue) -> some View {
    let status = template["status"].text
    return NessieListRow(
      template["name"].text,
      subtitle: AdminAgentWords.joined([
        adminText("agents.todos.table.templatePill"),
        AdminAgentTodoRules.visibility(template["visibility"].text),
        AdminAgentWords.adminCount("agents.todos.table.stepCount", template["steps"].items.count),
        AdminAgentWords.date(template["updatedAt"].text),
      ]),
      leading: .icon(.copy),
      accessory: .pill(adminText("agents.todos.templateStatus." + status), tone: AdminAgentTodoRules.tone(status))
    ) { session.open(base + "/todo-templates/" + AdminAgentPath.part(template.id) + "?tab=todos") }
  }
}

private extension ChatValue {
  var agentTodoID: String { self["todo"].id + self["template"].id }
}
