import SwiftUI

/// The row that stands for a send in the transcript until the server's own row arrives, drawn from the
/// draft's actual attempt: sending while its request is out, not confirmed once the outcome is unknown. It
/// does not add a message of its own; it is the same send the composer repeats, so its Retry asks the
/// composer to send that attempt again (same key, same audience).
struct ChatPendingSendRow: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let draft: ChatComposerDraft
  /// The transcript's messages, so the row steps aside as soon as the server's row for this send is there.
  let transcript: [ChatValue]

  init(api: ChatAPI, channel: String, thread: String, root: String?, transcript: [ChatValue]) {
    self.api = api
    draft = api.drafts.composer(channel: channel, thread: thread, replyRoot: root)
    self.transcript = transcript
  }

  private var author: String {
    let name = (api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))?.me["user"]["displayName"].text
    return name.flatMap { $0.isEmpty ? nil : $0 } ?? L("Member")
  }

  var body: some View {
    if let row = ChatSendReconciliation.pendingRow(
      attempt: draft.attempt, sending: draft.sending, transcript: transcript, userID: api.userID)
    {
      HStack(alignment: .top, spacing: 10) {
        ChatAvatar(name: author, photo: "", size: 34, background: palette.controlSurface, foreground: palette.text)
        VStack(alignment: .leading, spacing: 5) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            Text(author).font(.subheadline.bold()).foregroundStyle(palette.text)
            switch row.state {
            case .sending:
              ProgressView().controlSize(.mini).tint(palette.link)
              Text(L("Sending…")).font(.caption).foregroundStyle(palette.textMuted)
            case .unconfirmed:
              Text(L("Not confirmed")).font(.caption.weight(.semibold)).foregroundStyle(palette.danger)
            }
          }
          ChatMarkdown(text: row.content).opacity(row.state == .sending ? 0.7 : 1)
          if row.state == .unconfirmed {
            Button {
              draft.retryRequested += 1
            } label: {
              Text(L("Retry")).font(.footnote.weight(.semibold)).foregroundStyle(palette.link)
                .frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }.accessibilityLabel(L("Retry sending this message"))
          }
        }
        Spacer(minLength: 0)
      }
      .padding(.horizontal, 14).padding(.vertical, 7)
      .id(row.id)
    }
  }
}
