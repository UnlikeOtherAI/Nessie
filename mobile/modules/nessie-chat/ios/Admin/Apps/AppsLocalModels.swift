import NessieUI
import SwiftUI

/// The models on the viewer's own computers: what each is doing, and pausing or disconnecting it.
struct AppsLocalModels: View {
  let session: AdminSession

  @State private var computers: [ChatValue] = []
  @State private var turn = 0
  @State private var disconnecting = ""
  @State private var confirming = false
  @StateObject private var write = AppsWrite()

  private func inference(_ key: String) -> String { adminText("settingsConnections.localInference.\(key)") }
  private func ollama(_ key: String) -> String { adminText("settingsConnections.localOllama.\(key)") }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s16) {
      NessieSectionHeader(ollama("title"))
      AppsProse(text: ollama("description"))
      AppsAction(title: ollama("pairedExecutors")) { session.open("/admin/computers") }
      AppsRead(session, key: "local-hosts-\(turn)", fallback: inference("host.loadFailed")) {
        try await session.get("/api/v1/inference/local/hosts")
      } content: { data, _ in
        hosts(data["hosts"].items.filter { $0["role"].text == "local_weights" })
      }
      AppsFailure(message: write.failure)
    }
    .task { computers = (try? await session.get("/api/v1/executors").items) ?? [] }
    .nessieConfirm(
      inference("host.disconnectTitle"), isPresented: $confirming,
      message: inference("host.disconnectBody"),
      confirmTitle: inference("host.disconnect"), cancelTitle: adminText("common.cancel"),
      destructive: true
    ) { act(disconnecting, "revoke", body: [:]) }
  }

  @ViewBuilder private func hosts(_ list: [ChatValue]) -> some View {
    if list.isEmpty {
      NessieEmptyState(ollama("notConnected"), icon: .computer)
    } else {
      ForEach(list, id: \.id) { host in row(host) }
    }
  }

  private func name(_ host: ChatValue) -> String {
    if host["transport"].text == "desktop" { return ollama("desktopLabel") }
    let computer = computers.first { $0.id == host["executorId"].text }
    return computer?.label ?? host["displayLabel"].text
  }

  private func paused(_ host: ChatValue) -> Bool {
    host["resource"]["paused"].appsBool ?? host["paused"].yes
  }

  private func copy(_ host: ChatValue) -> String {
    if host["status"].text == "revoked" { return inference("host.revoked") }
    if host["status"].text == "needs_rebinding" { return inference("host.needsRebinding") }
    if host["resource"]["healthReason"].text == "termination_uncertain" {
      return inference("host.terminationUncertain")
    }
    if paused(host) { return inference("host.paused") }
    if host["availability"].text == "unknown" { return inference("host.unknown") }
    if host["availability"].text == "offline" { return inference("host.offline") }
    return host["models"].items.isEmpty
      ? inference("host.onlineNoModels") : inference("host.onlineReady")
  }

  private func availability(_ host: ChatValue) -> (String, NessieTone) {
    switch host["availability"].text {
    case "online": return (inference("host.onlineLabel"), .success)
    case "offline": return (inference("host.offlineLabel"), .neutral)
    default: return (inference("host.unknownLabel"), .warning)
    }
  }

  @ViewBuilder private func row(_ host: ChatValue) -> some View {
    let id = host.id
    let revoked = host["status"].text == "revoked"
    let state = availability(host)
    NessieSection {
      NessieListRow(
        name(host), subtitle: copy(host), accessory: .pill(state.0, tone: state.1), subtitleLines: 6)
      if !host["resource"].appsMissing {
        NessieValueRow(inference("requestsAtOnce"), value: String(host["resource"]["capacity"].count))
      }
    }
    if !host["resource"].appsMissing {
      AppsProse(text: inference("host.sharedCapacity"))
      NessieFormField(inference("requestsAtOnce")) {
        NessieSelect(
          inference("requestsAtOnce"),
          selection: Binding(
            get: { host["resource"]["capacity"].count },
            set: { act(id, "capacity", body: ["capacity": $0]) }),
          options: (1...16).map { NessieOption($0, String($0)) })
      }
      .nessiePageMargin()
    }
    if host["transport"].text == "executor" && !host["executorId"].text.isEmpty {
      AppsAction(title: inference("openComputer")) {
        session.open("/admin/computers/\(adminSegment(host["executorId"].text))")
      }
    }
    if !revoked {
      AppsAction(
        title: paused(host) ? inference("host.resume") : inference("host.pause"),
        disabled: write.busy || host["resource"]["healthReason"].text == "termination_uncertain"
      ) {
        act(id, paused(host) ? "resume" : "pause", body: [:])
      }
      AppsAction(title: inference("host.disconnect"), destructive: true, disabled: write.busy) {
        disconnecting = id
        confirming = true
      }
    }
  }

  private func act(_ hostID: String, _ action: String, body: [String: Any]) {
    let fallback = action == "capacity"
      ? inference("host.capacityFailed") : inference("host.actionFailed")
    write.run(session, fallback: fallback) {
      try await session.post("/api/v1/inference/local/hosts/\(adminSegment(hostID))/\(action)", body)
      turn += 1
    }
  }
}
