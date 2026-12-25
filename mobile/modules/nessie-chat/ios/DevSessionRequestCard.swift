import NessieUI
import SwiftUI

/// One request: what is asked and by whom, and a footer that says who may answer. The owner gets the buttons, a
/// shared viewer reads, and a request held by the session's own client says to answer it there. A settled card
/// keeps only its title and what happened. Ported from the web's ExecutorSession*Card.tsx.
struct DevSessionRequestCard: View {
  let context: DevSessionContext
  let request: ChatValue
  @State private var secret = ""
  @State private var selections: [String: [String]] = [:]
  @State private var custom: [String: String] = [:]
  @State private var showsDiff = false
  /// Which of several questions is on screen for the person who answers them.
  @State private var step = 0

  private var kind: String { request["kind"].text }
  private var pending: Bool { request["status"].text == "pending" }
  private var answerable: Bool { request["answerable"].yes }
  private var action: DevSessionAction { context.model.card(request.id) }
  private var answering: Bool { action.busy || action.unconfirmed || action.state == "accepted" }
  private var params: [String: String] {
    ["computer": context.computer, "program": context.program, "destination": request["destination"].text,
     "envName": request["envName"].text, "tool": request["tool"].text]
  }

  var body: some View {
    NessieCard {
      let pill = pill
      NessieCardHeader(request["title"].text, status: devText("request.pill." + pill.key), tone: pill.tone)
      if pending {
        Text(devText("request.asks." + kind, params)).nessieText(.footnote, .inkMuted)
        content
      }
      // A shared viewer is told once, under the conversation, that only the owner answers.
      if !(pending && answerable && !context.canInteract) { footer }
      if action.submitted != nil && (pending || action.refused != nil) {
        DevSessionDelivery(
          api: context.api, base: context.base, action: action,
          describe: { devText("request.delivery." + $0, params) },
          describeRefusal: { devText("request.refusal." + DevRequests.refusalKey($0), params) })
      }
    }
    .onChange(of: action.settledID) { _, id in if !id.isEmpty { context.refresh() } }
  }

  private var pill: (key: String, tone: NessieTone) {
    let status = request["status"].text
    if status == "answered" { return ("answered", .success) }
    if status != "pending" { return (status, .neutral) }
    if !answerable { return ("elsewhere", .neutral) }
    if action.busy { return ("sending", .info) }
    if action.state == "accepted" { return ("sent", .info) }
    return context.canInteract ? ("needsYou", .warning) : ("waiting", .info)
  }

  @ViewBuilder private var footer: some View {
    if !pending {
      let key = DevRequests.settledKey(request, context.model.answered[request.id])
      Text(devText("request.settled." + key, params)).nessieText(.footnote, .inkMuted)
    } else if !answerable {
      let key = DevRequests.approvalKinds.contains(kind) ? "approval" : "answer"
      Text(devText("request.elsewhere." + key, params)).nessieText(.footnote, .inkMuted)
    } else if !answering {
      actions.disabled(!context.online)
      if !context.online { Text(devText("request.offline", params)).nessieText(.footnote, .inkMuted) }
    }
  }

  @ViewBuilder private var actions: some View {
    switch kind {
    case "question":
      if questions.count > 1 {
        NessieButton(devText("request.question.previous"), variant: .secondary) { step = current - 1 }
          .disabled(current == 0)
      }
      if current >= questions.count - 1 {
        NessieButton(devText("request.question.submit"), variant: .primary, action: sendAnswers)
          .disabled(questions.contains { values($0).isEmpty })
      } else {
        NessieButton(devText("request.question.next"), variant: .primary) { step = current + 1 }
          .disabled(values(questions[current]).isEmpty)
      }
      ForEach(request["decisions"].items.map(\.text).filter { $0 == "decline" || $0 == "cancel" }, id: \.self) {
        decisionButton($0)
      }
    case "secret":
      NessieButton(
        request["destination"].text.isEmpty
          ? devText("request.secret.send") : devText("request.secret.save", params),
        variant: .primary, action: sendSecret
      ).disabled(secret.isEmpty)
      decisionButton("decline")
    default:
      ForEach(DevRequests.decisions(request), id: \.self) { decisionButton($0) }
    }
  }

  private func decisionButton(_ decision: String) -> some View {
    NessieButton(
      DevRequests.decisionTitle(decision, kind: kind), variant: decision == "accept" ? .primary : .secondary
    ) {
      secret = ""
      send(.decision(decision), ["requestId": request.id, "decision": decision])
    }
  }

  @ViewBuilder private var content: some View {
    if !request["justification"].text.isEmpty { Text(request["justification"].text).nessieText(.body, .ink) }
    switch kind {
    case "command":
      if !request["command"].text.isEmpty {
        code(request["command"].text)
        if !request["cwd"].text.isEmpty {
          Text(devText("request.command.folder", ["folder": request["cwd"].text])).nessieText(.footnote, .inkMuted)
        }
      }
    case "file_change":
      ForEach(request["files"].items, id: \.self) { file in
        NessieListRow(
          file["path"].text, subtitle: devText("request.files." + file["change"].text), titleLines: 6)
      }
      if !request["diff"].text.isEmpty {
        NessieDisclosure(devText("request.files.diff"), isExpanded: $showsDiff) { code(request["diff"].text) }
      }
    case "permission":
      if !request["input"].text.isEmpty { code(request["input"].text) }
    case "question":
      questionContent
    case "secret":
      secretContent
    default:
      EmptyView()
    }
  }

  private func code(_ text: String) -> some View {
    Text(text).font(.system(.caption, design: .monospaced)).textSelection(.enabled)
      .fixedSize(horizontal: false, vertical: true)
  }

  private var questions: [ChatValue] { request["questions"].items }

  private var current: Int { max(0, min(step, questions.count - 1)) }

  /// Whoever answers is asked one question at a time; a reader who cannot sees them all.
  @ViewBuilder private var questionContent: some View {
    if context.canInteract && answerable {
      if !questions.isEmpty {
        let question = questions[current]
        heading(current, question)
        field(question).disabled(action.busy)
      }
    } else {
      ForEach(Array(questions.enumerated()), id: \.element.id) { index, question in
        heading(index, question)
        Text(question["question"].text).nessieText(.body, .ink)
        ForEach(question["options"].items, id: \.self) { option in
          Text("• " + option["label"].text).nessieText(.footnote, .inkMuted)
        }
      }
    }
  }

  @ViewBuilder private func heading(_ index: Int, _ question: ChatValue) -> some View {
    let text = [
      questions.count > 1
        ? devText("request.question.progress", ["index": String(index + 1), "count": String(questions.count)]) : "",
      question["header"].text
    ].filter { !$0.isEmpty }.joined(separator: " · ")
    if !text.isEmpty { Text(text).nessieText(.footnote, .inkMuted) }
  }

  @ViewBuilder private func field(_ question: ChatValue) -> some View {
    Text(question["question"].text).nessieText(.body, .ink)
    let options = question["secret"].yes ? [] : question["options"].items
    ForEach(options, id: \.self) { option in
      let label = option["label"].text
      NessieListRow(
        label, subtitle: option["description"].text, isSelected: (selections[question.id] ?? []).contains(label)
      ) { choose(label, question) }
    }
    if question["secret"].yes || question["allowCustomAnswer"].yes || options.isEmpty {
      NessieTextField(devText("t3Session.requests.answerPlaceholder"), text: Binding(
        get: { custom[question.id] ?? "" },
        set: {
          custom[question.id] = $0
          if !question["multiSelect"].yes && !$0.isEmpty { selections[question.id] = [] }
        }), isSecure: question["secret"].yes)
        .secretOnScreen(question["secret"].yes && custom[question.id]?.isEmpty == false)
      if question["secret"].yes { Text(devText("request.question.secretHelp")).nessieText(.footnote, .inkMuted) }
    }
  }

  private func choose(_ label: String, _ question: ChatValue) {
    let current = selections[question.id] ?? []
    if !question["multiSelect"].yes {
      custom[question.id] = ""
      selections[question.id] = [label]
    } else {
      selections[question.id] = current.contains(label) ? current.filter { $0 != label } : current + [label]
    }
  }

  /// The chosen option labels, then the person's own words.
  private func values(_ question: ChatValue) -> [String] {
    let own = custom[question.id] ?? ""
    let typed = own.trimmingCharacters(in: .whitespacesAndNewlines)
    if question["secret"].yes { return typed.isEmpty ? [] : [own] }
    let takesOwn = question["allowCustomAnswer"].yes || question["options"].items.isEmpty
    return (selections[question.id] ?? []) + (typed.isEmpty || !takesOwn ? [] : [typed])
  }

  @ViewBuilder private var secretContent: some View {
    let place = request["destination"].text.isEmpty
      ? devText("request.secret.whereComputer", params)
      : devText(request["envName"].text.isEmpty ? "request.secret.where" : "request.secret.whereEnv", params)
    let name = request["secretName"].text
    if context.canInteract && answerable && !answering {
      NessieTextField(name.isEmpty ? request["title"].text : name, text: $secret, isSecure: true)
        .secretOnScreen(!secret.isEmpty)
        .disabled(!context.online)
      Text(place).nessieText(.footnote, .inkMuted)
    } else {
      Text(name.isEmpty ? place : name + " · " + place).nessieText(.footnote, .inkMuted)
    }
  }

  private func sendSecret() {
    let value = secret
    secret = ""
    send(.secret, ["requestId": request.id, "secret": value])
  }

  private func sendAnswers() {
    let answers: [[String: Any]] = questions.map { ["questionId": $0.id, "values": values($0)] }
    let masked = Set(questions.filter { $0["secret"].yes }.map(\.id))
    for id in masked { custom[id] = nil }
    send(.answers, ["requestId": request.id, "answers": answers], masked: masked)
  }

  private func send(_ local: DevLocalAnswer, _ answer: [String: Any], masked: Set<String> = []) {
    let model = context.model
    let id = request.id
    let refresh = context.refresh
    model.answered[id] = local
    action.onRefused = {
      model.answered[id] = .refused
      refresh()
    }
    action.submit(
      context.api, context.base, ["id": UUID().uuidString.lowercased(), "kind": "answer", "answer": answer],
      masked: masked)
  }
}
