import SwiftUI

/// A conversation address: `/channels/<room>/threads/<thread>/replies/<root>`, optionally followed by
/// `?message=<id>` to open at one message. The query is never part of an address segment.
enum ChatPath {
  static func parts(_ path: String) -> [String] {
    let address = path.split(separator: "?", maxSplits: 1, omittingEmptySubsequences: false).first ?? ""
    return address.split(separator: "/").map(String.init)
  }

  static func query(_ path: String, _ name: String) -> String? {
    URLComponents(string: path)?.queryItems?.first { $0.name == name }?.value
  }

  /// The message a link asks to open at, when it is one.
  static func message(_ path: String) -> String? {
    query(path, "message").flatMap { UUID(uuidString: $0) == nil ? nil : $0 }
  }
}

extension ChatValue {
  /// The webhook that posted this message, named as it was named then. A message carries it only
  /// when neither a person nor an agent wrote it.
  var webhookSender: String? {
    guard self["userId"].text.isEmpty, self["agentId"].text.isEmpty else { return nil }
    let hook = self["metadata"]["channelWebhook"]
    guard UUID(uuidString: hook["webhookId"].text) != nil, case .string(let name) = hook["name"] else { return nil }
    return name
  }

  /// The run a budget-stop notice can continue: continuable, with a checkpoint to resume from.
  var continuableRun: String? {
    let stop = self["metadata"]["runStop"]
    guard stop["continuable"].yes, !stop["checkpointId"].text.isEmpty, !stop["runId"].text.isEmpty,
      !stop["stopReason"].text.isEmpty
    else { return nil }
    return stop["runId"].text
  }

  /// The failed run whose request a notice can start again.
  var restartableRun: String? {
    let restart = self["metadata"]["runRestart"]
    guard restart["restartable"].yes, !restart["runId"].text.isEmpty else { return nil }
    return restart["runId"].text
  }

  /// A copy of a reply into the channel names the thread it came from.
  var broadcastRoot: String? {
    let root = self["metadata"]["replyBroadcast"]["rootMessageId"].text
    return root.isEmpty ? nil : root
  }

  var isDeleted: Bool { self["deletedAt"] != .null }
}

/// What the transcript draws, in order: day dividers, the unread divider, messages, and the
/// small marks left by deleted messages that still have messages after them.
enum ChatTranscriptItem: Identifiable {
  case day(id: String, label: String)
  case unread
  case message(ChatValue)
  case tombstone(ChatValue)

  var id: String {
    switch self {
    case .day(let id, _): id
    case .unread: "unread"
    case .message(let message): message.id
    case .tombstone(let message): "deleted:" + message.id
    }
  }
}

enum ChatTranscript {
  /// Days are the viewer's own: a message sent at 23:30 UTC belongs to the evening or to the next
  /// morning depending on where its reader is.
  static func dayLabel(_ date: Date, now: Date = Date(), calendar: Calendar = .current) -> String {
    if calendar.isDate(date, inSameDayAs: now) { return L("Today") }
    if let yesterday = calendar.date(byAdding: .day, value: -1, to: now),
      calendar.isDate(date, inSameDayAs: yesterday)
    {
      return L("Yesterday")
    }
    let style = Date.FormatStyle(
      date: .abbreviated, time: .omitted, locale: chatLocale(), calendar: calendar,
      timeZone: calendar.timeZone)
    return date.formatted(style)
  }

  static func clock(_ date: Date) -> String {
    let style = Date.FormatStyle(
      date: .omitted, time: .shortened, locale: chatLocale(), calendar: .current,
      timeZone: Calendar.current.timeZone)
    return date.formatted(style)
  }

  static func relative(_ text: String, now: Date = Date()) -> String? {
    guard let date = chatDate(text) else { return nil }
    let formatter = RelativeDateTimeFormatter()
    formatter.locale = chatLocale()
    formatter.unitsStyle = .short
    return formatter.localizedString(for: date, relativeTo: now)
  }

  static func items(
    _ rows: [ChatValue], unreadAnchor: String?, visible: (ChatValue) -> Bool, calendar: Calendar = .current
  ) -> [ChatTranscriptItem] {
    let shown = rows.filter(visible)
    let lastLive = shown.lastIndex { !$0.isDeleted }
    var items: [ChatTranscriptItem] = []
    var day: Date?
    for (index, message) in shown.enumerated() {
      if message.isDeleted && (lastLive.map { index > $0 } ?? true) { continue }
      if let date = chatDate(message["createdAt"].text) {
        let start = calendar.startOfDay(for: date)
        if start != day {
          day = start
          let id = "day:" + String(Int(start.timeIntervalSince1970))
          items.append(.day(id: id, label: dayLabel(date, calendar: calendar)))
        }
      }
      if message.id == unreadAnchor { items.append(.unread) }
      items.append(message.isDeleted ? .tombstone(message) : .message(message))
    }
    return items
  }

  /// The first message the viewer has not seen. The room reports how many are unread; the oldest
  /// of the most recent `count` messages by someone else is where reading resumes.
  static func unreadAnchor(
    _ rows: [ChatValue], count: Int, viewer: String, visible: (ChatValue) -> Bool
  ) -> String? {
    guard count > 0 else { return nil }
    let candidates = rows.filter {
      visible($0) && !$0.isDeleted && $0["userId"].text != viewer && $0["author"].id != viewer
    }
    guard !candidates.isEmpty else { return nil }
    return candidates[max(0, candidates.count - count)].id
  }
}

/// The picture of a person or an agent comes from the API with the viewer's credentials, so it
/// is fetched there, decoded once and kept for the team's session.
@MainActor
final class ChatAvatarStore {
  static let shared = ChatAvatarStore()
  private let cache: NSCache<NSString, UIImage> = {
    let cache = NSCache<NSString, UIImage>()
    cache.countLimit = 150
    return cache
  }()
  private var missing: [String: Date] = [:]
  private var inflight: [String: Task<UIImage?, Never>] = [:]

  /// The first path that answers with a picture. A 404 from the profile relay means "none held",
  /// so the next source is tried; the answer is remembered for a few minutes.
  func image(_ api: ChatAPI, paths: [String]) async -> UIImage? {
    for path in paths {
      if let image = await load(api, path) { return image }
      if Task.isCancelled { return nil }
    }
    return nil
  }

  private func load(_ api: ChatAPI, _ path: String) async -> UIImage? {
    let key = api.generation + path
    if let hit = cache.object(forKey: key as NSString) { return hit }
    if let when = missing[key], Date().timeIntervalSince(when) < 300 { return nil }
    let task: Task<UIImage?, Never>
    if let running = inflight[key] {
      task = running
    } else {
      task = Task { () -> UIImage? in
        guard let data = try? await api.bytes(path), !data.isEmpty, data.count <= 3_000_000 else { return nil }
        return await ChatAvatarImages.image(Self.uri(data))
      }
      inflight[key] = task
    }
    let image = await task.value
    inflight.removeValue(forKey: key)
    if let image {
      cache.setObject(image, forKey: key as NSString)
    } else if api.isActive {
      missing[key] = Date()
    }
    return image
  }

  private static func uri(_ data: Data) -> String {
    let head = String(decoding: data.prefix(512), as: UTF8.self)
    let type = head.contains("<svg") ? "image/svg+xml" : "image/png"
    return "data:" + type + ";base64," + data.base64EncodedString()
  }
}

/// Live state that open cards read to know they should read themselves again. A card id moves its
/// own revision; `everything` moves when something changed that names no card.
struct ChatCardRevisions: Equatable {
  var byCard: [String: Int] = [:]
  var everything = 0

  func revision(_ card: String) -> String { String(everything) + "/" + String(byCard[card] ?? 0) }

  mutating func bump(_ card: String?) {
    if let card, !card.isEmpty { byCard[card, default: 0] += 1 } else { everything += 1 }
  }
}

private struct ChatCardRevisionsKey: EnvironmentKey {
  static let defaultValue = ChatCardRevisions()
}

extension EnvironmentValues {
  var chatCardRevisions: ChatCardRevisions {
    get { self[ChatCardRevisionsKey.self] }
    set { self[ChatCardRevisionsKey.self] = newValue }
  }
}
