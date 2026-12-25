import NessieUI
import SwiftUI

/// Dictation on this device. The app's own dictation screen downloads, removes and opens the model.
struct AdvancedDeviceAudio: View {
  let session: AdminSession

  var body: some View {
    NessieSection {
      NessieListRow(
        adminText("channels.child.voice.local.title"), subtitle: adminText("channels.child.voice.local.thisDevice"),
        leading: .icon(.microphone), subtitleLines: 6)
    }
    AdvancedText(adminText("channels.child.voice.local.description"))
    NessieSection {
      NessieListRow(
        adminText("channels.child.voice.local.historyTitle"),
        subtitle: adminText("channels.child.voice.local.openNative"), accessory: .chevron
      ) { session.openDictation() }
    }
  }
}

private struct AdvancedLocalHosts {
  let hosts: [ChatValue]
  let computers: ChatValue
}

/// Models installed on this person's own computers: pause, share between requests, or disconnect.
struct AdvancedLocalModels: View {
  let session: AdminSession
  let refresh: Int
  @StateObject private var actions = AdvancedActions()
  @State private var revoking: ChatValue?

  var body: some View {
    AdvancedText(adminText("settingsConnections.localOllama.description"))
    AdvancedRead(
      key: "local-models", version: refresh + actions.version,
      failure: adminText("settingsConnections.localInference.host.loadFailed"), every: 30,
      load: {
        let hosts = try await session.get("/api/v1/inference/local/hosts")
        let computers = (try? await session.get("/api/v1/executors")) ?? .null
        return AdvancedLocalHosts(
          hosts: hosts["hosts"].items.filter { $0["role"].text == "local_weights" }, computers: computers)
      },
      content: { found in
        let hosts = found.hosts
        if hosts.isEmpty {
          NessieEmptyState(
            adminText("settingsConnections.localOllama.title"),
            message: adminText("settingsConnections.localOllama.notConnected"), icon: .computer)
        }
        ForEach(hosts, id: \.id) { host in card(host, found.computers) }
      }
    )
    AdvancedOutcome(actions: actions)
    AdvancedButton(adminText("settingsConnections.localOllama.pairedExecutors"), icon: .computer) {
      session.open("/admin/computers")
    }
    .nessieConfirm(
      adminText("settingsConnections.localInference.host.disconnectTitle"),
      isPresented: .advancedPresence($revoking),
      message: adminText("settingsConnections.localInference.host.disconnectBody"),
      confirmTitle: adminText("settingsConnections.localInference.host.disconnect"),
      cancelTitle: adminText("common.cancel")
    ) {
      if let revoking { act(revoking, "revoke") }
    }
  }

  @ViewBuilder private func card(_ host: ChatValue, _ computers: ChatValue) -> some View {
    let paused = isPaused(host)
    let revoked = host["status"].text == "revoked"
    NessieSection {
      NessieListRow(
        name(host, computers), subtitle: words(host), accessory: .pill(availability(host), tone: tone(host)),
        subtitleLines: 6)
      if host["transport"].text == "executor", !host["executorId"].text.isEmpty {
        NessieListRow(adminText("settingsConnections.localInference.openComputer"), accessory: .chevron) {
          session.open("/admin/computers/" + host["executorId"].text)
        }
      }
      if !revoked {
        NessieListRow(
          paused
            ? adminText("settingsConnections.localInference.host.resume")
            : adminText("settingsConnections.localInference.host.pause")
        ) { act(host, paused ? "resume" : "pause") }
        .disabled(host["resource"]["healthReason"].text == "termination_uncertain")
        NessieListRow(adminText("settingsConnections.localInference.host.disconnect"), destructive: true) {
          revoking = host
        }
      }
    }
    .disabled(actions.busy != nil)
    if !host["resource"].advancedIsNull {
      let capacity = host["resource"]["capacity"].count
      AdvancedChoice(
        label: adminText("settingsConnections.localInference.requestsAtOnce"),
        selection: Binding(get: { capacity }, set: { if $0 != capacity { share(host, $0) } }),
        options: Array(1...16).map { NessieOption($0, String($0)) },
        help: adminText("settingsConnections.localInference.host.sharedCapacity")
      )
      .disabled(actions.busy != nil)
    }
  }

  private func isPaused(_ host: ChatValue) -> Bool {
    host["resource"]["paused"].advancedIsNull ? host["paused"].yes : host["resource"]["paused"].yes
  }

  private func name(_ host: ChatValue, _ computers: ChatValue) -> String {
    if host["transport"].text == "desktop" { return adminText("settingsConnections.localOllama.desktopLabel") }
    let known = computers.items.isEmpty ? computers["executors"].items : computers.items
    return known.first { $0.id == host["executorId"].text }?["label"].text.advancedFilled
      ?? host["displayLabel"].text
  }

  private func availability(_ host: ChatValue) -> String {
    switch host["availability"].text {
    case "online": return adminText("settingsConnections.localInference.host.onlineLabel")
    case "offline": return adminText("settingsConnections.localInference.host.offlineLabel")
    default: return adminText("settingsConnections.localInference.host.unknownLabel")
    }
  }

  private func tone(_ host: ChatValue) -> NessieTone {
    host["availability"].text == "online" && !isPaused(host) ? .success : .neutral
  }

  private func words(_ host: ChatValue) -> String {
    switch host["status"].text {
    case "revoked": return adminText("settingsConnections.localInference.host.revoked")
    case "needs_rebinding": return adminText("settingsConnections.localInference.host.needsRebinding")
    default: break
    }
    if host["resource"]["healthReason"].text == "termination_uncertain" {
      return adminText("settingsConnections.localInference.host.terminationUncertain")
    }
    if isPaused(host) { return adminText("settingsConnections.localInference.host.paused") }
    switch host["availability"].text {
    case "unknown": return adminText("settingsConnections.localInference.host.unknown")
    case "offline": return adminText("settingsConnections.localInference.host.offline")
    default:
      return host["models"].items.isEmpty
        ? adminText("settingsConnections.localInference.host.onlineNoModels")
        : adminText("settingsConnections.localInference.host.onlineReady")
    }
  }

  private func act(_ host: ChatValue, _ action: String) {
    actions.run(action, saying: adminText("settingsConnections.localInference.host.actionFailed")) {
      try await session.post("/api/v1/inference/local/hosts/" + advancedSegment(host.id) + "/" + action)
      actions.refresh()
    }
  }

  private func share(_ host: ChatValue, _ capacity: Int) {
    actions.run("capacity", saying: adminText("settingsConnections.localInference.host.capacityFailed")) {
      try await session.post(
        "/api/v1/inference/local/hosts/" + advancedSegment(host.id) + "/capacity", ["capacity": capacity])
      actions.refresh()
    }
  }
}
