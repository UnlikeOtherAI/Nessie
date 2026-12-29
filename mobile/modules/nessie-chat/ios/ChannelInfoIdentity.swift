import SwiftUI

/// The General header shows the same identity and counts as the rest of Details.
@MainActor struct ChannelInfoIdentity: View {
  @EnvironmentObject private var palette: ChatPalette
  let api: ChatAPI
  let activeChannel: ChatValue
  let directory: ChatDirectory
  let isRoom: Bool
  let memberCount: Int?
  let agentCount: Int

  var body: some View {
    HStack(spacing: 12) {
      identityGraphic
      VStack(alignment: .leading, spacing: 3) {
        Text(isRoom ? "#" + activeChannel.label : directory.roomLabel(for: activeChannel))
          .font(.headline)
          .foregroundStyle(palette.text)
        Text(kindSummary())
          .font(.caption)
          .foregroundStyle(palette.textMuted)
      }
    }.listRowBackground(palette.surface)
  }

  private func kindSummary() -> String {
    if !isRoom {
      let base = activeChannel["isGroupDm"].yes ? L("Group conversation") : L("Direct message")
      if let count = memberCount {
        return base + " · " + String(format: L("%lld people"), Int64(count))
      }
      return base
    }
    var parts: [String] = [
      L(activeChannel["visibility"].text == "protected" ? "Protected channel" : "Public channel")
    ]
    let projectName = activeChannel["projectName"].text
    if activeChannel["scope"].text != "standalone", !projectName.isEmpty {
      parts.append(String(format: L("in %@"), projectName))
    }
    if let count = memberCount {
      parts.append(String(format: L("%lld people"), Int64(count)))
    }
    if agentCount > 0 {
      parts.append(String(format: L("%lld agents"), Int64(agentCount)))
    }
    return parts.joined(separator: " · ")
  }

  @ViewBuilder private var identityGraphic: some View {
    if let agent = directory.agent(for: activeChannel) {
      ChatAuthorAvatar(api: api, identity: .agent(agent, name: agent.label, viewerID: api.userID), size: 44)
    } else if !isRoom {
      let dmUserID = activeChannel["dmUserId"].text
      let personRecord = dmUserID.isEmpty ? nil : directory.mentions.identities[dmUserID]
      if !dmUserID.isEmpty {
        ChatAuthorAvatar(
          api: api,
          identity: ChatIdentity(
            name: personRecord?["displayName"].text.isEmpty == false
              ? (personRecord?["displayName"].text ?? activeChannel.label) : activeChannel.label,
            userID: dmUserID,
            uoaSub: personRecord?["uoaSub"].text ?? "",
            attachment: personRecord?["avatarAttachmentId"].text ?? "",
            remote: (personRecord?["avatarUrl"].text.hasPrefix("https://") == true)
              ? (personRecord?["avatarUrl"].text ?? "") : ""),
          size: 44)
      } else {
        ChatAvatar(
          name: activeChannel.label, photo: "", size: 44,
          background: palette.controlSurface, foreground: palette.text)
      }
    } else {
      Image(systemName: activeChannel["visibility"].text == "protected" ? "lock" : "number")
        .font(.title3.weight(.semibold))
        .foregroundStyle(palette.text)
        .frame(width: 44, height: 44)
        .background(palette.controlSurface, in: RoundedRectangle(cornerRadius: 12))
    }
  }
}
