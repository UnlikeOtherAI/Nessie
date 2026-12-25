import NessieUI
import SwiftUI

/// Who a connection is for, as it is chosen.
struct AppAudienceDraft: Equatable {
  var choice = "user"
  var scopeID = ""
  var userIDs: [String] = []
  var projectIDs: [String] = []
  var allProjects = false

  var ready: Bool {
    if choice == "custom" { return !userIDs.isEmpty || !projectIDs.isEmpty || allProjects }
    return choice == "user" || choice == "team" || !scopeID.isEmpty
  }

  var custom: [String: Any] {
    ["userIds": userIDs, "projectIds": projectIDs, "allProjects": allProjects]
  }
}

/// The audience choice with its consequence, the channel or project it names, or the people and projects.
struct AppAudienceForm: View {
  let session: AdminSession
  @Binding var draft: AppAudienceDraft
  @State private var channels: [ChatValue] = []
  @State private var projects: [ChatValue] = []
  @State private var users: [ChatValue] = []
  @State private var failed = false
  @State private var search = ""

  private var choices: [NessieOption<String>] {
    [
      NessieOption("user", adminText("apps.connect.justYou")),
      NessieOption("team", adminText("apps.connect.team")),
      NessieOption("channel", adminText("apps.connect.channel")),
      NessieOption("project", adminText("apps.connect.project")),
      NessieOption("custom", adminText("apps.audience.custom")),
    ]
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s8) {
      NessieFormField(adminText("apps.connect.chooseAudience")) {
        NessieSelect(
          adminText("apps.connect.chooseAudience"),
          selection: Binding(get: { draft.choice }, set: { draft.choice = $0; draft.scopeID = "" }),
          options: choices)
      }
      .nessiePageMargin()
      if draft.choice == "project" || draft.choice == "channel" { target }
      AppsProse(text: consequence)
      if draft.choice == "custom" { recipients }
    }
    .task(id: draft.choice) { await load() }
  }

  private var targets: [ChatValue] { draft.choice == "channel" ? channels : projects }

  @ViewBuilder private var target: some View {
    let project = draft.choice == "project"
    let title = project
      ? adminText("apps.connect.chooseProject") : adminText("apps.connect.chooseChannel")
    NessieFormField(title) {
      NessieSelect(
        title, selection: $draft.scopeID,
        options: [NessieOption("", title)] + targets.map { NessieOption($0.id, $0.label) })
    }
    .nessiePageMargin()
    if failed {
      AppsFailure(
        message: project
          ? adminText("apps.connect.projectError") : adminText("apps.connect.channelError"))
    }
  }

  private var consequence: String {
    let name = targets.first { $0.id == draft.scopeID }?.label ?? ""
    switch draft.choice {
    case "user": return adminText("apps.connect.userScope")
    case "custom": return adminText("apps.audience.help")
    case "team": return adminText("apps.connect.teamScope")
    case "project":
      return name.isEmpty
        ? adminText("apps.connect.selectProject") : adminText("apps.connect.scopeNamedProject", ["scope": name])
    default:
      return name.isEmpty
        ? adminText("apps.connect.selectChannel") : adminText("apps.connect.scopeNamedChannel", ["scope": name])
    }
  }

  private struct Recipient {
    let key: String
    let name: String
  }

  private var everyone: [Recipient] {
    var list = [Recipient(key: "all", name: adminText("apps.audience.allProjects"))]
    list += users.filter { $0["deactivatedAt"].appsText == nil }.map {
      Recipient(
        key: "user:" + $0.id,
        name: $0["displayName"].appsText ?? $0["email"].appsText
          ?? adminText("apps.audience.memberReference", ["id": $0.id]))
    }
    list += projects.map {
      Recipient(key: "project:" + $0.id, name: adminText("apps.audience.projectName", ["name": $0.label]))
    }
    return list
  }

  private var selected: [String] {
    draft.userIDs.map { "user:" + $0 } + draft.projectIDs.map { "project:" + $0 }
      + (draft.allProjects ? ["all"] : [])
  }

  @ViewBuilder private var recipients: some View {
    let all = everyone
    let chosen = selected
    NessieSearchField(text: $search, placeholder: adminText("apps.audience.search")).nessiePageMargin()
    if failed { AppsFailure(message: adminText("apps.audience.loadError")) }
    let typed = search.trimmingCharacters(in: .whitespaces)
    let others = all.filter {
      !chosen.contains($0.key) && (typed.isEmpty || $0.name.localizedCaseInsensitiveContains(typed))
    }
    NessieSection(adminText("apps.audience.address")) {
      ForEach(chosen, id: \.self) { key in
        NessieChoiceRow(
          all.first { $0.key == key }?.name ?? adminText("apps.audience.unavailable"), kind: .multiple,
          isSelected: true
        ) { toggle(key) }
      }
      ForEach(others.prefix(30), id: \.key) { row in
        NessieChoiceRow(row.name, kind: .multiple, isSelected: false) { toggle(row.key) }
      }
    }
  }

  private func toggle(_ key: String) {
    if key == "all" {
      draft.allProjects.toggle()
    } else if key.hasPrefix("user:") {
      let id = String(key.dropFirst(5))
      if let index = draft.userIDs.firstIndex(of: id) {
        draft.userIDs.remove(at: index)
      } else {
        draft.userIDs.append(id)
      }
    } else {
      let id = String(key.dropFirst(8))
      if let index = draft.projectIDs.firstIndex(of: id) {
        draft.projectIDs.remove(at: index)
      } else {
        draft.projectIDs.append(id)
      }
    }
  }

  private func load() async {
    failed = false
    do {
      if draft.choice == "channel" && channels.isEmpty {
        channels = try await session.get("/api/v1/messaging/channels").items
      }
      if (draft.choice == "project" || draft.choice == "custom") && projects.isEmpty {
        projects = try await session.get("/api/v1/tasks/projects").items
      }
      if draft.choice == "custom" && users.isEmpty {
        users = try await session.get("/api/v1/identity/users").items
      }
    } catch is CancellationError {
      return
    } catch {
      failed = true
    }
  }
}
