import NessieUI
import SwiftUI

struct DevStart: View {
  let api: ChatAPI
  let machine: String
  let navigate: (String) -> Void
  @State private var expanded = false
  @State private var folder = ""
  @State private var agent = "codex"
  @State private var subpath = ""
  @State private var prompt = ""
  @State private var model = ""
  @State private var effort = ""
  @State private var attempt: [String: String]?
  @State private var status: ChatValue = .null
  @State private var busy = false
  @State private var error: String?

  private var base: String { "/api/v1/executors/" + ClientsLink.segment(machine) + "/coding-sessions" }

  var body: some View {
    Section {
      NessieButton(devText("newSession.action")) { expanded.toggle() }
      if expanded {
        DevRead(api: api, path: base + "/start-options", loadingKey: "machines.loading",
                errorKey: "machines.loadError", every: { _ in .seconds(20) }, content: { data in
          let reason = data["unavailable"].text
          if !reason.isEmpty { NessieNotice(devWord("newSession.unavailable", reason)) } else { form(data) }
        })
        if let error { NessieNotice(error, tone: .danger) }
        let state = status["state"].text
        if state == "waiting_approval" || state == "starting" {
          NessieNotice(devText(state == "starting" ? "newSession.starting" : "newSession.waitingApproval"))
          NessieButton(devText("newSession.openConversation")) {
            navigate("/channels/" + ClientsLink.segment(status["channelId"].text))
          }
        }
      }
    }
    .task(id: status.id) {
      while api.isActive && !Task.isCancelled && ["waiting_approval", "starting"].contains(status["state"].text) {
        try? await Task.sleep(for: .seconds(2))
        guard !Task.isCancelled else { return }
        if let next = try? await api.get(base + "/starts/" + ClientsLink.segment(status.id)), !Task.isCancelled {
          receive(next)
        }
      }
    }
  }

  @ViewBuilder private func form(_ data: ChatValue) -> some View {
    let roots = data["rootNames"].items.map(\.text)
    let root = roots.contains(folder) ? folder : roots.first ?? ""
    let models = data["modelCatalog"]["providers"][agent]["models"].items.filter { $0["selectable"].yes }
    let efforts = models.first { $0.id == model }?["efforts"].items.map { $0["level"].text } ?? []
    let locked = busy || ["starting", "waiting_approval"].contains(status["state"].text)
    Group {
      Picker(devText("newSession.folder"), selection: Binding(get: { root }, set: { folder = $0 })) {
        ForEach(roots, id: \.self) { Text($0).tag($0) }
      }
      NessieTextField(devText("newSession.pathPlaceholder"), text: $subpath)
      Picker(devText("newSession.codingAgent"), selection: $agent) {
        Text("Codex").tag("codex")
        Text("Claude").tag("claude")
      }.onChange(of: agent) { _, _ in model = ""; effort = "" }
      if !models.isEmpty {
        Picker(devText("newSession.model"), selection: $model) {
          Text(devText("newSession.providerDefault")).tag("")
          ForEach(models, id: \.id) { Text($0.label).tag($0.id) }
        }.onChange(of: model) { _, _ in effort = "" }
      }
      if !efforts.isEmpty {
        Picker(devText("newSession.effort"), selection: $effort) {
          Text(devText("newSession.providerDefault")).tag("")
          ForEach(efforts, id: \.self) { Text($0).tag($0) }
        }
      }
      NessieTextField(devText("newSession.promptPlaceholder"), text: $prompt)
      NessieButton(devText("newSession.start")) { start(root) }
        .disabled(root.isEmpty || prompt.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty ||
                    prompt.count > 32_000)
    }.disabled(locked || data["restored"].yes)
  }

  private func start(_ root: String) {
    var body = ["agent": agent, "root": root, "prompt": prompt, "message": devText("newSession.message", [
      "agent": agent, "computer": machine, "folder": root, "prompt": prompt
    ])]
    if !subpath.isEmpty { body["path"] = subpath }
    if !model.isEmpty { body["model"] = model }
    if !effort.isEmpty { body["effort"] = effort }
    let same = attempt?.filter { $0.key != "id" } == body
    body["id"] = same ? attempt?["id"] : UUID().uuidString.lowercased()
    attempt = body
    busy = true
    error = nil
    Task {
      defer { busy = false }
      do {
        receive(try await api.get(base + "/starts", "POST", body))
      } catch { self.error = devText("newSession.sendFailed") }
    }
  }

  private func receive(_ next: ChatValue) {
    guard api.isActive else { return }
    status = next
    switch next["state"].text {
    case "started":
      navigate("/dev/" + ClientsLink.segment(machine) + "/" + ClientsLink.segment(next["sessionId"].text))
    case "refused": error = devText("newSession.refused.other"); attempt = nil
    case "unavailable": error = devWord("newSession.unavailable", next["reason"].text); attempt = nil
    default: break
    }
  }
}
