import SwiftUI

struct AccountsMetaStart: View {
  let api: ChatAPI
  let label: String
  let navigate: (String) -> Void
  @Environment(\.openURL) private var openURL
  @StateObject private var action = AccountsAction()

  var body: some View {
    AccountsLoad(load: { try await api.get("/api/auth/me") }) { me in
      if me["context"]["teamId"].text == api.teamID,
        me["user"]["roleIds"].items.contains(where: { ["owner", "admin"].contains($0.text) }) {
        AccountsLoad(load: { try await api.get("/api/comms/meta/status") }) { status in
          if status["configured"].yes {
            Button(accountsText(label)) {
              action.run {
                let result = try await api.get("/api/comms/meta/connect", "POST", [:])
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
                navigate(accountsURL(accountsHome + "/connect", [.init(name: "session", value: result["sessionId"].text)]))
              }
            }.disabled(action.busy)
            if let error = action.error { Text(error) }
          } else { Text(accountsText("accounts.add.metaNotConfigured")) }
        }
      } else { Text(accountsText("accounts.add.metaAdminOnly")) }
    }.onDisappear { action.cancel() }
  }
}

struct AccountsAdd: View {
  let api: ChatAPI
  let mailboxes: [ChatValue]
  let navigate: (String) -> Void
  @Environment(\.dismiss) private var dismiss
  @StateObject private var action = AccountsAction()
  @State private var mailbox = ""
  @State private var name = ""
  @State private var domain = ""
  @State private var audience = "personal"

  private func connect(_ path: String, _ payload: [String: Any], key: String = "endpointId") {
    action.run {
      let result = try await api.get(path, "POST", payload)
      try Task.checkCancellation()
      guard UUID(uuidString: result[key].text) != nil else { throw URLError(.cannotParseResponse) }
      navigate(accountsHome + "/" + result[key].text)
    }
  }

  var body: some View {
    NavigationStack {
      Form {
        Section(accountsText("accounts.add.meta")) {
          AccountsMetaStart(api: api, label: "accounts.add.connect", navigate: navigate)
        }
        Section(accountsText("accounts.add.web")) {
          TextField(accountsText("web.add.nameLabel"), text: $name)
          TextField(accountsText("web.add.domainLabel"), text: $domain).textInputAutocapitalization(.never)
          Button(accountsText("accounts.add.webAction")) {
            var payload = ["label": name]
            if !domain.isEmpty { payload["domain"] = domain }
            connect("/api/comms/website-chat", payload)
          }.disabled(name.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty || name.count > 80)
        }
        Section(accountsText("accounts.add.mailbox")) {
          if !mailboxes.isEmpty {
            Picker(accountsText("accounts.add.mailboxLabel"), selection: $mailbox) {
              Text(accountsText("accounts.chooseMailbox")).tag("")
              ForEach(mailboxes, id: \.id) { box in
                Text(accountsText("accounts.add.mailboxOption", ["label": box.label, "address": box["address"].text])).tag(box.id)
              }
            }
            if let box = mailboxes.first(where: { $0.id == mailbox }), box["clientsOnly"].yes {
              Text(accountsText("mail.emailAddresses.wizard.restrictedClientsLead", ["address": box["address"].text]))
            } else { Text(accountsText("accounts.enrollConsequence")) }
            Button(accountsText("accounts.enroll")) { connect(accountsAPI, ["mailboxConnectionId": mailbox], key: "id") }
              .disabled(mailbox.isEmpty)
          }
          Button(accountsText("accounts.add.mailboxConnect")) { navigate("/settings/accounts?tab=mail") }
        }
        Section(accountsText("accounts.add.whatsapp")) {
          AccountsLoad(load: { try await api.get("/api/comms/whatsapp/status") }) { status in
            if status["configured"].yes {
              AccountsWhatsApp(api: api, audience: nil, navigate: navigate)
            } else { Text(accountsText("accounts.add.whatsappUnavailable")) }
          }
        }
        Section(accountsText("accounts.add.sms")) {
          AccountsLoad(load: { try await api.get("/api/sms/status") }) { status in
            if status["configured"].yes {
              Picker(accountsText("audience.question"), selection: $audience) {
                Text(accountsText("audience.personal")).tag("personal")
                Text(accountsText("audience.team")).tag("team")
              }
              AccountsLoad(load: { try await api.get("/api/comms/sms/numbers?audience=" + audience) }) { numbers in
                if numbers.items.isEmpty { Text(accountsText("sms.channel.adminOnly")) }
                ForEach(numbers.items, id: \.id) { number in
                  Button(number["address"].text) {
                    connect("/api/comms/sms/connect", ["audience": audience, "id": number.id, "revision": number["revision"].count])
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
      .toolbar { Button(accountsText("common.cancel")) { dismiss() } }
    }.onDisappear { action.cancel() }
  }
}

struct AccountsMeta: View {
  let api: ChatAPI
  let session: String?
  let navigate: (String) -> Void
  @State private var ticks: [String: Bool] = [:]
  @State private var replies = true
  @State private var revision = 0
  @StateObject private var action = AccountsAction()
  @SceneStorage private var savedChoices: Data

  init(api: ChatAPI, session: String?, navigate: @escaping (String) -> Void) {
    self.api = api
    self.session = session
    self.navigate = navigate
    _savedChoices = SceneStorage(wrappedValue: Data(), "accounts.meta.choices." + api.teamID + "." + api.userID + "." + (session ?? ""))
  }

  private struct Choices: Codable { let ticks: [String: Bool]; let replies: Bool }
  private func saveChoices() { savedChoices = (try? JSONEncoder().encode(Choices(ticks: ticks, replies: replies))) ?? Data() }

  private func selected(_ page: ChatValue, _ provider: String) -> Bool {
    page[provider]["available"].yes && (ticks[page["pageId"].text + ":" + provider] ?? true)
  }

  private func open(_ id: String?) {
    navigate(id.flatMap { UUID(uuidString: $0) != nil ? accountsHome + "/" + $0 : nil } ?? accountsHome)
  }

  var body: some View {
    Form {
      if let session, UUID(uuidString: session) != nil {
        let path = "/api/comms/meta/connect/" + session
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
              open(pages.flatMap { [$0["facebook"]["endpointId"].text, $0["instagram"]["endpointId"].text] }.first { !$0.isEmpty })
            }
          case "authorized":
            if attempt["teams"].items.contains(where: { $0.id == api.teamID }) {
              ForEach(pages, id: \.self) { page in
                Section(page["pageName"].text) {
                  ForEach(["facebook", "instagram"], id: \.self) { provider in
                    if page[provider] != .null {
                      Toggle(accountsText(provider == "facebook" ? "connect.facebookMessages" : "connect.instagramMessages",
                        ["username": page[provider]["username"].text]), isOn: Binding(
                          get: { selected(page, provider) },
                          set: { ticks[page["pageId"].text + ":" + provider] = $0; saveChoices() }))
                        .disabled(!page[provider]["available"].yes)
                      if !page[provider]["reason"].text.isEmpty {
                        Text(accountsText("connect.unavailable." + page[provider]["reason"].text))
                      } else if !page[provider]["endpointId"].text.isEmpty {
                        Text(accountsText("connect.alreadyHere"))
                      }
                    } else { Text(accountsText("connect.noInstagram")) }
                  }
                }
              }
              if pages.contains(where: { $0["instagram"] != .null }) { Text(accountsText("connect.instagramAccess")) }
              Toggle(accountsText("accounts.replies.switch"), isOn: Binding(get: { replies }, set: { replies = $0; saveChoices() }))
              Text(accountsText("connect.repliesHelp"))
              Button(accountsText("accounts.add.connect")) {
                action.run {
                  let selections = pages.filter { selected($0, "facebook") || selected($0, "instagram") }.map { page -> [String: Any] in
                    ["pageId": page["pageId"].text, "facebook": selected(page, "facebook"), "instagram": selected(page, "instagram")]
                  }
                  let result: ChatValue
                  do {
                    result = try await api.get(path + "/complete", "POST",
                      ["repliesEnabled": replies, "teamId": api.teamID, "selections": selections])
                  } catch { revision += 1; throw error }
                  try Task.checkCancellation()
                  savedChoices = Data()
                  open(result["endpoints"].items.first?.id)
                }
              }.disabled(!pages.contains { selected($0, "facebook") || selected($0, "instagram") })
            } else { Text(accountsText("connect.errors.teamForbidden")) }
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

  private func outcome(_ attempt: ChatValue) -> String {
    if attempt["status"].text == "expired" { return "expired" }
    let code = attempt["failureCode"].text
    return ["denied", "no_pages"].contains(code) ? code : "provider_error"
  }
}
