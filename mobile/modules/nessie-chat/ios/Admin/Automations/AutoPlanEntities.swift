import Foundation

/// The people, agents, boards and columns a version 2 step can name, each read when a step asks for it
/// (`useEntityFields`, `useWorkflowOrganize`).
@MainActor final class AutoPlanEntities: ObservableObject {
  @Published private(set) var agents: [ChatValue] = []
  @Published private(set) var people: [ChatValue] = []
  @Published private(set) var projects: [ChatValue] = []
  @Published private(set) var boards: [ChatValue] = []
  @Published private(set) var groups: [ChatValue] = []
  /// Which project's boards are listed. A step keeps the board, never the project it was found through.
  @Published var project = ""
  @Published var board = ""

  private static func rows(_ session: AdminSession, _ path: String) async -> [ChatValue] {
    let answer = try? await session.get(path)
    return answer?.items ?? []
  }

  /// What each kind of step lets a person choose from.
  func load(_ session: AdminSession, for wants: Set<String>) async {
    if wants.contains("agents"), agents.isEmpty { agents = await Self.rows(session, "/api/v1/agents") }
    if wants.contains("people"), people.isEmpty {
      let page = try? await session.get("/api/v1/identity/team/members")
      people = page?["items"].items.filter { !$0["userId"].text.isEmpty } ?? []
    }
    if wants.contains("projects"), projects.isEmpty {
      projects = await Self.rows(session, "/api/v1/tasks/projects")
    }
    if wants.contains("groups"), groups.isEmpty {
      groups = Self.groups(await Self.rows(session, "/api/v1/executors/dev/machines/t3-sessions"))
    }
  }

  func loadBoards(_ session: AdminSession) async {
    boards = []
    let asked = project
    if asked.isEmpty { return }
    let found = await Self.rows(session, "/api/v1/tasks/projects/" + Auto.segment(asked) + "/boards")
    if asked == project { boards = found }
  }

  /// The session groups of the reader's computers, each under the name used last.
  private static func groups(_ lists: [ChatValue]) -> [ChatValue] {
    let shared = lists.filter { $0["enabled"].yes && !$0["serviceOnly"].yes }
    let rows = shared.flatMap { $0["snapshot"]["rows"].items }.sorted { $0["updatedAt"].text > $1["updatedAt"].text }
    var known: Set<String> = []
    let groups = rows.map { $0["group"] }.filter { !$0.id.isEmpty && known.insert($0.id).inserted }
    return groups.sorted { $0["name"].text.localizedCompare($1["name"].text) == .orderedAscending }
  }

  /// A choice among them, with nothing chosen first. One that is saved and not listed stays named.
  static func select(
    _ id: String, _ label: String, _ options: [(String, String)], _ value: String,
    choose: @escaping (String) -> Void
  ) -> AutoItem {
    var choices = [("", label)] + options
    if !value.isEmpty, !options.contains(where: { $0.0 == value }) {
      choices.append((value, adminText("workflows.editorV2.currentChoice")))
    }
    return .select("entity-" + id, label, value, choices, choose: choose)
  }

  /// What a T3 session tool does to a session, and to which (`WorkflowOrganize.ts`).
  func organize(
    _ tool: String, _ args: ChatValue, patch: @escaping (ChatValue) -> Void
  ) -> [AutoItem] {
    let actions = [
      ("pin", "pin"), ("unpin", "unpin"), ("snooze", "snooze"), ("unsnooze", "wake"), ("settle", "settle"),
      ("unsettle", "unsettle"), ("archive", "archive"), ("unarchive", "restore")
    ]
    let grouping = [("group", "group"), ("create_group", "newGroup"), ("ungroup", "clearGroup")]
    guard ["dev_thread_organize", "dev_thread_group"].contains(tool) else { return [] }
    let modes = tool == "dev_thread_group" ? grouping : actions
    let action = modes.first { $0.0 == args["action"].text }?.0 ?? ""
    let retired = !args["sessionId"].text.isEmpty && args["retire"].yes
    let target = args["target"].text == "superseded" || retired ? "superseded" : "current"
    let names = modes.map { ($0.0, Auto.word(Auto.adminKey("dev.t3Organize." + $0.1), or: $0.0)) }
    var items: [AutoItem] = [
      .select("organize-action", adminText("dev.t3Organize.action"), action, names) {
        patch(.object(["action": .string($0), "target": .string(target)]))
      }
    ]
    if action.isEmpty { return items }
    items.append(.select("organize-target", adminText("dev.t3Organize.targetSession"), target, [
      ("current", adminText("dev.t3Organize.currentSession")),
      ("superseded", adminText("dev.t3Organize.supersededSessions"))
    ]) { patch(AutoPlanGraph.patched(args, ["target": .string($0), "sessionId": nil, "retire": nil])) })
    switch action {
    case "snooze": items += snooze(args, patch)
    case "group": items.append(group(args, target, patch))
    case "create_group":
      items.append(.field("group-name", adminText("dev.t3Organize.groupDialog.name"), AutoField(
        value: args["name"].text, limit: 80, change: { patch(Auto.setting(args, "name", .string($0))) })))
    default: break
    }
    return items
  }

  private func snooze(_ args: ChatValue, _ patch: @escaping (ChatValue) -> Void) -> [AutoItem] {
    var items: [AutoItem] = []
    if case .string(let until) = args["snoozedUntil"] {
      items.append(.date(
        "snooze", adminText("dev.t3Organize.snoozeDialog.when"), chatDate(until) ?? Date()
      ) { patch(Auto.setting(args, "snoozedUntil", .string(Auto.wire($0)))) })
    }
    items.append(AutoPlanInspector.number(
      "snoozeMinutes", adminText("dev.t3Organize.snoozeMinutes"), args["snoozeMinutes"]
    ) { patch(AutoPlanGraph.patched(args, ["snoozedUntil": nil, "snoozeMinutes": $0])) })
    return items
  }

  private func group(
    _ args: ChatValue, _ target: String, _ patch: @escaping (ChatValue) -> Void
  ) -> AutoItem {
    let saved = args["group"]
    let listed = groups + (saved.id.isEmpty || groups.contains { $0.id == saved.id } ? [] : [saved])
    let options = [("", "—")] + listed.map { ($0.id, $0["name"].text) }
    return .select("organize-group", adminText("dev.t3Organize.group"), saved.id, options) { id in
      var next: [String: ChatValue] = ["action": .string("group"), "target": .string(target)]
      if let chosen = listed.first(where: { $0.id == id }) { next["group"] = chosen }
      patch(.object(next))
    }
  }
}
