import NessieUI
import SwiftUI

/// The team's email addresses, the viewer's own, and the company's signatures.
struct EmailAddressesPage: View {
  let session: AdminSession

  @State private var tab: String
  @State private var catalogManagesTeam = false
  @State private var turn = 0
  @State private var connecting = false

  init(session: AdminSession) {
    self.session = session
    _tab = State(initialValue: session.query["tab"] == "signature" ? "signature" : "addresses")
  }

  private var admin: Bool { session.viewer.isOwnerOrAdmin }
  private var teamID: String { session.viewer.teamID }
  private var canManage: Bool { admin && !teamID.isEmpty }
  private var showsSignatures: Bool { admin || catalogManagesTeam }
  private var shownTab: String { showsSignatures ? tab : "addresses" }

  var body: some View {
    AdminScreen(
      title: adminText("settingsConnections.emailAddresses.title"), onRefresh: { await refresh() }
    ) {
      if canManage && !session.viewer.teamName.isEmpty {
        AppsProse(
          text: adminText(
            "settingsConnections.emailAddresses.subtitle", ["team": session.viewer.teamName]))
      }
      if showsSignatures {
        NessieTabStrip(
          selection: $tab,
          tabs: [
            NessieTab("addresses", adminText("settingsConnections.emailAddresses.tabs.addresses")),
            NessieTab("signature", adminText("settingsConnections.emailAddresses.tabs.signature")),
          ])
      }
      if shownTab == "signature" {
        CompanySignaturePanel(session: session)
      } else {
        addresses
      }
    }
    .task {
      let catalog = try? await session.get("/api/v1/comms/email-signature/catalog")
      catalogManagesTeam = catalog?["canManageTeam"].yes ?? false
    }
    .nessieSheet(adminText("mailConnections.mail.connectOwn"), isPresented: $connecting, size: .large) {
      if connecting {
        PersonalMailboxSheet(session: session) {
          connecting = false
          turn += 1
        }
      }
    }
  }

  @Sendable private func refresh() async { await MainActor.run { turn += 1 } }

  private func accounts() async throws -> ChatValue {
    var all: [ChatValue] = []
    if canManage {
      all += try await session.get("/api/v1/identity/accounts?scope=team:\(adminQuery(teamID))")["accounts"]
        .items
    }
    all += try await session.get("/api/v1/identity/accounts?scope=me")["accounts"].items
    let mail = all.filter {
      $0["purpose"].text == "mail" && ["mailbox", "comms"].contains($0["kind"].text)
    }
    return .array(mail)
  }

  private func path(_ account: ChatValue) -> String {
    "/admin/email-addresses/\(adminSegment(account.id))"
  }

  @ViewBuilder private var addresses: some View {
    if canManage {
      AppsAction(title: adminText("settingsConnections.emailAddresses.add"), variant: .primary) {
        session.open("/admin/email-addresses/new")
      }
    }
    AppsAction(
      title: adminText("settingsConnections.emailAddresses.connectPersonal"),
      variant: canManage ? .secondary : .primary
    ) { connecting = true }
    AppsRead(
      session, key: "addresses-\(turn)",
      fallback: adminText("settingsConnections.emailAddresses.loadError"),
      read: accounts
    ) { data, _ in
      if data.items.isEmpty {
        NessieEmptyState(
          canManage
            ? adminText("settingsConnections.emailAddresses.empty")
            : adminText("settingsConnections.page.emailEmpty"),
          icon: .mail)
      } else {
        AccountRows(session: session, accounts: data.items, path: path)
      }
    }
  }
}

/// Where the viewer's own mail lives, then the sign-in or settings that provider needs.
struct PersonalMailboxSheet: View {
  let session: AdminSession
  let onClose: () -> Void

  @State private var provider = ""

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      switch provider {
      case "gmail":
        AppsProse(text: adminText("mailConnections.connect.gmailTitle"), muted: false)
        AppsConsentPicker(session: session, provider: "google")
        AppsAction(title: adminText("mailConnections.setup.back")) { provider = "" }
      case "icloud":
        ConnectMailboxFlow(
          session: session, scope: "user", initialProvider: "icloud", onCancel: onClose,
          onConnected: { _ in })
      case "other":
        ConnectMailboxFlow(session: session, scope: "user", onCancel: onClose, onConnected: { _ in })
      default:
        choices
      }
    }
  }

  @ViewBuilder private var choices: some View {
    AppsProse(text: adminText("mailConnections.connect.question"), muted: false)
    NessieSection {
      NessieListRow(
        adminText("mailConnections.mail.provider.gmail"),
        subtitle: adminText("mailConnections.connect.gmailHint"), accessory: .chevron, subtitleLines: 4
      ) { provider = "gmail" }
      NessieListRow(
        adminText("mailConnections.mail.provider.icloud"),
        subtitle: adminText("mailConnections.setup.icloudNotice"), accessory: .chevron, subtitleLines: 4
      ) { provider = "icloud" }
      NessieListRow(
        adminText("mailConnections.connect.other"),
        subtitle: adminText("mailConnections.connect.otherHint"), accessory: .chevron, subtitleLines: 4
      ) { provider = "other" }
    }
    AppsAction(title: adminText("mailConnections.setup.cancel"), action: onClose)
  }
}
