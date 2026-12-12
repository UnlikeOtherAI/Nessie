import AuthenticationServices
import SwiftUI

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
  @StateObject private var action = AccountsAction()

  private func start() {
    let choice = audience ?? selected
    action.run {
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
      review = Review(number: number, audience: choice)
    }
  }

  private func complete(_ review: Review) {
    action.run {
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

  var body: some View {
    Group {
      if let review {
        Text(review.number["address"].text)
        if review.number["needsRegistration"].yes {
          SecureField(accountsText("whatsappSetup.pin"), text: $pin).keyboardType(.numberPad)
          Text(accountsText("whatsappSetup.pinHelp"))
        }
        Button(accountsText("accounts.add.connect")) { complete(review) }
          .disabled(review.number["needsRegistration"].yes
            && pin.range(of: #"^[0-9]{6}$"#, options: .regularExpression) == nil)
        Button(accountsText("connect.startAgain")) {
          self.review = nil
          pin = ""
          action.error = nil
        }
      } else {
        if audience == nil {
          Picker(accountsText("audience.question"), selection: $selected) {
            Text(accountsText("audience.personal")).tag("personal")
            Text(accountsText("audience.team")).tag("team")
          }
        }
        Button(accountsText("whatsappSetup.meta"), action: start)
      }
      if action.busy { ProgressView() }
      if let error = action.error { Text(error) }
    }.disabled(action.busy)
      .onDisappear {
        action.cancel()
        review = nil
        pin = ""
      }
  }
}
