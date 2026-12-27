import Foundation

extension ChatValue {
  /// The notification route returns just the viewer's preference, not a channel record.
  func applyingMute(_ saved: ChatValue, for channelID: String) -> ChatValue? {
    guard id == channelID, case .object(var fields) = self, case .flag = saved["muted"] else { return nil }
    fields["muted"] = saved["muted"]
    return .object(fields)
  }
}
