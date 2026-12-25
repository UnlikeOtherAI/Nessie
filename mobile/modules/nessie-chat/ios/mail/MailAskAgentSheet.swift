import NessieUI
import SwiftUI

/// What the person is looking at when they ask about their mail: a conversation, a folder or every inbox.
struct MailQuestionContext {
  var mailbox: String
  var source = ""
  var folder: String?
  var thread: String?
  var subject = ""

  static let allInboxes = MailQuestionContext(mailbox: "")

  /// The words that tell the assistant where the question comes from.
  var summary: String {
    mailbox.isEmpty ? mailText("inbox.allInboxes") : "\(mailbox) (\(source) · \(folder ?? "INBOX"))"
  }

  func message(_ question: String) -> String {
    guard let thread else { return question + "\n\n[" + summary + "]" }
    return question + "\n\n[" + summary + " · " + (subject.isEmpty ? thread : subject) + "]"
  }
}

/// Starts a conversation with the person's own assistant about the mail on screen.
struct MailAskAgentSheet: View {
  @EnvironmentObject private var palette: ChatPalette
  @Environment(\.dismiss) private var dismiss
  let api: ChatAPI
  let context: MailQuestionContext
  let open: (String) -> Void
  @State private var question = ""
  @State private var busy = false
  @State private var error: String?
  /// The request whose answer never came. Asking the same again carries its id, so it is not asked twice.
  @State private var unanswered: Request?

  private struct Request {
    let channel: String
    let message: String
    let id = UUID().uuidString.lowercased()
  }

  private static let starters = ["summarise", "draftReply", "actionItems", "checkCalendar"]
  private var written: String { question.trimmingCharacters(in: .whitespacesAndNewlines) }

  var body: some View {
    NessieSheetScaffold(mailText("help.askAgent"), onClose: { dismiss() }, content: {
      NessieInset {
        Text(context.summary).nessieText(.labelStrong, .ink)
        if !context.subject.isEmpty { Text(context.subject).nessieText(.footnote, .inkMuted).lineLimit(2) }
      }
      .nessiePageMargin()
      if let error { NessieNotice(error, tone: .danger).nessiePageMargin() }
      VStack(alignment: .leading, spacing: NessieSpace.s8) {
        Text(mailText("help.startersLabel")).nessieText(.footnote, .inkMuted)
        ForEach(Self.starters, id: \.self) { key in
          let words = mailText("help.starters." + key)
          NessieButton(words, size: .compact) { ask(words) }
        }
      }
      .nessiePageMargin()
      NessieTextArea(mailText("help.askPlaceholder"), text: $question).nessiePageMargin()
      NessieButton(
        mailText(busy ? "help.openingAssistant" : "help.askAgent"), icon: .sparkles, variant: .primary,
        fullWidth: true, isLoading: busy
      ) { ask(written) }
      .disabled(written.isEmpty)
      .nessiePageMargin()
    })
    .disabled(busy)
    .nessieAppearance(palette)
    .presentationDetents([.medium, .large])
    .presentationDragIndicator(.visible)
    .presentationBackground { palette.surface }
    .interactiveDismissDisabled(busy)
  }

  private func ask(_ words: String) {
    guard !busy, !words.isEmpty else { return }
    busy = true
    error = nil
    Task {
      defer { busy = false }
      var sending = false
      do {
        var assistant = try await api.get("/api/v1/messaging/personal-assistant")
        if assistant["agent"].id.isEmpty || assistant["channel"].id.isEmpty {
          assistant = try await api.get("/api/v1/messaging/personal-assistant/bootstrap", "POST", [:])
        }
        let agent = assistant["agent"].id
        let channel = assistant["channel"].id
        guard !agent.isEmpty, !channel.isEmpty else { return error = mailText("help.assistantFailed") }
        let message = context.message(words)
        if unanswered?.channel != channel || unanswered?.message != message {
          unanswered = Request(channel: channel, message: message)
        }
        sending = true
        let started = try await api.get(
          "/api/v1/agents/" + ChatPath.encodedRouteSegment(agent) + "/conversations", "POST",
          ["channelId": channel, "message": message, "clientMessageId": unanswered?.id ?? ""])
        unanswered = nil
        let conversation = started["conversation"]
        let room = conversation["channel"].id.isEmpty ? channel : conversation["channel"].id
        if !conversation.id.isEmpty { ChatComposerArrival.expect(conversation.id) }
        dismiss()
        open("/channels/" + room + (conversation.id.isEmpty ? "" : "/threads/" + conversation.id))
      } catch {
        if sending, let failure = error as? ChatFailure, failure.refusedDefinitively, failure.status != 401 {
          unanswered = nil
        }
        self.error = chatFormRefusal(error, fallback: mailText("help.assistantFailed"))
      }
    }
  }
}
