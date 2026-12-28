import NessieUI
import SwiftUI

/// One thing a T3 thread did, with the facts the web's row shows for it.
struct DevT3Item: View {
  let load: () -> Void
  let bodyItem: ChatValue
  let row: ChatValue
  let pending: Set<String>
  let enabled: Bool
  let respond: ([String: Any]) -> Void
  @State private var expanded = false

  private var item: ChatValue { bodyItem == .null ? row["item"] : bodyItem }
  private var omitted: Bool {
    ["textOmitted", "outputOmitted", "filesOmitted", "promptOmitted", "resultOmitted"].contains { item[$0].yes }
  }
  private var when: String {
    ["completedAt", "updatedAt", "startedAt"].map { item[$0].text }.first { !$0.isEmpty } ?? ""
  }
  private var title: String { item["title"].text }

  var body: some View {
    let kind = item["type"].text
    switch kind {
    case "user_message", "assistant_message":
      DevT3Bubble(user: kind == "user_message", text: item["text"].text, when: when,
                  note: row["visibility"].text == "inherited" ? devText("detail.inherited") : "")
      loadButton
    case "proposed_plan":
      DevT3Bubble(user: false, text: item["markdown"].text, when: when, heading: devText("t3Session.items.plan"))
      loadButton
    case "reasoning":
      if !item["text"].text.isEmpty || omitted {
        fold(title.isEmpty ? devText("t3Session.items.thinking") : title) {
          ChatMarkdown(text: item["text"].text)
        }
      }
    case "command_execution": command
    case "file_change": fileChange
    case "dynamic_tool":
      fold(title.isEmpty ? first(item["toolName"].text, devText("t3Session.items.tool")) : title) {
        code(item["input"].text)
        code(item["output"].text)
      }
    case "todo_list": steps
    case "subagent":
      fold(title.isEmpty ? devText("t3Session.items.subagent") : title) {
        if !item["prompt"].text.isEmpty { ChatMarkdown(text: item["prompt"].text) }
        if !item["result"].text.isEmpty { ChatMarkdown(text: item["result"].text) }
      }
    case "approval_request", "user_input_request", "secret_request": request(kind)
    case "error":
      NessieNotice(first(item["failure"]["message"].text, devText("t3Session.items.errorFallback")), tone: .danger)
    case "system_notice", "run_interrupt_request", "run_interrupt_result":
      if !item["message"].text.isEmpty { DevNote(text: item["message"].text) }
    case "compaction", "handoff":
      if !item["summary"].text.isEmpty {
        fold(devText("t3Session.items.compaction")) { ChatMarkdown(text: item["summary"].text) }
      }
    case "checkpoint":
      let files = item["files"].items.count
      DevNote(text: files > 0 ? devText("t3Session.items.checkpointFiles", ["count": String(files)])
                : devText("t3Session.items.checkpoint"))
    default: EmptyView()
    }
  }

  private func first(_ values: String...) -> String { values.first { !$0.isEmpty } ?? "" }

  @ViewBuilder private var loadButton: some View {
    if omitted { NessieButton(devText("detail.loadItem"), size: .compact) { load() } }
  }

  private func fold<Content: View>(
    _ label: String, detail: String? = nil, @ViewBuilder content: () -> Content
  ) -> some View {
    NessieDisclosure(label, detail: detail, isExpanded: $expanded) {
      VStack(alignment: .leading, spacing: 8) {
        content()
        loadButton
      }
    }
  }

  @ViewBuilder private func code(_ text: String) -> some View {
    if !text.isEmpty { NessieCodeBlock(text) }
  }

  private var command: some View {
    let input = item["input"].text
    let firstLine = String((input.split(separator: "\n").first ?? "").prefix(90))
    let label = "$ " + first(title, firstLine, devText("t3Session.items.command"))
    var exit: String?
    if case .number(let value) = item["exitCode"] {
      exit = devText("t3Session.items.exitCode", ["code": String(Int(value))])
    }
    return fold(label, detail: exit) {
      code(input)
      code(item["output"].text)
    }
  }

  private var fileChange: some View {
    var counts: [String] = []
    if case .number(let added) = item["additions"] { counts.append("+" + String(Int(added))) }
    if case .number(let removed) = item["deletions"] { counts.append("-" + String(Int(removed))) }
    return fold(first(item["fileName"].text, devText("t3Session.items.fileChange")),
                detail: counts.joined(separator: " ")) {
      code(item["diffStr"].text)
    }
  }

  private var steps: some View {
    VStack(alignment: .leading, spacing: 4) {
      Text(devText("t3Session.items.steps")).font(.caption.weight(.semibold))
      ForEach(Array(item["steps"].items.enumerated()), id: \.offset) { _, step in
        let status = step["status"].text
        let mark = status == "completed" ? "✓" : ["in_progress", "running"].contains(status) ? "●" : "○"
        Text(mark + " " + step["text"].text).font(.subheadline).textSelection(.enabled)
      }
    }
  }

  @ViewBuilder private func request(_ kind: String) -> some View {
    let id = item.id.isEmpty ? row["sourceItemId"].text : item.id
    let request = item["requestId"].text.isEmpty ? id : item["requestId"].text
    if kind == "secret_request" {
      NessieNotice(devDetails(item["label"].text, item["reason"].text))
    } else if pending.contains(request) && enabled {
      DevT3Prompt(item: item, request: request, respond: respond)
    } else { DevNote(text: item["prompt"].text) }
  }
}

/// A message of a T3 thread: a person's words as typed, the agent's drawn as Markdown, each copyable.
struct DevT3Bubble: View {
  let user: Bool
  let text: String
  let when: String
  var note = ""
  var heading = ""
  var channel = false
  @State private var copied = false

  private func copy() {
    UIPasteboard.general.string = text
    copied = true
    Task {
      try? await Task.sleep(for: .milliseconds(1500))
      copied = false
    }
  }

  var body: some View {
    let author = devText(user ? "chat.role.user" : "chat.role.assistant")
    if channel {
      NessieMessageRow(author: author, time: DevTime.clock(when), avatar: NessieAvatar(name: author)) {
        VStack(alignment: .leading, spacing: NessieSpace.s6) {
          if user { Text(text).textSelection(.enabled) } else { ChatMarkdown(text: text) }
          if !text.isEmpty {
            NessieButton(devText(copied ? "t3Session.copied" : "t3Session.copy"), variant: .plain, size: .compact) {
              copy()
            }.accessibilityLabel(devText("t3Session.copyMessage"))
          }
        }
      }
    } else {
      VStack(alignment: user ? .trailing : .leading, spacing: NessieSpace.s0) {
        if !heading.isEmpty { Text(heading).nessieText(.captionStrong, .ink) }
        if user {
          NessieBubble(isMine: true) {
            Text(text).nessieText(.body).textSelection(.enabled)
              .frame(maxWidth: .infinity, alignment: .leading)
          }
        } else { ChatMarkdown(text: text) }
        HStack(spacing: NessieSpace.s4) {
          let caption = devDetails(DevTime.clock(when), note)
          if !caption.isEmpty { Text(caption).nessieText(.caption, .inkMuted) }
          if !text.isEmpty {
            Button(action: copy) {
              NessieIcon(copied ? .check : .copy, size: .sm, role: .inkMuted)
                .frame(minWidth: NessieSize.touchTarget, minHeight: NessieSize.touchTarget)
                .contentShape(Rectangle())
            }
            .buttonStyle(.nessieFade)
            .accessibilityLabel(devText(copied ? "t3Session.copied" : "t3Session.copyMessage"))
          }
        }
      }
      .frame(maxWidth: .infinity, alignment: user ? .trailing : .leading)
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
        let header = question["header"].text
        if !header.isEmpty {
          NessieSectionHeader(header)
        }
        Text(question["question"].text)
        let current = answers[question.id] ?? []
        ForEach(question["options"].items, id: \.self) { option in
          let value = option["value"].text.isEmpty ? option["label"].text : option["value"].text
          NessieChoiceRow(option["label"].text, detail: option["description"].text,
                          kind: question["multiSelect"].yes ? .multiple : .single,
                          isSelected: current.contains(value)) {
            if !question["multiSelect"].yes {
              answers[question.id] = [value]
            } else {
              answers[question.id] = current.contains(value) ? current.filter { $0 != value } : current + [value]
            }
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
          if question["multiSelect"].yes { values[question.id] = answers } else { values[question.id] = answers.first }
        }
        respond(["kind": "respond", "requestId": request, "answers": values])
      }
      NessieButton(devText("t3Session.requests.dismiss")) { respond(["kind": "dismiss", "requestId": request]) }
    }
  }
}
