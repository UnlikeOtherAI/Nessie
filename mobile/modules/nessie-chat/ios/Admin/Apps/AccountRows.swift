import NessieUI
import SwiftUI

/// How a connected account is said on screen, the same wherever it is listed.
enum AccountCopy {
  static func statusLabel(_ word: String) -> String {
    switch word {
    case "connected": return adminText("settingsConnections.accountsPresentation.statusConnected")
    case "needs_attention": return adminText("settingsConnections.accountsPresentation.statusAttention")
    case "not_finished": return adminText("settingsConnections.accountsPresentation.statusNotFinished")
    case "turned_off": return adminText("settingsConnections.accountsPresentation.statusOff")
    default: return adminText("settingsConnections.accountsPresentation.statusError")
    }
  }

  static func tone(_ word: String) -> NessieTone {
    switch word {
    case "connected": return .success
    case "needs_attention": return .warning
    case "not_finished": return .accent
    case "turned_off": return .neutral
    default: return .danger
    }
  }

  static func ownerLine(_ account: ChatValue) -> String? {
    let owner = account["owner"]
    switch owner["kind"].text {
    case "team":
      return adminText("settingsConnections.accountsPresentation.sharedWith", ["name": owner["name"].text])
    case "organisation": return adminText("settingsConnections.accountsPresentation.wholeCompany")
    default: return owner["isViewer"].yes ? nil : owner["displayName"].appsText
    }
  }

  private static func word(_ key: String) -> String {
    adminText("settingsConnections.accountsPresentation.\(key)")
  }

  static func agentsSummary(_ account: ChatValue) -> String {
    let agents = account["agents"]
    let count = agents["count"].count
    let values = ["count": String(count)]
    switch agents["rule"].text {
    case "listed":
      if count == 0 {
        let shared = account["kind"].text == "mailbox" && account["owner"]["kind"].text == "team"
        return shared ? word("sharedMailboxSetup") : word("noAgentMayUse")
      }
      return count == 1
        ? word("oneAgentMayUse")
        : adminText("settingsConnections.accountsPresentation.agentsMayUse", values)
    case "requester": return word("anyAgent")
    case "assigned_agents":
      if count == 0 { return word("noAgentRuns") }
      return count == 1
        ? word("oneAgentRuns") : adminText("settingsConnections.accountsPresentation.agentsRun", values)
    case "browser_grant": return word("cloudAgents")
    default: return word("unused")
    }
  }

  /// A person's own account sits under their settings; a team's or the company's under Company connections.
  static func path(_ account: ChatValue) -> String {
    let id = adminSegment(account.id)
    guard account["scope"].text == "person" else { return "/admin/connections/\(id)" }
    let google = account["kind"].text == "comms" && account["service"].text == "google"
    return google ? "/settings/google/\(id)" : "/settings/accounts/\(id)"
  }
}

/// Connected accounts as rows: the service, what needs doing and who may use each.
struct AccountRows: View {
  let session: AdminSession
  let accounts: [ChatValue]
  var path: (ChatValue) -> String = AccountCopy.path

  var body: some View {
    NessieSection {
      ForEach(accounts, id: \.id) { account in row(account) }
    }
  }

  private func row(_ account: ChatValue) -> some View {
    let word = account["status"]["word"].text
    let service = AppsText.join([
      account["serviceName"].appsText, account["detail"].appsText, AccountCopy.ownerLine(account),
    ])
    let help = word == "connected" ? nil : account["status"]["sentence"].appsText
    let lines = [service, help, AccountCopy.agentsSummary(account)].compactMap { $0 }
    return NessieListRow(
      account.label, subtitle: lines.filter { !$0.isEmpty }.joined(separator: "\n"),
      accessory: .pill(AccountCopy.statusLabel(word), tone: AccountCopy.tone(word)), subtitleLines: 6
    ) {
      session.open(path(account))
    }
  }
}
