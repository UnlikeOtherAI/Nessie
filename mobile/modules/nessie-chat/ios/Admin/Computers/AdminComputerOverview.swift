import NessieUI
import SwiftUI

/// A computer's state, its name, who uses it from Nessie and what was allowed on the computer itself.
struct AdminComputerOverview: View {
  let session: AdminSession
  let data: AdminComputerData
  @ObservedObject var actions: AdminComputerActions
  let show: (String) -> Void
  @State private var label = ""
  @State private var models = false

  private var syncRequested: Bool {
    data.canManage && data.sync?["status"].text == "requested"
  }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if syncRequested, let sync = data.sync {
        NessieSection {
          NessieListRow(
            adminText("computerPage.overview.syncReview"),
            subtitle: adminText("computerPage.overview.syncRequest", [
              "name": data.name,
              "folder": sync["rootLabel"].text.isEmpty
                ? adminText("computerPage.sync.folderUnknown") : sync["rootLabel"].text
            ]),
            leading: .dot(.warning), accessory: .chevron, subtitleLines: 6
          ) { show("sync") }
        }
      }
      now
      if data.canManage { rename }
      inNessie
      onComputer
    }
    .onAppear { label = data.name }
    .nessieSheet(adminText("computerPage.modelsDialog"), isPresented: $models) {
      AdminComputerModels(session: session, computerID: data.id, computer: data.name)
    }
  }

  private var now: some View {
    var detail = [data.statusTitle]
    if data.presence != "online" {
      let ago = AdminComputerWords.ago(data.record["lastSeenAt"].text)
      detail.append(adminText("computerPage.overview.lastSeen", ["ago": ago]))
    }
    let running = data.running
    let sessions = running == 0
      ? adminText("computerPage.overview.runningNone")
      : adminText("computerPage.overview.running_\(adminComputerForm(running))", ["count": "\(running)"])
    return NessieSection {
      NessieListRow(
        adminText("computerPage.overview.now"), subtitle: detail.joined(separator: " "), subtitleLines: 8)
      NessieListRow(
        adminText("computerPage.overview.seeSessions"), subtitle: sessions, accessory: .chevron
      ) { show("sessions") }
    }
  }

  @ViewBuilder private var rename: some View {
    NessieFormField(adminText("computerPage.rename.label")) {
      NessieTextField(
        adminText("computerPage.rename.label"),
        text: Binding(get: { label }, set: { label = String($0.prefix(120)) }))
    }
    .nessiePageMargin()
    let next = label.trimmingCharacters(in: .whitespacesAndNewlines)
    if !next.isEmpty && next != data.name {
      AdminComputerButton(title: adminText("common.save"), busy: actions.busy == "rename") {
        actions.run("rename", session, failure: adminText("computerPage.errors.rename")) {
          try await session.patch(adminComputerPath(data.id), ["label": next])
        }
      }
    }
  }

  private var inNessie: some View {
    NessieSection {
      if data.canManage {
        AdminComputerAllowedAgents(session: session, computerID: data.id) { show("agents") }
      }
      if let sharing = data.sharing {
        NessieListRow(
          adminText("computerPage.people.title"), subtitle: who(sharing), accessory: .chevron,
          subtitleLines: 8
        ) { show("people") }
      }
    }
  }

  private func who(_ sharing: ChatValue) -> String {
    let people = sharing["people"].items
    let ownerID = sharing["ownerUserId"].text
    var owner = people.first { $0["userId"].text == ownerID }?["name"].text ?? ""
    if owner.isEmpty, ownerID == session.viewer.userID { owner = session.viewer.displayName }
    if owner.isEmpty { owner = AdminComputerWords.unknownUser() }
    let names = people.filter { $0["userId"].text != ownerID }.map { $0["name"].text }
    var words: String
    if sharing["everyone"].yes {
      words = adminText("computerPage.overview.whoTeam", ["team": session.viewer.teamName])
    } else if names.isEmpty {
      words = adminText("computerPage.overview.whoOwner", ["owner": owner])
    } else {
      words = adminText(
        "computerPage.overview.whoPeople", ["owner": owner, "names": names.joined(separator: ", ")])
    }
    let projects = sharing["projects"].items.map { $0["name"].text }
    if !projects.isEmpty {
      words += adminText("computerPage.overview.whoProjects", ["names": projects.joined(separator: ", ")])
    }
    return words
  }

  @ViewBuilder private var onComputer: some View {
    let name = ["name": data.name]
    NessieSection {
      NessieListRow(
        adminText("computerPage.overview.setThere", name),
        subtitle: adminText("computerPage.overview.setThereDescription", name),
        titleLines: 4, subtitleLines: 8)
      if !data.canManage && data.latestActive == nil {
        NessieListRow(adminText("computerPage.overview.allowedHidden", name), titleLines: 8)
      } else if let revision = data.latestActive {
        allowed(revision)
      } else {
        NessieListRow(adminText("computerPage.overview.allowedNone", name), titleLines: 8)
      }
      modelsRow
    }
    if data.canManage { localApps }
  }

  private func apps(_ revision: ChatValue, _ keys: [String]) -> [String] {
    var apps: [String] = []
    if keys.contains(where: { $0.hasPrefix("mcp.") }) {
      apps = revision["mcpServers"].items.map(\.text)
        .filter { $0 != "coding-sessions" }.map { $0 == "kelpie" ? "Kelpie" : $0 }
    }
    let labels = ["claude": "Claude Code", "codex": "Codex", "terminal": "Terminal"]
    return apps + revision["codingSessions"]["agents"].items.map { labels[$0.text] ?? $0.text }
  }

  @ViewBuilder private func allowed(_ revision: ChatValue) -> some View {
    let keys = revision["operationKeys"].items.map(\.text)
    let folders = keys.contains { $0.hasPrefix("file.") }
      ? revision["workspaceFolders"].items.map(\.text) : []
    let programs = keys.contains("command.run") ? revision["commandAllowlist"].items.map(\.text) : []
    list(
      adminText("computerPage.overview.folders"), folders, none: adminText("computerPage.overview.foldersNone"))
    list(
      adminText("computerPage.overview.programs"), programs,
      none: adminText("computerPage.overview.programsNone"))
    list(
      adminText("computerPage.overview.apps"), apps(revision, keys),
      none: adminText("computerPage.overview.appsNone"))
  }

  private func list(_ title: String, _ values: [String], none: String) -> some View {
    NessieListRow(
      title, subtitle: values.isEmpty ? none : values.joined(separator: ", "),
      titleLines: 4, subtitleLines: 20)
  }

  private var modelsRow: some View {
    let names = data.hosts.flatMap { $0["models"].items }.map { model in
      model["displayName"].text.isEmpty ? model["name"].text : model["displayName"].text
    }
    return NessieListRow(
      adminText("computerPage.overview.models"),
      subtitle: names.isEmpty
        ? adminText("computerPage.overview.modelsNone") : names.joined(separator: ", "),
      accessory: names.isEmpty ? .none : .chevron, subtitleLines: 10,
      action: names.isEmpty ? nil : { models = true })
  }

  /// What the computer last said about each local app its policy names.
  @ViewBuilder private var localApps: some View {
    let report = data.access["localMcp"]
    let named = (data.latestActive?["mcpServers"].items.map(\.text) ?? [])
      .filter { $0 != "coding-sessions" }
    if !report.items.isEmpty || !named.isEmpty {
      NessieSection {
        ForEach(report.items.filter { $0["server"].text != "coding-sessions" }, id: \.self) { status in
          app(status)
        }
        ForEach(named.filter { server in !report.items.contains { $0["server"].text == server } }, id: \.self) {
          NessieListRow(
            $0 == "kelpie" ? "Kelpie" : $0, subtitle: adminText("computerPage.localApps.unreported"),
            subtitleLines: 4)
        }
      }
    }
  }

  @ViewBuilder private func app(_ status: ChatValue) -> some View {
    let server = status["server"].text
    let name = server == "kelpie" ? "Kelpie" : server
    NessieListRow(
      name,
      subtitle: status["available"].yes
        ? adminText("computerPage.localApps.available") : unavailable(status["reason"].text, name),
      subtitleLines: 6)
    ForEach(status["kelpieDevices"].items, id: \.self) { device in
      NessieListRow(
        device["name"].text,
        subtitle: [
          device["model"].text,
          device["paired"].yes
            ? adminText("computerPage.localApps.paired") : adminText("computerPage.localApps.pair")
        ].filter { !$0.isEmpty }.joined(separator: " · "),
        subtitleLines: 4)
    }
  }

  private func unavailable(_ reason: String, _ name: String) -> String {
    switch reason {
    case "not_installed", "launch_failed", "handshake_failed", "unsupported_platform", "not_probed":
      return adminText("computerPage.localApps.\(reason)", ["name": name])
    default:
      return adminText("computerPage.localApps.unavailable", ["name": name])
    }
  }
}

/// The agents already allowed, and the way to choose them.
private struct AdminComputerAllowedAgents: View {
  let session: AdminSession
  let computerID: String
  let open: () -> Void
  @State private var names: [String] = []

  var body: some View {
    NessieListRow(
      adminText("computerPage.overview.chooseAgents"),
      subtitle: names.isEmpty
        ? adminText("computerPage.overview.agentsNone") : names.joined(separator: ", "),
      accessory: .chevron, subtitleLines: 6, action: open
    )
    .task(id: computerID) {
      guard let grants = try? await AdminComputerGrants.read(session, computerID) else { return }
      names = grants["agents"].items.filter { $0["allowed"].yes }.map { $0["name"].text }
    }
  }
}

/// The models this computer runs, each connection paused or resumed by its owner.
private struct AdminComputerModels: View {
  let session: AdminSession
  let computerID: String
  let computer: String
  @StateObject private var actions = AdminComputerActions()

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      if let error = actions.error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      AdminComputerLoad(
        id: "models:\(actions.revision)", load: { try await session.get("/api/v1/inference/local/hosts") }
      ) { reply in
        let hosts = reply["hosts"].items.filter { $0["executorId"].text == computerID }
        if hosts.isEmpty { NessieEmptyState(adminText("computerPage.modelsNone")) }
        ForEach(hosts, id: \.id) { host in hostSection(host) }
      }
    }
  }

  @ViewBuilder private func hostSection(_ host: ChatValue) -> some View {
    let paused = host["resource"] != .null ? host["resource"]["paused"].yes : host["paused"].yes
    let cli = host["role"].text == "local_cli"
    NessieSection {
      ForEach(host["models"].items, id: \.self) { model in
        NessieListRow(model["displayName"].text.isEmpty ? model["name"].text : model["displayName"].text)
      }
    }
    if ["local_weights", "local_cli"].contains(host["role"].text) && host["status"].text != "revoked" {
      AdminComputerButton(
        title: control(host, paused: paused), variant: .secondary, busy: actions.busy == host.id
      ) {
        let failure = cli
          ? adminText("settingsConnections.localInference.cli.actionFailed")
          : adminText("settingsConnections.localInference.host.actionFailed")
        actions.run(host.id, session, failure: failure) {
          let verb = paused ? "resume" : "pause"
          try await session.post("/api/v1/inference/local/hosts/" + adminSegment(host.id) + "/" + verb)
        }
      }
    }
  }

  private func control(_ host: ChatValue, paused: Bool) -> String {
    if host["role"].text == "local_cli" {
      let engine = host["cli"]["engine"].text == "codex" ? "Codex" : "Claude Code"
      return paused
        ? adminText("settingsConnections.localInference.cli.resume", ["engine": engine])
        : adminText("settingsConnections.localInference.cli.pause", ["engine": engine])
    }
    return paused
      ? adminText("settingsConnections.localInference.host.resume")
      : adminText("settingsConnections.localInference.host.pause")
  }
}
