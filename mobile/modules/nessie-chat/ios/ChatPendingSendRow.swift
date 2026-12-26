import NessieUI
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

  private var meUser: ChatValue {
    (api.preparedDirectory ?? ChatSeeds.shared.directory(api.generation))?.me["user"] ?? .null
  }

  private var author: String {
    let name = meUser["displayName"].text
    return name.isEmpty ? L("Member") : name
  }

  private var authorIdentity: ChatIdentity {
    var identity = ChatIdentity(
      name: author, userID: api.userID, uoaSub: meUser["uoaSub"].text,
      attachment: meUser["avatarAttachmentId"].text,
      remote: meUser["avatarUrl"].text.hasPrefix("https://") ? meUser["avatarUrl"].text : "")
    if identity.remote.isEmpty, palette.values["photoUserId"] == api.userID,
      let published = palette.values["userPhoto"], !published.isEmpty
    {
      identity.remote = published
    }
    return identity
  }

  var body: some View {
    if let row = ChatSendReconciliation.pendingRow(
      attempt: draft.attempt, sending: draft.sending, transcript: transcript, userID: api.userID)
    {
      HStack(alignment: .top, spacing: 10) {
        if !palette.bubbles { ChatAuthorAvatar(api: api, identity: authorIdentity, size: 34) }
        VStack(alignment: palette.bubbles ? .trailing : .leading, spacing: 5) {
          HStack(alignment: .firstTextBaseline, spacing: 6) {
            if !palette.bubbles { Text(author).font(.subheadline.bold()).foregroundStyle(palette.text) }
            switch row.state {
            case .sending:
              ProgressView().controlSize(.mini).tint(palette.link)
              Text(L("Sending…")).font(.caption).foregroundStyle(palette.textMuted)
            case .unconfirmed:
              Text(L("Not confirmed")).font(.caption.weight(.semibold)).foregroundStyle(palette.danger)
            }
          }
          Group {
            if palette.bubbles {
              NessieBubble(isMine: true) {
                ChatMarkdown(text: row.content).environmentObject(palette.onBubble)
              }
              .frame(maxWidth: .infinity, alignment: .trailing)
            } else {
              ChatMarkdown(text: row.content)
            }
          }
          .opacity(row.state == .sending ? 0.7 : 1)
          if row.state == .unconfirmed {
            Button {
              draft.retryRequested += 1
            } label: {
              Text(L("Retry")).font(.footnote.weight(.semibold)).foregroundStyle(palette.link)
                .frame(minHeight: 44, alignment: .leading).contentShape(Rectangle())
            }.accessibilityLabel(L("Retry sending this message"))
          }
        }
        if !palette.bubbles { Spacer(minLength: 0) }
      }
      .padding(.horizontal, palette.bubbles ? 20 : 14).padding(.vertical, 7)
      .id(row.id)
    }
  }
}
