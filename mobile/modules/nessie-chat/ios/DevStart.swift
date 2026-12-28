import NessieUI
import SwiftUI

/// Dev's New session on one computer. Only the pairing owner is answered; the
/// start is followed until the session exists, and every refusal is said here.
struct DevStart: View {
  let api: ChatAPI
  let machine: String
  let navigate: (String) -> Void
  @State private var expanded = false
  @State private var folder = ""
  @State private var agent = ""
  @State private var subpath = ""
  @State private var prompt = ""
  @State private var model = ""
  @State private var effort = ""
  /// The computer's name, which the message to the assistant says.
  @State private var computer = ""
  @State private var attempt: [String: String]?
  @State private var status: ChatValue = .null
  @State private var sending = false
  @State private var sendError: String?
  @State private var reads = 0

  private var base: String { "/api/v1/executors/" + ClientsLink.segment(machine) + "/coding-sessions" }
  private var state: String { status["state"].text }
  private var busy: Bool { sending || state == "starting" }
  private var editable: Bool {
    attempt == nil || state == "unavailable" || sendError == "newSession.sendRefused"
      || state == "refused" && status["code"].text != "outcome_unknown"
  }

  var body: some View {
    Section {
      DevRead(api: api, path: base + "/start-options", loadingKey: "machines.loading",
              errorKey: "newSession.optionsFailed", revision: reads, every: { _ in .seconds(20) },
              request: options, content: { data in
        if data != .null { doorway(data) }
      })
    }.task(id: status.id) { await follow() }
  }

  /// Anyone but the owner is told the computer does not exist: no doorway, no error.
  private func options() async throws -> ChatValue {
    do { return try await api.get(base + "/start-options") } catch let failure as ChatFailure
      where failure.status == 404 { return .null }
  }

  @ViewBuilder private func doorway(_ data: ChatValue) -> some View {
    let unavailable = data["unavailable"].text
    if !unavailable.isEmpty && !expanded && attempt == nil {
      NessieNotice(devWord("newSession.unavailable", unavailable))
    } else {
      NessieButton(devText("newSession.action")) {
        if folder.isEmpty { folder = data["rootNames"].items.first?.text ?? "" }
        if agent.isEmpty { agent = DevStartChoices.offered(data["modelCatalog"]).first ?? "codex" }
        expanded.toggle()
      }
      .task { await name() }
      if expanded { form(data) }
    }
  }

  @ViewBuilder private func form(_ data: ChatValue) -> some View {
    let roots = data["rootNames"].items.map(\.text)
    let root = folder
    let missing = !roots.contains(root)
    let unavailable = data["unavailable"].text
    let choices = DevStartChoices(catalog: data["modelCatalog"], agent: agent, model: model, effort: effort)
    Text(devText("newSession.description", ["computer": computer]))
    if editable && data["restored"].yes {
      NessieNotice(devText("newSession.optionsFailed"), tone: .warning)
      NessieButton(devText("monitor.retry")) { reads += 1 }
    } else if editable && !unavailable.isEmpty {
      NessieNotice(devWord("newSession.unavailable", unavailable))
    } else if editable && missing {
      NessieNotice(devText("newSession.refused.coding_session_root_unknown", ["folder": root]), tone: .warning)
    }
    Group {
      if choices.showChoices { pickers(choices) }
      Picker(devText("newSession.folder"), selection: Binding(get: { root }, set: { folder = $0 })) {
        if missing { Text(root).tag(root).selectionDisabled() }
        ForEach(roots, id: \.self) { Text($0).tag($0) }
      }
      Text(devText("newSession.path"))
      NessieTextField(devText("newSession.pathPlaceholder"), text: $subpath)
      Text(devText("newSession.pathHint", ["folder": root]))
      Text(devText("newSession.prompt"))
      NessieTextArea(devText("newSession.promptPlaceholder"), text: $prompt, minLines: 4)
    }.disabled(!editable)
    if busy { NessieNotice(devText("newSession.starting", ["computer": computer])) }
    outcome(root)
    if sendError == "newSession.sendFailed", let attempt {
      NessieButton(devText("newSession.retry")) { send(attempt) }.disabled(busy)
    } else if editable {
      NessieButton(devText("newSession.start")) { start(root, choices) }
        .disabled(busy || missing || !unavailable.isEmpty || computer.isEmpty || choices.invalid || data["restored"].yes
          || trimmed(prompt).isEmpty || prompt.count > 32_000)
    }
  }

  @ViewBuilder private func pickers(_ choices: DevStartChoices) -> some View {
    if choices.providers.count > 1 || choices.providerMissing {
      Picker(devText("newSession.codingAgent"), selection: Binding(
        get: { choices.provider }, set: { agent = $0; model = ""; effort = "" })) {
        if choices.providerMissing { Text(choices.providerName).tag(choices.provider).selectionDisabled() }
        ForEach(choices.providers, id: \.self) { Text(DevStartChoices.name($0)).tag($0) }
      }
      if choices.providerMissing && editable {
        NessieNotice(devText("newSession.agentMissing", ["agent": choices.providerName]), tone: .warning)
      }
    }
    Picker(devText("newSession.model"), selection: Binding(get: { model }, set: { model = $0; effort = "" })) {
      if !model.isEmpty && choices.selected == nil { Text(model).tag(model) }
      Text(devText("newSession.providerDefault")).tag("")
      ForEach(choices.models.filter { $0.id != "default" && ($0["selectable"].yes || $0.id != model) },
              id: \.id) { row in
        Text(row["selectable"].yes ? row["displayName"].text
          : devText("newSession.modelRestricted", ["model": row["displayName"].text]))
          .tag(row.id).selectionDisabled(!row["selectable"].yes)
      }
    }.disabled(choices.listed != "listed")
    if let about = choices.selected?["description"].text, !about.isEmpty { Text(about) }
    if choices.invalid && !choices.providerMissing && editable {
      NessieNotice(devText(choices.invalidKey), tone: .warning)
    }
    if !choices.efforts.isEmpty || !effort.isEmpty {
      Picker(devText("newSession.effort"), selection: $effort) {
        Text(devText("newSession.providerDefault")).tag("")
        if !effort.isEmpty && !choices.efforts.contains(effort) {
          Text(devWord("newSession.efforts", effort)).tag(effort).selectionDisabled()
        }
        ForEach(choices.efforts, id: \.self) { Text(devWord("newSession.efforts", $0)).tag($0) }
      }
    }
  }

  @ViewBuilder private func outcome(_ root: String) -> some View {
    if state == "waiting_approval" {
      NessieNotice(devText("newSession.waitingApproval"), tone: .warning)
    }
    if let words = DevStartRefusal.words(status, attempt: attempt, root: root) {
      NessieNotice(words, tone: .danger)
    }
    if let sendError { NessieNotice(devText(sendError), tone: .danger) }
    if state == "unavailable" && status["reason"].text == "assistant_no_access" {
      NessieButton(devText("newSession.openAgents")) {
        navigate("/admin/computers/" + ClientsLink.segment(machine) + "?tab=agents")
      }
    }
    if !status["channelId"].text.isEmpty {
      NessieButton(devText("newSession.openConversation")) {
        navigate("/channels/" + ClientsLink.segment(status["channelId"].text))
      }
    }
  }

  private func trimmed(_ value: String) -> String { value.trimmingCharacters(in: .whitespacesAndNewlines) }

  private func start(_ root: String, _ choices: DevStartChoices) {
    let path = trimmed(subpath)
    let task = trimmed(prompt)
    var body = ["id": UUID().uuidString.lowercased(), "root": root, "prompt": task,
                "message": devText("newSession.message", [
                  "agent": choices.providerName, "computer": computer,
                  "folder": path.isEmpty ? root : root + "/" + path, "prompt": task
                ])]
    if !path.isEmpty { body["path"] = path }
    if choices.hasCatalog { body["agent"] = choices.provider }
    if !model.isEmpty { body["model"] = model }
    if !effort.isEmpty { body["effort"] = effort }
    send(body)
  }

  /// A retry repeats the same id, which the server answers with the start it already made.
  private func send(_ body: [String: String]) {
    attempt = body
    status = .null
    sending = true
    sendError = nil
    Task {
      defer { sending = false }
      do {
        receive(try await api.get(base + "/starts", "POST", body))
      } catch {
        let code = (error as? ChatFailure)?.status ?? 0
        let refused = (400..<500).contains(code) && code != 408 && code != 429
        sendError = refused ? "newSession.sendRefused" : "newSession.sendFailed"
        // What the computer offers may have moved: read it again.
        reads += 1
      }
    }
  }

  private func follow() async {
    while api.isActive && !Task.isCancelled && ["waiting_approval", "starting"].contains(state) {
      try? await Task.sleep(for: .milliseconds(1_500))
      guard !Task.isCancelled else { return }
      if let next = try? await api.get(base + "/starts/" + ClientsLink.segment(status.id)), !Task.isCancelled {
        receive(next)
      }
    }
  }

  private func name() async {
    guard let all = try? await api.get("/api/v1/executors") else { return }
    computer = all.items.first { $0.id == machine }?["label"].text ?? ""
  }

  private func receive(_ next: ChatValue) {
    guard api.isActive else { return }
    status = next
    if DevStartRefusal.modelRefused(next) { reads += 1 }
    if next["state"].text == "started" {
      expanded = false
      attempt = nil
      status = .null
      subpath = ""
      prompt = ""
      navigate("/dev/" + ClientsLink.segment(machine) + "/" + ClientsLink.segment(next["sessionId"].text))
    }
  }
}
