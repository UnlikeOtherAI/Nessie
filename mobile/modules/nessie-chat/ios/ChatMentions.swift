import Foundation

/// A panel supplies the agent's ID. Its optional display label must never notify a person of the same name.
struct ChatAgentPanelMessage {
  let text: String
  let agentID: String
  let body: [String: Any]

  init(text: String, agentID: String, name: String, limit: Int, retry: Self? = nil) {
    if let retry, retry.text == text, retry.agentID == agentID {
      self = retry
      return
    }
    self.text = text
    self.agentID = agentID
    let labelled = "@" + name + " " + text
    let addLabel = !name.isEmpty && !text.contains("@") && labelled.utf16.count <= limit
    var request: [String: Any] = [
      "content": addLabel ? labelled : text, "clientMessageId": UUID().uuidString,
      "agentMentions": [["type": "agent", "agentId": agentID]],
    ]
    if addLabel { request["channelMentionUserIds"] = [String]() }
    body = request
  }
}

struct ChatMentions {
  static let scheme = "nessie-chat-mention"
  private struct Target: Hashable {
    let id: String
    let kind: String
  }
  private let names: [String]
  private let targets: [String: Set<Target>]
  let identities: [String: ChatValue]
  private let peopleSource: [ChatValue]
  private let agentsSource: [ChatValue]
  /// Who the composer's `@` list offers: the team's active people, then its agents, then the assistants that
  /// answer for someone in the room.
  let candidates: [Candidate]
  /// What a conversation calls the viewer's own assistant: Nessie in a family, else "Personal Assistant".
  let assistantName: String
  /// Whether the team is a family, which calls its assistant Nessie whatever its record is named.
  let family: Bool

  struct Candidate: Hashable, Identifiable {
    let id: String
    let label: String
    let isAgent: Bool
    /// Set for a Personal Assistant presence, which is addressed by the agent and the person it answers for
    /// together; its `id` is that pair. Ordinary people and agents are addressed by `id` alone.
    var agentID: String?
    var principalUserID: String?
    /// The words written after the `@` when they are not the label: the viewer's own assistant is listed as
    /// "Personal Assistant" and written with its owner's name, as on the web.
    var insertion: String?
    /// What tells two people with one name apart: the address, as the web's picker shows it.
    var detail: String?
    var inserted: String { insertion ?? label }
  }

  /// `presences` are a room's `personalAssistantPresences`; they exist only for the room that holds them, so a
  /// directory-wide `ChatMentions` has none and a conversation asks for its own (`scoped`). A Personal
  /// Assistant never appears as an ordinary agent: the same name would address nobody in a room.
  init(
    people: [ChatValue] = [], agents: [ChatValue] = [], presences: [ChatValue] = [], viewerID: String = "",
    ownAssistant: String = "Personal Assistant", policy: ChatComposerPolicy = .work, family: Bool = false
  ) {
    var targets: [String: Set<Target>] = [:]
    var identities: [String: ChatValue] = [:]
    let active = people.filter { $0["deactivatedAt"] == .null }
    let ordinary = agents.filter { $0["agentKind"].text != "personal_assistant" && policy.offers(agent: $0) }
    peopleSource = people
    agentsSource = agents
    // Two people with one name are told apart by their address, where the web's picker adds it
    // (`buildUserMentionEntities`). Without one the id stands in, so they still differ.
    var named: [String: Int] = [:]
    for person in active {
      let name = person["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
      if !name.isEmpty { named[name, default: 0] += 1 }
    }
    var listed = (active.map { ($0, false) } + ordinary.map { ($0, true) }).compactMap { entry, isAgent -> Candidate? in
      let label = entry[isAgent ? "name" : "displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      guard !label.isEmpty, UUID(uuidString: entry.id) != nil else { return nil }
      // A built-in agent is listed under its translated name and written with its own.
      let written = isAgent ? entry["mentionName"].text.trimmingCharacters(in: .whitespacesAndNewlines) : ""
      let address = entry["email"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      return Candidate(
        id: entry.id, label: label, isAgent: isAgent,
        insertion: written.isEmpty || written == label ? nil : written,
        detail: (named[label.lowercased()] ?? 0) > 1 ? (address.isEmpty ? entry.id : address) : nil)
    }
    var presenceTargets: [(String, Target)] = []
    for presence in presences {
      let agent = presence["agentId"].text
      let principal = presence["principalUserId"].text
      let written = presence["mentionName"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      let key = agent + ":" + principal
      guard UUID(uuidString: agent) != nil, UUID(uuidString: principal) != nil, !written.isEmpty,
        !listed.contains(where: { $0.id == key })
      else { continue }
      let own = principal.caseInsensitiveCompare(viewerID) == .orderedSame
      let shown = presence["displayName"].text.trimmingCharacters(in: .whitespacesAndNewlines)
      listed.append(
        Candidate(
          id: key, label: own ? ownAssistant : (shown.isEmpty ? written : shown), isAgent: true, agentID: agent,
          principalUserID: principal, insertion: written))
      presenceTargets.append((written.lowercased(), Target(id: agent, kind: "agent")))
      if !shown.isEmpty { presenceTargets.append((shown.lowercased(), Target(id: agent, kind: "agent"))) }
    }
    candidates = listed
    assistantName = ownAssistant
    self.family = family
    for (kind, entries) in [("user", active), ("agent", ordinary)] {
      for entry in entries {
        let label = entry[kind == "user" ? "displayName" : "name"].text
          .trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        guard !label.isEmpty, UUID(uuidString: entry.id) != nil else { continue }
        identities[entry.id] = entry
        targets[label, default: []].insert(Target(id: entry.id, kind: kind))
        let written = entry["mentionName"].text.trimmingCharacters(in: .whitespacesAndNewlines).lowercased()
        if kind == "agent", !written.isEmpty { targets[written, default: []].insert(Target(id: entry.id, kind: kind)) }
      }
    }
    for (name, target) in presenceTargets {
      targets[name, default: []].insert(target)
    }
    self.targets = targets
    self.identities = identities
    names = targets.keys.sorted { $0.utf16.count > $1.utf16.count }
  }

  private func matches(in text: String, message: ChatValue) -> [(Range<String.Index>, Target)] {
    let mentions = message["editedAt"] == .null ? message["metadata"]["mentions"] : .null
    let userIDs = Set(mentions["userIds"].items.map(\.text))
    let agentIDs = Set(mentions["agentIds"].items.map(\.text))
    var matches: [(Range<String.Index>, Target)] = []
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
          : group.count == 1 && (
            (group.first?.kind == "user" && userIDs.isEmpty)
            || (group.first?.kind == "agent" && agentIDs.isEmpty)
          ) ? group.first : nil
        if let target {
          matches.append((markerIndex..<found.upperBound, target))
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
    for (range, target) in matches(in: text, message: message) {
      guard let start = AttributedString.Index(range.lowerBound, within: original),
        let end = AttributedString.Index(range.upperBound, within: original),
        !protected.contains(where: { $0.overlaps(start..<end) }),
        let link = URL(
          string: Self.scheme + "://" + (target.kind == "agent" ? "agent" : "person") + "/" + target.id)
      else { continue }
      content[start..<end].link = link
    }
    return content
  }

  /// People and agents whose name starts what was typed after an `@`, people first.
  func suggestions(for prefix: String) -> [Candidate] {
    candidates.filter {
      prefix.isEmpty || $0.label.localizedCaseInsensitiveContains(prefix)
        || $0.inserted.localizedCaseInsensitiveContains(prefix)
    }
  }

  /// Raw identity record for a suggestion candidate (including personal-assistant records
  /// filtered out of the general mention map).
  func entry(for candidate: Candidate) -> ChatValue {
    let targetID = candidate.agentID ?? candidate.id
    if let hit = identities[targetID] { return hit }
    let list = candidate.isAgent ? agentsSource : peopleSource
    return list.first { $0.id == targetID } ?? .null
  }

  /// The same directory for one room: its assistants are added, and the policy of the surface that shows it
  /// decides which agents `@` offers.
  /// `ownAssistant` is left out where the directory already says what the team calls the assistant.
  func scoped(
    to channel: ChatValue, viewerID: String, ownAssistant: String? = nil, policy: ChatComposerPolicy
  ) -> ChatMentions {
    ChatMentions(
      people: peopleSource, agents: agentsSource, presences: channel["personalAssistantPresences"].items,
      viewerID: viewerID, ownAssistant: ownAssistant ?? assistantName, policy: policy, family: family)
  }

  struct AddressedAgents: Equatable {
    var plain: [String] = []
    var presences: [ChatSendAttempt.Presence] = []
    /// Two picks wrote the same words and fewer of them are in the text, so which one stayed is unknown.
    var ambiguous = false
    /// A picked assistant is not in this room any more.
    var missing = false
  }

  /// The agents a draft addresses, from what was picked in the `@` list and is still written in the text. A
  /// name is never an address: an assistant is sent as the agent and the person it answers for, and a name
  /// that two picks share addresses nobody until the text says which of them stayed.
  func addressedAgents(in text: String, picked: [String: String], people: [String: String] = [:]) -> AddressedAgents {
    var result = AddressedAgents()
    var byWords: [String: [String]] = [:]
    for (key, words) in picked { byWords[words.lowercased(), default: []].append(key) }
    var remaining = text
    // Longest first, and each one used up, so a short name cannot be found inside a longer pick's words.
    let labels = Set(byWords.keys).union(people.values.map { $0.lowercased() })
    for words in labels.sorted(by: { ($0.count, $0) > ($1.count, $1) }) {
      let keys = (byWords[words] ?? []).sorted()
      let found = Self.claim("@" + words, in: &remaining)
      guard found > 0 else { continue }
      if keys.count > found {
        result.ambiguous = true
        continue
      }
      for key in keys {
        let parts = key.split(separator: ":", maxSplits: 1).map(String.init)
        guard parts.count == 2 else {
          result.plain.append(key)
          continue
        }
        if candidates.contains(where: { $0.id == key && $0.principalUserID == parts[1] }) {
          result.presences.append(ChatSendAttempt.Presence(agentId: parts[0], principalUserId: parts[1]))
        } else {
          result.missing = true
        }
      }
    }
    result.plain.sort()
    result.presences.sort { ($0.agentId, $0.principalUserId) < ($1.agentId, $1.principalUserId) }
    return result
  }

  /// Counts the places `marker` is written as its own word, and blanks them so nothing else matches there.
  private static func claim(_ marker: String, in text: inout String) -> Int {
    func word(_ character: Character) -> Bool { character.isLetter || character.isNumber || character == "_" }
    var count = 0
    var offset = 0
    while let start = text.index(text.startIndex, offsetBy: offset, limitedBy: text.endIndex),
      let found = text.range(of: marker, options: .caseInsensitive, range: start..<text.endIndex)
    {
      let length = text.distance(from: found.lowerBound, to: found.upperBound)
      let here = text.distance(from: text.startIndex, to: found.lowerBound)
      let before = found.lowerBound == text.startIndex ? nil : text[text.index(before: found.lowerBound)]
      let after = found.upperBound == text.endIndex ? nil : text[found.upperBound]
      guard length > 0 else { break }
      if before.map({ !word($0) }) ?? true, after.map({ !word($0) }) ?? true {
        count += 1
        text.replaceSubrange(found, with: String(repeating: " ", count: length))
      }
      offset = here + length
    }
    return count
  }

  /// The people a draft addresses, as the web composer reads them. A picked person keeps their identity while
  /// their name is still in the text; the rest of the text is resolved by name, longest name first. A name two
  /// people share addresses nobody until one of them is picked.
  func addressedPeople(
    in text: String, picked: [String: String], agents: [String: String] = [:]
  ) -> (ids: [String], ambiguous: Bool) {
    var plain = text
    var selected: [String] = []
    let people = Dictionary(grouping: picked.keys, by: { picked[$0]?.lowercased() ?? "" })
    let agentPicks = Dictionary(grouping: agents.values, by: { $0.lowercased() })
    var byName: [String: [String]] = [:]
    for person in candidates where !person.isAgent { byName[person.label.lowercased(), default: []].append(person.id) }
    // Repeated picks of the same identity share a key. They never add a different namesake.
    let written = text.lowercased()
    let labels = Set(people.keys).union(agentPicks.keys)
    let typedNames = byName.keys.filter { !labels.contains($0) && written.contains("@" + $0) }
    let ordered = labels.sorted { $0.count > $1.count } + typedNames.sorted { $0.count > $1.count }
    for name in ordered where !name.isEmpty {
      let found = Self.claim("@" + name, in: &plain)
      guard found > 0 else { continue }
      let chosen = people[name] ?? []
      let count = chosen.count + (agentPicks[name]?.count ?? 0)
      if count > found { return ([], true) }
      selected.append(contentsOf: chosen.sorted())
      guard count == 0, let ids = byName[name] else { continue }
      if ids.count > 1 { return ([], true) }
      if let id = ids.first, !selected.contains(id) { selected.append(id) }
    }
    return (selected, false)
  }
}
