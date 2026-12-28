import NessieUI
import SwiftUI

/// A session waits for an answer: T3 puts the question on a card above the composer.
struct T3RequestCard: View {
  @Environment(\.t3Look) private var look
  let item: ChatValue
  let busy: Bool
  let respond: ([String: Any]) -> Void
  @State private var answers: [String: [String]] = [:]
  @State private var feedback = ""

  private var request: String { T3SessionModel.request(of: item) }
  private var kind: String { item["type"].text }

  var body: some View {
    VStack(alignment: .leading, spacing: 10) {
      Text(devText("t3Session.requests." + (
        kind == "approval_request" ? "approvalTitle" : kind == "secret_request" ? "secretTitle" : "questionTitle")))
        .textCase(.uppercase).kerning(1.1).t3Text(.tiny, .bold, .muted)
      ScrollView {
        VStack(alignment: .leading, spacing: 8) { asked }.frame(maxWidth: .infinity, alignment: .leading)
      }
      .frame(maxHeight: 220).fixedSize(horizontal: false, vertical: true).scrollBounceBehavior(.basedOnSize)
      buttons
    }
    .padding(16).background(look[.grouped], in: .rect(cornerRadius: 20))
    .overlay { RoundedRectangle(cornerRadius: 20).strokeBorder(look[.border], lineWidth: 1) }
    .disabled(busy)
  }

  @ViewBuilder private var asked: some View {
    switch kind {
    case "approval_request":
      Text(item["prompt"].text).t3Text(.label).textSelection(.enabled)
      if !item["reason"].text.isEmpty { Text(item["reason"].text).t3Text(.small, .regular, .warning) }
      field(devText("t3Session.requests.feedbackPlaceholder"), text: $feedback)
    case "secret_request":
      Text(item["label"].text).t3Text(.title, .bold)
      if !item["reason"].text.isEmpty { Text(item["reason"].text).t3Text(.label, .regular, .muted) }
    default:
      ForEach(item["questions"].items, id: \.id) { question in
        if !question["header"].text.isEmpty { Text(question["header"].text).t3Text(.small, .medium, .muted) }
        Text(question["question"].text).t3Text(.body, .bold).textSelection(.enabled)
        choices(question)
        if !question["multiSelect"].yes || question["options"].items.isEmpty {
          field(devText("t3Session.requests.answerPlaceholder"), text: Binding(
            get: { typed(question) }, set: { answers[question.id] = $0.isEmpty ? [] : [$0] }))
        }
      }
    }
  }

  private func value(_ option: ChatValue) -> String {
    option["value"].text.isEmpty ? option["label"].text : option["value"].text
  }

  private func typed(_ question: ChatValue) -> String {
    let words = answers[question.id]?.first ?? ""
    return question["options"].items.contains { value($0) == words } ? "" : words
  }

  private func choices(_ question: ChatValue) -> some View {
    let options = question["options"].items
    return VStack(spacing: 0) {
      ForEach(Array(options.enumerated()), id: \.offset) { index, option in
        let value = value(option)
        let current = answers[question.id] ?? []
        Button {
          if !question["multiSelect"].yes { answers[question.id] = [value] } else {
            answers[question.id] = current.contains(value) ? current.filter { $0 != value } : current + [value]
          }
        } label: {
          HStack(spacing: 8) {
            VStack(alignment: .leading, spacing: 2) {
              Text(option["label"].text).t3Text(.label, .medium)
              if !option["description"].text.isEmpty {
                Text(option["description"].text).t3Text(.small, .regular, .muted)
              }
            }.frame(maxWidth: .infinity, alignment: .leading)
            Image(systemName: "checkmark").font(look.symbol(14, .medium)).foregroundStyle(look[.primary])
              .opacity(current.contains(value) ? 1 : 0)
          }
          .padding(.horizontal, 16).padding(.vertical, 10).contentShape(Rectangle())
        }
        .buttonStyle(.nessieFade).accessibilityAddTraits(current.contains(value) ? .isSelected : [])
        .overlay(alignment: .top) { if index > 0 { Rectangle().fill(look[.hairline]).frame(height: 1) } }
      }
    }
    .background(look[.card], in: .rect(cornerRadius: 14))
  }

  private func field(_ hint: String, text: Binding<String>) -> some View {
    TextField(hint, text: text, prompt: Text(hint).foregroundStyle(look[.muted]), axis: .vertical)
      .font(look.font(.label)).foregroundStyle(look[.foreground]).lineLimit(1...4)
      .padding(.horizontal, 12).padding(.vertical, 10)
      .background(look[.card], in: .rect(cornerRadius: 12))
  }

  @ViewBuilder private var buttons: some View {
    switch kind {
    case "approval_request":
      let options = item["options"].items
      let codes = options.isEmpty ? ["accept", "acceptForSession", "decline"] : options.map { $0["decision"].text }
      ForEach(codes, id: \.self) { code in
        let label = options.first { $0["decision"].text == code }?["label"].text ?? ""
        let key = ["accept": "approve", "acceptForSession": "approveSession", "cancel": "dismiss"]
        wide(label.isEmpty ? devWord("t3Session.requests", key[code] ?? code) : label,
             ink: code == "accept" ? .prominent : code == "decline" ? .danger : .foreground, solid: code == "accept") {
          var body = ["kind": "respond", "requestId": request, "decision": code]
          if !feedback.isEmpty { body["feedback"] = feedback }
          respond(body)
        }
      }
    // A secret is typed where it is kept: in T3 Code on the computer.
    case "secret_request": EmptyView()
    default:
      wide(devText("t3Session.requests.submit"), ink: .prominent, solid: true) {
        var values: [String: Any] = [:]
        for question in item["questions"].items {
          let answers = self.answers[question.id] ?? []
          if question["multiSelect"].yes { values[question.id] = answers } else { values[question.id] = answers.first }
        }
        respond(["kind": "respond", "requestId": request, "answers": values])
      }
      wide(devText("t3Session.requests.dismiss"), ink: .foreground, solid: false) {
        respond(["kind": "dismiss", "requestId": request])
      }
    }
  }

  private func wide(
    _ title: String, ink: T3Look.Ink, solid: Bool, action: @escaping () -> Void
  ) -> some View {
    Button(action: action) {
      Text(title).t3Text(.label, .medium, solid ? .screen : ink).frame(maxWidth: .infinity, minHeight: 44)
        .background(look[solid ? .prominent : ink == .danger ? .dangerSoft : .card], in: Capsule())
    }.buttonStyle(.nessieFade)
  }
}
