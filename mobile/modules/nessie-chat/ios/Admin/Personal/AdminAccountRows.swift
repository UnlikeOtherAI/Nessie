import NessieUI
import SwiftUI

let adminAccountsPath = "/api/v1/identity/accounts"

func adminAccountStatusWord(_ word: String) -> String {
  switch word {
  case "connected": return adminText("settingsConnections.accountsPresentation.statusConnected")
  case "error": return adminText("settingsConnections.accountsPresentation.statusError")
  case "needs_attention": return adminText("settingsConnections.accountsPresentation.statusAttention")
  case "not_finished": return adminText("settingsConnections.accountsPresentation.statusNotFinished")
  default: return adminText("settingsConnections.accountsPresentation.statusOff")
  }
}

func adminAccountOwner(_ account: ChatValue) -> String {
  let owner = account["owner"]
  switch owner["kind"].text {
  case "team":
    return adminText("settingsConnections.accountsPresentation.sharedWith", ["name": owner["name"].text])
  case "organisation": return adminText("settingsConnections.accountsPresentation.wholeCompany")
  default: return owner["isViewer"].yes ? "" : owner["displayName"].text
  }
}

func adminAccountAgents(_ account: ChatValue) -> String {
  let count = account["agents"]["count"].count
  let values = ["count": String(count)]
  switch account["agents"]["rule"].text {
  case "listed":
    if count == 0 {
      return account["kind"].text == "mailbox" && account["owner"]["kind"].text == "team"
        ? adminText("settingsConnections.accountsPresentation.sharedMailboxSetup")
        : adminText("settingsConnections.accountsPresentation.noAgentMayUse")
    }
    return count == 1
      ? adminText("settingsConnections.accountsPresentation.oneAgentMayUse")
      : adminText("settingsConnections.accountsPresentation.agentsMayUse", values)
  case "requester": return adminText("settingsConnections.accountsPresentation.anyAgent")
  case "assigned_agents":
    if count == 0 { return adminText("settingsConnections.accountsPresentation.noAgentRuns") }
    return count == 1
      ? adminText("settingsConnections.accountsPresentation.oneAgentRuns")
      : adminText("settingsConnections.accountsPresentation.agentsRun", values)
  case "browser_grant": return adminText("settingsConnections.accountsPresentation.cloudAgents")
  default: return adminText("settingsConnections.accountsPresentation.unused")
  }
}

/// The part of a listed account's id after its kind: the record's own id.
func adminAccountRawID(_ id: String) -> String {
  guard let colon = id.firstIndex(of: ":") else { return id }
  return String(id[id.index(after: colon)...])
}

/// Where an account's own page lives: the person's settings for their own, Admin for shared ones.
func adminAccountPage(_ session: AdminSession, _ account: ChatValue) -> String {
  let id = adminSegment(account.id)
  guard account["scope"].text == "person" else { return "/admin/connections/" + id }
  let google = account["kind"].text == "comms" && account["service"].text == "google"
  return adminPersonalPath(session, (google ? "google/" : "accounts/") + id)
}

struct AdminAccountRow: View {
  let session: AdminSession
  let account: ChatValue

  var body: some View {
    let status = account["status"]
    let service = [account["serviceName"].text, account["detail"].text, adminAccountOwner(account)]
      .filter { !$0.isEmpty }.joined(separator: " · ")
    let help = status["word"].text == "connected" ? "" : status["sentence"].text
    let detail = [service, help, adminAccountAgents(account)].filter { !$0.isEmpty }.joined(separator: "\n")
    NessieListRow(
      account["label"].text, subtitle: detail, meta: adminAccountStatusWord(status["word"].text),
      accessory: .chevron, subtitleLines: 8
    ) { session.open(adminAccountPage(session, account)) }
  }
}
