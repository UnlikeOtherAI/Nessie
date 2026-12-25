import AuthenticationServices
import NessieUI
import SwiftUI

private let adminBoardPath = "/api/v1/tasks/board-sources"

func adminBoardProviderName(_ provider: String) -> String {
  ["jira": "Jira", "linear": "Linear", "trello": "Trello", "github": "GitHub"][provider] ?? provider
}

/// Signs in to a project tool in the system browser; false when the person closed it.
@MainActor
func adminAuthorizeBoard(
  _ session: AdminSession, browser: WebAuthenticationSession, provider: String, connectionID: String? = nil
) async throws -> Bool {
  let identity = ClientsConnections.appIdentity()
  let state = UUID().uuidString.lowercased()
  var body: [String: Any] = ["nativeReturn": ["app": identity.app, "transport": "session", "state": state]]
  if let connectionID { body["reauthorizeConnectionId"] = connectionID }
  let started = try await session.post(
    adminBoardPath + "/connections/" + adminSegment(provider) + "/start", body)
  guard session.active, let url = URL(string: started["authorizeUrl"].text), url.scheme == "https" else {
    throw URLError(.badURL)
  }
  let back: URL
  do {
    back = try await browser.authenticate(using: url, callbackURLScheme: identity.scheme)
  } catch let closed as ASWebAuthenticationSessionError where closed.code == .canceledLogin {
    return false
  }
  guard ClientsConnections.validCallback(back, scheme: identity.scheme, provider: provider, state: state),
    URLComponents(url: back, resolvingAgainstBaseURL: false)?.queryItems?
      .contains(where: { $0.name == "connected" }) == true
  else { throw URLError(.userAuthenticationRequired) }
  return true
}

/// The accounts a person connected for project boards, and the tools this deployment can sign in to.
struct AdminAccountsTickets: View {
  let session: AdminSession
  @ObservedObject var parent: AdminPersonalRunner
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(adminText("settingsConnections.projectTools.title"))
      AdminPersonalHint(text: adminText("settingsConnections.projectTools.description"))
      AdminPersonalLoad(
        key: "board-providers", failure: adminText("settingsConnections.projectTools.connectError"),
        load: { try await session.get(adminBoardPath + "/providers") }
      ) { data in
        providers(data.items)
      }
      AdminPersonalProblem(message: runner.error)
      AdminAccountsList(session: session, parent: parent, purpose: "tickets")
    }
  }

  @ViewBuilder private func providers(_ entries: [ChatValue]) -> some View {
    let signIn = entries.filter { entry in entry["methods"].items.contains { $0.text == "oauth" } }
    let keyOnly = entries.filter { entry in
      !entry["methods"].items.contains { $0.text == "oauth" } && entry["apiKeyForm"] != .null
    }
    if !keyOnly.isEmpty {
      let names = keyOnly.map { adminBoardProviderName($0["provider"].text) }.joined(separator: ", ")
      AdminPersonalHint(
        text: adminText("settingsConnections.projectTools.keyOnly", ["providers": names]))
    }
    NessieSection {
      ForEach(signIn.map { $0["provider"].text }, id: \.self) { provider in
        NessieListRow(
          adminText(
            "settingsConnections.projectTools.connect", ["provider": adminBoardProviderName(provider)]),
          leading: .icon(.plus)
        ) { connect(provider) }
      }
    }
  }

  private func connect(_ provider: String) {
    runner.run(failure: adminText("settingsConnections.projectTools.connectError"), reload: false) {
      if try await adminAuthorizeBoard(session, browser: browser, provider: provider) { parent.refresh() }
    }
  }
}
