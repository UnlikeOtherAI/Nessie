import Foundation
import NessieUI

/// One open family chat: the room, who is in it and which of its threads is being read.
struct FamilyOpenChat {
  let directory: ChatDirectory
  let chat: FamilyChat
  let users: [ChatValue]
  let viewer: FamilyViewer
  let thread: String
  let root: String?

  /// The thread and reply root an address names (`/family/chat/:id/threads/:t/replies/:r`).
  init?(
    route: FamilyRoute, directory: ChatDirectory, users: [ChatValue], viewer: FamilyViewer
  ) {
    let channelID = route.value(2)
    // Every room is read, so the family chat is told from another public room.
    let chats = FamilyChats.build(
      channels: directory.channels, users: users, agents: directory.agents, viewer: viewer.userID,
      assistantChannel: directory.assistant["channel"].id)
    guard let chat = chats.first(where: { $0.id == channelID }) else { return nil }
    let reply = route.parts.count == 7
    let thread = reply ? route.value(4) : chat.channel["defaultThreadId"].text
    guard !thread.isEmpty else { return nil }
    self.directory = directory
    self.chat = chat
    self.users = users
    self.viewer = viewer
    self.thread = thread
    self.root = reply ? route.value(6) : nil
  }

  private static let starterKeys = [
    "digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas",
  ]

  /// Whose three things to ask an empty chat offers: the person's own Nessie, or the one helper of
  /// a one-to-one chat the family has words for. Decided from what the chat is, never from a name.
  var starterKey: String? {
    guard chat.kind == .helper, chat.people.isEmpty else { return nil }
    if chat.personalAssistant { return "nessie" }
    guard chat.helpers.count == 1, let key = chat.helpers.first?["recruitKey"].text,
      Self.starterKeys.contains(key)
    else { return nil }
    return key
  }

  /// The line under the chat's name: who is in it, or what the helper does.
  var subtitle: String {
    switch chat.kind {
    case .family: return familyText("chat.everyone")
    case .group:
      let me = directory.me["user"]["displayName"].text
      let people = ([me] + chat.people.map { $0["displayName"].text }).filter { !$0.isEmpty }
      let helpers = chat.helpers.map { $0["name"].text }
      let separator = familyText("chat.listSeparator")
      return [people.joined(separator: separator), helpers.joined(separator: separator)]
        .filter { !$0.isEmpty }.joined(separator: " · ")
    default:
      if chat.personalAssistant { return familyText("chat.nessieRole") }
      if let key = starterKey { return familyHomeText("helpers.helper." + key + ".job") }
      return chat.helpers.first?["role"].text ?? ""
    }
  }

  var placeholder: String {
    chat.kind == .family
      ? familyText("chat.composer.family")
      : familyText("chat.composer.chat", ["name": FamilyChats.name(chat)])
  }

  /// Only a group chat is managed here: the family chat holds everyone and is never left, and a
  /// one-to-one chat has nobody to add.
  var managed: Bool {
    chat.kind == .group && chat.channel["type"].text == "standard" && chat.channel["viewerCanManage"].yes
  }
}

/// The person's own assistant's chat, for every family screen that asks it something.
@MainActor enum FamilyAssistant {
  /// The chat, made on the first ask and never before one.
  static func chat(_ api: ChatAPI) async throws -> ChatValue {
    let current = try await api.get("/api/v1/messaging/personal-assistant", forceNetwork: true)["channel"]
    if !current.id.isEmpty { return current }
    return try await api.get("/api/v1/messaging/personal-assistant/bootstrap", "POST", [:])["channel"]
  }

  /// Sends a line, with any files, as the person's own message and answers the chat it went to.
  static func send(_ content: String, attachments: [String] = [], api: ChatAPI) async throws -> String {
    let channel = try await chat(api)
    var body: [String: Any] = ["content": content, "clientMessageId": UUID().uuidString.lowercased()]
    if !attachments.isEmpty { body["attachmentIds"] = attachments }
    try await api.get(
      "/api/v1/messaging/threads/" + channel["defaultThreadId"].text + "/messages", "POST", body)
    return channel.id
  }
}
