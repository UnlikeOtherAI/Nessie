import AuthenticationServices
import SwiftUI

/// Why completing was refused, in the web's words.
private let accountsWhatsAppRefusals = [
  "NUMBER_IN_USE": "duplicate", "SETUP_EXPIRED": "expired", "MEMBER_REQUIRED": "member", "TRY_LATER": "limited",
  "PIN_REQUIRED": "pinRequired", "PIN_MISMATCH": "pinMismatch", "SETUP_PENDING": "finishing"]

struct AccountsWhatsApp: View {
  let api: ChatAPI
  let audience: String?
  let navigate: (String) -> Void

  private struct Review {
    let number: ChatValue
    let audience: String
  }

  @Environment(\.webAuthenticationSession) private var browser
  @State private var selected = "personal"
  @State private var review: Review?
  @State private var pin = ""
  @State private var needsPin = false
  @State private var refused = ""
  @StateObject private var action = AccountsAction()

  private func start() {
    let choice = audience ?? selected
    refused = ""
    action.run(refusal: { _ in accountsText("whatsappSetup.unavailable") }) {
      let state = UUID().uuidString.lowercased()
      let schemes = (Bundle.main.object(forInfoDictionaryKey: "CFBundleURLTypes") as? [[String: Any]])?
        .flatMap { $0["CFBundleURLSchemes"] as? [String] ?? [] } ?? []
      let family = schemes.contains("nessie-family")
      let scheme = family ? "nessie-family" : "nessie"
      let data = try await api.get("/api/v1/comms/whatsapp/native/start", "POST", [
        "app": family ? "family" : "nessie", "state": state, "transport": "session", "audience": choice,
      ])
      try Task.checkCancellation()
      let failure = ChatFailure(message: accountsText("whatsappSetup.unavailable"))
      let attempt = data["attempt"].text
      guard api.isActive, !attempt.isEmpty,
        let launch = URLComponents(string: data["launchUrl"].text), let url = launch.url,
        launch.scheme == "https", launch.host == api.endpoint.host, launch.port == api.endpoint.port,
        launch.user == nil, launch.password == nil, launch.fragment == nil,
        launch.path == "/api/v1/comms/whatsapp/signup",
        launch.queryItems == [URLQueryItem(name: "state", value: state)]
      else { throw failure }
      let callback: URL
      do {
        callback = try await browser.authenticate(using: url, callbackURLScheme: scheme)
      } catch let error as ASWebAuthenticationSessionError where error.code == .canceledLogin {
        return
      }
      try Task.checkCancellation()
      guard api.isActive, let returned = URLComponents(url: callback, resolvingAgainstBaseURL: false),
        returned.scheme == scheme, returned.host == "consent", returned.path == "/callback",
        returned.user == nil, returned.password == nil, returned.port == nil, returned.fragment == nil,
        let items = returned.queryItems, items.count == 2,
        items.contains(URLQueryItem(name: "state", value: state)),
        let receipt = items.first(where: { $0.name == "receipt" })?.value, UUID(uuidString: receipt) != nil
      else { throw failure }
      let number = try await api.get("/api/v1/comms/whatsapp/native/preview", "POST",
        ["attempt": attempt, "state": state, "receipt": receipt])
      try Task.checkCancellation()
      guard api.isActive, !number["proof"].text.isEmpty, !number["address"].text.isEmpty else { throw failure }
      needsPin = number["needsRegistration"].yes
      review = Review(number: number, audience: choice)
    }
  }

  private func complete(_ review: Review) {
    refused = ""
    action.run(refusal: refusal) {
      var body = ["proof": review.number["proof"].text, "audience": review.audience]
      if !pin.isEmpty { body["pin"] = pin }
      pin = ""
      let result = try await api.get("/api/v1/comms/whatsapp/complete", "POST", body)
      try Task.checkCancellation()
      let endpoint = result["endpointId"].text
      guard api.isActive, UUID(uuidString: endpoint) != nil else { throw URLError(.cannotParseResponse) }
      navigate(accountsHome + "/" + endpoint)
    }
  }

  private func refusal(_ error: Error) -> String {
    let code = (error as? ChatFailure)?.code ?? ""
    refused = accountsWhatsAppRefusals[code] ?? "unavailable"
    // The preview did not ask for a PIN, completing does: show the field so the person can finish.
    if code == "PIN_REQUIRED" { needsPin = true }
    return accountsText("whatsappSetup." + refused)
  }

  private func startAgain() {
    review = nil
    pin = ""
    refused = ""
    action.error = nil
  }

  private var team: String { api.teams.first { $0.id == api.teamID }?.label ?? "" }

  private func audienceHint(_ choice: String) -> AccountsHint {
    AccountsHint(text: accountsText("audience." + choice + "Hint", ["team": team]))
  }

  @ViewBuilder private func confirmation(_ review: Review) -> some View {
    Text(accountsText("whatsappSetup.number", ["digits": String(review.number["address"].text.suffix(4))]))
      .fontWeight(.semibold)
    Text(accountsText("audience." + review.audience))
    audienceHint(review.audience)
    if needsPin {
      SecureField(accountsText("whatsappSetup.pin"), text: $pin).keyboardType(.numberPad)
        .secretOnScreen(!pin.isEmpty)
        .onChange(of: pin) { _, value in
          let digits = String(value.filter { "0123456789".contains($0) }.prefix(6))
          if digits != value { pin = digits }
        }
      AccountsHint(text: accountsText("whatsappSetup.pinHelp"))
    }
    let label = !refused.isEmpty ? accountsText("whatsappSetup.retry")
      : accountsText("audience.connect" + (review.audience == "team" ? "Team" : "Personal"), ["team": team])
    Button(label) { complete(review) }
      .disabled(["limited", "expired", "duplicate", "member"].contains(refused) || needsPin && pin.count != 6)
    if refused == "expired" { Button(accountsText("whatsappSetup.meta"), action: startAgain) }
    Button(accountsText("audience.back"), action: startAgain)
  }

  var body: some View {
    Group {
      if let review {
        confirmation(review)
      } else {
        if audience == nil {
          Picker(accountsText("audience.question"), selection: $selected) {
            Text(accountsText("audience.personal")).tag("personal")
            Text(accountsText("audience.team")).tag("team")
          }
        }
        audienceHint(audience ?? selected)
        Button(accountsText("whatsappSetup.meta"), action: start)
      }
      if action.busy { Text(accountsText("whatsappSetup.checking")) }
      if let error = action.error {
        Text(error).foregroundStyle(.red)
        if refused == "pinMismatch", let manager = URL(string: "https://business.facebook.com/wa/manage/home/") {
          Link(accountsText("whatsappSetup.manager"), destination: manager)
        }
      }
    }.disabled(action.busy)
      .onDisappear {
        action.cancel()
        review = nil
        pin = ""
      }
  }
}
