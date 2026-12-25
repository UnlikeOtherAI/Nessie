import Foundation

/// What a list last said of each conversation. The conversation itself does not tell whether it is
/// flagged or unread. Held in memory for the signed-in person only, and never written down.
@MainActor
enum MailListedRows {
  private static var owner = ""
  private static var rows: [String: MailThreadItem] = [:]

  private static func key(_ mailbox: ChatPath.MailAccountRouteRef, _ thread: String) -> String {
    [mailbox.source, mailbox.accountID, thread].joined(separator: "|")
  }

  private static func enter(_ api: ChatAPI) {
    let person = api.owner + "|" + api.teamID
    guard person != owner else { return }
    owner = person
    rows = [:]
  }

  /// A row of one mailbox's own list does not name the mailbox.
  static func note(_ listed: [MailThreadItem], in open: ChatPath.MailAccountRouteRef?, _ api: ChatAPI) {
    enter(api)
    if rows.count > 2000 { rows = [:] }
    for row in listed { if let mailbox = row.accountRef?.routeRef ?? open { rows[key(mailbox, row.id)] = row } }
  }

  static func row(_ mailbox: ChatPath.MailAccountRouteRef, _ thread: String, _ api: ChatAPI) -> MailThreadItem? {
    enter(api)
    return rows[key(mailbox, thread)]
  }

  static func apply(
    _ action: MailOrganiseAction, _ mailbox: ChatPath.MailAccountRouteRef, _ thread: String, _ api: ChatAPI
  ) {
    enter(api)
    guard var row = rows[key(mailbox, thread)] else { return }
    action.apply(to: &row)
    rows[key(mailbox, thread)] = row
  }
}
