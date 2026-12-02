import Foundation

struct ChatMentions {
  static let scheme = "nessie-chat-mention"
  private struct Target: Hashable {
    let id: String
    let kind: String
  }
  private let names: [String]
  private let targets: [String: Set<Target>]
  let identities: [String: ChatValue]
  /// Who the composer's `@` list offers: the team's active people, then its agents.
  let candidates: [Candidate]

  struct Candidate: Hashable, Identifiable {
    let id: String
    let label: String
    let isAgent: Bool
  }

  init(people: [ChatValue] = [], agents: [ChatValue] = []) {
    var targets: [String: Set<Target>] = [:]
    var identities: [String: ChatValue] = [:]
    let active = people.filter { $0["deactivatedAt"] == .null }
    candidates = (active.map { ($0, false) } + agents.map { ($0, true) }).compactMap { entry, isAgent in
      let label = entry[isAgent ? "name" : "displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !label.isEmpty, UUID(uuidString: entry.id) != nil else { return nil }
      return Candidate(id: entry.id, label: label, isAgent: isAgent)
    }
    for (kind, entries) in [("user", active), ("agent", agents)] {
      for entry in entries {
        let label = entry[kind == "user" ? "displayName" : "name"].text
          .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !label.isEmpty, UUID(uuidString: entry.id) != nil else { continue }
        identities[entry.id] = entry
        targets[label, default: []].insert(Target(id: entry.id, kind: kind))
      }
    }
    self.targets = targets
    self.identities = identities
    names = targets.keys.sorted { $0.utf16.count > $1.utf16.count }
  }

  private func matches(in text: String, message: ChatValue) -> [(Range<String.Index>, String)] {
    let mentions = message["editedAt"] == .null ? message["metadata"]["mentions"] : .null
    let userIDs = Set(mentions["userIds"].items.map(\.text))
    let agentIDs = Set(mentions["agentIds"].items.map(\.text))
    var matches: [(Range<String.Index>, String)] = []
    var cursor = text.startIndex

    while let markerIndex = text[cursor...].firstIndex(of: "@") {
      let after = text.index(after: markerIndex)
      cursor = after
      if markerIndex != text.startIndex {
        let before = text[text.index(before: markerIndex)]
        guard before.isWhitespace || "([{“‘\"'".contains(before) else { continue }
      }
      for name in names {
        guard let found = text.range(of: name, options: [.anchored, .caseInsensitive],
          range: after..<text.endIndex) else { continue }
        if found.upperBound < text.endIndex {
          let next = text[found.upperBound]
          guard next.isWhitespace || ".,!?;:()[]{}“”‘’\"'".contains(next) else { continue }
          let following = text.index(after: found.upperBound)
          if ".:".contains(next), following < text.endIndex {
            let character = text[following]
            if character.isLetter || character.isNumber || character == "_" { continue }
          }
        }
        cursor = found.upperBound
        let group = targets[name] ?? []
        let confirmed = group.filter { ($0.kind == "user" ? userIDs : agentIDs).contains($0.id) }
        let target = confirmed.count == 1 ? confirmed.first
          : group.count == 1 && group.first?.kind == "user" && userIDs.isEmpty ? group.first : nil
        if let target, target.kind == "user" {
          matches.append((markerIndex..<found.upperBound, target.id))
        }
        break
      }
    }
    return matches
  }

  static func markdown(_ source: String) -> AttributedString {
    func inline(_ text: Substring) -> AttributedString {
      (try? AttributedString(markdown: String(text),
        options: .init(interpretedSyntax: .inlineOnlyPreservingWhitespace))) ?? AttributedString(String(text))
    }

    let fencePattern = #"(?m)^ {0,3}(?:`{3,}|~{3,})[^\n]*(?:\n|$)"#
    var content = AttributedString()
    var start = source.startIndex
    while let opening = source.range(of: fencePattern, options: .regularExpression,
      range: start..<source.endIndex) {
      content.append(inline(source[start..<opening.lowerBound]))
      let fence = source[opening].drop(while: { $0 == " " })
      guard let marker = fence.first else { return inline(source[...]) }
      let size = fence.prefix(while: { $0 == marker }).count
      let closer = #"(?m)^ {0,3}\#(marker){\#(size),}[ \t]*(?:\n|$)"#
      let closing = source.range(of: closer, options: .regularExpression, range: opening.upperBound..<source.endIndex)
      var code = AttributedString(String(source[opening.upperBound..<(closing?.lowerBound ?? source.endIndex)]))
      code.inlinePresentationIntent = .code
      content.append(code)
      start = closing?.upperBound ?? source.endIndex
    }
    content.append(inline(source[start...]))
    return content
  }

  func markedUp(_ original: AttributedString, message: ChatValue) -> AttributedString {
    var content = original
    let text = String(original.characters)
    let protected = original.runs.filter { $0.link != nil || $0.inlinePresentationIntent?.contains(.code) == true }
      .map(\.range)
    for run in original.runs where run.link?.scheme == Self.scheme {
      // Only links emitted by the directory resolver can open a conversation.
      content[run.range].link = nil
    }
    guard !names.isEmpty else { return content }
    for (range, user) in matches(in: text, message: message) {
      guard let start = AttributedString.Index(range.lowerBound, within: original),
        let end = AttributedString.Index(range.upperBound, within: original),
        !protected.contains(where: { $0.overlaps(start..<end) }),
        let link = URL(string: Self.scheme + "://person/" + user)
      else { continue }
      content[start..<end].link = link
    }
    return content
  }

  /// People and agents whose name starts what was typed after an `@`, people first.
  func suggestions(for prefix: String) -> [Candidate] {
    candidates.filter { prefix.isEmpty || $0.label.localizedCaseInsensitiveContains(prefix) }
  }

  /// The people a draft addresses, as the web composer reads them. A picked person keeps their identity while
  /// their name is still in the text; the rest of the text is resolved by name, longest name first. A name two
  /// people share addresses nobody until one of them is picked.
  func addressedPeople(in text: String, picked: [String: String]) -> (ids: [String], ambiguous: Bool) {
    var plain = text
    var selected: [String] = []
    for (id, label) in picked.sorted(by: { $0.value.count > $1.value.count }) {
      guard let found = plain.range(of: "@" + label) else { continue }
      plain.replaceSubrange(found, with: String(repeating: " ", count: label.count + 1))
      if !selected.contains(id) { selected.append(id) }
    }
    var byName: [String: [String]] = [:]
    for person in candidates where !person.isAgent { byName[person.label.lowercased(), default: []].append(person.id) }
    let longestFirst = byName.keys.sorted { $0.count > $1.count }
    var cursor = plain.startIndex
    while let marker = plain[cursor...].firstIndex(of: "@") {
      cursor = plain.index(after: marker)
      let tail = plain[cursor...].lowercased()
      guard let name = longestFirst.first(where: { name in
        guard tail.hasPrefix(name) else { return false }
        guard let next = tail.dropFirst(name.count).first else { return true }
        return !(next.isASCII && (next.isLetter || next.isNumber || next == "_"))
      }), let ids = byName[name] else { continue }
      if ids.count > 1 { return ([], true) }
      if let id = ids.first, !selected.contains(id) { selected.append(id) }
    }
    return (selected, false)
  }
}
