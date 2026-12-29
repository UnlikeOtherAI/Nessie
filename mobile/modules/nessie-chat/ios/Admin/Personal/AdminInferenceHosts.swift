import NessieUI
import SwiftUI

private let adminHostPath = "/api/v1/inference/local/hosts"
private let adminChatgptUsage = "https://chatgpt.com/settings/usage"

/// The models one kind of source serves from the person's own computers, with their controls.
struct AdminInferenceHosts: View {
  let session: AdminSession
  let role: String
  @StateObject var runner = AdminPersonalRunner()

  private var personal: Bool { role == "chatgpt" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      heading
      AdminPersonalProblem(message: runner.error)
      AdminPersonalLoad(
        key: "hosts-\(role)-\(runner.version)", failure: loadFailure,
        load: {
          let hosts = try await session.get(adminHostPath)
          let computers = (try? await session.get("/api/v1/executors")) ?? .null
          return .object(["hosts": hosts, "computers": computers])
        }
      ) { data in
        list(data)
      }
      // A selection made with the previous model revision cannot be retried.
      .id(personal ? runner.version : 0)
    }
  }

  @ViewBuilder private var heading: some View {
    if personal {
      NessieSectionHeader(adminText("settingsConnections.localInference.chatgpt.title"))
    } else {
      NessieSectionHeader(adminText("settingsConnections.localOllama.title"))
      AdminPersonalHint(text: adminText("settingsConnections.localOllama.description"))
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.localOllama.pairedExecutors"), accessory: .chevron
        ) { session.open("/admin/computers") }
      }
    }
  }

  private var loadFailure: String {
    personal
      ? adminText("settingsConnections.localInference.chatgpt.loadFailed")
      : adminText("settingsConnections.localInference.host.loadFailed")
  }

  @ViewBuilder private func list(_ data: ChatValue) -> some View {
    let unavailable = personal && data["hosts"]["chatgptAvailable"] == .flag(false)
    let hosts = data["hosts"]["hosts"].items.filter { $0["role"].text == role }
    if personal && data["hosts"] != .null {
      AdminPersonalHint(
        text: unavailable
          ? adminText("settingsConnections.localInference.chatgpt.unavailableHere")
          : adminText("settingsConnections.localInference.personalPlanDisclosure"))
    }
    if unavailable {
      EmptyView()
    } else if hosts.isEmpty {
      empty
    } else {
      ForEach(hosts, id: \.id) { host in
        AdminInferenceHost(
          session: session, host: host, computers: data["computers"].items, parent: runner)
      }
    }
  }

  @ViewBuilder private var empty: some View {
    if personal {
      NessieSection {
        NessieListRow(
          adminText("settingsConnections.localInference.chatgpt.setup"),
          subtitle: adminText("settingsConnections.localInference.openComputer"),
          accessory: .chevron, titleLines: 5, subtitleLines: 3
        ) { session.open("/admin/computers") }
      }
    } else {
      NessieEmptyState(adminText("settingsConnections.localOllama.notConnected"))
    }
  }
}

/// One source: its state, the ChatGPT model, concurrent requests, pause and disconnect.
struct AdminInferenceHost: View {
  let session: AdminSession
  let host: ChatValue
  let computers: [ChatValue]
  @ObservedObject var parent: AdminPersonalRunner
  @State var choosingModel = false
  @State var choosingCapacity = false
  @State var disconnecting = false

  private var personal: Bool { host["role"].text == "chatgpt" }
  private var paused: Bool {
    host["resource"] == .null ? host["paused"].yes : host["resource"]["paused"].yes
  }
  private var uncertain: Bool { host["resource"]["healthReason"].text == "termination_uncertain" }

  var body: some View {
    VStack(alignment: .leading, spacing: NessieSpace.s12) {
      summary
      if host["status"].text != "revoked" { controls }
    }
    .nessieConfirm(
      word("disconnectTitle"), isPresented: $disconnecting, message: word("disconnectBody"),
      confirmTitle: word("disconnect"), cancelTitle: adminText("common.cancel"), destructive: true
    ) { act("revoke") }
  }

  private func word(_ key: String) -> String {
    personal
      ? adminText("settingsConnections.localInference.chatgpt." + key)
      : adminText("settingsConnections.localInference.host." + key)
  }

  private var computerName: String {
    computers.first { $0.id == host["executorId"].text }?["label"].text ?? host["displayLabel"].text
  }

  private var name: String {
    if host["transport"].text == "desktop" {
      return adminText("settingsConnections.localOllama.desktopLabel")
    }
    return personal ? host["displayLabel"].text : computerName
  }

  private var availability: String {
    switch host["availability"].text {
    case "online": return adminText("settingsConnections.localInference.host.onlineLabel")
    case "offline": return adminText("settingsConnections.localInference.host.offlineLabel")
    default: return adminText("settingsConnections.localInference.host.unknownLabel")
    }
  }

  private var state: String {
    if host["status"].text == "revoked" {
      return adminText("settingsConnections.localInference.host.revoked")
    }
    if host["status"].text == "needs_rebinding" {
      return adminText("settingsConnections.localInference.host.needsRebinding")
    }
    if uncertain { return word("terminationUncertain") }
    if paused { return adminText("settingsConnections.localInference.host.paused") }
    if host["availability"].text == "unknown" {
      return adminText("settingsConnections.localInference.host.unknown")
    }
    if host["availability"].text == "offline" {
      return adminText("settingsConnections.localInference.host.offline")
    }
    let empty = host["models"].items.isEmpty
    if personal {
      return empty
        ? adminText("settingsConnections.localInference.personalPlanUnavailable")
        : adminText("agents.availability.chatgpt.online")
    }
    return empty
      ? adminText("settingsConnections.localInference.host.onlineNoModels")
      : adminText("settingsConnections.localInference.host.onlineReady")
  }

  private var summary: some View {
    NessieSection {
      NessieListRow(
        name, subtitle: personal ? state + "\n" + computerName : state, meta: availability,
        accessory: host["transport"].text == "executor" ? .chevron : .none, subtitleLines: 5
      ) {
        let executor = host["executorId"].text
        if host["transport"].text == "executor" && !executor.isEmpty {
          session.open("/admin/computers/" + adminSegment(executor))
        }
      }
      if personal {
        NessieListRow(
          adminText("settingsConnections.localInference.manageChatgptUsage"),
          subtitle: adminText("settingsConnections.localInference.usingChatgptPlan"),
          leading: .icon(.externalLink)
        ) { session.openExternal(adminChatgptUsage) }
      }
    }
  }

  @ViewBuilder private var controls: some View {
    if personal {
      AdminChatgptModel(session: session, host: host, parent: parent, choosing: $choosingModel)
    }
    if host["resource"] != .null { capacity }
    NessieButtonRow {
      NessieButton(word(paused ? "resume" : "pause"), isLoading: parent.busy == host.id) {
        act(paused ? "resume" : "pause")
      }
      .disabled(parent.isBusy || uncertain)
      NessieButton(word("disconnect"), destructive: true) { disconnecting = true }
        .disabled(parent.isBusy)
    }
    .nessiePageMargin()
  }

  private var capacity: some View {
    let current = String(host["resource"]["capacity"].count)
    let title = adminText("settingsConnections.localInference.requestsAtOnce")
    return NessieSection(
      footer: personal ? nil : adminText("settingsConnections.localInference.host.sharedCapacity")
    ) {
      NessieListRow(title, accessory: .value(current)) { choosingCapacity = true }
    }
    .nessieSelectSheet(
      title, isPresented: $choosingCapacity,
      options: (1...16).map { NessieOption(String($0), String($0)) },
      selection: Binding<String?>(get: { current }, set: { if let next = $0 { setCapacity(next) } }),
      emptyTitle: title)
  }

  private func act(_ action: String) {
    parent.run(host.id, failure: word("actionFailed")) {
      _ = try await session.post(adminHostPath + "/" + adminSegment(host.id) + "/" + action)
    }
  }

  private func setCapacity(_ value: String) {
    guard let capacity = Int(value) else { return }
    parent.run(host.id, failure: word("capacityFailed")) {
      _ = try await session.post(
        adminHostPath + "/" + adminSegment(host.id) + "/capacity", ["capacity": capacity])
    }
  }
}

private func adminModelValue(_ name: ChatValue, _ digest: ChatValue) -> String {
  name.text + "/" + digest.text
}

/// Which model of a ChatGPT connection the person's own agents use.
struct AdminChatgptModel: View {
  let session: AdminSession
  let host: ChatValue
  @ObservedObject var parent: AdminPersonalRunner
  @Binding var choosing: Bool

  private var choice: ChatValue { host["modelChoice"] }
  private var selected: String? {
    choice == .null ? nil : adminModelValue(choice["modelName"], choice["manifestDigest"])
  }
  private var disabled: Bool {
    parent.isBusy || host["availability"].text != "online" || host["paused"].yes
      || host["models"].items.isEmpty
  }

  var body: some View {
    let title = adminText("settingsConnections.localInference.chatgpt.model")
    let models = host["models"].items
    let offered = models.contains { adminModelValue($0["name"], $0["manifestDigest"]) == selected }
    return VStack(alignment: .leading, spacing: NessieSpace.s8) {
      if choice != .null && !offered {
        NessieNotice(
          adminText(
            "settingsConnections.localInference.chatgpt.modelUnavailable",
            ["model": choice["displayName"].text]),
          tone: .warning
        )
        .nessiePageMargin()
      }
      NessieSection(footer: adminText("settingsConnections.localInference.chatgpt.modelHelp")) {
        NessieListRow(
          title,
          subtitle: choice == .null
            ? adminText("settingsConnections.localInference.chatgpt.chooseModel")
            : choice["displayName"].text,
          accessory: disabled ? .none : .chevron
        ) { if !disabled { choosing = true } }
      }
    }
    .nessieSelectSheet(
      title, isPresented: $choosing,
      options: models.map { model in
        let label = model["displayName"].text
        return NessieOption(
          adminModelValue(model["name"], model["manifestDigest"]), label.isEmpty ? model["name"].text : label)
      },
      selection: Binding<String?>(get: { selected }, set: { if let next = $0 { select(next) } }),
      emptyTitle: title)
  }

  private func select(_ value: String) {
    let match = host["models"].items.first { adminModelValue($0["name"], $0["manifestDigest"]) == value }
    guard let model = match, !disabled else { return }
    parent.run(host.id) {
      do {
        _ = try await session.put(
          adminHostPath + "/" + adminSegment(host.id) + "/chatgpt-model",
          [
            "expectedRevision": choice["revision"].count, "modelName": model["name"].text,
            "manifestDigest": model["manifestDigest"].text
          ])
      } catch let failure as ChatFailure {
        if failure.code == "CHOICE_CONFLICT" || failure.code == "MODEL_CHANGED" {
          parent.refresh()
        }
        throw ChatFailure(message: modelFailure(failure.code))
      }
    }
  }

  private func modelFailure(_ code: String) -> String {
    switch code {
    case "CONNECTION_BUSY": return adminText("settingsConnections.localInference.chatgpt.modelBusy")
    case "CHOICE_CONFLICT", "MODEL_CHANGED":
      return adminText("settingsConnections.localInference.chatgpt.modelChanged")
    case "POLICY_DENIED": return adminText("settingsConnections.localInference.chatgpt.modelDenied")
    default: return adminText("settingsConnections.localInference.chatgpt.modelFailed")
    }
  }
}
