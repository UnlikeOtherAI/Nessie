import Foundation

extension ChatValue {
  var devItemKey: String { DevSync.key(self) }

  var devJSON: Any {
    switch self {
    case .object(let fields): return fields.mapValues(\.devJSON)
    case .array(let rows): return rows.map(\.devJSON)
    case .number(let number): return number
    case .string(let text): return text
    case .flag(let value): return value
    case .null: return NSNull()
    }
  }

  func devReplacing(_ values: [String: ChatValue]) -> ChatValue {
    guard case .object(let fields) = self else { return self }
    return .object(fields.merging(values) { _, next in next })
  }

  /// Save only rendered reads. A launch, approval or stop always needs a fresh response.
  var devDisplay: ChatValue {
    switch self {
    case .array(let rows): return .array(rows.map(\.devDisplay))
    case .object(let fields):
      var saved = fields
      if fields["rootNames"] != nil || fields["transcriptVersion"] != nil || fields["bridgeReady"] != nil {
        saved["restored"] = .flag(true)
      }
      for name in ["token", "credential", "proof", "ownerKey", "secret", "authorization", "screen",
                   "accessToken", "stop", "runtimeRequests", "requests"] {
        saved[name] = nil
      }
      for name in ["canSend", "canInteract", "canManage", "canShare", "canOrganize", "canEdit",
                   "canInterrupt", "canClose", "canPause", "canConfigure", "canStart",
                   "answerable", "viewerOwns"] where saved[name] != nil {
        saved[name] = .flag(false)
      }
      return .object(saved.mapValues(\.devDisplay))
    default: return self
    }
  }
}

/// A phone loses its signal often, and a computer misses an answer now and then. What was read last stays in use for a
/// moment while it is asked for again, so the page does not change under the reader.
struct DevGrace {
  static let seconds: TimeInterval = 10
  private var since: Date?

  /// Whether what was read last still stands after another miss.
  mutating func covers(_ now: Date = Date()) -> Bool {
    let first = since ?? now
    since = first
    return now.timeIntervalSince(first) < Self.seconds
  }

  mutating func end() { since = nil }
}

enum DevSync {
  static func key(_ row: ChatValue) -> String {
    row.id.isEmpty ? row["sourceThreadId"].text + ":" + row["sourceItemId"].text : row.id
  }

  static func join(_ first: [ChatValue], _ last: [ChatValue]) -> ChatValue {
    var seen = Set<String>()
    let unique = (first + last).reversed().filter { seen.insert(key($0)).inserted }
    return .array(Array(unique.reversed()))
  }

  static func prepend(_ page: ChatValue, to current: ChatValue) -> ChatValue {
    var changes: [String: ChatValue] = [
      "historyCursor": page["nextCursor"], "hasMoreHistory": page["hasMoreHistory"]
    ]
    let gaps = current["historyGaps"].items
    guard let gap = gaps.last else {
      for field in ["messages", "items"] {
        changes[field] = join(page[field].items, current[field].items)
      }
      return current.devReplacing(changes)
    }

    let field = current["items"].items.isEmpty ? "messages" : "items"
    let prefix = current[field].items.prefix { key($0) != gap[field].text }
    let olderKeys = Set(prefix.map(key))
    let connected = page[field].items.contains { olderKeys.contains(key($0)) }
    let reachedStart = !page["hasMoreHistory"].yes
    var boundary: [String: ChatValue] = [:]
    for name in ["messages", "items"] {
      let rows = current[name].items
      let split = rows.firstIndex { key($0) == gap[name].text } ?? rows.count
      let earlier = page[name].items
      changes[name] = join(Array(rows[..<split]), join(earlier, Array(rows[split...])).items)
      boundary[name] = earlier.first.map { .string(key($0)) } ?? gap[name]
    }
    if connected || reachedStart {
      changes["historyGaps"] = .array(Array(gaps.dropLast()))
      changes["historyCursor"] = gap["historyCursor"]
      changes["hasMoreHistory"] = gap["hasMoreHistory"]
    } else {
      changes["historyGaps"] = .array(Array(gaps.dropLast()) + [gap.devReplacing(boundary)])
    }
    return current.devReplacing(changes)
  }

  /// A late answer must not replace a newer list. A restarted feed counts from one again, so the
  /// computer's own clock decides; a list that carries no time is taken as it comes.
  private static func isOlder(_ list: ChatValue, than saved: ChatValue) -> Bool {
    guard list["snapshot"]["environmentId"] == saved["snapshot"]["environmentId"],
      let next = workDate(list["snapshot"]["observedAt"].text),
      let last = workDate(saved["snapshot"]["observedAt"].text),
      let incoming = Decimal(string: list["snapshotSequence"].text),
      let kept = Decimal(string: saved["snapshotSequence"].text) else { return false }
    return next < last && incoming < kept
  }

  /// Nobody can say a computer that is not answering is still working.
  private static func atRest(_ row: ChatValue) -> ChatValue {
    var values: [String: ChatValue] = ["running": .flag(false), "workingStartedAt": .null]
    if row["section"].text == "working" { values["section"] = .string("active") }
    if ["working", "preparing", "waiting"].contains(row["status"].text) { values["status"] = .string("ready") }
    return row.devReplacing(values)
  }

  /// The catalogue key for why a computer's T3 Code could not be read, from the code the server
  /// sends with its English sentence. A code with no words of its own, or no code, says the general one.
  static func bridgeReason(_ code: String) -> String {
    let words = [
      "bridge_unavailable": "unavailable", "t3_offline": "offline", "disabled": "disabled",
      "bridge_timeout": "timeout", "bridge_busy": "busy", "bridge_disconnected": "changed", "not_found": "missing"
    ]
    return "native.bridge." + (words[code] ?? "failed")
  }

  /// One T3 session's own address, without its history, items or actions.
  static func isSession(_ path: String) -> Bool {
    guard let start = path.range(of: "/t3-sessions/") else { return false }
    return !path[start.upperBound...].contains("/")
  }

  /// Which model catalogue came with a session, or nothing when it has none.
  static func heldCatalog(_ detail: ChatValue) -> String {
    detail["catalog"] == .null ? "" : detail["catalogKey"].text
  }

  static func refresh(_ prior: ChatValue?, _ next: ChatValue, path: String) -> ChatValue {
    guard let prior else { return next }
    if path.hasSuffix("/log") {
      let older = prior["entries"].items
      let entries = next["entries"].items
      guard !next["olderCursor"].text.isEmpty, let first = entries.first,
        let overlap = older.firstIndex(where: { $0.id == first.id }),
        prior["session"].id == next["session"].id else { return next }
      return next.devReplacing(["olderCursor": prior["olderCursor"],
                                "entries": join(Array(older.prefix(overlap)), entries)])
    }
    if path.hasSuffix("/transcript") {
      let events = prior["cursor"].count <= next["cursor"].count
        ? prior["events"].items.filter { $0["seq"].count > next["oldest"].count } : []
      let seen = events.last?["seq"].count ?? next["oldest"].count
      return next.devReplacing(["events": .array(events + next["events"].items.filter { $0["seq"].count > seen })])
    }
    if path.contains("/machines/t3-sessions") {
      return .array(next.items.map { list in
        // The last known sessions stay until the computer reports again, as in T3 Code.
        guard list["enabled"].yes, !list["serviceOnly"].yes,
          let previous = prior.items.first(where: { $0["executorId"] == list["executorId"] }),
          previous["enabled"].yes, !previous["serviceOnly"].yes, previous["snapshot"] != .null,
          list["snapshot"] == .null || isOlder(list, than: previous) else { return list }
        let online = list["available"].yes
        let saved = previous["snapshot"].devDisplay
        let snapshot = online ? saved : saved.devReplacing(["rows": .array(saved["rows"].items.map(atRest))])
        return list.devReplacing(["snapshot": snapshot, "refreshing": .flag(online),
                                  "snapshotSequence": previous["snapshotSequence"],
                                  "snapshotRevision": previous["snapshotRevision"]])
      })
    }
    guard path.contains("/t3-sessions/"), prior["environmentId"] != .null,
      prior["environmentId"] == next["environmentId"], prior["threadId"] == next["threadId"] else { return next }
    var kept = ["expandedItems": prior["expandedItems"]]
    if next["catalog"] == .null, next["catalogKey"] != .null, next["catalogKey"] == prior["catalogKey"] {
      kept["catalog"] = prior["catalog"]
    }
    let next = next.devReplacing(kept)
    if !next["bridgeReady"].yes, !next["bridgeError"].text.isEmpty, next["messages"].items.isEmpty {
      return prior.devDisplay.devReplacing(["bridgeReady": .flag(false), "runs": .array([]),
                                             "bridgeError": next["bridgeError"],
                                            "bridgeErrorCode": next["bridgeErrorCode"]])
    }
    if next["snapshotSequence"] != .null, prior["snapshotSequence"].count > next["snapshotSequence"].count {
      return prior.devDisplay
    }
    let field = next["items"].items.isEmpty ? "messages" : "items"
    guard next["hasMoreHistory"].yes, let first = next[field].items.first else { return next }
    if !prior[field].items.isEmpty, !prior[field].items.contains(where: { key($0) == key(first) }) {
      var gap: [String: ChatValue] = [
        "historyCursor": prior["historyCursor"], "hasMoreHistory": prior["hasMoreHistory"]
      ]
      var merged: [String: ChatValue] = [:]
      for name in ["messages", "items"] {
        gap[name] = next[name].items.first.map { .string(key($0)) } ?? .null
        merged[name] = join(prior[name].items, next[name].items)
      }
      merged["historyGaps"] = .array(prior["historyGaps"].items + [.object(gap)])
      return next.devReplacing(merged)
    }
    guard !prior[field].items.isEmpty else { return next }
    var merged: [String: ChatValue] = [
      "historyCursor": prior["historyCursor"], "hasMoreHistory": prior["hasMoreHistory"],
      "historyGaps": prior["historyGaps"]
    ]
    for name in ["messages", "items"] {
      let latest = next[name].items
      if let start = latest.first, let index = prior[name].items.firstIndex(where: { key($0) == key(start) }) {
        merged[name] = join(Array(prior[name].items.prefix(index)), latest)
      }
    }
    return next.devReplacing(merged)
  }
}

/// Extra pages stay inside the thread's access boundary. A changed work cursor invalidates
/// the old range. Never duplicate a row already supplied by the primary timeline.
enum DevExpanded {
  static func workCursor(_ row: ChatValue, _ extra: ChatValue) -> String {
    let cursor = row["item"]["deferredWork"]["cursor"].text
    return !cursor.isEmpty && extra["initial"].text == cursor ? extra["next"].text : cursor
  }

  static func rows(_ detail: ChatValue) -> [ChatValue] {
    let primary = detail["items"].items
    let extras = detail["expandedItems"]
    guard extras != .null else { return primary }
    var known = Set(primary.map(DevSync.key))
    var result: [ChatValue] = []
    for row in primary {
      let extra = extras[DevSync.key(row)]
      let work = row["item"]["deferredWork"]
      result.append(row)
      if !work["cursor"].text.isEmpty && work["cursor"] == extra["initial"] {
        result += extra["rows"].items.filter { known.insert(DevSync.key($0)).inserted }
      }
    }
    return result
  }

  static func apply(_ response: ChatValue, row: ChatValue, cursor: String, to detail: ChatValue) -> ChatValue {
    var values: [String: ChatValue] = [:]
    if case .object(let fields) = detail["expandedItems"] { values = fields }
    let key = DevSync.key(row)
    var extra: [String: ChatValue] = [:]
    if case .object(let fields) = values[key] { extra = fields }
    if cursor.isEmpty {
      guard response["item"].id == row["sourceItemId"].text else { return detail }
      extra["body"] = response["item"]
    } else {
      let work = row["item"]["deferredWork"]
      let previous = extra["initial"] == work["cursor"] ? extra["rows"]?.items ?? [] : []
      let page = response["items"].items.filter { entry in
        let ordinal = entry["item"]["ordinal"]
        return entry["sourceThreadId"] == row["sourceThreadId"] && ordinal != .null &&
          ordinal.count >= row["item"]["ordinal"].count && ordinal.count <= work["lastOrdinal"].count
      }
      extra["initial"] = work["cursor"]
      extra["next"] = response["nextCursor"]
      extra["rows"] = .array(DevSync.join(page, previous).items.sorted {
        $0["item"]["ordinal"].count < $1["item"]["ordinal"].count
      })
    }
    values[key] = .object(extra)
    return detail.devReplacing(["expandedItems": .object(values)])
  }
}
