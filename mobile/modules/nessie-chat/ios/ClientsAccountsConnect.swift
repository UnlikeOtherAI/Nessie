import SwiftUI

struct AccountsMetaStart: View {
  let api: ChatAPI
  let label: String
  let navigate: (String) -> Void
  var refusal = "accounts.add.metaAdminOnly"
  @Environment(\.openURL) private var openURL
  @StateObject private var action = AccountsAction()

  var body: some View {
    AccountsLoad(load: { try await api.get("/api/auth/me") }) { me in
      if me["context"]["teamId"].text == api.teamID,
        me["user"]["roleIds"].items.contains(where: { ["owner", "admin"].contains($0.text) }) {
        AccountsLoad(load: { try await api.get("/api/v1/comms/meta/status") }) { status in
          if status["configured"].yes {
            Button(accountsText(label)) {
              action.run {
                let result = try await api.get("/api/v1/comms/meta/connect", "POST", [:])
                try Task.checkCancellation()
                guard let url = URL(string: result["authorizeUrl"].text), url.scheme == "https",
                  url.user == nil, url.password == nil, let host = url.host,
                  host == "facebook.com" || host.hasSuffix(".facebook.com"),
                  UUID(uuidString: result["sessionId"].text) != nil else {
                  throw ChatFailure(message: accountsText("accounts.add.metaFailed"))
                }
                let opened: Bool = await withCheckedContinuation { continuation in
                  openURL(url) { continuation.resume(returning: $0) }
                }
                guard opened else { throw ChatFailure(message: accountsText("accounts.add.metaFailed")) }
                try Task.checkCancellation()
                navigate(accountsURL(accountsHome + "/connect", [.init(name: "session",
                  value: result["sessionId"].text)]))
              }
            }.disabled(action.busy)
            if let error = action.error { Text(error) }
          } else { Text(accountsText("accounts.add.metaNotConfigured")) }
        }
      } else { Text(accountsText(refusal)) }
    }.onDisappear { action.cancel() }
  }
}

struct AccountsAdd: View {
  let api: ChatAPI
  let mailboxes: [ChatValue]
  let navigate: (String) -> Void
  let cancel: () -> Void
  @StateObject private var action = AccountsAction()
  @State private var audience = "personal"

  private func connect(_ path: String, _ payload: [String: Any]) {
    action.run {
      let result = try await api.get(path, "POST", payload)
      try Task.checkCancellation()
      guard UUID(uuidString: result["endpointId"].text) != nil else { throw URLError(.cannotParseResponse) }
      navigate(accountsHome + "/" + result["endpointId"].text)
    }
  }

  var body: some View {
    ThemedForm {
      Section(accountsText("accounts.add.meta")) {
        AccountsMetaStart(api: api, label: "accounts.add.connect", navigate: navigate)
      }
      // The section appears only while the deployment offers Apple Messages for Business;
      // the read that decides starts inside the view, so it runs even before the first answer.
      AccountsAppleBusiness(api: api, navigate: navigate)
      AccountsAddWebsite(api: api, navigate: navigate)
      Section(accountsText("accounts.add.mailbox")) {
        NavigationLink(accountsText("accounts.add.mailboxConnect")) {
          AccountsMail(api: api, mailboxes: mailboxes, navigate: navigate)
        }
      }
      Section(accountsText("accounts.add.whatsapp")) {
        AccountsLoad(load: { try await api.get("/api/v1/comms/whatsapp/status") }) { status in
          if status["configured"].yes {
            AccountsWhatsApp(api: api, audience: nil, navigate: navigate)
          } else { Text(accountsText("accounts.add.whatsappUnavailable")) }
        }
      }
      Section(accountsText("accounts.add.sms")) {
        AccountsLoad(load: { try await api.get("/api/v1/comms/sms-administration/status") }) { status in
          if status["configured"].yes {
            Picker(accountsText("audience.question"), selection: $audience) {
              Text(accountsText("audience.personal")).tag("personal")
              Text(accountsText("audience.team")).tag("team")
            }
            AccountsAudienceHints(api: api)
            AccountsLoad(load: { try await api.get("/api/v1/comms/sms/numbers?audience=" + audience) }) { numbers in
              if numbers.items.isEmpty { Text(accountsText("sms.channel.adminOnly")) }
              ForEach(numbers.items, id: \.id) { number in
                Button(number["address"].text) {
                  connect("/api/v1/comms/sms/connect", ["audience": audience, "id": number.id,
                    "revision": number["revision"].count])
                }
              }
            }.id(audience)
          } else { Text(accountsText("sms.channel.notConfigured")) }
        }
      }
      if let error = action.error { Text(error) }
    }
    .disabled(action.busy)
    .navigationTitle(accountsText("accounts.add.title"))
    .toolbar { Button(accountsText("common.cancel")) { cancel() } }
    .onDisappear { action.cancel() }
  }
}

/// Apple Messages for Business: offered only while the deployment says so (`GET …/apple-business/status`
/// answers with a label), and only a team owner or admin can connect it. One POST creates the channel.
struct AccountsAppleBusiness: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @StateObject private var action = AccountsAction()
  @State private var label: String?
  @State private var admin = false
  @State private var loaded = false

  private func start() {
    action.run {
      let result = try await api.get("/api/v1/comms/apple-business/connect", "POST", [:])
      try Task.checkCancellation()
      guard api.isActive, UUID(uuidString: result["id"].text) != nil else {
        throw URLError(.cannotParseResponse)
      }
      navigate(accountsHome + "/" + result["id"].text)
    }
  }

  var body: some View {
    Group {
      if let label {
        Section(connectionsText("providers.apple_business")) {
          Text(label)
          if admin {
            Button(accountsText("accounts.add.connect"), action: start).disabled(action.busy)
          } else {
            Text(accountsText("accounts.add.metaAdminOnly"))
          }
          if let error = action.error { Text(error).foregroundStyle(.red) }
        }
      } else {
        LoadStandIn()
      }
    }
    .task {
      guard !loaded, !api.teamID.isEmpty else { return }
      loaded = true
      do {
        let me = try await api.get("/api/auth/me")
        try Task.checkCancellation()
        guard api.isActive, me["context"]["teamId"].text == api.teamID,
          me["user"]["roleIds"].items.contains(where: { ["owner", "admin"].contains($0.text) }) else { return }
        admin = true
        let status = try await api.get("/api/v1/comms/apple-business/status")
        try Task.checkCancellation()
        if api.isActive, !status["label"].text.isEmpty { label = status["label"].text }
      } catch {
        if api.isActive {
          action.error = connectionsText(
            "integrations.connectFailed", ["service": connectionsText("providers.apple_business")])
        }
      }
    }
    .onDisappear { action.cancel() }
  }
}

struct AccountsMeta: View {
  let api: ChatAPI
  let session: String?
  let navigate: (String) -> Void
  @State private var ticks: [String: Bool] = [:]
  @State private var replies = true
  @State private var revision = 0
  /// The accounts another workspace holds stay unticked for this attempt.
  @State private var refused: Set<String> = []
  @StateObject private var action = AccountsAction()
  @AppStorage private var savedChoices: Data

  init(api: ChatAPI, session: String?, navigate: @escaping (String) -> Void) {
    self.api = api
    self.session = session
    self.navigate = navigate
    let name = "accounts.meta.choices." + api.teamID + "." + (session ?? "")
    _savedChoices = AppStorage(wrappedValue: Data(), PersonStore.key(name, user: api.userID))
  }

  private struct Choices: Codable { let ticks: [String: Bool]; let replies: Bool }
  private func saveChoices() { savedChoices = (try? JSONEncoder().encode(Choices(ticks: ticks,
    replies: replies))) ?? Data() }

  private func key(_ page: ChatValue, _ provider: String) -> String { page["pageId"].text + ":" + provider }

  private func selected(_ page: ChatValue, _ provider: String) -> Bool {
    page[provider]["available"].yes && !refused.contains(key(page, provider)) && (ticks[key(page, provider)] ?? true)
  }

  private func open(_ id: String?) {
    navigate(id.flatMap { UUID(uuidString: $0) != nil ? accountsHome + "/" + $0 : nil } ?? accountsHome)
  }

  var body: some View {
    ThemedForm {
      if let session, UUID(uuidString: session) != nil {
        let path = "/api/v1/comms/meta/connect/" + session
        AccountsLoad(load: { try await api.get(path) }, recovery: { navigate(accountsHome + "/connect") }) { attempt in
          let pages = attempt["pages"].items
          switch attempt["status"].text {
          case "pending":
            Text(accountsText("connect.pending")).task {
              try? await Task.sleep(for: .seconds(3))
              if !Task.isCancelled { revision += 1 }
            }
          case "completed":
            ProgressView().onAppear {
              open(pages.flatMap { [$0["facebook"]["endpointId"].text,
                $0["instagram"]["endpointId"].text] }.first { !$0.isEmpty })
            }
          case "authorized":
            if attempt["teams"].items.contains(where: { $0.id == api.teamID }) {
              ForEach(pages, id: \.self) { page in
                Section(page["pageName"].text) {
                  ForEach(["facebook", "instagram"], id: \.self) { account(page, $0) }
                }
              }
              if pages.contains(where: { $0["instagram"] != .null }) { Text(accountsText("connect.instagramAccess")) }
              Toggle(accountsText("accounts.replies.switch"), isOn: Binding(get: { replies },
                set: { replies = $0; saveChoices() }))
              Text(accountsText("connect.repliesHelp"))
              connectButton(path, pages)
            } else {
              Text(accountsText(api.teamID.isEmpty ? "connect.noTeam" : "connect.errors.teamForbidden"))
            }
          default:
            Text(accountsText("connect.outcome." + outcome(attempt)))
            AccountsMetaStart(api: api, label: "connect.tryAgain", navigate: navigate)
          }
        }.id(revision)
      } else {
        Text(accountsText("connect.outcome.expired"))
        AccountsMetaStart(api: api, label: "connect.startAgain", navigate: navigate)
      }
      if let error = action.error { Text(error) }
      Button(accountsText("common.cancel")) { open(nil) }
    }.disabled(action.busy)
      .onAppear {
        if let choices = try? JSONDecoder().decode(Choices.self, from: savedChoices) {
          ticks = choices.ticks
          replies = choices.replies
        }
      }
      .onDisappear { action.cancel() }
      .navigationTitle(accountsText("connect.title"))
  }

  @ViewBuilder private func account(_ page: ChatValue, _ provider: String) -> some View {
    let option = page[provider]
    if option == .null {
      AccountsHint(text: accountsText("connect.noInstagram"))
    } else {
      let held = refused.contains(key(page, provider))
      let title = provider == "facebook" ? "connect.facebookMessages" : "connect.instagramMessages"
      let label = accountsText(title, ["username": option["username"].text])
      Toggle(label, isOn: Binding(get: { selected(page, provider) },
        set: { ticks[key(page, provider)] = $0; saveChoices() }))
        .disabled(!option["available"].yes || held)
      if held {
        AccountsWarning(text: accountsText("connect.unavailable.connected_elsewhere"))
      } else if !option["available"].yes {
        AccountsHint(text: accountsText("connect.unavailable." + option["reason"].text))
      } else if !option["endpointId"].text.isEmpty {
        AccountsHint(text: accountsText("connect.alreadyHere"))
      }
    }
  }

  private func connectButton(_ path: String, _ pages: [ChatValue]) -> some View {
    let chosen = pages.filter { selected($0, "facebook") || selected($0, "instagram") }
    let count = chosen.reduce(0) { sum, page in
      sum + ["facebook", "instagram"].filter { selected(page, $0) }.count
    }
    let title = action.busy ? accountsText("connect.connecting") : accountsCount("connect.submit", count)
    return Button(title) { complete(path, chosen) }.disabled(count == 0)
  }

  private func complete(_ path: String, _ chosen: [ChatValue]) {
    let refusal: (Error) -> String = { error in
      accountsRefusal(error, [
        "ACCOUNT_CONNECTED_ELSEWHERE": "connect.errors.connectedElsewhere",
        "ACCOUNT_UNAVAILABLE": "connect.errors.accountUnavailable",
        "PAGE_NOT_DISCOVERED": "connect.errors.pageNotDiscovered",
        "NOTHING_SELECTED": "connect.errors.nothingSelected", "TEAM_FORBIDDEN": "connect.errors.teamForbidden",
        "SESSION_NOT_READY": "connect.errors.sessionNotReady", "FORBIDDEN": "connect.errors.forbidden",
        "VALIDATION_ERROR": "connect.errors.validation"
      ], fallback: "connect.errors.failed")
    }
    let selections = chosen.map { page -> [String: Any] in
      ["pageId": page["pageId"].text, "facebook": selected(page, "facebook"),
        "instagram": selected(page, "instagram")]
    }
    action.run(refusal: refusal) {
      let result: ChatValue
      do {
        result = try await api.get(path + "/complete", "POST",
          ["repliesEnabled": replies, "teamId": api.teamID, "selections": selections])
      } catch let failure as ChatFailure where failure.code == "ACCOUNT_CONNECTED_ELSEWHERE" {
        for account in failure.details["accounts"].items {
          refused.insert(account["pageId"].text + ":" + account["provider"].text)
        }
        throw failure
      }
      try Task.checkCancellation()
      savedChoices = Data()
      open(result["endpoints"].items.first?.id)
    }
  }

  private func outcome(_ attempt: ChatValue) -> String {
    if attempt["status"].text == "expired" { return "expired" }
    let code = attempt["failureCode"].text
    return ["denied", "no_pages"].contains(code) ? code : "provider_error"
  }
}

/// The one step before designing a website chat: a name and, when known, the website.
struct AccountsAddWebsite: View {
  let api: ChatAPI
  let navigate: (String) -> Void
  @StateObject private var action = AccountsAction()
  @State private var name = ""
  @State private var domain = ""
  @State private var invalid = false

  var body: some View {
    Section(accountsText("accounts.add.web")) {
      TextField(accountsText("web.add.namePlaceholder"), text: $name)
        .accessibilityLabel(accountsText("web.add.nameLabel"))
        .onChange(of: name) { value in if value.count > 80 { name = String(value.prefix(80)) } }
      AccountsHint(text: accountsText("web.add.nameHelp"))
      TextField(accountsText("web.add.domainPlaceholder"), text: $domain)
        .keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
        .accessibilityLabel(accountsText("web.add.domainLabel"))
        .onChange(of: domain) { _ in invalid = false }
      if invalid { AccountsWarning(text: accountsText("web.add.domainInvalid")) }
      AccountsHint(text: accountsText("web.add.domainHelp"))
      Button(accountsText("web.add.create"), action: create).disabled(action.busy)
      if let error = action.error { AccountsWarning(text: error) }
    }
  }

  private func create() {
    let typed = domain.trimmingCharacters(in: .whitespacesAndNewlines)
    let normalised = accountsWidgetDomain(typed)
    invalid = !typed.isEmpty && normalised == nil
    guard !invalid else { return }
    let label = name.trimmingCharacters(in: .whitespacesAndNewlines)
    var payload = ["label": label.isEmpty ? accountsText("web.add.namePlaceholder") : label]
    if let normalised { payload["domain"] = normalised }
    action.run(refusal: { accountsRefusal($0, [:], fallback: "web.add.createError") }, {
      let result = try await api.get("/api/v1/comms/website-chat", "POST", payload)
      try Task.checkCancellation()
      guard UUID(uuidString: result["endpointId"].text) != nil else { throw URLError(.cannotParseResponse) }
      navigate(accountsHome + "/" + result["endpointId"].text)
    })
  }
}
