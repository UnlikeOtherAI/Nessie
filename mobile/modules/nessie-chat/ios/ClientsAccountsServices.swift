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

private struct AccountsServiceSelection: Identifiable {
  let id: String
  let service: ChatValue
}

struct AccountsServices: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let reload: () -> Void
  @State private var editing: AccountsServiceSelection?
  @StateObject private var action = AccountsAction()
  private var path: String { accountsAPI + "/" + endpoint.id + "/services" }

  var body: some View {
    Section(accountsText("services.title")) {
      AccountsLoad(load: { try await api.get(path) }) { result in
        if result["services"].items.isEmpty { Text(accountsText("services.empty")) }
        ForEach(result["services"].items, id: \.id) { service in
          Button(service.label) { editing = .init(id: service.id, service: service) }
          Toggle(accountsText("services.switchLabel", ["name": service.label]), isOn: Binding(
            get: { service["pausedAt"] == .null }, set: { enabled in
              action.run {
                try await api.get(path + "/" + service.id + "/pause", "PUT", ["paused": !enabled])
                try Task.checkCancellation()
                reload()
              }
            }))
          if !service["authorized"].yes { Text(accountsText("services.unauthorized")) }
        }
        Button(accountsText("services.add")) { editing = .init(id: UUID().uuidString.lowercased(), service: .null) }
      }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
      .sheet(item: $editing) { selection in
        AccountsServiceEditor(api: api, endpoint: endpoint, selection: selection) { editing = nil; reload() }
      }
  }
}

private struct AccountsServiceEditor: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let selection: AccountsServiceSelection
  let done: () -> Void
  @Environment(\.dismiss) private var dismiss
  @StateObject private var action = AccountsAction()
  @State private var name: String
  @State private var procedure: String
  @State private var capability: AccountsServiceCapability
  @State private var inputs: [AccountsServiceField]
  @State private var daily: Int
  @State private var hourly: Int
  @State private var effect: String
  @State private var identity: String
  @State private var ask: Bool
  @State private var confirm = false

  init(api: ChatAPI, endpoint: ChatValue, selection: AccountsServiceSelection, done: @escaping () -> Void) {
    self.api = api
    self.endpoint = endpoint
    self.selection = selection
    self.done = done
    let service = selection.service
    _name = State(initialValue: service.label)
    _procedure = State(initialValue: service["procedure"].text)
    _capability = State(initialValue: AccountsServiceCapability(service))
    _inputs = State(initialValue: service["fields"].items.map(AccountsServiceField.init))
    _daily = State(initialValue: service == .null ? 5 : service["limits"]["perCustomerPerDay"].count)
    _hourly = State(initialValue: service == .null ? 20 : service["limits"]["perEndpointPerHour"].count)
    _effect = State(initialValue: service == .null ? "read" : service["effect"].text)
    _identity = State(initialValue: service == .null ? (endpoint["provider"].text == "web" ? "none" : "sender") : service["identity"].text)
    _ask = State(initialValue: service["approval"].text != "automatic")
  }

  private var path: String { accountsAPI + "/" + endpoint.id + "/services/" + selection.id }
  private func save(canAuto: Bool) {
    action.run {
      let fields: [String: Any] = [
        "name": name, "procedure": procedure, "effect": effect, "identity": identity,
        "approval": canAuto && !ask ? "automatic" : "ask", "fields": inputs.map(\.payload),
        "capability": capability.payload, "limits": ["perCustomerPerDay": daily, "perEndpointPerHour": hourly]]
      try await api.get(path, "PUT", fields)
      try Task.checkCancellation()
      done()
    }
  }
  var body: some View {
    NavigationStack {
      Form {
        TextField(accountsText("services.dialog.name"), text: $name)
        TextField(accountsText("services.dialog.procedure"), text: $procedure, axis: .vertical)
        AccountsServiceFields(fields: $inputs)
        AccountsServiceCapabilityForm(api: api, draft: $capability)
        Stepper(accountsText("services.dialog.perCustomerPerDay") + " · " + String(daily), value: $daily, in: 1...20)
        Stepper(accountsText("services.dialog.perEndpointPerHour") + " · " + String(hourly), value: $hourly, in: 1...100)
        Picker(accountsText("services.dialog.effect"), selection: $effect) {
          ForEach(["read", "act"], id: \.self) { Text(accountsText("services.effect." + $0)).tag($0) }
        }
        if endpoint["provider"].text != "web" {
          Picker(accountsText("services.dialog.identity"), selection: $identity) {
            ForEach(["sender", "none"], id: \.self) { Text(accountsText("services.identity." + $0)).tag($0) }
          }
        }
        AccountsLoad(load: { try await api.get(accountsAPI + "/" + endpoint.id + "/grants") }) { response in
          let canAuto = response["grants"].items.contains { $0["userId"].text == api.userID && $0["role"].text == "manager" }
          if canAuto { Toggle(accountsText("services.dialog.approval"), isOn: $ask) }
          else { Text(accountsText("services.dialog.approvalManagerOnly")) }
          Button(accountsText("common.save")) { save(canAuto: canAuto) }
            .disabled(name.isEmpty || procedure.isEmpty)
        }
        if selection.service != .null {
          Button(accountsText("services.dialog.remove"), role: .destructive) { confirm = true }
            .confirmationDialog(accountsText("services.dialog.removeTitle", ["name": name]), isPresented: $confirm, titleVisibility: .visible) {
              Button(accountsText("services.dialog.remove"), role: .destructive) {
                action.run {
                  try await api.get(path, "DELETE", ["remove": true])
                  try Task.checkCancellation()
                  done()
                }
              }
            } message: { Text(accountsText("services.dialog.removeBody")) }
        }
        if let error = action.error { Text(error) }
      }.disabled(action.busy)
        .navigationTitle(accountsText(selection.service == .null ? "services.dialog.addTitle" : "services.dialog.editTitle", ["name": name]))
        .toolbar { Button(accountsText("common.cancel")) { dismiss() } }
    }.onDisappear { action.cancel() }
  }
}
