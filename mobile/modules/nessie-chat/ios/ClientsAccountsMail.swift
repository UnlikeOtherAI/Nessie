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
  /// Said by the provider list once it is read: this installation can sign in to Google.
  @State private var google = false
  @State private var choosingNew = false
  @State private var picker = false
  /// The address the capability picker offers to fill in; the form keeps the typed one.
  @State private var pickerHint = ""
  /// Counts the returns from Google's own sign-in: the form looks the address up again.
  @State private var returned = 0

  private var team: Bool { audience == "team" }
  private var review: String { team ? "?reviewChannel=team" : "" }

  /// A personal Google sign-in chooses its permissions in the capability picker, like every
  /// other personal connect; the return link is the session's own callback. Team review keeps
  /// the shared mailbox's returnTo flow, which lands back in the app at its review address.
  private func startGoogle(_ email: String) {
    pickerHint = email
    if !team {
      picker = true
      return
    }
    action.run {
      var body: [String: Any] = ["capabilities": ["gmail.read", "gmail.compose", "gmail.send", "gmail.modify"]]
      if email.contains("@") { body["loginHint"] = email }
      guard let reviewURL = api.teamGoogleReviewURL else {
        throw ChatFailure(message: accountsText("mailSetup.setup.publicOriginNotConfigured"))
      }
      body["returnTo"] = reviewURL.absoluteString
      let start = try await api.get("/api/v1/comms/connections/google/start", "POST", body)
      try Task.checkCancellation()
      guard let url = URL(string: start["authorizeUrl"].text), url.scheme == "https",
        url.host?.lowercased() == "accounts.google.com", url.user == nil,
        url.password == nil else { throw URLError(.badURL) }
      let opened: Bool = await withCheckedContinuation { continuation in
        openURL(url) { continuation.resume(returning: $0) }
      }
      if !opened { throw URLError(.cannotConnectToHost) }
    }
  }

  /// Whether this installation can sign in to Google, read once with the screen.
  private func readProviders() {
    Task { @MainActor in
      let providers = try? await api.get("/api/v1/comms/providers")
      guard !Task.isCancelled, api.isActive else { return }
      google = providers?["providers"].items.contains { $0["provider"].text == "google" && $0["available"].yes }
        == true
    }
  }

  /// Another mailbox by its address, through the form the family's setup draws too.
  private var mailboxForm: some View {
    MailboxConnectForm(
      api: api,
      connected: { record in navigate("/settings/accounts/mailbox:" + record.id + review) },
      signIn: MailboxSignIn(
        title: accountsText("mailSetup.connect.gmailTitle"),
        offered: { _, discovery in
          // Before the lookup any address may be Google's; after it, only one the lookup chose.
          guard let discovery else { return google }
          return google && discovery["provider"].text == "google"
            && discovery["authentication"]["strategy"].text == "oauth2"
            && discovery["authentication"]["available"].yes
        },
        start: { startGoogle($0) }),
      openExisting: openExisting,
      relaunch: returned
    )
  }

  /// The account a lookup found already connected, on the page the web opens for it.
  private func openExisting(_ existing: ChatValue, _ discovery: ChatValue) {
    if existing["kind"].text == "mailbox_connection" {
      let shared = existing["scope"].text == "team"
      navigate(
        (shared ? "/admin/connections/mailbox:" : "/settings/accounts/mailbox:") + existing.id
          + (shared ? "" : review))
    } else if discovery["provider"].text == "google" {
      navigate("/settings/google/comms:" + existing.id + review)
    } else {
      navigate("/settings/accounts/comms:" + existing.id)
    }
  }

  @ViewBuilder private var enrollment: some View {
    Picker(accountsText("accounts.add.mailboxLabel"), selection: $mailbox) {
      Text(accountsText("accounts.chooseMailbox")).tag("")
      ForEach(mailboxes, id: \.id) { box in
        Text(accountsText("accounts.add.mailboxOption", ["label": box.label,
          "address": box["address"].text])).tag(box.id)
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

  var body: some View {
    ThemedForm {
      Picker(accountsText("audience.question"), selection: $audience) {
        Text(accountsText("audience.personal")).tag("personal")
        Text(accountsText("audience.team")).tag("team")
      }.onChange(of: audience) { _, _ in choosingNew = false }
      AccountsAudienceHints(api: api)
      if team && !mailboxes.isEmpty && !choosingNew {
        enrollment
      } else {
        // The form starts over when the audience changes, as the web's does.
        mailboxForm.id(audience)
      }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
      .task { await readProviders() }
      .onDisappear { action.cancel() }
      .navigationTitle(accountsText("accounts.add.mailboxConnect"))
      .sheet(isPresented: $picker) {
        NavigationStack {
          // The hint is advisory; the person chooses the permissions before Google asks.
          ClientsCapabilityPicker(api: api, provider: "google", loginHint: pickerHint) { _ in
            picker = false
            returned += 1
          }
        }
      }
  }
}
