import NessieUI
import SwiftUI

struct DevT3Drawer: View {
  let api: ChatAPI
  let detail: ChatValue
  let path: String
  let machine: String
  let thread: String
  let kind: String
  let navigate: (String) -> Void
  @State private var inspection: String?
  @State private var loading = false

  var body: some View {
    if kind != "group" {
      let item = detail["session"]
      let environment = detail["environmentId"].text
      VStack(alignment: .leading) {
        if kind == "terminal" {
          Text(devText("t3Session.drawers.computerSession", ["machine": detail["machineLabel"].text, "id": thread]))
            .textSelection(.enabled)
          NessieButton(devText("t3Session.drawers.openComputer")) { navigate(DevRoute.machine(machine, view: "sessions")) }
        } else {
          let diff = kind == "branches"
          let workspace = detail["thread"]["worktreePath"].text
          if diff {
            Text(item["branch"].text.isEmpty ? devText("t3Session.drawers.defaultBranch") : item["branch"].text)
            if item["pullRequestCount"].count > 0 {
              Text(devCount("t3Session.drawers.prCount", item["pullRequestCount"].count))
            }
          } else { Text(workspace.isEmpty ? item["projectTitle"].text : workspace) }
          if detail["bridgeReady"].yes && (diff || !workspace.isEmpty) {
            NessieButton(devText(diff ? "t3Session.drawers.loadDiff" : "t3Session.drawers.listFiles")) {
              Task { await inspect(diff) }
            }.disabled(loading)
          }
          if let inspection {
            ScrollView { Text(inspection).font(.caption.monospaced()).textSelection(.enabled) }.frame(maxHeight: 180)
          }
        }
        if let url = DevT3SessionsModel.threadURL(environmentID: environment, threadID: thread) {
          Link(devText("ticket.openInT3"), destination: url)
        }
      }
    }
  }

  private func inspect(_ diff: Bool) async {
    loading = true
    defer { loading = false }
    do {
      let data = try await api.get(path + "/inspect", "POST", ["kind": diff ? "diff" : "workspace"])["result"]
      if diff {
        let text = data.text.isEmpty ? data["diff"].text : data.text
        inspection = text.isEmpty ? devText("t3Session.drawers.emptyDiff") : text
      } else {
        let files = data["entries"].items.prefix(120).map { $0["path"].text.isEmpty ? $0["name"].text : $0["path"].text }
        inspection = files.isEmpty ? devText("t3Session.drawers.noFiles") : files.joined(separator: "\n")
      }
    } catch { inspection = devText("t3Session.drawers.loadFailed") }
  }
}

struct DevT3Item: View {
  let api: ChatAPI
  let path: String
  let row: ChatValue
  let pending: Set<String>
  let enabled: Bool
  let respond: ([String: Any]) -> Void
  @State private var full: ChatValue?
  @State private var failed = false
  @State private var expanded = false

  var body: some View {
    let item = full ?? row["item"]
    let kind = item["type"].text
    let id = item.id.isEmpty ? row["sourceItemId"].text : item.id
    let omitted = ["textOmitted", "outputOmitted", "filesOmitted", "promptOmitted", "resultOmitted"].contains { item[$0].yes }
    if omitted {
      NessieButton(devText(failed ? "monitor.retry" : "detail.loadItem")) {
        Task {
          do {
            let data = try await api.get(ClientsLink.api(path + "/items", ["itemId": id]))["item"]
            guard data.id == id else { throw URLError(.badServerResponse) }
            full = data
          } catch { failed = true }
        }
      }
    } else if ["approval_request", "user_input_request", "secret_request"].contains(kind) {
      let request = item["requestId"].text.isEmpty ? id : item["requestId"].text
      if kind == "secret_request" { NessieNotice(devDetails(item["label"].text, item["reason"].text)) }
      else if pending.contains(request) && enabled {
        DevT3Prompt(item: item, request: request, respond: respond)
      } else { DevNote(text: item["prompt"].text) }
    } else if kind == "user_message" || kind == "assistant_message" {
      let name = devText(kind == "user_message" ? "chat.role.user" : "chat.role.assistant")
      NessieMessageRow(author: name, time: DevTime.relative(item["at"].text), avatar: NessieAvatar(name: name),
                       text: item["text"].text)
    } else {
      let text = ["markdown", "input", "text", "output", "diffStr", "message", "summary"].map { item[$0].text }
      let parts = text + item["steps"].items.map { $0["text"].text }
      let label = [item["title"].text, item["fileName"].text, item["toolName"].text].first { !$0.isEmpty }
      if !parts.allSatisfy(\.isEmpty) {
        NessieDisclosure(label ?? devText("detail.activity"), isExpanded: $expanded) {
          Text(parts.filter { !$0.isEmpty }.joined(separator: "\n")).font(.callout.monospaced()).textSelection(.enabled)
        }
      }
    }
  }
}

private struct DevT3Prompt: View {
  let item: ChatValue
  let request: String
  let respond: ([String: Any]) -> Void
  @State private var answers: [String: [String]] = [:]
  @State private var feedback = ""

  var body: some View {
    let questions = item["questions"].items
    Text(devDetails(item["prompt"].text, item["reason"].text)).textSelection(.enabled)
    if item["type"].text == "approval_request" {
      let options = item["options"].items
      let codes = options.isEmpty ? ["accept", "acceptForSession", "decline"] : options.map { $0["decision"].text }
      NessieTextField(devText("t3Session.requests.feedbackPlaceholder"), text: $feedback)
      ForEach(codes, id: \.self) { code in
        let label = options.first { $0["decision"].text == code }?["label"].text ?? ""
        let key = ["accept": "approve", "acceptForSession": "approveSession", "cancel": "dismiss"]
        NessieButton(label.isEmpty ? devWord("t3Session.requests", key[code] ?? code) : label) {
          var body = ["kind": "respond", "requestId": request, "decision": code]
          if !feedback.isEmpty { body["feedback"] = feedback }
          respond(body)
        }
      }
    } else {
      ForEach(questions, id: \.id) { question in
        Text(question["question"].text)
        let current = answers[question.id] ?? []
        ForEach(question["options"].items, id: \.self) { option in
          let value = option["value"].text.isEmpty ? option["label"].text : option["value"].text
          NessieListRow(option["label"].text, subtitle: option["description"].text, isEmphasized: current.contains(value)) {
            if !question["multiSelect"].yes { answers[question.id] = [value] }
            else { answers[question.id] = current.contains(value) ? current.filter { $0 != value } : current + [value] }
          }
        }
        if !question["multiSelect"].yes || question["options"].items.isEmpty {
          NessieTextField(devText("t3Session.requests.answerPlaceholder"), text: Binding(
            get: { answers[question.id]?.first ?? "" }, set: { answers[question.id] = [$0] }))
        }
      }
      NessieButton(devText("t3Session.requests.submit")) {
        var values: [String: Any] = [:]
        for question in questions {
          let answers = self.answers[question.id] ?? []
          if question["multiSelect"].yes { values[question.id] = answers }
          else { values[question.id] = answers.first }
        }
        respond(["kind": "respond", "requestId": request, "answers": values])
      }
      NessieButton(devText("t3Session.requests.dismiss")) { respond(["kind": "dismiss", "requestId": request]) }
    }
  }
}
