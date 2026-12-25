import SwiftUI

func accountsJSON(_ value: ChatValue) -> Any {
  switch value {
  case .object(let fields): return fields.mapValues(accountsJSON)
  case .array(let items): return items.map(accountsJSON)
  case .number(let n): return n
  case .string(let text): return text
  case .flag(let flag): return flag
  case .null: return NSNull()
  }
}

struct AccountsServiceSelection: Identifiable {
  let id: String
  let service: ChatValue
}

/// The jobs this channel's agent may do for a customer: one row per service and one form to add or change one.
struct AccountsServices: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  @State private var editing: AccountsServiceSelection?
  @State private var version = 0
  private var root: String { accountsAPI + "/" + endpoint.id }

  var body: some View {
    Section(accountsText("services.title")) {
      AccountsHint(text: accountsText("services.intro"))
      if endpoint["provider"].text == "web" { AccountsHint(text: accountsText("services.webNote")) }
      AccountsLoad(load: load) { data in
        let services = data["services"].items
        let canAuto = data["grants"].items.contains { $0["userId"].text == api.userID && $0["role"].text == "manager" }
        if data["agents"] != .null && data["agents"].items.isEmpty {
          AccountsWarning(text: accountsText("services.noAgent"))
        }
        if services.isEmpty { AccountsHint(text: accountsText("services.empty")) }
        ForEach(services, id: \.id) { service in
          AccountsServiceRow(api: api, endpoint: endpoint, service: service, navigate: navigate,
            edit: { editing = .init(id: service.id, service: service) }, reload: { version += 1 })
        }
        Button(accountsText("services.add")) { editing = .init(id: UUID().uuidString.lowercased(), service: .null) }
          .disabled(services.count >= 20)
          .sheet(item: $editing) { selection in
            AccountsServiceEditor(api: api, endpoint: endpoint, selection: selection, canAuto: canAuto) {
              editing = nil
              version += 1
            }
          }
      }.id(version)
    }
  }

  private func load() async throws -> ChatValue {
    async let services = api.get(root + "/services")
    async let grants = api.get(root + "/grants")
    async let agents = try? api.get(root + "/agents")
    let (list, access, bound) = try await (services, grants, agents)
    return .object(["services": list["services"], "grants": access["grants"], "agents": bound?["agents"] ?? .null])
  }
}

/// What a service does and with what, today's use and the last failure, and whatever a person still has to do.
private struct AccountsServiceRow: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let service: ChatValue
  let navigate: (String) -> Void
  let edit: () -> Void
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  private var path: String { accountsAPI + "/" + endpoint.id + "/services/" + service.id }
  private var on: Bool { service["pausedAt"] == .null }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        Text(service.label).font(.headline)
        if !on { AccountsHint(text: accountsText("services.paused")) }
      }
      AccountsHint(text: ["effect", "approval", "identity"].map {
        accountsText("services." + $0 + "." + service[$0].text)
      }.joined(separator: " · "))
      AccountsHint(text: summary)
      if !activity.isEmpty { Text(activity).font(.footnote) }
      if service["healthReason"] != .null { AccountsWarning(text: accountsText("services.unhealthy")) }
      ForEach(service["originsWithoutTeamSignIn"].items, id: \.self) { origin in
        AccountsWarning(text: accountsText("services.noSignIn", ["origin": host(origin.text)]))
        Button(accountsText("services.signIn")) { signIn() }.buttonStyle(.borderless)
      }
      if !service["authorized"].yes {
        AccountsWarning(text: accountsText("services.unauthorized"))
        if let payload = AccountsServiceDraft(record: service).check(provider: endpoint["provider"].text).payload {
          Button(accountsText("services.reauthorize")) { write("", "PUT", payload) }.buttonStyle(.borderless)
        }
      }
      ClientsOptimisticToggle(title: accountsText("services.switchLabel", ["name": service.label]), value: on,
        refused: action.error, change: { write("/pause", "PUT", ["paused": !$0]) })
      Button(accountsText("services.editNamed", ["name": service.label]), action: edit).buttonStyle(.borderless)
      if let error = action.error { Text(error).font(.footnote).foregroundStyle(.red) }
    }.disabled(action.busy)
  }

  private var summary: String {
    let capability = service["capability"]
    switch capability["kind"].text {
    case "connector": return accountsCount("services.capability.connector", capability["toolNames"].items.count)
    case "calendar":
      return accountsText("services.capability.calendar", [
        "calendar": capability["calendarId"].text,
        "operations": capability["operations"].items.map { accountsText("services.operations." + $0.text) }
          .joined(separator: ", ")])
    default:
      return accountsText("services.capability.team_browser",
        ["origins": capability["origins"].items.map { host($0.text) }.joined(separator: ", ")])
    }
  }

  private var activity: String {
    let today = service["todayCount"].count
    let failure = service["lastFailure"]
    return [
      today > 0 ? accountsCount("services.today", today) : "",
      failure == .null ? "" : accountsText("services.lastFailure." + failure["status"].text,
        ["time": DevTime.relative(failure["at"].text)])
    ].filter { !$0.isEmpty }.joined(separator: " · ")
  }

  private func host(_ origin: String) -> String {
    guard let url = URLComponents(string: origin), let host = url.host else { return origin }
    return host + (url.port.map { ":" + String($0) } ?? "")
  }

  private func write(_ suffix: String, _ method: String, _ payload: [String: Any]) {
    action.run(refusal: accountsServiceRefusal) {
      try await api.get(path + suffix, method, payload)
      try Task.checkCancellation()
      reload()
    }
  }

  /// The team browser is signed in from the person's own conversation with Nessie.
  private func signIn() {
    action.run(refusal: { _ in accountsText("services.signInError") }) {
      let room = try await api.get("/api/v1/messaging/dm/" + api.userID, "POST", [:])
      try Task.checkCancellation()
      navigate("/channels/" + room.id + "/tools/browser?session=team")
    }
  }
}
