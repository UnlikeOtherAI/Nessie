import NessieUI
import SwiftUI

/// Which list an account's page was opened from, so removing it goes back there.
enum AdminAccountHome {
  case google
  case personal
}

/// The parts of an account's page that open in their own sheet.
enum AdminAccountPart: String, Identifiable {
  case automation, sync, signature, transfer, agents, check

  var id: String { rawValue }

  var title: String {
    switch self {
    case .automation: return adminText("settingsConnections.mailAutomation.title")
    case .sync: return adminText("settingsConnections.mailSync.title")
    case .signature: return adminText("emailSignatures.mailbox.title")
    case .transfer: return adminText("settingsConnections.mailboxTransfer.open")
    case .agents: return adminText("settingsConnections.accountPage.agents")
    case .check: return adminText("settingsConnections.accountPage.checkAccess")
    }
  }
}

/// What an account's own fields say about which parts its page has.
struct AdminAccountFacts {
  let account: ChatValue

  var id: String { account.id }
  var recordID: String { adminAccountRawID(account.id) }
  var kind: String { account["kind"].text }
  var address: String { account["label"].text }
  var google: Bool { kind == "comms" && account["service"].text == "google" }
  var mail: Bool { account["purpose"].text == "mail" && (kind == "comms" || kind == "mailbox") }
  var reader: Bool { account["actions"].items.contains { $0.text == "open_mail" } }
  var transfer: Bool { google && reader }
  var shareable: Bool {
    account["scope"].text == "person" && (google || (kind == "mailbox" && reader))
  }
}

struct AdminAccountOpened {
  let part: AdminAccountPart
  let account: ChatValue
}

/// One connected account: its state, what uses it, which agents may, and its own controls.
struct AdminAccountDetailScreen: View {
  let session: AdminSession
  let accountID: String
  let home: AdminAccountHome
  @StateObject var runner = AdminPersonalRunner()
  @State var opened: AdminAccountOpened?

  var body: some View {
    AdminScreen(
      title: adminText("settingsConnections.accountPage.title"), path: session.route.path,
      onRefresh: { [runner] in await runner.refresh() }
    ) {
      AdminPersonalLoad(
        key: "account-\(accountID)-\(runner.version)",
        failure: adminText("settingsConnections.accountPage.loadError"),
        load: {
          let detail = try await session.get(adminAccountsPath + "/" + adminSegment(accountID))
          let check = try? await session.get(adminAccountsPath + "/access-check-capability")
          return .object(["detail": detail, "check": check ?? .null])
        }
      ) { data in
        loaded(data)
      }
    }
    .nessieSheet(opened?.part.title ?? "", isPresented: sheetShown, size: .large) {
      if let opened {
        AdminAccountPartSheet(session: session, opened: opened) {
          self.opened = nil
          runner.refresh()
        }
      }
    }
  }

  private var sheetShown: Binding<Bool> {
    Binding(get: { opened != nil }, set: { if !$0 { opened = nil } })
  }

  private func visible(_ account: ChatValue) -> Bool {
    guard account.id == accountID else { return false }
    let owner = account["owner"]
    return owner["kind"].text != "team" || owner["teamId"].text == session.viewer.teamID
  }

  @ViewBuilder private func loaded(_ data: ChatValue) -> some View {
    let account = data["detail"]["account"]
    let facts = AdminAccountFacts(account: account)
    if !visible(account) {
      NessieEmptyState(adminText("settingsConnections.accountPage.notFound"))
    } else if home == .personal && facts.google {
      NessieSpinner()
        .task { session.open(adminPersonalPath(session, "google/" + adminSegment(account.id))) }
    } else {
      page(facts, data: data)
    }
  }

  @ViewBuilder private func page(_ facts: AdminAccountFacts, data: ChatValue) -> some View {
    header(facts.account)
    AdminAccountControls(session: session, facts: facts, home: home)
      .id(runner.version)
    AdminAccountParts(
      session: session, facts: facts,
      canCheck: data["check"]["allowed"].yes && facts.account["agents"]["rule"].text != "not_used"
    ) { opened = AdminAccountOpened(part: $0, account: facts.account) }
    AdminAccountUsedIn(session: session, usedIn: data["detail"]["usedIn"])
  }

  @ViewBuilder private func header(_ account: ChatValue) -> some View {
    let status = account["status"]
    NessieSectionHeader(account["label"].text)
    NessieSection {
      NessieListRow(
        account["serviceName"].text,
        subtitle: [account["detail"].text, adminAccountOwner(account)]
          .filter { !$0.isEmpty }.joined(separator: " · "),
        meta: adminAccountStatusWord(status["word"].text), subtitleLines: 4)
    }
    if status["word"].text != "connected" && !status["sentence"].text.isEmpty {
      NessieNotice(status["sentence"].text, tone: .warning)
        .nessiePageMargin()
    }
  }
}
