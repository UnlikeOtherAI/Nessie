import NessieUI
import SwiftUI

struct AccountsDetail: View {
  let api: ChatAPI
  let id: String
  var hired: String?
  let navigate: (String) -> Void
  @State private var version = 0
  @State private var title = ""
  /// Only the account itself says that it is a website's chat, so the page names its help.
  @State private var help: String?
  var body: some View {
    ThemedList {
      AccountsLoad(load: {
        async let all = api.get(accountsAPI)
        async let numbers = try? api.get("/api/v1/comms/sms/numbers?audience=personal")
        let (directory, personal) = try await (all, numbers)
        if let number = personal?.items.first(where: { $0["endpointId"].text == id }) {
          return .object(["number": number])
        }
        guard let row = directory["endpoints"].items.first(where: { $0.id == id && $0["canRead"].yes }) else {
          throw ChatFailure(message: accountsText("accounts.error"))
        }
        return .object(["endpoint": row])
      }) { data in
        if data["number"] != .null {
          AccountsPersonalSMS(api: api, number: data["number"], navigate: navigate)
            .onAppear { title = data["number"]["address"].text }
        } else {
          AccountsChannel(api: api, endpoint: data["endpoint"], hired: hired, navigate: navigate,
            reload: { version += 1 }).onAppear {
            title = data["endpoint"].label
            help = data["endpoint"]["provider"].text == "web" && data["endpoint"]["status"].text != "disconnected"
              ? "websiteChat" : nil
          }
        }
      }.id(version)
    }.refreshable { version += 1 }
      .navigationTitle(title.isEmpty ? accountsText("accounts.title") : title)
      .pageHelp(help, owner: api.owner)
  }
}

struct AccountsChannel: View {
  let api: ChatAPI
  let endpoint: ChatValue
  var hired: String?
  let navigate: (String) -> Void
  let reload: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var disconnect = false
  @State private var handover = ""
  @State private var stopped: Date?
  @State private var chooseStopped = false

  private var path: String { accountsAPI + "/" + endpoint.id }
  private var provider: String { endpoint["provider"].text }
  private var live: Bool { endpoint["status"].text != "disconnected" }
  private var manage: Bool { endpoint["canManage"].yes }
  private var meta: Bool { ["facebook", "instagram"].contains(provider) }
  private var dedicatedPhone: Bool { provider == "whatsapp" && endpoint["audience"] != .null }

  private func update(_ suffix: String, _ payload: [String: Any]) {
    let refusal: (Error) -> String = suffix == "/replies"
      ? { repliesRefusal($0, enabled: payload["enabled"] as? Bool == true) } : { accountsRefusal($0) }
    action.run(refusal: refusal) {
      try await api.get(path + suffix, "POST", payload)
      try Task.checkCancellation()
      reload()
    }
  }

  private func repliesRefusal(_ error: Error, enabled: Bool) -> String {
    accountsRefusal(error, [
      "ENDPOINT_DISCONNECTED": "accounts.replies.disconnected",
      "CONNECTION_NOT_ACTIVE": "accounts.replies.unavailable", "REPLY_UNAVAILABLE": "accounts.replies.unavailable",
    ], fallback: enabled ? "accounts.replies.enableError" : "accounts.replies.disableError")
  }

  var body: some View {
    Group {
      // A website chat says its state in its own status line.
      if provider != "web" { Section {
        HStack(spacing: NessieSpace.s8) {
          NessieBrandMark(commsProviderMark(provider))
          Text(accountsText("providers." + provider))
        }
        if !endpoint["address"].text.isEmpty { Text(endpoint["address"].text).textSelection(.enabled) }
        if dedicatedPhone {
          let team = api.teams.first { $0.id == api.teamID }?.label ?? ""
          Text(accountsText(endpoint["audience"].text == "personal" ? "audience.onlyYou" : "audience.sharedWithTeam",
            ["team": team]))
        }
        Text(accountsText(dedicatedPhone || meta ? "accounts.channelState." + accountsState(endpoint)
          : "accounts.status." + endpoint["status"].text))
      } }
      if provider == "web" {
        website
      } else if dedicatedPhone {
        if accountsState(endpoint) == "finishing_setup" { Text(accountsText("accounts.whatsapp.finishing")) }
        if accountsState(endpoint) == "needs_reconnecting" {
          Text(accountsText("accounts.whatsapp.needsReconnecting"))
          if !manage { AccountsHint(text: accountsText("accounts.meta.askAdministrator")) }
        }
        if accountsState(endpoint) == "disconnected" {
          Text(accountsText("accounts.metaHealth.help.disconnected", ["provider": accountsText("providers.whatsapp")]))
        }
        if manage && (live || endpoint["canDisconnect"].yes)
          && ["needs_reconnecting", "finishing_setup", "disconnected"].contains(accountsState(endpoint)) {
          AccountsWhatsApp(api: api, audience: endpoint["audience"].text, navigate: navigate)
        }
        if endpoint["audience"].text == "personal", manage, endpoint["status"].text == "active" {
          AccountsSharePhone(api: api, source: endpoint, provider: provider, navigate: navigate)
        }
      } else {
        if provider == "email" && live && endpoint["connection"]["status"].text == "needs_reauthorization" {
          Text(accountsText("accounts.sharedMail.needsReconnecting"))
          AccountsLoad(load: { try await api.get("/api/v1/identity/accounts?scope=me") }) { result in
            if let account = result["accounts"].items.first(where: { $0["kind"].text == "comms" &&
              $0["service"].text == "google"
              && $0.label.caseInsensitiveCompare(endpoint["address"].text) == .orderedSame }) {
              Button(accountsText("accounts.meta.reconnect")) { navigate("/settings/google/" + account.id) }
            } else { Text(accountsText("accounts.sharedMail.askOwner")) }
          }
        }
        AccountsChannelEdit(api: api, endpoint: endpoint, navigate: navigate, reload: reload)
        if meta && accountsState(endpoint) == "needs_reconnecting" {
          AccountsWarning(text: accountsText("accounts.meta.needsReconnecting"))
          AccountsMetaStart(api: api, label: "accounts.meta.reconnect", navigate: navigate,
            refusal: "accounts.meta.askAdministrator")
        }
        AccountsIncoming(api: api, endpoint: endpoint, navigate: navigate, reload: reload)
        if !meta && !endpoint["historyComplete"].yes { AccountsHint(text: accountsText("accounts.historyIncomplete")) }
        // Templates belong to the selected team. Match WhatsAppTemplatesLine's channel-filtered read.
        if provider == "whatsapp" { AccountsTemplatesLine(api: api, navigate: navigate) }
        if meta && live && manage {
          Section(accountsText("accounts.replies.title")) {
            ClientsOptimisticToggle(title: accountsText("accounts.replies.switch"),
              value: endpoint["repliesEnabled"].yes,
              refused: action.error, change: { update("/replies", ["enabled": $0]) })
              .disabled(endpoint["connection"]["status"].text != "active")
            Text(accountsText("accounts.replies.window"))
            AccountsLoad(load: { try await api.get("/api/v1/comms/meta/status") }) { status in
              if status["humanAgentWindow"].yes { Text(accountsText("accounts.replies.humanWindow")) }
            }
            if endpoint["connection"]["status"].text != "active" { Text(accountsText(
              "accounts.replies.reconnectFirst")) }
          }
        }
        if manage { AccountsPeople(api: api, endpoint: endpoint, reload: reload) }
        if provider == "email" && live {
          Button(accountsText("settings.pairedAgents.mailDoorway.title")) { navigate(
            "/settings/security?tab=programs") }
        }
        if !meta && manage && endpoint["status"].text == "read_only" { activation }
      }
      if !endpoint["roomChannelId"].text.isEmpty {
        Button(accountsText("agents.openActivity")) { navigate(accountsHome + "/" + endpoint.id + "/activity") }
      }
      // A website chat shows these as steps of its own page.
      if endpoint["canManageAgents"].yes && !(provider == "web" && live) {
        AccountsAgents(api: api, endpoint: endpoint, hired: hired, navigate: navigate, reload: reload)
        if !dedicatedPhone { services }
      }
      if live && endpoint["canDisconnect"].yes && provider != "web" {
        Button(accountsText("accounts.disconnect.action"), role: .destructive) { disconnect = true }
          .confirmationDialog(accountsText("accounts.disconnect.title", ["label": endpoint.label]),
            isPresented: $disconnect, titleVisibility: .visible) {
              Button(accountsText("accounts.disconnect.action"), role: .destructive) { update("/disconnect",
                ["confirm": true]) }
            } message: { Text(accountsText("accounts.disconnect.body", ["label": endpoint.label])) }
      }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
  }

  @ViewBuilder private var website: some View {
    if live {
      AccountsWidget(api: api, endpoint: endpoint, navigate: navigate, reload: reload, team: {
        if manage { AccountsPeople(api: api, endpoint: endpoint, reload: reload) }
        if endpoint["canManageAgents"].yes || !endpoint["roomChannelId"].text.isEmpty {
          AccountsAgents(api: api, endpoint: endpoint, hired: hired, navigate: navigate, reload: reload)
        }
      }, services: {
        if endpoint["canManageAgents"].yes { services }
      })
    } else {
      Section {
        AccountsHint(text: accountsText("web.page.status.removed"))
        Text(accountsText("web.page.removedBody"))
        Button(accountsText("web.page.openInbox")) { navigate("/comms") }
      }
    }
  }

  private var services: some View { AccountsServices(api: api, endpoint: endpoint, navigate: navigate) }

  private var activation: some View {
    Section(accountsText("accounts.activateTitle")) {
      Text(accountsText("accounts.activateHelp"))
      if chooseStopped {
        DatePicker(accountsText("accounts.priorSenderStopped"), selection: Binding(
          get: { stopped ?? Date() }, set: { stopped = $0 }), in: ...Date())
      } else {
        Button(accountsText("accounts.priorSenderStopped")) { stopped = Date(); chooseStopped = true }
      }
      TextField(accountsText("accounts.handoverReference"), text: $handover)
      Button(accountsText("accounts.activate")) {
        guard let stopped else { return }
        update("/activate", ["priorSenderStoppedAt": ISO8601DateFormatter().string(from: stopped),
          "handoverReference": handover])
      }.disabled(stopped == nil || handover.trimmingCharacters(in: .whitespacesAndNewlines).count < 8)
    }
  }
}

struct AccountsSharePhone: View {
  let api: ChatAPI
  let source: ChatValue
  let provider: String
  let navigate: (String) -> Void
  @State private var confirming = false
  @StateObject private var action = AccountsAction()
  var body: some View {
    if let team = api.teams.first(where: { $0.id == api.teamID }), provider == "sms" ||
      source["teamId"].text == api.teamID {
      let values = ["address": source["address"].text, "number": source["address"].text, "team": team.label]
      Button(accountsText("phoneShare.action", values)) { confirming = true }
        .disabled(action.busy)
        .confirmationDialog(accountsText("audience.shareTitle", values), isPresented: $confirming,
          titleVisibility: .visible) {
          Button(accountsText("phoneShare.action", values)) {
            action.run(refusal: { error in
              accountsRefusal(error, [
                "SEND_IN_PROGRESS": "phoneShare.sending", "TEAM_SMS_FUNDING_REQUIRED": "phoneShare.funding",
              ], fallback: "smsChannel.unavailable")
            }) {
              var payload: [String: Any] = ["id": source.id, "address": source["address"].text, "teamId": team.id]
              if provider == "sms" { payload["revision"] = source["revision"].count }
              let result = try await api.get("/api/v1/comms/" + provider + "/share", "POST", payload)
              try Task.checkCancellation()
              navigate(accountsHome + "/" + result["endpointId"].text)
            }
          }
        } message: {
          Text(accountsText(provider == "sms" ? "phoneShare.sms" : "phoneShare.consequence", values)
            + " " + accountsText("phoneShare.private") + " " + accountsText("phoneShare.oneWay"))
        }
      if let error = action.error { Text(error) }
    }
  }
}

struct AccountsPersonalSMS: View {
  let api: ChatAPI
  let number: ChatValue
  let navigate: (String) -> Void
  @State private var query: [URLQueryItem] = []
  @State private var previous: [ChatValue] = []
  var body: some View {
    Text(accountsText("smsChannel.privateHistory"))
    AccountsSharePhone(api: api, source: number, provider: "sms", navigate: navigate)
    AccountsLoad(load: {
      try await api.get(accountsURL("/api/v1/comms/sms/numbers/" + number["endpointId"].text + "/messages", query))
    }) { page in
      let rows = previous + page["items"].items
      if rows.isEmpty { Text(accountsText("smsChannel.empty")) }
      ForEach(rows, id: \.id) { row in
        Button(row.label.isEmpty ? page["address"].text : row.label) {
          navigate("/channels/" + row["channelId"].text + "/threads/" + row.id)
        }
      }
      if page["next"] != .null {
        Button(accountsText("smsChannel.more")) {
          previous = rows
          query = ["id", "at"].map { URLQueryItem(name: $0, value: page["next"][$0].text) }
        }
      }
    }.id(query)
  }
}
