import NessieUI
import SwiftUI

/// A provider's own sign-in, offered in place of the password when the lookup chose it.
struct MailboxSignIn {
  let title: String
  /// Whether the provider can be signed in to now. `discovery` is nil while the address is being typed.
  let offered: (_ address: String, _ discovery: ChatValue?) -> Bool
  /// Starts the sign-in. The address is a hint the provider may fill in.
  let start: (_ address: String) -> Void
}

/**
 * The mailbox form of the web's `MailboxConnectionForm`, for a person's own mailbox: an address, then a
 * password, and only when the server cannot find the settings with those, one mail server, the one leg
 * still missing, and at last every setting typed by hand. Family's setup and the work app's accounts both
 * draw it. Nothing is posted that the person did not state.
 */
struct MailboxConnectForm: View {
  private enum Phase {
    case address
    /// Looked up: what the server answered, or nothing when the lookup itself failed.
    case looked(ChatValue?)

    /// What the lookup answered.
    var found: ChatValue? {
      if case .looked(let found) = self { return found }
      return nil
    }
  }

  /// Where a person issues an app-specific password, for the providers whose page was checked. One with
  /// no page here offers no link: guidance with a wrong link is a worse failure than guidance with none.
  private static let appPasswordPages = [
    "apple": "https://account.apple.com", "fastmail": "https://app.fastmail.com/settings/security",
    "google": "https://myaccount.google.com/apppasswords", "yahoo": "https://login.yahoo.com/account/security",
    "zoho": "https://accounts.zoho.com"
  ]

  let api: ChatAPI
  /// A mailbox is connected: the record the server made.
  let connected: (ChatValue) -> Void
  var signIn: MailboxSignIn?
  /// Opens the account a lookup found already connected, with what else the lookup said.
  var openExisting: ((_ existing: ChatValue, _ discovery: ChatValue) -> Void)?
  /// Each change looks the address up again: a provider's own sign-in has just returned to the app.
  var relaunch: Int = 0

  @Environment(\.openURL) private var openURL
  @State private var phase = Phase.address
  @State private var address = ""
  @State private var step = MailboxStep.password
  @State private var values = MailboxManualValues()
  @State private var password = ""
  @State private var diagnosis: MailboxDiagnosis?
  @State private var busy = false
  @State private var problem: String?

  private var email: String { address.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func word(_ key: String, _ values: [String: String] = [:]) -> String {
    accountsText("mailSetup.setup." + key, values)
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      switch phase {
      case .address: addressStep
      case .looked(let found): looked(found)
      }
    }
    .onDisappear { password = "" }
    .onChange(of: relaunch) { _, _ in
      if mailboxUsableAddress(email) { lookUp() }
    }
  }

  // MARK: - Address

  @ViewBuilder private var addressStep: some View {
    if let signIn, signIn.offered(email, nil) {
      NessieButton(signIn.title) { signIn.start(email) }.disabled(busy)
    }
    NessieFormField(
      word("emailPrompt"), error: address.isEmpty || mailboxUsableAddress(email) ? nil : word("validEmail")
    ) {
      NessieTextField(word("emailPrompt"), text: $address)
        .keyboardType(.emailAddress)
        .textInputAutocapitalization(.never)
        .autocorrectionDisabled()
    }
    NessieButton(word("continue"), variant: .primary, fullWidth: true, isLoading: busy) { lookUp() }
      .disabled(busy || !mailboxUsableAddress(email))
  }

  // MARK: - What is posted

  /// Whether the step has what it needs before it can be posted.
  private var ready: Bool {
    guard mailboxUsableAddress(email), !password.isEmpty else { return false }
    switch step {
    case .server: return !trimmed(values.server).isEmpty
    case .leg(let leg): return !trimmed(values.text(leg, .host)).isEmpty
    default: return true
    }
  }

  private func trimmed(_ text: String) -> String { text.trimmingCharacters(in: .whitespacesAndNewlines) }

  /**
   * What the person has told us, and nothing more (`connectPayload` on the web). Every step posts through
   * here, and what separates them is only which fields are filled in: an empty field is left out, because
   * the route takes a field it is sent as an instruction.
   */
  private func payload() -> [String: Any]? {
    guard ready else { return nil }
    let named = trimmed(values.label)
    var body: [String: Any] = [
      "scope": "user", "teamId": NSNull(), "address": email, "password": password,
      "label": named.isEmpty ? email : named
    ]
    // A configuration the server trusts is a complete answer, and it decides the username too.
    let trusted = step == .password ? phase.found?["trustedImapSmtp"] ?? .null : .null
    if trusted != .null {
      for leg in [MailboxLeg.imap, .smtp] {
        body[leg.rawValue + "Host"] = trusted[leg.rawValue]["host"].text
        body[leg.rawValue + "Port"] = trusted[leg.rawValue]["port"].count
        body[leg.rawValue + "Security"] = trusted[leg.rawValue]["security"].text
      }
      body["username"] = trusted["username"].text == "local_part" ? String(email.prefix { $0 != "@" }) : email
      return body
    }
    let username = trimmed(values.username)
    if !username.isEmpty { body["username"] = username }
    switch step {
    case .manual:
      for leg in [MailboxLeg.imap, .smtp] {
        body[leg.rawValue + "Host"] = trimmed(values.text(leg, .host))
        if let port = mailboxStatedPort(values.text(leg, .port)) { body[leg.rawValue + "Port"] = port }
        let security = values.text(leg, .security)
        if !security.isEmpty { body[leg.rawValue + "Security"] = security }
      }
    case .leg(let leg):
      body[leg.rawValue + "Host"] = trimmed(values.text(leg, .host))
      if let port = mailboxStatedPort(values.text(leg, .port)) { body[leg.rawValue + "Port"] = port }
      // The leg that already resolved is pinned, so it is not swept again.
      let working = diagnosis?.leg(leg.other)
      if let host = working?.host, !host.isEmpty { body[leg.other.rawValue + "Host"] = host }
      if let port = working?.port { body[leg.other.rawValue + "Port"] = port }
    case .server:
      body["server"] = trimmed(values.server)
    case .password, .unavailable:
      break
    }
    return body
  }

  // MARK: - The reads and the writes

  private func lookUp() {
    guard !busy else { return }
    busy = true
    problem = nil
    let asked = email
    Task { @MainActor in
      defer { busy = false }
      do {
        let found = try await api.get(
          "/api/v1/comms/mailbox-connections/discover", "POST", ["email": asked, "scope": "user"])
        guard api.isActive, asked == email else { return }
        step = stepAfterLookup(found)
        phase = .looked(found)
      } catch {
        guard api.isActive, asked == email else { return }
        // A lookup that failed is not a reason to stop: every setting can be typed by hand.
        problem = mailboxFailureText(error, word("discoveryFailed"))
        step = .manual
        phase = .looked(nil)
      }
    }
  }

  /// Where an address goes next (`nextMailboxOnboardingStep`), with the provider's confirmation taken as
  /// given: a provider's own sign-in is drawn in its place and never comes here.
  private func stepAfterLookup(_ found: ChatValue) -> MailboxStep {
    if found["ui"]["requiresAdvancedSettings"].yes || found["authentication"]["strategy"].text == "oauth2" {
      return .unavailable
    }
    if found["ui"]["requiresProviderConfirmation"].yes, found["trustedImapSmtp"] == .null { return .manual }
    return .password
  }

  private func connect() {
    guard !busy, let body = payload() else { return }
    busy = true
    problem = nil
    let from = step
    Task { @MainActor in
      defer { busy = false }
      do {
        let record = try await api.get("/api/v1/comms/mailbox-connections", "POST", body)
        try Task.checkCancellation()
        guard UUID(uuidString: record.id) != nil else { throw URLError(.cannotParseResponse) }
        password = ""
        guard api.isActive else { return }
        connected(record)
      } catch {
        guard !Task.isCancelled, api.isActive else { return }
        // The verdict says which endpoint failed; its detail stays out of the sentence, which the code picks.
        let verdict = (error as? ChatFailure).flatMap { MailboxDiagnosis($0.details) }
        diagnosis = verdict
        problem = mailboxConnectFailureText(error, verdict, word("genericConnectError"))
        step = mailboxStepAfterFailure(from, verdict)
      }
    }
  }

  /// The next rung of settings. What was typed stays; only the refusal goes.
  private func manual() {
    diagnosis = nil
    problem = nil
    step = .manual
  }
}

/// The steps after an address was looked up. Same file as the form: they read what the person typed.
extension MailboxConnectForm {
  // MARK: - After the lookup

  @ViewBuilder private func looked(_ found: ChatValue?) -> some View {
    if let found, let signIn, signIn.offered(email, found) {
      // The lookup chose the provider's own sign-in: nothing else is asked for.
      NessieButton(signIn.title, variant: .primary, fullWidth: true) { signIn.start(email) }
      back
    } else if let found, found["existingConnection"] != .null {
      existing(found["existingConnection"], found)
    } else {
      switch step {
      case .password: passwordStep(found)
      case .server: serverStep
      case .leg(let leg): legStep(leg)
      case .manual: manualStep
      case .unavailable: unavailableStep(found)
      }
    }
  }

  private func existing(_ account: ChatValue, _ found: ChatValue) -> some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieNotice(word("existing"))
      // A private account is already its owner's assistant's to work in; nothing more needs connecting.
      Text(word("existingAssistant")).nessieText(.footnote, .inkMuted)
      if let openExisting {
        NessieButton(word("openExisting"), variant: .primary, fullWidth: true) { openExisting(account, found) }
      }
      back
    }
  }

  /// The password: the first rung. With settings the server trusts, one exact attempt is posted.
  private func passwordStep(_ found: ChatValue?) -> some View {
    let strategy = found?["authentication"]["strategy"].text ?? ""
    let appPassword = strategy == "app_password"
    let trusted = found?["trustedImapSmtp"] ?? .null
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(
        word(
          appPassword ? "appSpecificPassword" : trusted != .null ? "signInProvider" : "enterPassword",
          ["provider": found?["ui"]["providerName"].text ?? ""])
      )
      .nessieText(.title)
      Text(email).nessieText(.body, .inkMuted)
      if appPassword, let found { guidance(found) }
      // An undiscoverable domain still asks for a password: the connect route finds the endpoints with it.
      if trusted == .null, !appPassword { Text(word("settingsFound")).nessieText(.footnote, .inkMuted) }
      nameField
      passwordField
      refusal
      actions(advanced: word("advancedSettings"))
    }
  }

  @ViewBuilder private func guidance(_ found: ChatValue) -> some View {
    let account = found["ui"]["providerName"].text
    Text(word("appPasswordGuidance", ["account": account])).nessieText(.footnote, .inkMuted)
    if let page = Self.appPasswordPages[found["provider"].text], let url = URL(string: page) {
      NessieLink(word("openAccount", ["account": account])) { openURL(url) }
    }
  }

  /// The second rung: one mail server, the password, and a username when the address does not give it.
  private var serverStep: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(word("whereMail")).nessieText(.title)
      Text(word("portsExplain", ["address": email])).nessieText(.footnote, .inkMuted)
      NessieFormField(word("mailServer"), isRequired: true, help: word("serverHint")) {
        NessieTextField(word("hostPlaceholder"), text: $values.server).textInputAutocapitalization(.never)
      }
      passwordField
      usernameField(email)
      nameField
      refusal
      actions(advanced: word("advanced"))
    }
  }

  /**
   * The third rung: the one server still missing. The other leg resolved, so the password is known to be
   * right and there is exactly one thing left to learn. The port is optional on purpose: empty runs the
   * sweep against the host given here. No transport is asked for: each of these ports has one.
   */
  private func legStep(_ leg: MailboxLeg) -> some View {
    let direction = word(leg == .imap ? "incoming" : "outgoing")
    let server = direction + " " + word("mailServer").lowercased()
    let working = diagnosis?.leg(leg.other).host ?? ""
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(server).nessieText(.title)
      Text(word("legHelp", [
        "action": word(leg == .imap ? "receives" : "sends"),
        "direction": word(leg == .imap ? "outgoing" : "incoming").lowercased(),
        "hostPart": working.isEmpty ? "" : word("legHostPart", ["host": working]),
        "protocol": leg.scheme
      ]))
      .nessieText(.footnote, .inkMuted)
      NessieFormField(server + " (" + leg.scheme + ")", isRequired: true) {
        NessieTextField(leg.rawValue + ".company.com", text: legBinding(leg, .host))
          .textInputAutocapitalization(.never)
      }
      NessieFormField(word("port"), help: word("leavePort", ["protocol": leg.scheme])) {
        NessieTextField(word("automatic"), text: legBinding(leg, .port)).keyboardType(.numberPad)
      }
      refusal
      actions(advanced: word("advanced"))
    }
  }

  /// The last rung: every setting by hand. Each port and transport may stay on Automatic.
  private var manualStep: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(word("manualTitle")).nessieText(.title)
      Text(word("manualHelp")).nessieText(.footnote, .inkMuted)
      NessieValueRow(word("email"), value: email)
      nameField
      serverSettings(.imap)
      serverSettings(.smtp)
      usernameField(word("usualEmail"))
      passwordField
      Text(word("encryptedConnectionOnly")).nessieText(.footnote, .inkMuted)
      refusal
      NessieButtonRow {
        NessieButton(word("connect"), variant: .primary, isLoading: busy) { connect() }.disabled(busy || !ready)
        back
      }
    }
  }

  private func serverSettings(_ leg: MailboxLeg) -> some View {
    let title = word(leg == .imap ? "incoming" : "outgoing") + " " + word("mailServer").lowercased()
    return VStack(alignment: .leading, spacing: NessieSpace.s12) {
      Text(title).nessieText(.labelStrong)
      NessieFormField(title) {
        NessieTextField(leg.rawValue + ".example.com", text: legBinding(leg, .host))
          .textInputAutocapitalization(.never)
      }
      HStack(alignment: .top, spacing: NessieSpace.s12) {
        NessieFormField(word("port")) {
          NessieTextField(word("automatic"), text: legBinding(leg, .port)).keyboardType(.numberPad)
        }
        NessieFormField(word("security")) {
          NessieSelect(word("security"), selection: securityBinding(leg), options: [
            NessieOption("", word("automatic")), NessieOption("tls", "TLS"), NessieOption("starttls", "STARTTLS")
          ])
        }
      }
    }
  }

  /// The provider's own sign-in cannot be used here; settings typed by hand are the one way on.
  private func unavailableStep(_ found: ChatValue?) -> some View {
    let reason = found?["authentication"]["unavailableReason"].text ?? ""
    let sentence = switch reason {
    case "not_configured": word("providerNotConfigured")
    case "not_supported": word("providerNotSupported")
    default: word("secureCredentialNeeded", ["provider": found?["ui"]["providerName"].text ?? ""])
    }
    return VStack(alignment: .leading, spacing: NessieSpace.s16) {
      Text(word("emailSignInUnavailable")).nessieText(.title)
      Text(sentence).nessieText(.footnote, .inkMuted)
      refusal
      NessieButton(word("advancedSettings"), variant: .primary, fullWidth: true) { manual() }.disabled(busy)
      back
    }
  }

  // MARK: - Parts

  private var nameField: some View {
    NessieFormField(word("nameConnection") + " (" + word("optional") + ")") {
      NessieTextField(word("workEmail"), text: $values.label).textInputAutocapitalization(.never)
    }
  }

  private var passwordField: some View {
    NessieFormField(word("password"), isRequired: true) {
      NessieTextField(word("password"), text: $password, isSecure: true).textContentType(.password)
        .secretOnScreen(!password.isEmpty)
    }
  }

  /// One username for both legs, the address unless the person says otherwise.
  private func usernameField(_ placeholder: String) -> some View {
    NessieFormField(word("username"), help: word("sameCredentials")) {
      NessieTextField(placeholder, text: $values.username).textInputAutocapitalization(.never)
    }
  }

  @ViewBuilder private var refusal: some View {
    if let problem { NessieNotice(problem, tone: .danger) }
  }

  /// Back always returns to the address, and forgets the verdict that led past it.
  private var back: some View {
    NessieButton(word("back"), variant: .plain) {
      diagnosis = nil
      problem = nil
      phase = .address
    }.disabled(busy)
  }

  private func actions(advanced: String) -> some View {
    NessieButtonRow {
      NessieButton(word("connect"), variant: .primary, isLoading: busy) { connect() }.disabled(busy || !ready)
      NessieButton(advanced) { manual() }.disabled(busy)
      back
    }
  }

  /// One setting of one leg, by hand.
  private func legBinding(_ leg: MailboxLeg, _ part: MailboxPart) -> Binding<String> {
    Binding(get: { values.text(leg, part) }, set: { values.set(leg, part, $0) })
  }

  /// A transport as the select holds it: nothing chosen is Automatic.
  private func securityBinding(_ leg: MailboxLeg) -> Binding<String?> {
    Binding(
      get: {
        let chosen = values.text(leg, .security)
        return chosen.isEmpty ? nil : chosen
      },
      set: { values.set(leg, .security, $0 ?? "") })
  }
}
