import SwiftUI

struct AccountsPeople: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var person = ""
  @State private var role = "responder"
  private var path: String { accountsAPI + "/" + endpoint.id }

  private func change(_ suffix: String, _ method: String, _ payload: [String: Any]) {
    action.run {
      try await api.get(path + suffix, method, payload)
      try Task.checkCancellation()
      reload()
    }
  }
  private func roles(_ title: String, selection: Binding<String>) -> some View {
    Picker(title, selection: selection) {
      ForEach(["responder", "manager"], id: \.self) { Text(accountsText("accounts.roles." + $0)).tag($0) }
    }
  }

  var body: some View {
    Section(accountsText("accounts.access")) {
      AccountsLoad(load: { try await api.get(path + "/grants") }) { response in
        let grants = response["grants"].items
        ForEach(grants, id: \.self) { grant in
          let id = grant["userId"].text
          if response["canManage"].yes {
            roles(grant.label, selection: Binding(get: { grant["role"].text }, set: {
              change("/grants/" + id, "PUT", ["role": $0])
            }))
            Button(accountsText("accounts.remove") + " · " + grant.label, role: .destructive) {
              change("/grants/" + id, "DELETE", ["remove": true])
            }
          } else { LabeledContent(grant.label, value: accountsText("accounts.roles." + grant["role"].text)) }
        }
        if response["canManage"].yes {
          AccountsLoad(load: { try await api.get(path + "/grant-candidates") }) { directory in
            Picker(accountsText("accounts.addPerson"), selection: $person) {
              Text(accountsText("accounts.choosePerson")).tag("")
              ForEach(directory["users"].items.filter { candidate in !grants.contains { $0["userId"].text == candidate.id } }, id: \.id) {
                Text($0.label).tag($0.id)
              }
            }
            roles(accountsText("accounts.grantRole"), selection: $role)
            Button(accountsText("accounts.addAccess")) { change("/grants/" + person, "PUT", ["role": role]) }
              .disabled(person.isEmpty)
          }
          if endpoint["provider"].text == "email" {
            Picker(accountsText("accounts.monitor"), selection: Binding(get: { response["monitorUserId"].text },
              set: { if !$0.isEmpty { change("/monitor", "PATCH", ["monitorUserId": $0]) } })) {
                Text(accountsText("accounts.chooseMonitor")).tag("")
                ForEach(grants, id: \.self) { grant in Text(grant.label).tag(grant["userId"].text) }
              }
          }
        }
      }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
  }
}

struct AccountsAgents: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let navigate: (String) -> Void
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var candidate = ""
  @State private var newMode = "on_request"
  @State private var instructions: [String: String] = [:]
  private var path: String { accountsAPI + "/" + endpoint.id }
  private var email: Bool { endpoint["provider"].text == "email" }

  private func save(_ id: String, _ payload: [String: Any], remove: Bool = false) {
    action.run {
      try await api.get(path + "/agents/" + id, remove ? "DELETE" : "PUT", payload)
      try Task.checkCancellation()
      reload()
    }
  }

  private func modes(_ label: String, _ selection: Binding<String>) -> some View {
    Picker(label, selection: selection) {
      ForEach(email ? ["read", "on_request", "draft"] : ["read", "on_request", "draft", "auto"], id: \.self) {
        Text(accountsText((email ? "agents.emailModes." : "agents.modes.") + $0)).tag($0)
      }
    }
  }

  @ViewBuilder private func agentRow(_ agent: ChatValue) -> some View {
    let id = agent["agentId"].text
    let mode = email && agent["mode"].text == "auto" ? "draft" : agent["mode"].text
    Button(agent.label) { navigate("/admin/agents/" + id) }
    modes(accountsText("agents.roleFor", ["agent": agent.label]), Binding(get: { mode }, set: { save(id, ["mode": $0]) }))
    Text(accountsText((email ? "agents.emailModeHelp." : "agents.modeHelp.") + mode)).font(.footnote)
    if ["draft", "auto"].contains(mode) {
      let draft = Binding(get: { instructions[id] ?? agent["instructions"].text }, set: { instructions[id] = $0 })
      TextField(accountsText("agents.instructions.label"), text: draft, axis: .vertical)
      if draft.wrappedValue != agent["instructions"].text {
        Button(accountsText("common.save")) { save(id, ["mode": mode, "instructions": draft.wrappedValue]) }
          .disabled(draft.wrappedValue.count > 4000)
      }
      if email {
        Picker(accountsText("agents.questionChannelFor", ["agent": agent.label]), selection: Binding(
          get: { agent["questionChannelId"].text }, set: { value in
            let target: Any = value.isEmpty ? NSNull() as Any : value
            save(id, ["mode": mode, "questionChannelId": target])
          })) {
            Text(accountsText("agents.questionOff")).tag("")
            ForEach(agent["questionChannels"].items, id: \.id) { Text($0["project"].text + " · " + $0.label).tag($0.id) }
          }
      }
    }
    if !agent["authorized"].yes {
      Text(accountsText("agents.unauthorized"))
      Button(accountsText("agents.reauthorize")) { save(id, ["mode": mode]) }
    }
    Button(accountsText("accounts.remove") + " · " + agent.label, role: .destructive) { save(id, ["remove": true], remove: true) }
  }

  var body: some View {
    Section(accountsText("agents.title")) {
      AccountsLoad(load: { try await api.get(path + "/agents") }) { response in
        let agents = response["agents"].items
        if agents.isEmpty { Text(accountsText("agents.empty")) }
        ForEach(agents, id: \.self) { agentRow($0) }
      }
      AccountsLoad(load: { try await api.get(path + "/agent-candidates") }) { response in
        if response["agents"].items.isEmpty {
          Text(accountsText("agents.noCandidates"))
          Button(accountsText("agents.createAgent")) { navigate("/admin/agents/new") }
        } else {
          Picker(accountsText("agents.chooseAgent"), selection: $candidate) {
            Text(accountsText("agents.chooseAgent")).tag("")
            ForEach(response["agents"].items, id: \.self) { Text($0.label).tag($0["agentId"].text) }
          }
          modes(accountsText("agents.newRole"), $newMode)
          Button(accountsText("agents.add")) { save(candidate, ["mode": newMode]) }.disabled(candidate.isEmpty)
        }
      }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
  }
}
