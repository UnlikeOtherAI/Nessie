import NessieUI
import OSLog
import SwiftUI

/// One source: its health and what fixes it, what its states, fields and people mean here, and disconnecting.
struct ProjectSourceDetail: View {
  @ObservedObject var store: BoardSettingsStore
  let source: ChatValue
  let canModify: Bool
  let close: () -> Void

  @State private var phase: NessieLoadPhase<Detail> = .loading
  @State private var confirming = false

  private struct Detail {
    let source: ChatValue
    let people: [ChatValue]
    let definitions: [ChatValue]
  }

  /// A source can belong to another project whose board shows it.
  private var projectPath: String {
    "/api/v1/tasks/projects/" + ClientsLink.segment(source["projectId"].text)
  }

  private var path: String { projectPath + "/sources/" + ClientsLink.segment(source.id) }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      status
      NessieLoadState(phase, skeleton: .list, retry: { Task { await read() } }, content: { detail in
        mappings(detail)
      })
      if canModify && source["provider"].text == "linear" { linearBoards }
      if canModify {
        NessieSection {
          NessieListRow(
            projectsText("sourceSettings.remove"), leading: .icon(.trash, tone: .danger), destructive: true
          ) { confirming = true }
        }
      }
    }
    .nessieConfirm(
      projectsText("sourceSettings.removeTitle", [
        "provider": projectsProviderName(source["provider"].text), "name": source["name"].text
      ]),
      isPresented: $confirming, message: projectsText("sourceSettings.removeBody"),
      confirmTitle: projectsText("sourceSettings.remove"), cancelTitle: projectsText("common.cancel")
    ) { Task { await remove() } }
    .task(id: store.revision) { await read() }
  }

  /// Only the person who connected the Linear account configures its boards.
  @ViewBuilder private var linearBoards: some View {
    if source["connectionOwnerUserId"].text == store.api.userID {
      ProjectLinearBoards(store: store, sourceID: source.id, projectID: source["projectId"].text)
        .id(source.id)
    } else {
      NessieNotice(projectsText("linearBoards.ownerOnly"), tone: .info).nessiePageMargin()
    }
  }

  @ViewBuilder private var status: some View {
    let health = source["healthState"].text
    NessieNotice(BoardSourcesTab.summary(source), tone: health == "active" ? .info : .warning)
      .nessiePageMargin()
    if canModify {
      NessieSection {
        if let remedy = Self.remedy(health) {
          NessieListRow(projectsText("sourceSettings.remedy." + remedy)) {
            Task { await run(remedy == "retryNow" ? "retry" : remedy, failure: "sourceSettings.changeError") }
          }
        }
        let syncing = BoardSourcesTab.isSyncing(source)
        NessieListRow(
          projectsText(syncing ? "sourceSettings.syncing" : "sourceSettings.syncNow"),
          action: syncing ? nil : { Task { await run("sync", failure: "sourceSettings.syncError") } })
      }
    }
  }

  /// The one thing that fixes a health state from here, as on the web.
  private static func remedy(_ health: String) -> String? {
    switch health {
    case "active": return "pause"
    case "paused": return "resume"
    case "error": return "retryNow"
    default: return nil
    }
  }

  @ViewBuilder private func mappings(_ detail: Detail) -> some View {
    let held = detail.source
    let provider = projectsProviderName(held["provider"].text)
    if !held["managedBoards"].yes { states(held, provider: provider) }
    fields(detail, provider: provider)
    people(detail, provider: provider)
    let owner = held["connectionOwnerDisplayName"].text
    NessieFormField(
      projectsText("sourceSettings.writeMode"),
      help: held["writeMode"].text == "read_only"
        ? projectsText("sourceSettings.readOnlyDescription", ["provider": provider])
        : projectsText("sourceSettings.readWriteDescription", [
          "provider": provider,
          "owner": owner.isEmpty ? projectsText("sourceSettings.connectionOwner") : owner
        ])
    ) {
      NessieSegmentedControl(
        projectsText("sourceSettings.writeMode"),
        selection: Binding(get: { held["writeMode"].text }, set: { mode in Task { await write(mode) } }),
        options: [
          NessieOption("read_only", projectsText("sourceSettings.readOnly")),
          NessieOption("read_write", projectsText("sourceSettings.readWrite"))
        ]
      )
      .disabled(!canModify || store.busy)
    }
    .nessiePageMargin()
  }

  @ViewBuilder private func states(_ held: ChatValue, provider: String) -> some View {
    let mapping = held["stateMapping"].items
    Text(projectsText("sourceSettings.statesDescription", ["provider": provider]))
      .nessieText(.footnote, .inkMuted).nessiePageMargin()
    if mapping.isEmpty {
      NessieNotice(projectsText("sourceSettings.waitingStates"), tone: .info).nessiePageMargin()
    }
    ForEach(mapping, id: \.self) { entry in
      let category = entry["category"].text
      NessieFormField(entry["externalStateName"].text) {
        NessieSelect(
          projectsText("sourceSettings.categoryFor", ["name": entry["externalStateName"].text]),
          selection: Binding(
            get: { category },
            set: { next in Task { await setCategory(held, entry["externalStateId"].text, next) } }),
          options: [NessieOption("", projectsText("sourceSettings.notMapped"))]
            + ["todo", "in_progress", "review", "done"].map {
              NessieOption($0, projectsText("boardSettings.stage." + $0))
            }
            + [NessieOption("archived", projectsText("sourceSettings.archived"))])
          .disabled(!canModify || store.busy)
      }
      .nessiePageMargin()
      if !category.isEmpty && category != "archived" {
        NessieSwitchRow(
          projectsText("sourceSettings.default"),
          isOn: Binding(
            get: { entry["isDefaultForCategory"].yes },
            set: { on in if on { Task { await setDefault(held, entry) } } }),
          lockedReason: canModify ? nil : "")
      }
    }
  }

  private func mappedFields(of held: ChatValue) -> [(key: String, label: String, type: String)] {
    let rows = held["fields"].items.map { (key: $0["key"].text, label: $0["label"].text, type: $0["type"].text) }
    let carriesLabels = !(held["provider"].text == "github" && held["container"]["kind"].text == "project")
    guard carriesLabels, !rows.contains(where: { $0.key == "labels" }) else { return rows }
    return rows + [(key: "labels", label: projectsText("sourceSettings.nativeLabels"), type: "labels")]
  }

  @ViewBuilder private func fields(_ detail: Detail, provider: String) -> some View {
    let held = detail.source
    let rows = mappedFields(of: held)
    Text(projectsText("sourceSettings.fieldsDescription", ["provider": provider]))
      .nessieText(.footnote, .inkMuted).nessiePageMargin()
    if rows.isEmpty {
      NessieNotice(projectsText("sourceSettings.waitingFields"), tone: .info).nessiePageMargin()
    }
    ForEach(rows, id: \.key) { field in
      let mapped = held["fieldMappings"].items.first { $0["externalKey"].text == field.key }?["target"].text ?? ""
      NessieFormField(field.label, help: field.type) {
        NessieSelect(
          projectsText("sourceSettings.targetFor", ["name": field.label]),
          selection: Binding(
            get: { mapped },
            set: { target in Task { await setField(held, field.key, field.label, target) } }),
          options: targets(field.key, mapped: mapped, definitions: detail.definitions))
          .disabled(!canModify || store.busy)
      }
      .nessiePageMargin()
    }
  }

  private func targets(_ key: String, mapped: String, definitions: [ChatValue]) -> [NessieOption<String>] {
    let labels = key == "labels"
    let native = labels
      ? [NessieOption("native:labels", projectsText("sourceSettings.nativeLabels"))]
      : [
        NessieOption("native:priority", projectsText("taskDialog.priority.label")),
        NessieOption("native:dueDate", projectsText("taskDialog.deadline")),
        NessieOption("native:storyPoints", projectsText("backlog.storyPoints")),
        NessieOption("native:detail", projectsText("taskDialog.details"))
      ]
    // A labels row that still names a custom field keeps it, so an older mapping is shown as it is.
    let custom = definitions.filter { !labels || mapped == "field:" + $0.id }
    return [NessieOption("", projectsText("sourceSettings.notImported"))] + native
      + custom.map { NessieOption("field:" + $0.id, $0["name"].text) }
  }

  @ViewBuilder private func people(_ detail: Detail, provider: String) -> some View {
    let held = detail.source
    let members = held["members"].items
    Text(projectsText("sourceSettings.peopleDescription", ["provider": provider]))
      .nessieText(.footnote, .inkMuted).nessiePageMargin()
    if members.isEmpty {
      NessieNotice(projectsText("sourceSettings.waitingPeople"), tone: .info).nessiePageMargin()
    }
    ForEach(members, id: \.self) { member in
      let id = member["externalUserId"].text
      let link = held["identityLinks"].items.first { $0["externalUserId"].text == id }
      let byEmail = link?["matchedBy"].text == "email" && !(link?["userId"].text ?? "").isEmpty
      NessieFormField(
        member["displayName"].text,
        help: projectsDetails(
          member["email"].text, byEmail ? projectsText("sourceSettings.matchedByEmail") : nil)
      ) {
        NessieSelect(
          projectsText("sourceSettings.identityFor", ["name": member["displayName"].text]),
          selection: Binding(
            get: { link?["userId"].text ?? "" },
            set: { user in Task { await setPerson(held, id, user) } }),
          options: [NessieOption("", projectsText("sourceSettings.notLinked"))]
            + detail.people.map { NessieOption($0.id, $0.label) })
          .disabled(!canModify || store.busy)
      }
      .nessiePageMargin()
    }
  }

  private func setCategory(_ held: ChatValue, _ stateID: String, _ category: String) async {
    let next = held["stateMapping"].items.map { entry -> [String: Any] in
      var value = Self.state(entry)
      guard entry["externalStateId"].text == stateID else { return value }
      value["category"] = category.isEmpty ? NSNull() as Any : category
      // Moving a status to another column must not quietly make it a second default there.
      if entry["category"].text != category { value["isDefaultForCategory"] = false }
      return value
    }
    await save(held, states: next)
  }

  private func setDefault(_ held: ChatValue, _ target: ChatValue) async {
    let next = held["stateMapping"].items.map { entry -> [String: Any] in
      var value = Self.state(entry)
      if entry["category"].text == target["category"].text {
        value["isDefaultForCategory"] = entry["externalStateId"].text == target["externalStateId"].text
      }
      return value
    }
    await save(held, states: next)
  }

  private func setField(_ held: ChatValue, _ key: String, _ label: String, _ target: String) async {
    var next = held["fieldMappings"].items.filter { $0["externalKey"].text != key }.map(\.wire)
    if !target.isEmpty { next.append(["externalKey": key, "externalLabel": label, "target": target]) }
    await save(held, fields: next)
  }

  private func setPerson(_ held: ChatValue, _ externalID: String, _ userID: String) async {
    await save(held, person: (externalID, userID))
  }

  private static func state(_ entry: ChatValue) -> [String: Any] {
    entry.wire as? [String: Any] ?? [:]
  }

  /// The three tables depend on each other, so the server takes them as one document.
  private func save(
    _ held: ChatValue, states: [[String: Any]]? = nil, fields: [Any]? = nil, person: (String, String)? = nil
  ) async {
    let links = held["members"].items.map { member -> [String: Any] in
      let id = member["externalUserId"].text
      let existing = held["identityLinks"].items.first { $0["externalUserId"].text == id }
      let user = person?.0 == id ? person?.1 ?? "" : existing?["userId"].text ?? ""
      let agent = existing?["agentId"].text ?? ""
      // An agent's link is kept until a person is chosen: saving another row never severs it.
      return [
        "externalUserId": id, "externalDisplayName": member["displayName"].text,
        "userId": user.isEmpty ? NSNull() as Any : user,
        "agentId": user.isEmpty && !agent.isEmpty ? agent as Any : NSNull()
      ]
    }
    let body: [String: Any] = [
      "stateMapping": states ?? held["stateMapping"].items.map(Self.state),
      "fieldMappings": fields ?? held["fieldMappings"].items.map(\.wire),
      "identityLinks": links
    ]
    await store.change("sourceSettings.mappingSaveError") {
      _ = try await store.api.get(path + "/mappings", "PUT", body)
    }
  }

  private func write(_ mode: String) async {
    await store.change("sourceSettings.writeModeError") {
      _ = try await store.api.get(path, "PATCH", ["writeMode": mode])
    }
  }

  private func run(_ action: String, failure: String) async {
    await store.change(failure) { _ = try await store.api.get(path + "/" + action, "POST", [:]) }
  }

  private func remove() async {
    await store.change("sourceSettings.removeError") {
      _ = try await store.api.get(path, "DELETE")
      close()
    }
  }

  @MainActor private func read() async {
    do {
      async let sourceRead = store.api.get(path, forceNetwork: true)
      async let peopleRead = store.api.get("/api/v1/tasks/assignees", forceNetwork: true)
      async let fieldsRead = store.api.get(projectPath + "/fields", forceNetwork: true)
      let detail = try await Detail(source: sourceRead, people: peopleRead.items, definitions: fieldsRead.items)
      guard !Task.isCancelled, store.api.isActive else { return }
      phase = .loaded(detail)
    } catch {
      guard !Task.isCancelled, store.api.isActive else { return }
      ProjectWriter.log.notice("A source was not read: \(error.localizedDescription, privacy: .public)")
      if case .loading = phase { phase = .failed(projectsText("boardSettings.sourcesError")) }
    }
  }
}
