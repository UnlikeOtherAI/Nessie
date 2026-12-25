import Foundation

enum MailOrganiseAction: String {
  case markRead = "mark_read"
  case markUnread = "mark_unread"
  case flag, unflag, archive, trash, move

  var title: String {
    switch self {
    case .markRead: return L("Mark read")
    case .markUnread: return L("Mark unread")
    case .flag: return L("Flag")
    case .unflag: return L("Unflag")
    case .archive: return L("Archive")
    case .trash: return L("Trash")
    case .move: return L("Move")
    }
  }

  /// The conversation leaves the folder it is listed in.
  var removes: Bool { self == .archive || self == .trash || self == .move }

  func apply(to thread: inout MailThreadItem) {
    switch self {
    case .markRead: thread.unread = false
    case .markUnread: thread.unread = true
    case .flag: thread.flagged = true
    case .unflag: thread.flagged = false
    case .archive, .trash, .move: break
    }
  }
}

/// Conversation ids and folder ids are local to one mailbox, so one request covers one folder of one
/// mailbox, and at most the hundred conversations the server takes.
struct MailBatch {
  let mailbox: ChatPath.MailAccountRouteRef
  let folder: String?
  let threads: [MailThreadItem]

  private struct Place: Hashable {
    let mailbox: ChatPath.MailAccountRouteRef
    let folder: String?
  }

  /// `mailbox` and `folder` are those of the list; a row of All Inboxes names its own.
  static func split(
    _ threads: [MailThreadItem], mailbox: ChatPath.MailAccountRouteRef?, folder: String?
  ) -> [MailBatch] {
    var order: [Place] = []
    var rows: [Place: [MailThreadItem]] = [:]
    for thread in threads {
      guard let owner = thread.accountRef?.routeRef ?? mailbox else { continue }
      let place = Place(mailbox: owner, folder: thread.folder ?? folder)
      if rows[place] == nil { order.append(place) }
      if rows[place]?.contains(where: { $0.id == thread.id }) != true { rows[place, default: []].append(thread) }
    }
    return order.flatMap { place -> [MailBatch] in
      let all = rows[place] ?? []
      return stride(from: 0, to: all.count, by: 100).map {
        MailBatch(mailbox: place.mailbox, folder: place.folder, threads: Array(all[$0..<min($0 + 100, all.count)]))
      }
    }
  }
}

/// What a bulk action could not do, kept so that the same action can be tried again on the same rows.
struct MailOrganiseFailure {
  let threads: [MailThreadItem]
  let action: MailOrganiseAction
  let destinations: [ChatPath.MailAccountRouteRef: String]
  /// What the server refused, or that it could not be done.
  let sentence: String

  var retryTitle: String { L("Retry") + " · " + action.title }
}

extension ChatAPI {
  /// The conversations the server says it changed. An answer can cover only a part of the request, and
  /// a conversation it does not name was not changed.
  func organiseMail(
    _ mailbox: ChatPath.MailAccountRouteRef, folder: String?, threads: [String], action: MailOrganiseAction,
    destination: String? = nil
  ) async throws -> Set<String> {
    var body: [String: Any] = ["threadIds": threads, "action": action.rawValue]
    if let folder, !folder.isEmpty { body["folder"] = folder }
    if action == .move, let destination { body["targetFolder"] = destination }
    let answer = try await get(MailEndpoint.account(mailbox) + "/threads/organise", "POST", body)
    return Set(answer["threadIds"].items.map(\.text)).subtracting(answer["failedThreadIds"].items.map(\.text))
  }

  /// Reading may be asked again when only the mail provider failed, twice, as on the web.
  func readMail(_ path: String) async throws -> ChatValue {
    for attempt in 0..<2 {
      do { return try await get(path) } catch let failure as ChatFailure
        where failure.status == 502 && failure.code == "PROVIDER_FAILED" {
        try await Task.sleep(for: .milliseconds(500 * (attempt + 1)))
      }
    }
    return try await get(path)
  }
}
