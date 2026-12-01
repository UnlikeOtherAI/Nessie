import SwiftUI

/// Refresh the authorized HTTP projection when the activity socket hints at a change.
struct ClientsInboxLive: ViewModifier {
  @ObservedObject var api: ChatAPI
  let key: String
  let interval: Int
  let refresh: @MainActor () async -> Void
  @Environment(\.scenePhase) private var phase

  func body(content: Content) -> some View {
    content.task(id: [key, String(api.credentialRevision), phase == .active ? "active" : "paused"]) {
      guard phase == .active, api.isActive else { return }
      let (events, signal) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
      await withTaskGroup(of: Void.self) { jobs in
        jobs.addTask {
          while !Task.isCancelled, api.isActive {
            signal.yield(())
            do { try await Task.sleep(for: .seconds(interval)) } catch { break }
          }
        }
        jobs.addTask { await listen(signal) }
        for await _ in events {
          guard !Task.isCancelled, api.isActive else { break }
          await refresh()
        }
        signal.finish()
        jobs.cancelAll()
      }
    }
  }

  private func listen(_ signal: AsyncStream<Void>.Continuation) async {
    var delay = 1
    let org = api.drafts.scope.organization
    let scopes = [["kind": "organization", "organizationId": org],
      ["kind": "user", "organizationId": org, "userId": api.userID]]
    let subscription: [String: Any] = ["type": "set_subscriptions", "scopes": scopes]
    guard let frame = try? JSONSerialization.data(withJSONObject: subscription) else { return }
    while !Task.isCancelled, api.isActive {
      do {
        let socket = try api.activitySocket()
        try await withTaskCancellationHandler {
          try Task.checkCancellation()
          socket.resume()
          defer { socket.cancel(with: .goingAway, reason: nil) }
          try await socket.send(.string(String(decoding: frame, as: UTF8.self)))
          let ping = Task {
            do {
              while !Task.isCancelled {
                try await Task.sleep(for: .seconds(30))
                try await socket.send(.string(#"{"type":"ping"}"#))
              }
            } catch { if !Task.isCancelled { socket.cancel(with: .goingAway, reason: nil) } }
          }
          defer { ping.cancel() }
          while !Task.isCancelled, api.isActive {
            let data: Data
            switch try await socket.receive() {
            case .string(let string): data = Data(string.utf8)
            case .data(let bytes): data = bytes
            @unknown default: continue
            }
            guard let item = try? JSONDecoder().decode(ChatValue.self, from: data) else { continue }
            if item["type"].text == "subscribed" {
              delay = 1
              signal.yield(())
            } else if item["type"].text == "event" && ["comms.updated", "comms.contacts.updated", "message.created", "message.updated"].contains(item["event"].text) {
              signal.yield(())
            }
          }
        } onCancel: { socket.cancel(with: .goingAway, reason: nil) }
      } catch { if Task.isCancelled { return } }
      do { try await Task.sleep(for: .milliseconds(Int.random(in: 750...1250) * delay)) } catch { return }
      delay = min(delay * 2, 30)
    }
  }
}
