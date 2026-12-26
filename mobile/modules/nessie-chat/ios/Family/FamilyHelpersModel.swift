import NessieUI
import SwiftUI

/// One of the family's helpers: an agent a person in the family can chat with. One that came
/// from Nessie's own shelf carries the key of its listing, and with it a portrait and the
/// family's words for its job (`admin/src/family/helpers/helper-copy.ts`).
struct FamilyHelper: Identifiable, Equatable {
  let agent: ChatValue
  /// `digit`, `basil`…; nil for a helper the family made up, and for a listing this app has no
  /// words for yet.
  let key: String?

  var id: String { agent.id }
  var name: String { agent["name"].text }
  var job: String { key.map { familyText("helpers.helper." + $0 + ".job") } ?? agent["role"].text }
  var about: String { key.map { familyText("helpers.helper." + $0 + ".about") } ?? "" }

  func avatar(_ size: NessieAvatarSize = .md) -> NessieAvatar {
    FamilyHelpers.avatar(name: name, key: key, size: size)
  }
}

enum FamilyHelpers {
  /// The listings a family is offered: every one this app has a portrait and words for.
  static let keys = ["digit", "lingo", "atom", "sage", "coach", "basil", "tick", "clip", "atlas"]

  static func avatar(name: String, key: String?, size: NessieAvatarSize = .md) -> NessieAvatar {
    NessieAvatar(
      name: name, image: key.flatMap(FamilyArt.helper), icon: key == nil ? .bot : nil, size: size, shape: .tile)
  }

  /// The person's own Nessie, drawn as the family's.
  static func nessie(_ size: NessieAvatarSize = .md) -> NessieAvatar {
    NessieAvatar(
      name: familyText("chat.nessie"), image: FamilyArt.helper("nessie"), icon: .sparkles, size: size, shape: .tile)
  }

  /// Agents that are helpers: not the app's own work agents, and not the person's assistant.
  static func build(agents: [ChatValue], recruits: [ChatValue]) -> [FamilyHelper] {
    var keyOf: [String: String] = [:]
    for recruit in recruits where keys.contains(recruit["key"].text) && !recruit["hiredAgentId"].text.isEmpty {
      keyOf[recruit["hiredAgentId"].text] = recruit["key"].text
    }
    return agents.filter { !$0["systemManaged"].yes && $0["agentKind"].text != "personal_assistant" }
      .map { FamilyHelper(agent: $0, key: keyOf[$0.id]) }
  }

  static func recruits(_ api: ChatAPI) async throws -> [ChatValue] {
    try await api.get("/api/v1/agents/recruits")["recruits"].items
  }

  static func load(_ api: ChatAPI) async throws -> [FamilyHelper] {
    async let listings = try? recruits(api)
    let agents = try await api.get("/api/v1/agents").items
    return build(agents: agents, recruits: await listings ?? [])
  }

  /// The person's one-to-one chat with a helper; the server finds it or starts it.
  static func chat(with agentID: String, _ api: ChatAPI) async throws -> String {
    try await api.get(
      "/api/v1/messaging/channels/conversations", "POST", ["agentIds": [agentID], "userIds": [String]()]).id
  }

  /// The person's own Nessie's chat, made on first use.
  static func assistantChat(_ api: ChatAPI) async throws -> ChatValue {
    let known = try await api.get("/api/v1/messaging/personal-assistant")["channel"]
    if !known.id.isEmpty { return known }
    return try await api.get("/api/v1/messaging/personal-assistant/bootstrap", "POST", [:])["channel"]
  }

  /// Says something in a chat as the person, and returns nothing: the conversation shows it.
  static func say(_ text: String, attachments: [String] = [], thread: String, _ api: ChatAPI) async throws {
    var body: [String: Any] = ["content": text]
    if !attachments.isEmpty { body["attachmentIds"] = attachments }
    try await api.get("/api/v1/messaging/threads/" + ClientsLink.segment(thread) + "/messages", "POST", body)
  }

  /// Who a listing is meant for, as its chip says it: the age when it names one.
  static func audience(_ recruit: ChatValue) -> String {
    if case .number(let age) = recruit["minimumAge"] {
      return familyText("helpers.store.fromAge", ["age": String(Int(age))])
    }
    switch recruit["offeredTo"].text {
    case "adults": return familyText("helpers.store.forAdults")
    case "supervised": return familyText("helpers.store.forChildren")
    default: return familyText("helpers.store.forEveryone")
    }
  }

  /// What a helper may be allowed to do, in the family's words.
  static func accessLine(_ access: String) -> String {
    switch access {
    case "lists": return familyText("helpers.access.lists")
    case "calendar_read": return familyText("helpers.access.calendarRead")
    case "calendar_write": return familyText("helpers.access.calendarWrite")
    case "browser": return familyText("helpers.access.browser")
    case "email_read": return familyText("helpers.access.emailRead")
    case "email_subscribers": return familyText("helpers.access.emailSubscribers")
    default: return access
    }
  }
}
