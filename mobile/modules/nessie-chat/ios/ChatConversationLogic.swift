import CoreGraphics
import Foundation

enum ChatMessageChange {
  static func allowed(_ id: String, in rows: [ChatValue], readOnly: Bool) -> Bool {
    !readOnly && rows.contains { $0.id == id && !$0["restricted"].yes && $0["deletedAt"] == .null }
  }
}

struct JumpRequest: Equatable {
  let id: String
  let serial: Int

  func isCurrent(_ selection: JumpRequest?) -> Bool {
    !Task.isCancelled && self == selection
  }
}

enum ChatTranscriptRead {
  static func isRoot(_ id: String, parent: ChatValue?) -> Bool {
    guard let parent else { return false }
    return parent.id == id && parent["rootMessageId"].text.isEmpty
  }

  static func latest(_ rows: [ChatValue], parent: ChatValue?, root: String?) -> String? {
    if let root, !isRoot(root, parent: parent) || parent?["restricted"].yes == true { return nil }
    func readable(_ row: ChatValue) -> Bool {
      !row["requiresConfirmation"].yes && !row["restricted"].yes
        && row["deletedAt"].text.isEmpty && row["role"].text != "system"
    }
    if let row = rows.last(where: readable) { return row.id }
    if let parent, readable(parent) { return root }
    return nil
  }

  static func body(root: String?, latest: String, continuing: Bool) -> [String: Any] {
    var body: [String: Any] = [:]
    if let root {
      body["rootMessageId"] = root
      body["lastReadMessageId"] = latest
    }
    if continuing { body["preserveUnreadMarks"] = true }
    return body
  }
}

/// Normalized thought-log chunk across `/thinking` snapshots and live SSE deltas.
struct ChatThoughtLogEntry: Equatable, Hashable, Identifiable {
  let id: String
  var kind: String
  var text: String
}

/// Render-ready block produced by coalescing adjacent reasoning flushes.
struct ChatThoughtBlock: Equatable, Identifiable {
  let id: String
  let kind: String
  let text: String
}

enum ChatThoughtLogMerger {
  /// Compares numeric BigInt chunk IDs numerically while falling back to lexical order.
  static func compareChunkIDs(_ lhs: String, _ rhs: String) -> ComparisonResult {
    let a = lhs.trimmingCharacters(in: .whitespacesAndNewlines)
    let b = rhs.trimmingCharacters(in: .whitespacesAndNewlines)
    let isDigits: (String) -> Bool = { s in
      !s.isEmpty && s.unicodeScalars.allSatisfy { $0.value >= 48 && $0.value <= 57 }
    }
    if isDigits(a), isDigits(b) {
      let strippedA = String(a.drop { $0 == "0" })
      let strippedB = String(b.drop { $0 == "0" })
      let na = strippedA.isEmpty ? "0" : strippedA
      let nb = strippedB.isEmpty ? "0" : strippedB
      if na.count != nb.count {
        return na.count < nb.count ? .orderedAscending : .orderedDescending
      }
      return na.compare(nb)
    }
    return a.compare(b)
  }

  /// Merges local live/seeded thought chunks with `/thinking` entries without dropping live lines.
  static func merge(base: [ChatThoughtLogEntry], incoming: [ChatThoughtLogEntry]) -> [ChatThoughtLogEntry] {
    var result: [ChatThoughtLogEntry] = []
    var indexByID: [String: Int] = [:]

    func fold(_ entries: [ChatThoughtLogEntry]) {
      for entry in entries {
        if !entry.id.isEmpty, let existing = indexByID[entry.id] {
          let trimmedIncoming = entry.text.trimmingCharacters(in: .whitespacesAndNewlines)
          if !trimmedIncoming.isEmpty || entry.kind == "tool" {
            let resolvedKind = entry.kind.isEmpty ? result[existing].kind : entry.kind
            result[existing] = ChatThoughtLogEntry(id: entry.id, kind: resolvedKind, text: entry.text)
          }
          continue
        }
        if !entry.id.isEmpty {
          indexByID[entry.id] = result.count
        }
        result.append(entry)
      }
    }

    fold(base)
    fold(incoming)

    if !result.isEmpty && result.allSatisfy({ !$0.id.isEmpty }) {
      result.sort { compareChunkIDs($0.id, $1.id) == .orderedAscending }
    }
    return result
  }

  /// Coalesces consecutive `reasoning` chunks into single readable passages while keeping tools, status, and messages intact.
  static func blocks(from entries: [ChatThoughtLogEntry]) -> [ChatThoughtBlock] {
    var result: [ChatThoughtBlock] = []
    var reasoningBuffer = ""
    var reasoningKey: String?

    func flushReasoning() {
      guard let key = reasoningKey else { return }
      let trimmed = reasoningBuffer.trimmingCharacters(in: .whitespacesAndNewlines)
      if !trimmed.isEmpty {
        result.append(ChatThoughtBlock(id: "reasoning-\(key)", kind: "reasoning", text: trimmed))
      }
      reasoningBuffer = ""
      reasoningKey = nil
    }

    for (index, entry) in entries.enumerated() {
      let key = entry.id.isEmpty ? "index-\(index)" : entry.id
      if entry.kind == "reasoning" {
        if reasoningKey == nil { reasoningKey = key }
        reasoningBuffer += entry.text
        continue
      }
      flushReasoning()
      let trimmed = entry.text.trimmingCharacters(in: .whitespacesAndNewlines)
      if entry.kind == "message" {
        result.append(ChatThoughtBlock(id: "message-\(key)", kind: "message", text: trimmed))
      } else if !trimmed.isEmpty {
        result.append(ChatThoughtBlock(id: "\(entry.kind)-\(key)", kind: entry.kind, text: trimmed))
      }
    }
    flushReasoning()
    return result
  }
}

enum ChatTranscriptScrollMath {
  static func clampedOffsetY(
    offsetY: CGFloat,
    contentHeight: CGFloat,
    viewportHeight: CGFloat,
    topInset: CGFloat = 0,
    bottomInset: CGFloat = 0
  ) -> CGFloat {
    let minY = -topInset
    let maxY = max(minY, contentHeight - viewportHeight + bottomInset)
    return min(max(offsetY, minY), maxY)
  }

  static func isNearBottom(
    offsetY: CGFloat,
    contentHeight: CGFloat,
    viewportHeight: CGFloat,
    topInset: CGFloat = 0,
    bottomInset: CGFloat = 0,
    threshold: CGFloat = 72
  ) -> Bool {
    let minY = -topInset
    let maxY = max(minY, contentHeight - viewportHeight + bottomInset)
    return (maxY - offsetY) <= threshold
  }

  static func restoredOffsetY(
    wasPinnedToBottom: Bool,
    savedOffsetY: CGFloat,
    contentHeight: CGFloat,
    viewportHeight: CGFloat,
    topInset: CGFloat = 0,
    bottomInset: CGFloat = 0
  ) -> CGFloat {
    let minY = -topInset
    let maxY = max(minY, contentHeight - viewportHeight + bottomInset)
    if wasPinnedToBottom { return maxY }
    return min(max(savedOffsetY, minY), maxY)
  }
}

// Display order is independent of the send time used by history and read receipts.
extension ChatValue {
  var replyStartedAt: String {
    self["role"].text == "assistant" ? self["metadata"]["replyStartedAt"].text : ""
  }

  var transcriptTime: String { replyStartedAt.isEmpty ? self["createdAt"].text : replyStartedAt }
}
