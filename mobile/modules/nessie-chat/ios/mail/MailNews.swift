import Foundation

/// What an event of the person's stream says about their mail. Every other event is nil.
struct MailNews {
  /// Nil when the stream lost its place, so anything may have changed.
  let mailbox: ChatPath.MailAccountRouteRef?
  /// The person may no longer open this mailbox.
  let accessEnded: Bool
  /// Mail came, went or was sent. A new count or state of the mailbox leaves its conversations as they are.
  let changesConversations: Bool

  init?(_ event: String, _ data: ChatValue) {
    if event == "realtime.gap" {
      mailbox = nil
      accessEnded = false
      changesConversations = true
      return
    }
    guard ["mail.changed", "mail.account.updated", "mail.send.settled"].contains(event),
      !data["source"].text.isEmpty, !data["accountId"].text.isEmpty else { return nil }
    mailbox = ChatPath.MailAccountRouteRef(source: data["source"].text, accountID: data["accountId"].text)
    accessEnded = event == "mail.changed" && data["accessEnded"].yes
    changesConversations = event != "mail.account.updated"
  }

  /// All Inboxes is concerned by every mailbox.
  func concerns(_ open: ChatPath.MailAccountRouteRef?) -> Bool {
    mailbox == nil || open == nil || mailbox == open
  }
}
