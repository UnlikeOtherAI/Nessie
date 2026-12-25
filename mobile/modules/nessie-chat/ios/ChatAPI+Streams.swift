import Foundation

extension ChatAPI {
  func stream(
    _ thread: String, after: String, connected: (@MainActor () async -> Void)? = nil,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    try await eventStream("/api/v1/messaging/threads/\(thread)/stream", after: after,
                          connected: connected, receive: receive)
  }

  func channelEvents(
    after: String, connected: @escaping @MainActor () async -> Void,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    try await eventStream("/api/v1/messaging/events/stream", after: after, connected: connected, receive: receive)
  }

  /// One open document's live lane: who else is on it, and where.
  func documentLane(
    _ pageID: String, clientID: String, connected: (@MainActor () async -> Void)? = nil,
    receive: @escaping @MainActor (String, ChatValue) async -> Void
  ) async throws {
    let path = "/api/v1/knowledge/pages/" + ClientsLink.segment(pageID) + "/live?clientId="
      + ClientsLink.segment(clientID)
    try await eventStream(path, after: "", connected: connected, receive: { name, _, data in
      await receive(name, data)
    })
  }

  private func eventStream(
    _ path: String, after: String, connected: (@MainActor () async -> Void)? = nil,
    receive: @escaping @MainActor (String, String, ChatValue) async -> Void
  ) async throws {
    var request = try request(path, "GET")
    request.setValue("text/event-stream", forHTTPHeaderField: "Accept")
    if !after.isEmpty { request.setValue(after, forHTTPHeaderField: "Last-Event-ID") }
    let stream = try await openStream(request)
    try Task.checkCancellation()
    await connected?()
    var name = ""
    var id = ""
    for try await line in stream.lines {
      try Task.checkCancellation()
      if line.hasPrefix("event:") { name = line.dropFirst(6).trimmingCharacters(in: .whitespaces) }
      if line.hasPrefix("id:") { id = line.dropFirst(3).trimmingCharacters(in: .whitespaces) }
      // Nessie emits one JSON data line per event.
      if line.hasPrefix("data:"),
        let value = try? JSONDecoder().decode(ChatValue.self, from: Data(line.dropFirst(5).utf8)) {
        // Something changed on the server: the next read asks for it, however recent the held answer is.
        if path == "/api/v1/messaging/events/stream" { noteMutation() }
        await receive(name, id, value)
        name = ""
        id = ""
      }
    }
  }

  /// One subscription per visible home or transcript. A reconnect also refreshes through the
  /// current entitlement, as a replay cannot recover every change.
  @MainActor func followChannels(
    after: String, connected: @escaping @MainActor () -> Void,
    receive: @escaping @MainActor (String, String, ChatValue) -> Void
  ) async {
    var cursor = after
    var pause: Duration = .milliseconds(1500)
    while isActive && !Task.isCancelled {
      let began = Date()
      do {
        try await channelEvents(after: cursor, connected: {
          if self.isActive && !Task.isCancelled { connected() }
        }, receive: { name, id, envelope in
          guard self.isActive, !Task.isCancelled else { return }
          if !id.isEmpty { cursor = id }
          let event = name.isEmpty ? envelope["type"].text : name
          receive(event, id, envelope["data"])
        })
      } catch where Task.isCancelled { return } catch {}
      pause = Date().timeIntervalSince(began) > 10 ? .milliseconds(1500) : min(pause * 2, .seconds(15))
      do { try await Task.sleep(for: pause) } catch { return }
    }
  }
}
