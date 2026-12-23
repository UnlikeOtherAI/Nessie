import Foundation

/// Where a one-to-one conversation lives: the server finds it or starts it.
extension ChatAPI {
  func directMessagePath(for user: String) async throws -> String {
    guard UUID(uuidString: user) != nil else { throw ChatFailure(message: L("Conversation unavailable")) }
    let room = try await get("/api/v1/messaging/dm/" + user, "POST", [:])
    guard isActive, UUID(uuidString: room.id) != nil else {
      throw ChatFailure(message: L("Conversation unavailable"))
    }
    return "/channels/" + room.id
  }
  func agentConversationPath(for agent: String) async throws -> String {
    guard UUID(uuidString: agent) != nil else { throw ChatFailure(message: L("Conversation unavailable")) }
    let room = try await get("/api/v1/messaging/channels/conversations", "POST",
                             ["agentIds": [agent], "userIds": [String]()])
    guard isActive, UUID(uuidString: room.id) != nil else {
      throw ChatFailure(message: L("Conversation unavailable"))
    }
    return "/channels/" + room.id
  }
}
