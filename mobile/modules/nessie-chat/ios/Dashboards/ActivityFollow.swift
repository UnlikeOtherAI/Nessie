import Foundation

/// Listens on the activity socket, the one stream that carries dashboard and team scopes. Calls
/// `changed` for every event `wanted` accepts, and on each subscription after the first, since
/// events sent while the connection was down are gone. Returns when the task is cancelled.
@MainActor func followActivity(
  api: ChatAPI, scopes: [[String: Any]], wanted: (String, ChatValue) -> Bool, changed: () -> Void
) async {
  let subscription: [String: Any] = ["type": "set_subscriptions", "scopes": scopes]
  let frame: String
  do {
    let data = try JSONSerialization.data(withJSONObject: subscription)
    guard let text = String(bytes: data, encoding: .utf8) else { return }
    frame = text
  } catch {
    NSLog("[NessieActivity] The subscription could not be written: %@", error.localizedDescription)
    return
  }
  var delay = 1
  var subscribed = 0
  while !Task.isCancelled, api.isActive {
    do {
      let socket = try api.activitySocket()
      try await withTaskCancellationHandler {
        try Task.checkCancellation()
        socket.resume()
        defer { socket.cancel(with: .goingAway, reason: nil) }
        try await socket.send(.string(frame))
        let ping = Task {
          do {
            while !Task.isCancelled {
              try await Task.sleep(for: .seconds(30))
              try await socket.send(.string(#"{"type":"ping"}"#))
            }
          } catch {
            // A ping that cannot be sent ends the socket, and the loop below opens another.
            socket.cancel(with: .goingAway, reason: nil)
          }
        }
        defer { ping.cancel() }
        while !Task.isCancelled, api.isActive {
          let data: Data
          switch try await socket.receive() {
          case .string(let string): data = Data(string.utf8)
          case .data(let bytes): data = bytes
          @unknown default: continue
          }
          try Task.checkCancellation()
          let item = try JSONDecoder().decode(ChatValue.self, from: data)
          if item["type"].text == "subscribed" {
            delay = 1
            subscribed += 1
            api.noteMutation()
            if subscribed > 1 { changed() }
          } else if item["type"].text == "event", wanted(item["event"].text, item["data"]) {
            api.noteMutation()
            changed()
          }
        }
      } onCancel: {
        socket.cancel(with: .goingAway, reason: nil)
      }
    } catch {
      if Task.isCancelled { return }
      NSLog("[NessieActivity] The activity socket stopped: %@", error.localizedDescription)
    }
    do { try await Task.sleep(for: .seconds(delay)) } catch { return }
    delay = min(delay * 2, 30)
  }
}
