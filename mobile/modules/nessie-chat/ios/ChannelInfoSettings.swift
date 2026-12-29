import Foundation

extension ChatValue {
  /// The notification route returns just the viewer's preference, not a channel record.
  func applyingMute(_ saved: ChatValue, for channelID: String) -> ChatValue? {
    guard id == channelID, case .object(var fields) = self, case .flag = saved["muted"] else { return nil }
    fields["muted"] = saved["muted"]
    return .object(fields)
  }

  /// An immediate switch must not submit a half-edited confidence, outcome or follow-up.
  /// A room with no policy needs guidance before its first switch can be saved.
  func switchingChannelPolicy(to enabled: Bool, firstGuidance: String) -> ChatValue? {
    if case .object(var fields) = self {
      fields["enabled"] = .flag(enabled)
      return .object(fields)
    }
    let guidance = firstGuidance.trimmingCharacters(in: .whitespacesAndNewlines)
    guard !guidance.isEmpty, guidance.utf16.count <= 4000 else { return nil }
    return .object([
      "version": .number(1), "enabled": .flag(enabled), "instructions": .string(guidance),
      "minimumProbability": .number(0.8), "reactions": .array([]), "questions": .array([]),
    ])
  }
}

struct DecisionOptionDraft: Identifiable {
  let id = UUID()
  var idText: String
  var description: String
  var followUpAgentID: String {
    didSet {
      if oldValue != followUpAgentID { followUpPrincipalID = "" }
    }
  }
  var followUpInstructions: String
  var followUpPrincipalID = ""

  var followUp: [String: String]? {
    guard !followUpAgentID.isEmpty else { return nil }
    var task = [
      "agentId": followUpAgentID,
      "instructions": followUpInstructions.trimmingCharacters(in: .whitespacesAndNewlines),
    ]
    if !followUpPrincipalID.isEmpty { task["principalUserId"] = followUpPrincipalID }
    return task
  }
}

/// A refresh can replace untouched fields. A save can also replace submitted text, unless edited since.
struct ChannelInfoDraft: Equatable {
  var label: String
  var topic: String
  var description: String

  init(_ channel: ChatValue) {
    label = channel["label"].text
    topic = channel["topic"].text
    description = channel["description"].text
  }

  mutating func accept(_ fresh: ChatValue, replacing previous: Self) {
    if label == previous.label { label = fresh["label"].text }
    if topic == previous.topic { topic = fresh["topic"].text }
    if description == previous.description { description = fresh["description"].text }
  }

  func changes(from channel: ChatValue, normalizedLabel: String) -> [String: Any] {
    var patch: [String: Any] = [:]
    if label != channel["label"].text, !normalizedLabel.isEmpty, normalizedLabel != channel["label"].text {
      patch["label"] = normalizedLabel
    }
    for (key, text) in [("topic", topic), ("description", description)] {
      let value = text.trimmingCharacters(in: .whitespacesAndNewlines)
      if text != channel[key].text, value != channel[key].text {
        if value.isEmpty { patch[key] = NSNull() } else { patch[key] = value }
      }
    }
    return patch
  }
}
