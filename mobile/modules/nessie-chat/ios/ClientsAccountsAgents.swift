import SwiftUI

/// The roles this kind of channel may give an agent, as the web's agent-mode-policy.ts.
func accountsAgentModes(_ provider: String) -> [String] {
  switch provider {
  case "apple_business": return ["read", "on_request"]
  case "email": return ["read", "on_request", "draft"]
  default: return ["read", "on_request", "draft", "auto"]
  }
}

/// A refusal in words, naming the agent already answering where the server does.
private func accountsAgentRefusal(_ error: Error) -> String {
  let failure = error as? ChatFailure
  switch failure?.code {
  case "RESPONDER_EXISTS":
    let name = failure?.details["agentName"].text ?? ""
    return name.isEmpty ? accountsText("agents.responderExistsUnnamed")
      : accountsText("agents.responderExists", ["agent": name])
  case "AGENT_NOT_ELIGIBLE": return accountsText("agents.notEligible")
  case "AGENT_ACCESS_UNAVAILABLE": return accountsText("agents.accessUnavailable")
  default: return accountsText("agents.changeError")
  }
}

struct AccountsAgents: View {
  let api: ChatAPI
  let endpoint: ChatValue
  var hired: String?
  let navigate: (String) -> Void
  let reload: () -> Void
  @State private var version = 0
  private var path: String { accountsAPI + "/" + endpoint.id }
  private var provider: String { endpoint["provider"].text }
  private var email: Bool { provider == "email" }

  var body: some View {
    Section(accountsText("agents.title")) {
      AccountsHint(text: accountsText(email ? "agents.emailIntro" : "agents.intro", ["label": endpoint.label]))
      AccountsLoad(load: load) { data in
        let agents = data["agents"].items
        if agents.isEmpty { AccountsHint(text: accountsText("agents.empty")) }
        ForEach(agents, id: \.self) { agent in
          AccountsAgentRow(api: api, endpoint: endpoint, agent: agent, navigate: navigate) { version += 1 }
        }
        AccountsAgentAdd(api: api, endpoint: endpoint, data: data, hired: hired, navigate: navigate) { version += 1 }
      }.id(version)
    }
  }

  private func load() async throws -> ChatValue {
    async let bound = api.get(path + "/agents")
    async let candidates = api.get(path + "/agent-candidates")
    async let recruits = try? api.get("/api/v1/agents/recruits")
    let (current, offered, shelf) = try await (bound, candidates, recruits)
    return .object(["agents": current["agents"], "candidates": offered["agents"],
      "recruits": shelf?["recruits"] ?? .null])
  }
}

private struct AccountsAgentRow: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let agent: ChatValue
  let navigate: (String) -> Void
  let changed: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var instructions: String?
  private var provider: String { endpoint["provider"].text }
  private var email: Bool { provider == "email" }
  private var id: String { agent["agentId"].text }
  private var mode: String { email && agent["mode"].text == "auto" ? "draft" : agent["mode"].text }
  private var responder: Bool { mode == "draft" || mode == "auto" }

  private func save(_ payload: [String: Any], method: String = "PUT") {
    action.run(refusal: accountsAgentRefusal) {
      try await api.get(accountsAPI + "/" + endpoint.id + "/agents/" + id, method, payload)
      try Task.checkCancellation()
      changed()
    }
  }

  var body: some View {
    VStack(alignment: .leading, spacing: 6) {
      HStack {
        AccountsHint(text: accountsText("visibility." + agent["visibility"].text))
        Button(agent.label) { navigate("/admin/agents/" + id) }.buttonStyle(.borderless)
      }
      Picker(accountsText("agents.roleFor", ["agent": agent.label]), selection: Binding(
        get: { mode }, set: { save(["mode": $0]) })) {
        ForEach(accountsAgentModes(provider), id: \.self) {
          Text(accountsText((email ? "agents.emailModes." : "agents.modes.") + $0)).tag($0)
        }
      }
      AccountsHint(text: accountsText((email ? "agents.emailModeHelp." : "agents.modeHelp.") + mode))
      if responder { instructionsEditor }
      if email && responder { question }
      if !agent["authorized"].yes {
        AccountsWarning(text: accountsText("agents.unauthorized"))
        Button(accountsText("agents.reauthorize")) { save(["mode": mode]) }.buttonStyle(.borderless)
      }
      Button(accountsText("accounts.remove") + " · " + agent.label, role: .destructive) {
        save(["remove": true], method: "DELETE")
      }.buttonStyle(.borderless)
      if let error = action.error { Text(error).font(.footnote).foregroundStyle(.red) }
    }.disabled(action.busy)
  }

  private var instructionsEditor: some View {
    let saved = agent["instructions"].text
    let draft = Binding(get: { instructions ?? saved }, set: { instructions = String($0.prefix(4000)) })
    return VStack(alignment: .leading) {
      AccountsHint(text: accountsText("agents.instructions.label"))
      TextField(accountsText("agents.instructions.placeholder"), text: draft, axis: .vertical).lineLimit(2...8)
      AccountsHint(text: accountsText("agents.instructions.help"))
      if draft.wrappedValue != saved {
        Button(accountsText("common.save")) { save(["mode": mode, "instructions": draft.wrappedValue]) }
          .buttonStyle(.borderless)
      }
    }
  }

  private var question: some View {
    let chosen = agent["questionChannelId"].text
    let channels = agent["questionChannels"].items
    return VStack(alignment: .leading) {
      Picker(accountsText("agents.questionChannelFor", ["agent": agent.label]), selection: Binding(
        get: { chosen }, set: { value in
          let target: Any = value.isEmpty ? NSNull() as Any : value
          save(["mode": mode, "questionChannelId": target])
        })) {
          Text(accountsText("agents.questionOff")).tag("")
          if !chosen.isEmpty && !channels.contains(where: { $0.id == chosen }) {
            Text(accountsText("agents.questionUnavailable")).tag(chosen)
          }
          ForEach(channels, id: \.id) { Text($0["project"].text + " · " + $0.label).tag($0.id) }
        }
      AccountsHint(text: accountsText("agents.questionHelp"))
      if agent["questionToolPolicy"].text == "disabled" {
        AccountsWarning(text: accountsText("agents.questionToolDisabled"))
        Button(accountsText("agents.questionTools")) { navigate("/admin/agents/" + id + "?tab=access") }
          .buttonStyle(.borderless)
      }
      if !chosen.isEmpty {
        Button(accountsText("agents.questionOpen")) { navigate("/channels/" + chosen) }.buttonStyle(.borderless)
      }
    }
  }
}

private struct AccountsAgentAdd: View {
  let api: ChatAPI
  let endpoint: ChatValue
  let data: ChatValue
  let hired: String?
  let navigate: (String) -> Void
  let changed: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var candidate = ""
  @State private var mode = "on_request"
  private var email: Bool { endpoint["provider"].text == "email" }

  /// Nobody drafts or replies here yet: Nessie's recruit is one way to change that.
  private var doorway: Bool {
    let answering = data["agents"].items.contains { ["draft", "auto"].contains($0["mode"].text) }
    return !answering && data["recruits"].items.contains { $0["canHire"].yes && $0["hiredAgentId"].text.isEmpty }
  }

  var body: some View {
    let options = data["candidates"].items
    Group {
      if options.isEmpty {
        AccountsHint(text: accountsText("agents.noCandidates"))
        Button(accountsText("agents.createAgent")) { navigate("/admin/agents/new") }
      } else {
        if let hired, candidate == hired { Text(accountsText("recruits.doorway.hiredOnChannel")) }
        Picker(accountsText("agents.chooseAgent"), selection: $candidate) {
          Text(accountsText("agents.chooseAgent")).tag("")
          ForEach(options, id: \.self) {
            Text($0.label + " — " + accountsText("visibility." + $0["visibility"].text)).tag($0["agentId"].text)
          }
        }
        Picker(accountsText("agents.newRole"), selection: $mode) {
          ForEach(accountsAgentModes(endpoint["provider"].text), id: \.self) {
            Text(accountsText((email ? "agents.emailModes." : "agents.modes.") + $0)).tag($0)
          }
        }
        AccountsHint(text: accountsText((email ? "agents.emailModeHelp." : "agents.modeHelp.") + mode))
        Button(accountsText("agents.add")) {
          action.run(refusal: accountsAgentRefusal) {
            try await api.get(accountsAPI + "/" + endpoint.id + "/agents/" + candidate, "PUT", ["mode": mode])
            try Task.checkCancellation()
            changed()
          }
        }.disabled(candidate.isEmpty || action.busy)
        if let error = action.error { Text(error).font(.footnote).foregroundStyle(.red) }
      }
      if doorway {
        Button(accountsText("recruits.doorway.hireSalesDirector")) {
          navigate("/admin/agent-store?forChannel=" + endpoint.id)
        }
      }
    }
    .onAppear {
      // Offer the new agent in the picker; the person still chooses its role and presses Add.
      if let hired, options.contains(where: { $0["agentId"].text == hired }) { candidate = hired }
    }
  }
}
