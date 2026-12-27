import SwiftUI

struct RecordsWatch: View {
  let api: ChatAPI
  let scope: RecordsScope
  let schema: ChatValue
  let recordID: String
  @Environment(\.dismiss) private var dismiss
  @State private var watch: ChatValue = .null
  @State private var agents: [ChatValue] = []
  @State private var level = "any"
  @State private var criteria = ""
  @State private var target = "me"
  @State private var agent = ""
  @State private var busy = false
  @State private var loaded = false
  @State private var error = ""
  @State private var agentError = ""
  @State private var changed = false
  @State private var agentsRead = false
  private var path: String { scope.profile + "/records/" + recordsSegment(recordID) + "/watch" }
  var body: some View {
    NavigationStack {
      ThemedForm {
        if !error.isEmpty {
          RecordsProblem(message: error, retry: { await load() })
        }
        if loaded {
          if watch != .null {
            Text(recordsText(watch["enabled"].yes ? "watch.health." + watch["health"].text : "watch.paused"))
          }
          if schema == .null { Text(recordsText(watch == .null ? "watch.recordUnavailableNew" : "watch.recordUnavailable")) }
          Picker(recordsText("watch.changes"), selection: $level) {
            ForEach(["any","structure","significant","custom"], id: \.self) {
              Text(recordsText("watch.levels." + $0)).tag($0)
            }
          }
          Text(recordsText("watch.levelHelp." + level)).foregroundStyle(.secondary)
          if level == "custom" { TextField(recordsText("watch.criteria"), text: $criteria, axis: .vertical) }
          if ["custom","significant"].contains(level) { Text(recordsText("watch.modelHelp")) }
          Picker(recordsText("watch.destination"), selection: $target) {
            Text(recordsText("watch.messageMe")).tag("me")
            Text(recordsText("watch.tellAgent")).tag("agent")
          }
          Text(recordsText(target == "me" ? "watch.messageHelp" : "watch.agentHelp"))
            .font(.footnote).foregroundStyle(.secondary)
          if target == "agent" {
            if !agentError.isEmpty { RecordsProblem(message: agentError, retry: { await loadAgents() }) }
            Picker(recordsText("watch.agent"), selection: $agent) {
              Text(recordsText("watch.chooseAgent")).tag("")
              ForEach(agents,id: \.id) { Text($0.label).tag($0.id) }
            }.task { await loadAgents() }
            if agentsRead && agents.isEmpty { Text(recordsText("watch.noAgents")) }
          }
          Text(recordsText(watch == .null ? "watch.startHelp" : "watch.fromNow"))
          Button(recordsText(watch == .null ? "watch.start" : !watch["enabled"].yes ? "watch.resume" : "watch.save")) {
            Task { await save(enabled: true) }
          }.disabled(schema == .null || (level == "custom" && (criteria.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
            criteria.count > 2000)) || (target == "agent" && !agents.contains { $0.id == agent }) || changed)
          if watch["enabled"].yes {
            Button(recordsText("watch.pause")) { Task { await save(enabled: false) } }.disabled(changed)
          }
        } else if error.isEmpty { ProgressView() }
      }.disabled(busy)
      .navigationTitle(recordsText("watch.title"))
      .toolbar { Button(recordsText("fields.cancel")) { dismiss() }.disabled(busy) }
    }.task { await load() }.interactiveDismissDisabled(busy)
  }
  @MainActor private func load() async {
    loaded = false; error = ""; changed = false
    do {
      watch = try await api.get(path)["watch"]
      if watch != .null {
        level = watch["level"].text; criteria = watch["criteria"].text
        target = watch["target"].text; agent = watch["agentId"].text
      }
      loaded = true
    } catch { if !Task.isCancelled { self.error = recordsText("watch.loadFailed") } }
  }
  @MainActor private func loadAgents() async {
    agentError = ""; agents = []; agentsRead = false
    do {
      let eligible = try await api.get(path + "/targets")["agentIds"].items
      agents = try await api.get("/api/v1/agents").items.filter {
        $0["agentKind"].text == "shared" && eligible.contains($0["id"])
      }
      agentsRead = true
    } catch { if !Task.isCancelled { self.agentError = recordsText("watch.agentsFailed") } }
  }
  @MainActor private func save(enabled: Bool) async {
    guard !busy else { return }
    busy = true
    defer { busy = false }
    do {
      var body: [String: Any] = ["expectedRevision":watch["revision"].recordsJSON,"enabled":enabled,"objectId":scope.object.isEmpty ? watch["objectId"].text : scope.object]
      if enabled {
        body["level"] = level; body["criteria"] = criteria; body["target"] = target
        body["agentId"] = target == "me" ? ChatValue.null.recordsJSON : agent
        body["authorityVersion"] = schema["authorityVersion"].text
        body["schemaVersion"] = schema["schemaVersion"].text
      } else {
        for key in ["level","criteria","target","agentId"] { body[key] = watch[key].recordsJSON }
      }
      try await api.get(path,"PUT",body)
      dismiss()
    } catch {
      let code = (error as? ChatFailure)?.code ?? ""
      changed = ["CRM_WATCH_CHANGED", "CRM_SCHEMA_CHANGED", "CRM_AUTHORITY_CHANGED"].contains(code)
      self.error = recordsText(changed ? "watch.changedElsewhere" : "watch.saveFailed")
    }
  }
}

struct RecordsTasks: View {
  let api: ChatAPI
  let scope: RecordsScope
  let recordID: String
  let address: RecordsAddress
  let navigate: (String) -> Void
  private var assignee: String { address["assignee"].isEmpty ? "all" : address["assignee"] }
  private var state: String { ["history","overdue"].contains(address["state"]) ? address["state"] : "open" }
  @State private var people: [ChatValue] = []
  @State private var page: ChatValue = .null
  @State private var error = ""
  private var paging: RecordsPaging {
    let identity = [api.userID,api.drafts.scope.organization,api.teamID].joined(separator: ":")
    let parameters = [("assignee",assignee),("state",state),("provider",scope.provider),("objectId",scope.object),("recordId",recordID)]
    let query = parameters.map { $0.0 + "=" + RecordsAddress.formEncoded($0.1) }.joined(separator: "&")
    return RecordsPaging(address: address, prefix: "", scope: identity + ":" + query)
  }
  private var reference: [String: String] {
    ["provider":scope.provider, "objectId":scope.object, "recordId":recordID]
  }
  private var path: String {
    recordsURL("/api/v1/comms/tasks", reference.merging(["assignee":assignee,"state":state,"cursor":paging.cursor,"limit":String(paging.limit)]) { _,v in v })
  }
  var body: some View {
    Section {
      Picker(recordsText("tasks.assignee"), selection: Binding(get: { assignee }, set: { navigate(paging.filtering(["assignee":$0])) })) {
        Text(recordsText("tasks.everyone")).tag("all")
        Text(recordsText("tasks.mine")).tag("me")
        ForEach(people,id: \.id) { Text($0.label).tag($0.id) }
      }
      Picker(recordsText("tasks.show"), selection: Binding(get: { state }, set: { navigate(paging.filtering(["state":$0])) })) {
        ForEach(["open","overdue","history"],id: \.self) { Text(recordsText("tasks." + $0)).tag($0) }
      }
      Button(recordsText("tasks.add")) {
        navigate(recordsURL("/comms/tasks/new",reference.merging(["teamId":scope.team]) { _,v in v }))
      }
      if !error.isEmpty { RecordsProblem(message: error, retry: { await load() }) }
      else if page == .null { ProgressView() }
      else if page["items"].items.isEmpty { Text(recordsText("tasks.emptyRecord")) }
      ForEach(page["items"].items, id: \.self) { row in
        Button { navigate("/comms/tasks/" + recordsSegment(row["task"].id)) } label: {
          VStack(alignment: .leading) {
            Text(row["task"]["title"].text)
            Text(row["task"]["assigneeName"].text).foregroundStyle(.secondary)
            if let date = try? Date(row["task"]["dueDate"].text, strategy: .iso8601) { Text(date.formatted()).font(.caption) }
          }
        }
      }
      RecordsPager(paging: paging, next: page["meta"]["nextCursor"].text, navigate: navigate)
    }
    .task(id: path) { await load() }
    .task { do { people = try await api.get("/api/v1/comms/tasks/people").items }
      catch { if !Task.isCancelled { self.error = recordsError(error) } } }
  }
  @MainActor private func load() async {
    error = ""; page = .null
    do {
      let result = try await api.get(path)
      try Task.checkCancellation()
      page = result
    } catch { if !Task.isCancelled { self.error = recordsError(error) } }
  }
}
