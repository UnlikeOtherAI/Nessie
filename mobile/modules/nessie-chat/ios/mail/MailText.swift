import Foundation

/// The web's `mailConnections` words, in the person's language.
func mailText(_ key: String) -> String { localizedText(key, table: "ClientsMail") }

func mailText(_ key: String, _ values: CVarArg...) -> String {
  String(format: localizedText(key, table: "ClientsMail"), arguments: values)
}

/// The addresses a mailbox is read, written and set up at.
enum MailEndpoint {
  static let accounts = "/api/v1/comms/mail/accounts"

  static func account(_ ref: ChatPath.MailAccountRouteRef) -> String {
    accounts + "/" + ChatPath.encodedRouteSegment(ref.source) + "/" + ChatPath.encodedRouteSegment(ref.accountID)
  }

  static func thread(_ ref: ChatPath.MailAccountRouteRef, _ thread: String, folder: String?) -> String {
    withFolder(account(ref) + "/threads/" + ChatPath.encodedRouteSegment(thread), folder)
  }

  static func withFolder(_ path: String, _ folder: String?) -> String {
    guard let folder, !folder.isEmpty else { return path }
    return query(path, [URLQueryItem(name: "folder", value: folder)])
  }

  static func query(_ path: String, _ items: [URLQueryItem]) -> String {
    var components = URLComponents()
    components.percentEncodedPath = path
    ChatPath.setFormQuery(items, on: &components)
    return components.string ?? path
  }

  static func sendAction(_ id: String) -> String {
    "/api/v1/comms/mail/send-actions/" + ChatPath.encodedRouteSegment(id)
  }

  /// Where a mailbox is reconnected or switched on: a shared one belongs to the team's connections.
  static func settings(source: String, id: String, shared: Bool) -> String {
    let mailbox = source == "mailbox"
    return (mailbox && shared ? "/admin/connections/" : "/settings/accounts/")
      + (mailbox ? "mailbox:" : "comms:") + ChatPath.encodedRouteSegment(id)
  }
}

extension MailAccountItem {
  var fullLabel: String { displayLabel == address ? address : displayLabel + " · " + address }
  var settingsPath: String { MailEndpoint.settings(source: source, id: id, shared: scope == "shared") }

  enum Problem { case reconnect, off, noAccess }

  /// Why a mailbox cannot be read, as the web's `mailboxProblem`.
  var problem: Problem? {
    if canRead { return nil }
    switch status {
    case "needs_reauthorization": return .reconnect
    case "disabled": return .off
    default: return .noAccess
    }
  }
}

extension MailAccountItem.Problem {
  var status: String {
    switch self {
    case .reconnect: return mailText("mail.statusReconnect")
    case .off: return mailText("mail.statusDisabled")
    case .noAccess: return mailText("mail.statusNoAccess")
    }
  }

  var sentence: String {
    switch self {
    case .reconnect: return mailText("mail.needReconnect")
    case .off: return mailText("mail.accessOff")
    case .noAccess: return mailText("mail.unavailable")
    }
  }

  var action: String {
    self == .reconnect ? mailText("mail.reconnect") : mailText("mail.checkMailboxSettings")
  }
}

/// What became of a send, as the person reads it. It never says an email failed: only that it is on its way,
/// gone, or not confirmed.
enum MailSendWords {
  static func sentence(_ state: String, waits: Bool) -> String {
    switch state {
    case "sent": return mailText("compose.sent")
    case "held": return mailText("compose.queued")
    case "sending": return mailText(waits ? "compose.queued" : "compose.checking")
    case "dispatching": return mailText("compose.delivering")
    case "checking": return mailText("compose.checking")
    case "updating": return mailText("compose.restoring")
    case "update_unknown": return mailText("compose.updateUnconfirmed")
    case "discarded": return mailText("mail.draftGone")
    default: return mailText("compose.deliveryUnconfirmed")
    }
  }

  static func countdown(to deadline: Date, from now: Date) -> String {
    mailText("compose.sendingCountdown", String(Int(deadline.timeIntervalSince(now).rounded(.up))))
  }
}
