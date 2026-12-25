import Foundation
import NessieUI

/// How the parts of a version being published are sorted, named and marked.
enum AdminAgentPublishItem {
  enum Group: CaseIterable {
    case listing, instructions, documents, learned, checklists, schedules

    var kinds: [String] {
      switch self {
      case .listing: return ["listing"]
      case .instructions: return ["identity", "working_rules"]
      case .documents: return ["document"]
      case .learned: return ["memory"]
      case .checklists: return ["checklist"]
      case .schedules: return ["schedule"]
      }
    }

    var title: String {
      switch self {
      case .listing: return adminText("agentStore.publish.groupListing")
      case .instructions: return adminText("agentStore.publish.groupInstructions")
      case .documents: return adminText("agentStore.publish.groupDocuments")
      case .learned: return adminText("agentStore.publish.groupLearned")
      case .checklists: return adminText("agentStore.publish.groupChecklists")
      case .schedules: return adminText("agentStore.publish.groupSchedules")
      }
    }
  }

  /// What a part asks of its publisher, the most pressing first.
  enum Mark: Int {
    case fix, unprepared, decide, busy, clean, excluded

    var label: String {
      switch self {
      case .fix: return adminText("agentStore.publish.markFix")
      case .unprepared: return adminText("agentStore.publish.markUnprepared")
      case .decide: return adminText("agentStore.publish.markDecide")
      case .busy: return adminText("agentStore.publish.markBusy")
      case .clean: return adminText("agentStore.publish.markClean")
      case .excluded: return adminText("agentStore.publish.markExcluded")
      }
    }

    var icon: NessieIconName {
      switch self {
      case .fix, .unprepared: return .circleAlert
      case .decide: return .circleHelp
      case .busy: return .clock
      case .clean: return .checkCircle
      case .excluded: return .minus
      }
    }

    var tone: NessieTone {
      switch self {
      case .fix, .unprepared: return .danger
      case .decide: return .warning
      case .clean: return .success
      case .busy, .excluded: return .neutral
      }
    }
  }

  static func editable(_ version: ChatValue) -> Bool {
    ["draft", "changes_requested"].contains(version["status"].text)
  }

  static func title(_ item: ChatValue) -> String {
    item["kind"].text == "listing" ? adminText("agentStore.publish.listingItemTitle") : item["title"].text
  }

  static func mark(_ item: ChatValue) -> Mark {
    if !item["included"].yes { return .excluded }
    switch item["state"].text {
    case "pending", "checking": return .busy
    case "unprepared": return .unprepared
    default: break
    }
    let findings = item["findings"].items
    if findings.contains(where: { $0["requirement"].text == "fix" }) { return .fix }
    let undecided = findings.contains { $0["requirement"].text == "decide" && $0["decision"] == .null }
    return undecided ? .decide : .clean
  }

  static func ordered(_ items: [ChatValue]) -> [ChatValue] {
    items.sorted {
      let first = mark($0).rawValue
      let second = mark($1).rawValue
      return first == second ? $0["position"].count < $1["position"].count : first < second
    }
  }

  /// How many names, numbers and links were taken out.
  static func removed(_ value: ChatValue) -> Int {
    ["people", "organisations", "links", "numbers", "other"].reduce(0) { $0 + value["removed"][$1].count }
  }

  /// Changes whenever the part has to be read again.
  static func revision(_ item: ChatValue) -> String {
    let findings = item["findings"].items.map { $0.id + ($0["decision"] == .null ? "" : ":kept") }
    let facts = [item["state"].text, item["included"].yes ? "in" : "out", item["edited"].yes ? "edited" : "prepared"]
    return (facts + findings).joined(separator: "|")
  }

  /// The findings with those that hold the publishing back first.
  static func findings(_ detail: ChatValue) -> [ChatValue] {
    let order = ["fix": 0, "decide": 1, "note": 2]
    return detail["findings"].items.sorted {
      let first = order[$0["requirement"].text] ?? 2
      let second = order[$1["requirement"].text] ?? 2
      return first == second ? $0["start"].count < $1["start"].count : first < second
    }
  }

  /// A finding with a little of the text around it. The server counts in UTF-16.
  static func passage(_ text: String, _ finding: ChatValue) -> String {
    let words = text as NSString
    let from = max(0, min(words.length, finding["start"].count - 80))
    let to = max(from, min(words.length, finding["end"].count + 80))
    guard to > from else { return "" }
    let range = words.rangeOfComposedCharacterSequences(for: NSRange(location: from, length: to - from))
    return (from > 0 ? "…" : "") + words.substring(with: range) + (to < words.length ? "…" : "")
  }

  /// What the agent held against what will be published, line by line. Very long texts are shown one after the other.
  static func changes(_ before: String, _ after: String) -> [AdminDiffLine] {
    let old = split(before)
    let new = split(after)
    guard old.count * new.count <= 4_000_000 else {
      return old.map { AdminDiffLine(kind: .removed, text: $0) } + new.map { AdminDiffLine(kind: .added, text: $0) }
    }
    let width = new.count + 1
    var lengths = [Int32](repeating: 0, count: (old.count + 1) * width)
    for row in old.indices.reversed() {
      for column in new.indices.reversed() {
        let below = lengths[(row + 1) * width + column]
        let beside = lengths[row * width + column + 1]
        lengths[row * width + column] = old[row] == new[column]
          ? lengths[(row + 1) * width + column + 1] + 1 : max(below, beside)
      }
    }
    var lines: [AdminDiffLine] = []
    var row = 0
    var column = 0
    while row < old.count, column < new.count {
      if old[row] == new[column] {
        lines.append(AdminDiffLine(kind: .same, text: old[row]))
        row += 1
        column += 1
      } else if lengths[(row + 1) * width + column] >= lengths[row * width + column + 1] {
        lines.append(AdminDiffLine(kind: .removed, text: old[row]))
        row += 1
      } else {
        lines.append(AdminDiffLine(kind: .added, text: new[column]))
        column += 1
      }
    }
    return lines + old[row...].map { AdminDiffLine(kind: .removed, text: $0) }
      + new[column...].map { AdminDiffLine(kind: .added, text: $0) }
  }

  private static func split(_ text: String) -> [String] {
    text.replacingOccurrences(of: "\r\n", with: "\n").replacingOccurrences(of: "\r", with: "\n")
      .components(separatedBy: "\n")
  }
}
