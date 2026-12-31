import Foundation

/// What the bell says about an email that came back or did not leave. It is
/// the sender's own, so it names the address that failed and says why.
enum MailDeliveryAlert {
  static func sentence(_ mail: ChatValue) -> String {
    guard mail != .null else { return L("An email you sent needs your attention") }
    let account = mail["account"].text
    let recipient = mail["recipient"].text
    let reason = Self.reason(mail["reason"].text)
    switch mail["outcome"].text {
    case "unknown":
      return recipient.isEmpty
        ? String(
          format: L("We can’t tell whether an email from %@ was sent. Check the Sent folder before sending it again."),
          account)
        : String(
          format: L(
            "We can’t tell whether an email from %@ to %@ was sent. Check the Sent folder before sending it again."),
          account, recipient)
    case "not_sent":
      return recipient.isEmpty
        ? String(format: L("An email from %@ wasn’t sent: %@."), account, reason)
        : String(format: L("An email from %@ to %@ wasn’t sent: %@."), account, recipient, reason)
    default:
      return recipient.isEmpty
        ? String(format: L("An email from %@ came back: %@."), account, reason)
        : String(format: L("An email from %@ to %@ came back: %@."), account, recipient, reason)
    }
  }

  /// Why an email came back or did not leave, as a clause: the composer says it too.
  static func reason(_ code: String) -> String {
    switch code {
    case "address_not_found": L("the address doesn’t exist")
    case "domain_not_found": L("the domain can’t receive email")
    case "mailbox_full": L("the recipient’s mailbox is full")
    case "message_too_large": L("the email is too large")
    case "blocked": L("a mail server blocked it")
    case "gave_up": L("the recipient’s mail server couldn’t be reached")
    case "draft_changed": L("its draft was changed or deleted before it left")
    case "sign_in": L("the mailbox couldn’t sign in")
    case "server_unreachable": L("the mail server didn’t respond")
    case "access_ended": L("you can no longer send from this mailbox")
    default: L("the mail server refused it")
    }
  }
}
