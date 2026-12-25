import NessieUI
import SwiftUI

/// The People tab: the whole team, named people and projects that may use one computer.
struct AdminComputerPeople: View {
  let session: AdminSession
  let data: AdminComputerData
  @ObservedObject var actions: AdminComputerActions
  @State private var search = ""
  @State private var chosen: Set<String> = []
  @State private var role = "use"
  @State private var project = ""
  @State private var users: [ChatValue] = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSection {
        NessieListRow(
          adminText("computerPage.people.title"),
          subtitle: data.canManage
            ? adminText("computerPage.people.description") : adminText("computerPage.people.adminsOnly"),
          subtitleLines: 12)
      }
      if data.canManage, let sharing = data.sharing {
        team(sharing)
        people(sharing)
        add(sharing)
        projects(sharing)
      }
    }
    .task(id: data.id) {
      users = (try? await session.get("/api/v1/identity/users"))?.items ?? []
    }
  }

  private var roles: [NessieOption<String>] {
    [
      NessieOption("use", adminText("computerPage.people.canUse")),
      NessieOption("admin", adminText("computerPage.people.admin"))
    ]
  }

  private func team(_ sharing: ChatValue) -> some View {
    NessieSection {
      NessieSwitchRow(
        adminText("computerPage.people.everyone", ["team": session.viewer.teamName]),
        detail: adminText("computerPage.people.everyoneHint"),
        isOn: Binding(
          get: { sharing["everyone"].yes },
          set: { change("team", ["kind": "team", "enabled": $0]) }),
        isBusy: actions.busy == "team")
    }
  }

  @ViewBuilder private func people(_ sharing: ChatValue) -> some View {
    let owner = sharing["ownerUserId"].text
    ForEach(sharing["people"].items, id: \.self) { person in
      let id = person["userId"].text
      let name = person["name"].text
      if id == owner {
        NessieSection {
          NessieValueRow(name, value: adminText("computerPage.people.owner"))
        }
      } else {
        NessieFormField(name) {
          NessieSelect(
            adminText("computerPage.people.accessFor", ["name": name]),
            selection: Binding(
              get: { person["role"].text },
              set: { change(id, ["kind": "person", "userId": id, "role": $0]) }),
            options: roles)
        }
        .nessiePageMargin()
        AdminComputerButton(
          title: adminText("computerPage.people.remove"), variant: .plain, destructive: true,
          busy: actions.busy == id
        ) { change(id, ["kind": "person", "userId": id, "role": NSNull()]) }
      }
    }
  }

  private func label(_ user: ChatValue) -> String {
    [user["displayName"].text, user["email"].text].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  @ViewBuilder private func add(_ sharing: ChatValue) -> some View {
    let available = Set(sharing["availablePeople"].items.map { $0["userId"].text })
    let named = Set(sharing["people"].items.map { $0["userId"].text })
    let query = search.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
    let candidates = users.filter { available.contains($0.id) && !named.contains($0.id) }
    let shown = query.isEmpty ? candidates : candidates.filter { label($0).lowercased().contains(query) }
    if !candidates.isEmpty {
      NessieFormField(adminText("computerPage.people.add")) {
        NessieTextField(adminText("computerPage.people.search"), text: $search)
      }
      .nessiePageMargin()
      NessieSection {
        ForEach(shown, id: \.id) { user in
          NessieSwitchRow(
            label(user),
            isOn: Binding(
              get: { chosen.contains(user.id) },
              set: { if $0 { chosen.insert(user.id) } else { chosen.remove(user.id) } }))
        }
      }
      if !chosen.isEmpty {
        let count = chosen.count
        NessieFormField(adminText("computerPage.people.access")) {
          NessieSelect(adminText("computerPage.people.access"), selection: $role, options: roles)
        }
        .nessiePageMargin()
        AdminComputerButton(
          title: adminText(
            "computerPage.people.addCount_\(adminComputerForm(count))", ["count": "\(count)"]),
          busy: actions.busy == "add"
        ) { addChosen() }
      }
    }
  }

  @ViewBuilder private func projects(_ sharing: ChatValue) -> some View {
    let shared = sharing["projects"].items
    NessieSection {
      NessieListRow(
        adminText("computerPage.projects.title"), subtitle: adminText("computerPage.projects.description"),
        subtitleLines: 8)
      if shared.isEmpty { NessieListRow(adminText("computerPage.projects.none")) }
      ForEach(shared, id: \.self) { item in
        let id = item["projectId"].text
        HStack {
          NessieListRow(item["name"].text)
          NessieButton(
            adminText("computerPage.people.remove"), variant: .plain, size: .compact, destructive: true,
            isLoading: actions.busy == id
          ) { change(id, ["kind": "project", "projectId": id, "enabled": false]) }
        }
      }
    }
    let taken = Set(shared.map { $0["projectId"].text })
    let open = sharing["availableProjects"].items.filter { !taken.contains($0["projectId"].text) }
    if !open.isEmpty {
      NessieFormField(adminText("computerPage.projects.choose")) {
        NessieSelect(
          adminText("computerPage.projects.placeholder"), selection: $project,
          options: open.map { NessieOption($0["projectId"].text, $0["name"].text) })
      }
      .nessiePageMargin()
      if open.contains(where: { $0["projectId"].text == project }) {
        AdminComputerButton(
          title: adminText("computerPage.projects.add"), variant: .secondary, busy: actions.busy == project
        ) { change(project, ["kind": "project", "projectId": project, "enabled": true]) }
      }
    }
  }

  private func change(_ id: String, _ body: [String: Any]) {
    actions.run(id, session, failure: adminText("computerPage.errors.share")) {
      try await AdminComputerSharing.change(session, data.id, body)
    }
  }

  private func addChosen() {
    let people = chosen.sorted()
    let access = role
    actions.run("add", session, failure: adminText("computerPage.errors.share")) {
      for userID in people {
        let body: [String: Any] = ["kind": "person", "userId": userID, "role": access]
        try await AdminComputerSharing.change(session, data.id, body)
        chosen.remove(userID)
      }
      search = ""
    }
  }
}
