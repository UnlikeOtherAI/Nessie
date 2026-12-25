import SwiftUI

/// What a person should know before they write a reply: a closed window, no way to answer, the language it
/// leaves in, and what a text message will cost.
struct ClientsInboxComposerNotices: View {
  let api: ChatAPI
  let detail: ChatValue
  let stream: ChatValue
  /// The conversation's closed way of answering, when none is open.
  let closed: ChatValue?
  let noStreams: Bool
  let isNote: Bool
  let words: String

  private var conversation: ChatValue { detail["conversation"] }

  private var windowClosed: Bool {
    noStreams && conversation["permissions"]["canReply"].yes
      && conversation["streams"].items.contains { $0["replyWindow"]["state"].text == "closed" }
  }

  var body: some View {
    if windowClosed {
      if let closed { ClientsInboxWindowClosed(api: api, stream: closed) }
    } else if !isNote && stream == .null {
      Text(inboxText("reader.noReplyTarget")).font(.caption)
    }
    if !isNote && stream != .null {
      ClientsInboxReplyWindow(stream: stream, text: words)
      ClientsInboxSentIn(detail: detail)
    }
    if noStreams { ClientsInboxSmsUnavailable(conversation: conversation) }
    if !isNote && stream["provider"].text == "sms" { Text(inboxSmsEstimate(words)).font(.caption) }
  }
}

/// Reply or note, and where a reply goes.
struct ClientsInboxComposerHeader: View {
  let conversation: ChatValue
  let streams: [ChatValue]
  let stream: ChatValue
  let endpoints: [ChatValue]
  /// A message is on its way, so neither can change.
  let fixed: Bool
  let isNote: Bool
  @Binding var note: Bool
  let choose: (String) -> Void

  private var line: some View {
    Text(inboxReplyLine(stream, endpoints: endpoints)).font(.caption).lineLimit(2)
  }

  var body: some View {
    HStack {
      if conversation["permissions"]["canNote"].yes && !streams.isEmpty {
        Picker(inboxText("reader.composerMode"), selection: $note) {
          Text(inboxText("reader.reply")).tag(false)
          Text(inboxText("reader.internalNote")).tag(true)
        }.pickerStyle(.segmented).fixedSize()
      } else {
        Text(inboxText(isNote ? "composer.noteHint" : "reader.reply")).font(.caption)
      }
      if !isNote {
        Spacer()
        if streams.count < 2 { line } else { menu }
      }
    }.disabled(fixed)
  }

  private var menu: some View {
    Menu {
      ForEach(streams, id: \.id) { item in
        Button(inboxReplyChoice(item, endpoints: endpoints, topic: conversation["topic"].text)) { choose(item.id) }
      }
    } label: {
      line
    }
  }
}
