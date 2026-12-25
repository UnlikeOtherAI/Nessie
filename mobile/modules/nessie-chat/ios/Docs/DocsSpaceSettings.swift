import NessieUI
import SwiftUI

/// A folder's settings. Each one is saved as it changes.
struct DocsSpaceSettings: View {
  let api: ChatAPI
  let spaceID: String
  /// Called once the folder has been deleted.
  let deleted: () -> Void

  @State private var space: ChatValue?
  @State private var name = ""
  @State private var details = ""
  @State private var people: [DocsPerson] = []
  @State private var agents: [ChatValue] = []
  @State private var projectName = ""
  @State private var used = ""
  @State private var total = ""
  @State private var failure: String?
  @State private var asking = false

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if let failure { NessieNotice(failure, tone: .warning).nessiePageMargin() }
      if let space {
        naming(space)
        if space["canManageAccess"].yes { access(space) }
        storage
        if deletable(space) {
          NessieButton(docsText("space.delete"), icon: .trash, destructive: true, fullWidth: true) { asking = true }
            .nessiePageMargin()
        }
      } else if failure == nil {
        NessieSkeleton(.list)
      }
    }
    .task { await load() }
    .task(id: name + "\u{0}" + details) {
      do {
        try await Task.sleep(for: .seconds(1))
      } catch {
        return
      }
      await saveText()
    }
    .onDisappear { Task { await saveText() } }
    .nessieConfirm(
      docsText("space.deleteTitle", ["name": name]), isPresented: $asking, message: docsText("space.deleteBody"),
      confirmTitle: docsText("space.delete"), cancelTitle: docsText("action.cancel")
    ) {
      Task { await remove() }
    }
  }

  private func isProjectFolder(_ space: ChatValue) -> Bool { space["metadata"]["projectDocuments"].yes }

  /// A project's folder, an agent's home and a person's own documents stay.
  private func deletable(_ space: ChatValue) -> Bool {
    space["canWrite"].yes && !isProjectFolder(space) && !space["metadata"]["personal"].yes
      && space["ownerAgentId"].text.isEmpty
  }

  @ViewBuilder private func naming(_ space: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      if isProjectFolder(space) {
        NessieFormField(docsText("space.projectFolder"), help: docsText("space.projectFolderName")) {
          Text(projectName).nessieText(.body, .ink)
        }
      } else {
        NessieFormField(
          docsText("space.name"), isRequired: true,
          error: name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ? docsText("space.nameRequired") : nil
        ) {
          NessieTextField(docsText("space.name"), text: $name)
        }
      }
      NessieFormField(docsText("space.description")) {
        NessieTextArea(docsText("space.optionalDescription"), text: $details)
      }
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func access(_ space: ChatValue) -> some View {
    let members = space["memberUserIds"].items.map(\.text)
    let memberAgents = space["memberAgentIds"].items.map(\.text)
    let restricted = space["writeRestricted"].yes
    NessieSection(docsText("space.visibility")) {
      ForEach(["private", "channel", "team", "project", "organization"], id: \.self) { value in
        NessieChoiceRow(
          docsText("space.visibility." + value), detail: docsText("space.visibilityDetail." + value),
          isSelected: space["visibility"].text == value
        ) { save(["visibility": value]) }
      }
    }
    NessieSwitchRow(
      docsText("space.restrictEditing"), detail: docsText("space.restrictDetail"),
      isOn: Binding(get: { restricted }, set: { on in
        save(["writeRestricted": on, "memberUserIds": withMe(members, restricted: on)])
      }))
    NessieSection(docsText("space.people")) {
      if people.isEmpty { NessieEmptyState(docsText("share.noPeople"), icon: .users) }
      ForEach(people, id: \.id) { person in
        NessieChoiceRow(person.name, kind: .multiple, isSelected: members.contains(person.id)) {
          let next = members.contains(person.id) ? members.filter { $0 != person.id } : members + [person.id]
          save(["memberUserIds": withMe(next, restricted: restricted)])
        }
      }
    }
    NessieSection(docsText("space.agents")) {
      if agents.isEmpty { NessieEmptyState(docsText("space.noAgents"), icon: .bot) }
      ForEach(agents, id: \.id) { agent in
        NessieChoiceRow(agent["name"].text, kind: .multiple, isSelected: memberAgents.contains(agent.id)) {
          let next = memberAgents.contains(agent.id)
            ? memberAgents.filter { $0 != agent.id } : memberAgents + [agent.id]
          save(["memberAgentIds": next])
        }
      }
    }
  }

  /// Restricted editing always keeps the person restricting it among the editors.
  private func withMe(_ ids: [String], restricted: Bool) -> [String] {
    restricted && !ids.contains(api.userID) ? ids + [api.userID] : ids
  }

  @ViewBuilder private var storage: some View {
    NessieSection {
      if !used.isEmpty { NessieValueRow(docsText("space.storageFolder"), value: used) }
      if !total.isEmpty { NessieValueRow(docsText("space.storageTotal"), value: total) }
    }
  }

  private static func bytes(_ usage: ChatValue) -> String {
    func format(_ value: ChatValue) -> String? {
      Int64(value.text).map { ByteCountFormatter.string(fromByteCount: $0, countStyle: .file) }
    }
    guard let used = format(usage["usedBytes"]) else { return "" }
    return format(usage["limitBytes"]).map { used + " / " + $0 } ?? used
  }

  private func save(_ changes: [String: Any]) {
    Task { await write(changes) }
  }

  @MainActor private func write(_ changes: [String: Any]) async {
    do {
      failure = nil
      try await DocsAPI.updateSpace(api, id: spaceID, changes: changes)
      space = try await DocsAPI.space(api, id: spaceID)
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("space.saveError")
    }
  }

  @MainActor private func saveText() async {
    guard let space else { return }
    var changes: [String: Any] = [:]
    let title = name.trimmingCharacters(in: .whitespacesAndNewlines)
    if !isProjectFolder(space), !title.isEmpty, title != space["name"].text { changes["name"] = title }
    let text = details.trimmingCharacters(in: .whitespacesAndNewlines)
    if text != space["description"].text { changes["description"] = text.isEmpty ? NSNull() : text }
    if !changes.isEmpty { await write(changes) }
  }

  @MainActor private func remove() async {
    do {
      try await DocsAPI.deleteSpace(api, id: spaceID)
      deleted()
    } catch {
      guard api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("error.actionFailed")
    }
  }

  @MainActor private func load() async {
    do {
      let found = try await DocsAPI.space(api, id: spaceID)
      name = found["name"].text
      details = found["description"].text
      space = found
      if found["canManageAccess"].yes {
        people = try await DocsAPI.teamPeople(api)
        agents = try await api.get("/api/v1/agents").items
      }
      if isProjectFolder(found) {
        let projects = try await api.get("/api/v1/tasks/projects").items
        projectName = projects.first { $0.id == found["projectId"].text }?["name"].text ?? ""
      }
      used = DocsSpaceSettings.bytes(try await DocsAPI.storage(api, scope: "space", id: spaceID))
      total = DocsSpaceSettings.bytes(try await DocsAPI.storage(api, scope: "organization"))
    } catch {
      guard !Task.isCancelled, api.isActive else { return }
      failure = (error as? ChatFailure)?.message ?? docsText("share.loadFailed")
    }
  }
}
