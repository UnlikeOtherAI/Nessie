import AuthenticationServices
import NessieUI
import SwiftUI

/// Gmail mailboxes a colleague is handing to the person, to accept or decline.
struct AdminGmailTransfers: View {
  let session: AdminSession
  let onAccepted: () -> Void
  @Environment(\.webAuthenticationSession) var browser
  @StateObject var runner = AdminPersonalRunner()
  @State var rows: [ChatValue] = []

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      ForEach(rows.filter { $0["incoming"].yes }, id: \.id) { row in
        NessieNotice(
          adminText("settingsConnections.mailboxTransfer.incoming", ["address": row["address"].text])
        ) {
          NessieButtonRow {
            NessieButton(
              adminText("settingsConnections.mailboxTransfer.accept"), variant: .primary,
              isLoading: runner.isBusy
            ) { accept(row.id) }
            NessieButton(adminText("settingsConnections.mailboxTransfer.decline")) { decline(row.id) }
          }
        }
        .nessiePageMargin()
      }
      AdminPersonalProblem(message: runner.error)
    }
    .task(id: runner.version) { await read() }
  }

  private func read() async {
    let data = try? await session.get("/api/v1/comms/google/transfers")
    if !Task.isCancelled { rows = data?["transfers"].items ?? [] }
  }

  private func accept(_ id: String) {
    runner.run(failure: adminText("settingsConnections.mailboxTransfer.failed")) {
      let capabilities = ClientsConnections.selfGrantable("google").map(\.id)
      if try await adminAuthorizeConsent(
        session, browser: browser, provider: "google", capabilities: capabilities, transferID: id) {
        onAccepted()
      }
    }
  }

  private func decline(_ id: String) {
    runner.run(failure: adminText("settingsConnections.mailboxTransfer.failed")) {
      try await session.post("/api/v1/comms/google/transfers/" + adminSegment(id) + "/cancel")
    }
  }
}

/// `/settings/google`: the person's Google accounts, and the permission picker for connecting one.
struct AdminGoogleScreen: View {
  let session: AdminSession
  @StateObject var runner = AdminPersonalRunner()
  @State var adding = false

  var body: some View {
    AdminScreen(
      title: adminText("settingsConnections.googlePage.title"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      AdminPersonalHint(text: adminText("settingsConnections.googlePage.description"))
      if session.query["connected"] == "google" {
        NessieNotice(adminText("settingsConnections.page.googleConnected"), tone: .success)
          .nessiePageMargin()
      }
      AdminGmailTransfers(session: session) { runner.refresh() }
      AdminPersonalLoad(
        key: "google-\(runner.version)", failure: adminText("settingsConnections.page.accountListError"),
        load: { try await session.get(adminAccountsPath + "?scope=me") }
      ) { data in
        accounts(data["accounts"].items.filter {
          $0["kind"].text == "comms" && $0["service"].text == "google"
        })
      }
    }
    .nessieSheet(
      adminText("settingsConnections.googlePage.connect"), isPresented: $adding, size: .large
    ) {
      AdminGoogleConsent(session: session) {
        adding = false
        runner.refresh()
      }
    }
  }

  @ViewBuilder private func accounts(_ rows: [ChatValue]) -> some View {
    if rows.isEmpty {
      AdminGoogleConsent(session: session) { runner.refresh() }
    } else {
      NessieButtonRow {
        NessieButton(
          adminText("settingsConnections.googlePage.connect"), icon: .plus, variant: .primary
        ) { adding = true }
      }
      .nessiePageMargin()
      NessieSection(adminText("settingsConnections.googlePage.accounts")) {
        ForEach(rows, id: \.id) { AdminAccountRow(session: session, account: $0) }
      }
    }
  }
}
