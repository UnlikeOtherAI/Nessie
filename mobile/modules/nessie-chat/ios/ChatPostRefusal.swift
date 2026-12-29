import SwiftUI

/// Why a person has no message box in a conversation, decided by the same rules as the web room controls: the
/// composer is membership, not management. An administrator who never joined a room reads it and cannot speak.
enum ChatPostRefusal: Equatable {
  case readOnly, joinToSend, notMember, unavailable, repliesClosed, awaitingConfirmation

  static func reason(channel: ChatValue, root: String?, parent: ChatValue?) -> Self? {
    if channel["type"].text != "dm", channel["viewerIsMember"] == .flag(false) {
      return channel["visibility"].text == "public" ? .joinToSend : .notMember
    }
    if channel["viewerCanPost"] == .flag(false) {
      return channel["adminOnlyPosting"].yes ? .readOnly : .unavailable
    }
    guard let root, let parent else { return nil }
    guard ChatTranscriptRead.isRoot(root, parent: parent) else { return .unavailable }
    if parent["deletedAt"] != .null { return .repliesClosed }
    return parent["requiresConfirmation"].yes ? .awaitingConfirmation : nil
  }

  var sentence: String {
    switch self {
    case .readOnly: L("This channel is read-only. Only administrators can post.")
    case .joinToSend: L("Join this channel to send messages.")
    case .notMember: L("You are not a member of this channel, so you cannot send messages in it.")
    case .unavailable: L("You cannot send messages in this conversation.")
    case .repliesClosed: L("This message was deleted, so it cannot take replies.")
    case .awaitingConfirmation: L("This announcement is waiting for confirmation, so it cannot take replies yet.")
    }
  }
}

/// Stands where the composer would, and says why it is not there.
struct ChatPostRefusalNotice: View {
  @EnvironmentObject private var palette: ChatPalette
  let refusal: ChatPostRefusal

  var body: some View {
    VStack(spacing: 0) {
      Divider().overlay(palette.divider)
      Text(refusal.sentence)
        .font(.footnote).foregroundStyle(palette.textMuted)
        .frame(maxWidth: .infinity, alignment: .leading)
        .padding(.horizontal, 16).padding(.vertical, 12)
        .accessibilityAddTraits(.isStaticText)
    }
  }
}
