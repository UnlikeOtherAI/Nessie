import Foundation

/// Shared identity artwork rules matching `@nessie/schemas` (`fallbackAgentBackgroundColor`)
/// and `admin/src/components/shared/agent-identity.ts` (`getAgentGlyph`).
enum ChatIdentityArt {
  static let agentPalette = [
    "#F8D7DA", "#FCE1C3", "#F9EDB7", "#D9F0D3",
    "#CDEDE7", "#D5E8FA", "#E1D8FA", "#F3D7EB",
  ]

  /// Deterministic pastel background matching TypeScript `fallbackAgentBackgroundColor(agentId)`.
  static func fallbackAgentBackground(_ agentID: String) -> String {
    var hash: UInt32 = 0
    for codeUnit in agentID.utf16 {
      hash = hash &* 31 &+ UInt32(codeUnit)
    }
    return agentPalette[Int(hash % UInt32(agentPalette.count))]
  }

  /// Last-resort glyph when an agent has no portrait image yet.
  static func agentGlyph(role: String, emoji: String = "") -> String {
    let trimmedEmoji = emoji.trimmingCharacters(in: .whitespacesAndNewlines)
    if !trimmedEmoji.isEmpty { return trimmedEmoji }
    let lowered = role.lowercased()
    if lowered.contains("research") { return "🔍" }
    if lowered.contains("write") { return "📝" }
    return "⚡"
  }

  /// Another person's personal assistant keeps its portrait to that person.
  static func hidesAgentPortrait(
    _ entry: ChatValue, viewerID: String?, explicit: Bool = false
  ) -> Bool {
    if explicit { return true }
    guard let viewerID, !viewerID.isEmpty else { return false }
    let principal = entry["personalAssistantPrincipalId"].text
    if !principal.isEmpty && principal != viewerID { return true }
    let behalf = entry["onBehalfOfUserId"].text
    if !behalf.isEmpty && behalf != viewerID { return true }
    return false
  }
}

/// Encodes authenticated API avatar relay paths, public remote URLs, and pastel tile colors
/// into a single `MenuEntry.avatar` string so `ChatAvatar` can load UOA, agent, and project artwork.
struct ChatAvatarSpec: Equatable {
  static let scheme = "nessie-avatar"
  var paths: [String]
  var remote: String
  var background: String

  init(paths: [String] = [], remote: String = "", background: String = "") {
    self.paths = paths
    self.remote = remote
    self.background = background
  }

  var encoded: String? {
    guard !paths.isEmpty || !remote.isEmpty || !background.isEmpty else { return nil }
    var components = URLComponents()
    components.scheme = Self.scheme
    var query: [URLQueryItem] = paths.map { URLQueryItem(name: "path", value: $0) }
    if !remote.isEmpty { query.append(URLQueryItem(name: "remote", value: remote)) }
    if !background.isEmpty { query.append(URLQueryItem(name: "bg", value: background)) }
    components.queryItems = query
    return components.string
  }

  private static func isAvatarPath(_ path: String) -> Bool {
    let parts = path.components(separatedBy: "/")
    guard parts.first == "", parts.count >= 4, parts[1] == "api",
      !path.contains("?"), !path.contains("#") else { return false }
    let identifier: String
    if parts.count == 4, parts[2] == "attachments" {
      identifier = parts[3]
    } else {
      let prefix = parts.dropLast(2)
      guard parts.last == "avatar",
        prefix.elementsEqual(["", "api", "v1", "identity", "users"])
          || prefix.elementsEqual(["", "api", "v1", "identity", "team", "members"]) else { return false }
      identifier = parts[parts.count - 2]
    }
    guard let id = identifier.removingPercentEncoding else { return false }
    return !id.isEmpty && !id.contains("/") && id != "." && id != ".."
  }

  init?(decoding raw: String?) {
    guard let raw, !raw.isEmpty else { return nil }
    if Self.isAvatarPath(raw) {
      self.init(paths: [raw])
      return
    }
    guard let components = URLComponents(string: raw), components.scheme == Self.scheme else {
      return nil
    }
    var paths: [String] = []
    var remote = ""
    var background = ""
    for item in components.queryItems ?? [] {
      guard let value = item.value, !value.isEmpty else { continue }
      switch item.name {
      case "path":
        if Self.isAvatarPath(value) { paths.append(value) }
      case "remote":
        if value.hasPrefix("https://") { remote = value }
      case "bg":
        background = value
      default:
        break
      }
    }
    guard !paths.isEmpty || !remote.isEmpty || !background.isEmpty else { return nil }
    self.init(paths: paths, remote: remote, background: background)
  }

  static func person(
    id: String, uoaSub: String = "", attachment: String = "", remote: String = ""
  ) -> String? {
    var paths: [String] = []
    if !id.isEmpty, let encodedID = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) {
      paths.append("/api/v1/identity/users/" + encodedID + "/avatar")
    } else if !uoaSub.isEmpty,
      let encodedSub = uoaSub.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
    {
      paths.append("/api/v1/identity/team/members/" + encodedSub + "/avatar")
    }
    if !attachment.isEmpty,
      let encodedAttachment = attachment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
    {
      paths.append("/api/attachments/" + encodedAttachment)
    }
    let cleanRemote = remote.hasPrefix("https://") ? remote : ""
    return Self(paths: paths, remote: cleanRemote).encoded
  }

  static func agent(
    _ entry: ChatValue, viewerID: String? = nil, withoutPortrait: Bool = false
  ) -> String? {
    let hidden = ChatIdentityArt.hidesAgentPortrait(
      entry, viewerID: viewerID, explicit: withoutPortrait)
    var paths: [String] = []
    let attachment = entry["avatarAttachmentId"].text
    if !hidden, !attachment.isEmpty,
      let encodedAttachment = attachment.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
    {
      paths.append("/api/attachments/" + encodedAttachment)
    }
    let rawRemote = entry["avatarUrl"].text
    let cleanRemote = (!hidden && rawRemote.hasPrefix("https://")) ? rawRemote : ""
    let storedBG = entry["avatarBackgroundColor"].text
    let background = storedBG.isEmpty ? ChatIdentityArt.fallbackAgentBackground(entry.id) : storedBG
    return Self(paths: paths, remote: cleanRemote, background: background).encoded
  }

  static func attachment(_ id: String) -> String? {
    guard !id.isEmpty,
      let encodedID = id.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed)
    else { return nil }
    return Self(paths: ["/api/attachments/" + encodedID]).encoded
  }
}
