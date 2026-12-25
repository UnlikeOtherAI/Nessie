import SwiftUI

/// The computer a batch job's local model runs on, with its controls (`useInferenceHosts`, for one host).
@MainActor final class AutoLocalModels: ObservableObject {
  @Published private(set) var hosts: ChatValue?
  @Published private(set) var failed = false
  @Published private(set) var busy = false
  @Published var problem: String?
  @Published var disconnecting = false
  private var computers: [ChatValue] = []

  func load(_ session: AdminSession) async {
    do {
      async let listed = session.get("/api/v1/inference/local/hosts")
      async let known = try? session.get("/api/v1/executors")
      let (hosts, computers) = (try await listed, await known)
      guard !Task.isCancelled else { return }
      self.computers = computers?.items ?? self.computers
      self.hosts = hosts
      failed = false
    } catch {
      if !Task.isCancelled { failed = true }
    }
  }

  private func act(
    _ session: AdminSession, _ host: String, _ action: String, _ body: [String: Any] = [:], failure: String,
    done: @escaping () -> Void = {}
  ) {
    guard !busy else { return }
    busy = true
    problem = nil
    Task {
      defer { busy = false }
      do {
        try await session.post("/api/v1/inference/local/hosts/" + Auto.segment(host) + "/" + action, body)
        done()
        await load(session)
      } catch {
        problem = failure
      }
    }
  }

  private func paused(_ host: ChatValue) -> Bool {
    host["resource"]["paused"] == .null ? host["paused"].yes : host["resource"]["paused"].yes
  }

  private func words(_ host: ChatValue) -> String {
    if host["status"].text == "revoked" { return adminText("settingsConnections.localInference.host.revoked") }
    if host["status"].text == "needs_rebinding" {
      return adminText("settingsConnections.localInference.host.needsRebinding")
    }
    if host["resource"]["healthReason"].text == "termination_uncertain" {
      return adminText("settingsConnections.localInference.host.terminationUncertain")
    }
    if paused(host) { return adminText("settingsConnections.localInference.host.paused") }
    switch host["availability"].text {
    case "online":
      return host["models"].items.isEmpty ? adminText("settingsConnections.localInference.host.onlineNoModels")
        : adminText("settingsConnections.localInference.host.onlineReady")
    case "offline": return adminText("settingsConnections.localInference.host.offline")
    default: return adminText("settingsConnections.localInference.host.unknown")
    }
  }

  private func name(_ host: ChatValue) -> String {
    if host["transport"].text == "desktop" { return adminText("settingsConnections.localOllama.desktopLabel") }
    let computer = computers.first { $0.id == host["executorId"].text }?["label"].text ?? ""
    return computer.isEmpty ? host["displayLabel"].text : computer
  }

  private func availability(_ host: ChatValue) -> String {
    switch host["availability"].text {
    case "online": return adminText("settingsConnections.localInference.host.onlineLabel")
    case "offline": return adminText("settingsConnections.localInference.host.offlineLabel")
    default: return adminText("settingsConnections.localInference.host.unknownLabel")
    }
  }

  private func host(_ id: String) -> ChatValue? {
    hosts?["hosts"].items.first { $0.id == id && $0["role"].text == "local_weights" }
  }

  func items(_ session: AdminSession, hostID: String) -> [AutoItem] {
    if failed {
      return [
        .notice("local-error", adminText("settingsConnections.localInference.host.loadFailed"), .danger),
        .button("local-retry", adminText("common.retry")) { [weak self] in Task { await self?.load(session) } }
      ]
    }
    guard hosts != nil else { return [.loading("local-loading")] }
    guard let host = self.host(hostID) else {
      return [.empty("local-empty", adminText("taskSets.detail.processorUnavailable"))]
    }
    let revoked = host["status"].text == "revoked"
    let stopped = paused(host)
    var items: [AutoItem] = [.row("host", Auto.joined([name(host), availability(host)]), detail: words(host))]
    let executor = host["executorId"].text
    if host["transport"].text == "executor", !executor.isEmpty {
      items.append(.button("host-computer", adminText("settingsConnections.localInference.openComputer")) {
        session.open("/admin/computers/" + Auto.segment(executor))
      })
    }
    let failure = adminText("settingsConnections.localInference.host.actionFailed")
    if !revoked {
      items.append(.button(
        "host-pause", stopped ? adminText("settingsConnections.localInference.host.resume")
          : adminText("settingsConnections.localInference.host.pause"),
        disabled: busy || host["resource"]["healthReason"].text == "termination_uncertain"
      ) { [weak self] in self?.act(session, hostID, stopped ? "resume" : "pause", failure: failure) })
    }
    items.append(.button(
      "host-revoke", adminText("settingsConnections.localInference.host.disconnect"), danger: true,
      disabled: busy || revoked
    ) { [weak self] in self?.disconnecting = true })
    if host["resource"].isObject {
      items.append(.select(
        "host-capacity", adminText("settingsConnections.localInference.requestsAtOnce"),
        String(host["resource"]["capacity"].count), (1...16).map { (String($0), String($0)) }
      ) { [weak self] next in
        self?.act(session, hostID, "capacity", ["capacity": Int(next) ?? 1],
          failure: adminText("settingsConnections.localInference.host.capacityFailed"))
      })
      items.append(.notice("host-capacity-help", adminText("settingsConnections.localInference.host.sharedCapacity")))
    }
    if let problem, !disconnecting { items.append(.notice("local-problem", problem, .danger)) }
    return items
  }

  func sheet(_ session: AdminSession, hostID: String) -> AutoSheet? {
    guard disconnecting, let host = self.host(hostID), host["status"].text != "revoked" else { return nil }
    let close: () -> Void = { [weak self] in
      if self?.busy == false { self?.disconnecting = false }
    }
    var items: [AutoItem] = [
      .notice("warning", adminText("settingsConnections.localInference.host.disconnectBody"), .warning)
    ]
    if let problem { items.append(.notice("failure", problem, .danger)) }
    items.append(.button(
      "confirm", adminText("settingsConnections.localInference.host.disconnect"), danger: true, disabled: busy
    ) { [weak self] in
      self?.act(session, hostID, "revoke",
        failure: adminText("settingsConnections.localInference.host.actionFailed")) { self?.disconnecting = false }
    })
    items.append(.button("cancel", adminText("common.cancel"), disabled: busy, run: close))
    return AutoSheet(
      adminText("settingsConnections.localInference.host.disconnectTitle"), locked: busy, items: items, close: close)
  }
}
