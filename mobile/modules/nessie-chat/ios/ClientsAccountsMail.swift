import SwiftUI

/// All new mailboxes belong to the person. Selecting Team opens the saved
/// account's sharing review only after the provider or mailbox has connected.
struct AccountsMail: View {
  let api: ChatAPI
  let mailboxes: [ChatValue]
  let navigate: (String) -> Void
  @Environment(\.openURL) private var openURL
  @StateObject private var action = AccountsAction()
  @State private var audience = "personal"
  @State private var mailbox = ""
  @State private var address = ""
  @State private var password = ""
  @State private var discovery: ChatValue = .null
  @State private var manual = false
  @State private var incoming = ""
  @State private var outgoing = ""
  @State private var username = ""
  @State private var choosingNew = false

  private var team: Bool { audience == "team" }
  private var email: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }
  private var review: String { team ? "?reviewChannel=team" : "" }

  private func resetForm() {
    discovery = .null
    password = ""
    incoming = ""
    outgoing = ""
    username = ""
    manual = false
    action.error = nil
  }

  private func startGoogle() {
    action.run {
      var body: [String: Any] = ["capabilities": ["gmail.read", "gmail.compose", "gmail.send", "gmail.modify"]]
      if email.contains("@") { body["loginHint"] = email }
      if team {
        guard let reviewURL = api.teamGoogleReviewURL else { throw ChatFailure(message: accountsText("mailSetup.setup.publicOriginNotConfigured")) }
        body["returnTo"] = reviewURL.absoluteString
      }
      let start = try await api.get("/api/v1/comms/connections/google/start", "POST", body)
      try Task.checkCancellation()
      guard let url = URL(string: start["authorizeUrl"].text), url.scheme == "https",
        url.host?.lowercased() == "accounts.google.com", url.user == nil, url.password == nil else { throw URLError(.badURL) }
      let opened: Bool = await withCheckedContinuation { continuation in
        openURL(url) { continuation.resume(returning: $0) }
      }
      if !opened { throw URLError(.cannotConnectToHost) }
    }
  }

  private func discover() {
    action.run {
      let found = try await api.get("/api/v1/comms/mailbox-connections/discover", "POST", ["email": email, "scope": "user"])
      try Task.checkCancellation()
      discovery = found
      let trusted = found["trustedImapSmtp"]
      incoming = trusted["imap"]["host"].text
      outgoing = trusted["smtp"]["host"].text
      username = trusted["username"].text == "local_part" ? String(email.prefix { $0 != "@" }) : email
      manual = trusted == .null && found["ui"]["requiresAdvancedSettings"].yes
    }
  }

  private func finishMailbox() {
    action.run {
      var body: [String: Any] = ["scope": "user", "teamId": NSNull(), "address": email, "label": email, "password": password]
      if !username.isEmpty { body["username"] = username }
      let trusted = discovery["trustedImapSmtp"]
      for (leg, host) in [("imap", incoming), ("smtp", outgoing)] {
        if !host.isEmpty { body[leg + "Host"] = host }
        if host == trusted[leg]["host"].text && !host.isEmpty {
          body[leg + "Port"] = trusted[leg]["port"].count
          body[leg + "Security"] = trusted[leg]["security"].text
        }
      }
      let record = try await api.get("/api/v1/comms/mailbox-connections", "POST", body)
      password = ""
      try Task.checkCancellation()
      guard UUID(uuidString: record.id) != nil else { throw URLError(.cannotParseResponse) }
      navigate("/settings/accounts/mailbox:" + record.id + review)
    }
  }

  @ViewBuilder private var enrollment: some View {
    Picker(accountsText("accounts.add.mailboxLabel"), selection: $mailbox) {
      Text(accountsText("accounts.chooseMailbox")).tag("")
      ForEach(mailboxes, id: \.id) { box in
        Text(accountsText("accounts.add.mailboxOption", ["label": box.label, "address": box["address"].text])).tag(box.id)
      }
    }
    if let box = mailboxes.first(where: { $0.id == mailbox }), box["clientsOnly"].yes {
      Text(accountsText("mail.emailAddresses.wizard.restrictedClientsLead", ["address": box["address"].text]))
    } else { Text(accountsText("accounts.enrollConsequence")) }
    Button(accountsText("accounts.enroll")) {
      action.run {
        let enrolled = try await api.get(accountsAPI, "POST", ["mailboxConnectionId": mailbox])
        try Task.checkCancellation()
        guard UUID(uuidString: enrolled.id) != nil else { throw URLError(.cannotParseResponse) }
        navigate(accountsHome + "/" + enrolled.id)
      }
    }.disabled(mailbox.isEmpty)
    Button(accountsText("accounts.add.mailboxConnect")) { choosingNew = true }
  }

  @ViewBuilder private var fresh: some View {
    if discovery == .null {
      AccountsLoad(load: { try await api.get("/api/v1/comms/providers") }) { providers in
        if providers["providers"].items.contains(where: { $0["provider"].text == "google" && $0["available"].yes }) {
          Button(accountsText("mailSetup.connect.gmailTitle")) { startGoogle() }
        }
      }
      TextField(accountsText("mailSetup.setup.emailPrompt"), text: $address).keyboardType(.emailAddress)
        .textInputAutocapitalization(.never).autocorrectionDisabled()
      Button(accountsText("mailSetup.setup.continue")) { discover() }.disabled(!email.contains("@"))
    } else {
      Text(email)
      let existing = discovery["existingConnection"]
      if existing != .null {
        Text(accountsText("mailSetup.setup.existing"))
        Button(accountsText("mailSetup.setup.openExisting")) {
          if existing["kind"].text == "mailbox_connection" {
            let shared = existing["scope"].text == "team"
            navigate((shared ? "/admin/connections/mailbox:" : "/settings/accounts/mailbox:") + existing.id + (shared ? "" : review))
          } else if discovery["provider"].text == "google" {
            navigate("/settings/google/comms:" + existing.id + review)
          } else { navigate("/settings/accounts/comms:" + existing.id) }
        }
      } else if discovery["provider"].text == "google" && discovery["authentication"]["strategy"].text == "oauth2"
        && discovery["authentication"]["available"].yes {
        Button(accountsText("mailSetup.connect.gmailTitle")) { startGoogle() }
      } else {
        if discovery["authentication"]["strategy"].text == "oauth2" {
          Text(accountsText("mailSetup.setup.secureCredentialNeeded", ["provider": discovery["ui"]["providerName"].text]))
        }
        SecureField(accountsText("mailSetup.setup.password"), text: $password).textContentType(.password)
        DisclosureGroup(accountsText("mailSetup.setup.advancedSettings"), isExpanded: $manual) {
          TextField(accountsText("mailSetup.setup.incoming"), text: $incoming).textInputAutocapitalization(.never)
          TextField(accountsText("mailSetup.setup.outgoing"), text: $outgoing).textInputAutocapitalization(.never)
          TextField(accountsText("mailSetup.setup.username"), text: $username).textInputAutocapitalization(.never)
        }
        Button(accountsText("mailSetup.setup.connect")) { finishMailbox() }.disabled(password.isEmpty)
      }
      Button(accountsText("audience.back")) { resetForm() }
    }
  }

  var body: some View {
    Form {
      Picker(accountsText("audience.question"), selection: $audience) {
        Text(accountsText("audience.personal")).tag("personal")
        Text(accountsText("audience.team")).tag("team")
      }.onChange(of: audience) { _, _ in choosingNew = false; resetForm() }
      if team && !mailboxes.isEmpty && !choosingNew { enrollment } else { fresh }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
      .onDisappear { action.cancel(); password = "" }
      .navigationTitle(accountsText("accounts.add.mailboxConnect"))
  }
}
