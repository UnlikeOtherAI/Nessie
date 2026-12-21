import NessieUI
import SwiftUI

struct DevComputerSession: View {
  let api: ChatAPI
  let machine: String
  let session: String
  let source: String?
  @State private var draft = ""
  @State private var revision = 0
  @State private var busy = false
  @State private var receipt = ""
  @State private var pendingID: String?

  private var base: String {
    "/api/v1/executors/" + ClientsLink.segment(machine) + "/coding-sessions/" + ClientsLink.segment(session)
  }

  private func resolve() async throws -> ChatValue {
    let detail = try await api.get(ClientsLink.api(base + "/detail", ["sourceHint": source]))
    let identity = detail["identity"]
    guard detail["state"].text == "native", identity["executorId"].text == machine,
      identity["sessionId"].text == session, source == nil || source == identity["source"].text else {
      throw ChatFailure(message: devText("chat.error"), status: 403)
    }
    try Task.checkCancellation()
    return try await api.get(base + "/view?conversation=1")
  }

  var body: some View {
    List {
      DevRead(api: api, path: base + "/view?conversation=1&source=" + (source ?? ""),
              loadingKey: "detail.loading", errorKey: "chat.error", revision: revision,
              every: { _ in .seconds(5) }, request: resolve, content: { data in
        let chat = data["conversation"]
        let computer = data["executorLabel"].text
        NessieListRow(data["session"]["title"].text, subtitle: computer)
        if !data["restored"].yes {
          DevSessionAccess(api: api, machine: machine, session: session, base: base, canShare: data["canShare"].yes,
                           revision: revision, refresh: { revision += 1 })
        }
        if data["transcriptVersion"].count == 2 {
          DevRead(api: api, path: base + "/transcript", loadingKey: "detail.loading",
                  errorKey: "chat.error", revision: revision,
                  every: { $0["more"].yes ? .milliseconds(100) : .seconds(5) },
                  cacheOnly: data["restored"].yes, content: { page in
            ForEach(DevTranscript.rows(page), id: \.id) { entry in
              message(entry["role"].text, kind: entry["kind"].text, text: entry["text"].text)
            }
          })
        } else if chat != .null {
          ForEach(chat["messages"].items, id: \.id) { row in
            message(row["role"].text, kind: "",
                    text: row["parts"].items.map { $0["text"].text }.joined(separator: "\n"))
          }
        } else if !data["screen"]["ansi"].text.isEmpty {
          Text(data["screen"]["ansi"].text).font(.body.monospaced()).textSelection(.enabled)
        }
        if !receipt.isEmpty { NessieNotice(devText("chat.delivery." + receipt, ["computer": computer])) }
        if data["canInteract"].yes && data["online"].yes {
          controls(chat)
        } else {
          NessieNotice(devText(data["online"].yes ? "chat.readOnly" : "monitor.offline", ["computer": computer]))
        }
      })
    }
    .navigationTitle(devText("chat.title"))
    .refreshable { revision += 1 }
    .task(id: pendingID) {
      guard let id = pendingID else { return }
      while !Task.isCancelled, api.isActive, pendingID == id {
        do {
          try await Task.sleep(for: .seconds(2))
          let value = try await api.get(base + "/actions/" + id)
          guard !Task.isCancelled, value.id == id else { return }
          receive(value)
        } catch {
          guard !Task.isCancelled else { return }
          receipt = "outcome_unknown"
          if let status = (error as? ChatFailure)?.status, [403, 404, 410].contains(status) {
            pendingID = nil
            return
          }
        }
      }
    }
  }

  private func message(_ role: String, kind: String, text: String) -> some View {
    VStack(alignment: .leading) {
      Text(role.isEmpty ? devWord("chat.part", kind) : devWord("chat.role", role)).font(.caption)
      Text(text).textSelection(.enabled)
    }
  }

  @ViewBuilder private func controls(_ chat: ChatValue) -> some View {
    let mode = chat["sendMode"].text
    let requests = chat["requests"].items.filter { $0["status"].text == "pending" && $0["answerable"].yes }
    ForEach(requests, id: \.id) { request in
      DevAnswer(request: request) { answer in submit("answer", answer: answer) }
        .disabled(busy || pendingID != nil)
    }
    if chat["canInterrupt"].yes {
      NessieButton(devText("chat.interrupt"), destructive: true) { submit("interrupt") }
        .disabled(busy || pendingID != nil)
    }
    if !mode.isEmpty && !requests.contains(where: { $0["kind"].text == "secret" }) {
      NessieComposer(text: $draft, placeholder: devWord("chat.send", mode), isBusy: busy || pendingID != nil,
                     canSend: !draft.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty && draft.count <= 32_000) {
        submit(mode)
      }
    }
  }

  private func receive(_ value: ChatValue) {
    receipt = value["state"].text
    pendingID = receipt == "pending" ? value.id : nil
    if receipt != "pending" { revision += 1 }
  }

  private func submit(_ kind: String, answer: [String: Any]? = nil) {
    guard !busy, pendingID == nil, api.isActive else { return }
    busy = true
    let id = UUID().uuidString.lowercased()
    var body: [String: Any] = ["id": id, "kind": kind]
    if let answer { body["answer"] = answer } else if kind != "interrupt" { body["message"] = draft }
    Task {
      defer { busy = false }
      do {
        let value = try await api.get(base + "/actions", "POST", body)
        if body["message"] != nil && ["accepted", "pending"].contains(value["state"].text) { draft = "" }
        receive(value)
      } catch {
        receipt = "outcome_unknown"
        pendingID = id
      }
    }
  }
}

enum DevTranscript {
  static func rows(_ page: ChatValue) -> [ChatValue] {
    var order: [String] = []
    var rows: [String: ChatValue] = [:]
    for event in page["events"].items {
      let item = event["entry"]
      if item.id.isEmpty { continue }
      if rows[item.id] == nil { order.append(item.id) }
      let prefix = item["mode"].text == "append" ? rows[item.id]?["text"].text ?? "" : ""
      rows[item.id] = item.devReplacing(["text": .string(prefix + item["text"].text)])
    }
    return order.compactMap { rows[$0] }
  }
}

struct DevAnswer: View {
  let request: ChatValue
  let send: ([String: Any]) -> Void
  @State private var secret = ""
  @State private var selections: [String: [String]] = [:]
  @State private var custom: [String: String] = [:]

  var body: some View {
    Section {
      Text(request["title"].text).font(.headline)
      ForEach(["justification", "command", "cwd", "tool", "input", "diff"], id: \.self) { field in
        if !request[field].text.isEmpty { Text(request[field].text).textSelection(.enabled) }
      }
      ForEach(request["files"].items, id: \.self) { file in Text(file["path"].text) }
      ForEach(request["decisions"].items, id: \.self) { decision in
        let key = decision.text
        let prefix = request["kind"].text == "permission" ? "allow." : "approve."
        let suffix = key.hasPrefix("accept") ? prefix + key : key
        NessieButton(devText("request.decision." + suffix)) { send(["requestId": request.id, "decision": key]) }
      }
      if request["kind"].text == "secret" {
        NessieTextField(devText("t3Session.requests.secretTitle"), text: $secret, isSecure: true)
        NessieButton(devText("t3Session.requests.submit")) {
          send(["requestId": request.id, "secret": secret])
          secret = ""
        }.disabled(secret.isEmpty)
      }
      let questions = request["questions"].items
      if !questions.isEmpty {
        ForEach(questions, id: \.id) { question in field(question) }
        NessieButton(devText("t3Session.requests.submit")) {
          let answers: [[String: Any]] = questions.map { ["questionId": $0.id, "values": values($0)] }
          send(["requestId": request.id, "answers": answers])
          custom = [:]
        }.disabled(questions.contains { values($0).isEmpty })
      }
    }
  }

  private func values(_ question: ChatValue) -> [String] {
    let extras = custom[question.id] ?? ""
    let selected = selections[question.id] ?? []
    if extras.isEmpty { return selected }
    return question["multiSelect"].yes ? selected + [extras] : [extras]
  }

  @ViewBuilder private func field(_ question: ChatValue) -> some View {
    Text(question["question"].text)
    ForEach(question["options"].items, id: \.self) { option in
      let label = option["label"].text
      NessieListRow(label, subtitle: option["description"].text,
                    isEmphasized: values(question).contains(label)) {
        let current = selections[question.id] ?? []
        if !question["multiSelect"].yes {
          custom[question.id] = ""
          selections[question.id] = [label]
        } else {
          selections[question.id] = current.contains(label) ? current.filter { $0 != label } : current + [label]
        }
      }
    }
    if question["allowCustomAnswer"].yes {
      NessieTextField(devText("t3Session.requests.answerPlaceholder"), text: Binding(
        get: { custom[question.id] ?? "" }, set: { custom[question.id] = $0 }),
                      isSecure: question["secret"].yes)
    }
  }
}
