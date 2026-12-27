import Foundation

extension ChatValue {
  /// The notification route returns just the viewer's preference, not a channel record.
  func applyingMute(_ saved: ChatValue, for channelID: String) -> ChatValue? {
    guard id == channelID, case .object(var fields) = self, case .flag = saved["muted"] else { return nil }
    fields["muted"] = saved["muted"]
    return .object(fields)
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
