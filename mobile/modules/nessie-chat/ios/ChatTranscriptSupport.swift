import SwiftUI

extension ChatValue {
  /// The webhook that posted this message, named as it was named then. A message carries it only
  /// when neither a person nor an agent wrote it.
  var webhookSender: String? {
    guard self["userId"].text.isEmpty, self["agentId"].text.isEmpty else { return nil }
    let hook = self["metadata"]["channelWebhook"]
    guard UUID(uuidString: hook["webhookId"].text) != nil, case .string(let name) = hook["name"] else { return nil }
    return name
  }

  /// The number or address a passive text message came from.
  var smsSender: String? {
    guard self["userId"].text.isEmpty, self["agentId"].text.isEmpty,
      self["metadata"]["personalSmsPassive"].yes else { return nil }
    let address = self["metadata"]["personalSmsSenderAddress"].text
    return address.isEmpty ? nil : address
  }

  /// How often a recurring watch has looked, on the one message it keeps rewriting.
  var watchNote: String? {
    let watch = self["metadata"]["watchStatus"]
    guard watch["runCount"] != .null, let at = chatDate(watch["lastRunAt"].text) else { return nil }
    return String(format: L("message.checkedLast"), String(watch["runCount"].count), ChatTranscript.clock(at))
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
  case stream(ChatLiveRun)

  var id: String {
    switch self {
    case .day(let id, _): id
    case .unread: "unread"
    case .message(let message): message.id
    case .stream(let run): "stream:" + run.id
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
    _ rows: [ChatValue], unreadAnchor: String?, visible: (ChatValue) -> Bool,
    runs: [ChatLiveRun] = [], calendar: Calendar = .current
  ) -> [ChatTranscriptItem] {
    let shown = rows.filter(visible).sorted { $0.transcriptTime < $1.transcriptTime }
    var replies = runs.filter { !$0.text.isEmpty }.sorted { $0.replyStartedAt > $1.replyStartedAt }
    let lastLive = shown.lastIndex { !$0.isDeleted }
    var items: [ChatTranscriptItem] = []
    var day: Date?
    for (index, message) in shown.enumerated() {
      if message.isDeleted && (lastLive.map { index > $0 } ?? true) { continue }
      while let run = replies.last, !run.replyStartedAt.isEmpty, run.replyStartedAt < message.transcriptTime {
        items.append(.stream(run))
        replies.removeLast()
      }
      if let date = chatDate(message.transcriptTime) {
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
    items.append(contentsOf: replies.reversed().map(ChatTranscriptItem.stream))
    return items
  }

  /// A folded day keeps its divider and hides what was said under it.
  static func folding(_ items: [ChatTranscriptItem], days: Set<String>) -> [ChatTranscriptItem] {
    var folded = false
    return items.filter { item in
      switch item {
      case .day(let id, _):
        folded = days.contains(id)
        return true
      case .stream: return true
      default: return !folded
      }
    }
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
    cache.totalCostLimit = 8 * 1024 * 1024
    return cache
  }()
  private var missing: [String: Date] = [:]
  private var inflight: [String: Task<UIImage?, Never>] = [:]
  private var cacheGeneration = 0
  /// How often the person replaced their own picture in this run, as the pictures here know it.
  private var revision = 0
  private var memoryObserver: NSObjectProtocol?

  private init() {
    memoryObserver = NotificationCenter.default.addObserver(
      forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
    ) { [weak self] _ in
      Task { @MainActor [weak self] in self?.clear() }
    }
  }

  func clear() {
    cacheGeneration += 1
    cache.removeAllObjects()
    missing.removeAll()
    inflight.removeAll()
  }

  /// The first path that answers with a picture. A 404 from the profile relay means "none held",
  /// so the next source is tried; the answer is remembered for a few minutes. A higher `revision`
  /// than before says that the person has another picture now, at the same path.
  func image(_ api: ChatAPI, paths: [String], revision: Int = 0) async -> UIImage? {
    if revision > self.revision {
      self.revision = revision
      clear()
    }
    for path in paths {
      if let image = await load(api, path) { return image }
      if Task.isCancelled { return nil }
    }
    return nil
  }

  private func load(_ api: ChatAPI, _ path: String) async -> UIImage? {
    let generation = cacheGeneration
    let key = api.generation + ":" + path
    if let hit = cache.object(forKey: key as NSString) { return hit }
    if let when = missing[key], Date().timeIntervalSince(when) < 300 { return nil }
    let task: Task<UIImage?, Never>
    if let running = inflight[key] {
      task = running
    } else {
      task = Task { () -> UIImage? in
        guard let data = try? await api.bytes(path), !data.isEmpty, data.count <= 5 * 1024 * 1024 else { return nil }
        let svg = data.prefix(2048).range(of: Data("<svg".utf8)) != nil
        let type = svg ? "image/svg+xml" : "image/png"
        return ChatAvatarImages.decode(data, type)
      }
      inflight[key] = task
    }
    let image = await task.value
    if generation == cacheGeneration { inflight.removeValue(forKey: key) }
    guard api.isActive else { return nil }
    guard generation == cacheGeneration else { return image }
    if let image {
      cache.setObject(image, forKey: key as NSString, cost: ChatAvatarImages.pixelCost(image))
    } else {
      if missing.count >= 256 {
        let now = Date()
        missing = missing.filter { now.timeIntervalSince($0.value) < 300 }
        if missing.count >= 256 { missing.removeAll(keepingCapacity: true) }
      }
      missing[key] = Date()
    }
    return image
  }
}
