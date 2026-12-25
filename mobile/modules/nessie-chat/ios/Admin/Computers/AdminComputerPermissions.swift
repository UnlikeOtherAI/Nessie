import NessieUI
import SwiftUI

/// The readable terms of one reviewed revision, the same beside an approval as anywhere else.
struct AdminComputerPermissionRows: View {
  let revision: ChatValue
  /// An agent's grant is the whole suite, which never includes what only a person may do.
  let whole: Bool

  private var operationKeys: [String] { revision["operationKeys"].items.map(\.text) }
  private var keys: [String] { whole ? operationKeys.filter { $0 != "workspace.promote" } : operationKeys }

  var body: some View {
    NessieSection {
      ForEach(keys, id: \.self) { key in
        NessieListRow(adminText("executors.operations.\(key)"))
      }
      folders
      programs
      if keys.contains("browser.open") { note(adminText("computerPage.localApps.sites")) }
      if keys.contains("coding.launch") { note(adminText("computerPage.localApps.isolated")) }
      if whole && operationKeys.contains("workspace.promote") {
        note(adminText("computerPage.localApps.approval"))
      }
    }
  }

  private func note(_ text: String) -> some View {
    NessieListRow(text, titleLines: 8)
  }

  private func row(_ title: String, _ detail: String) -> some View {
    NessieListRow(title, subtitle: detail, subtitleLines: 20)
  }

  @ViewBuilder private var folders: some View {
    let names = revision["workspaceFolders"].items.map(\.text)
    row(
      adminText("computerPage.overview.folders"),
      names.isEmpty ? adminText("computerPage.localApps.folder") : names.joined(separator: ", "))
    let working = keys.contains { ["command.run", "coding.launch", "coding.observe"].contains($0) }
    if names.count > 1 && working { note(adminText("computerPage.localApps.choose")) }
  }

  private var appWords: String? {
    let apps = keys.contains("mcp.tools") || keys.contains("mcp.call")
    let servers = revision["mcpServers"]
    if servers == .null { return apps ? adminText("computerPage.overview.appsNone") : nil }
    let names = servers.items.map(\.text).joined(separator: ", ")
    return apps ? names : names + " · " + adminText("computerPage.localApps.toolsOff")
  }

  private var programWords: String? {
    let runs = keys.contains("command.run")
    let allowed = revision["commandAllowlist"]
    if allowed == .null { return runs ? adminText("computerPage.overview.programsNone") : nil }
    let names = allowed.items.map(\.text).joined(separator: ", ")
    return runs ? names : names + " · " + adminText("computerPage.localApps.runOff")
  }

  @ViewBuilder private var programs: some View {
    if let appWords { row(adminText("computerPage.overview.apps"), appWords) }
    coding
    if let programWords { row(adminText("computerPage.overview.programs"), programWords) }
  }

  @ViewBuilder private var coding: some View {
    let facts = revision["codingSessions"]
    if facts != .null {
      let labels = ["claude": "Claude Code", "codex": "Codex", "terminal": "Terminal"]
      let agents = facts["agents"].items.map { labels[$0.text] ?? $0.text }.joined(separator: ", ")
      row(
        agents,
        [
          facts["rootNames"].items.map(\.text).joined(separator: ", "),
          facts["environmentNames"].items.map(\.text).joined(separator: ", "),
          adminText("computerPage.localApps.user"),
          facts["configDigest"].text
        ].filter { !$0.isEmpty }.joined(separator: "\n"))
    }
  }
}
