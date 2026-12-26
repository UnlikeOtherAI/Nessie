import SwiftUI

/// Refresh the authorized HTTP projection when the activity socket hints at a change.
@MainActor struct ClientsInboxLive: ViewModifier {
  @ObservedObject var api: ChatAPI
  let key: String
  /// Nil where the web asks again only on an event.
  let interval: Int?
  var events: Set<String> = [
    "comms.updated", "comms.contacts.updated", "comms.outbox.updated",
    "message.new", "message.updated", "message.deleted", "message.disclosure.changed",
    "task.updated", "task.activity", "board.updated", "directory.updated",
    "table.changed", "dashboard.updated", "alert.created", "alert.read", "thread.read",
  ]
  let refresh: @MainActor () async -> Void
  @Environment(\.scenePhase) private var phase
  @State private var activity: AsyncStream<Void>.Continuation?

  private struct Lifetime: Equatable {
    let grant: ClientsGrant
    let active: Bool
    var query = ""
  }

  func body(content: Content) -> some View {
    let socket = Lifetime(grant: ClientsGrant(api), active: phase == .active)
    content.task(id: socket) {
      guard !Task.isCancelled, phase == .active, api.isActive else { return }
      await listen()
    }.task(id: Lifetime(grant: socket.grant, active: socket.active, query: key)) {
      guard !Task.isCancelled, phase == .active, api.isActive else { return }
      let (events, signal) = AsyncStream<Void>.makeStream(bufferingPolicy: .bufferingNewest(1))
      activity = signal
      await withTaskGroup(of: Void.self) { jobs in
        jobs.addTask {
          signal.yield(())
          // With no timer the stream stays open for the socket's events.
          guard let interval else { return }
          defer { signal.finish() }
          while !Task.isCancelled, api.isActive {
            do { try await Task.sleep(for: .seconds(interval)) } catch { break }
            signal.yield(())
          }
        }
        for await _ in events {
          guard !Task.isCancelled, api.isActive else { break }
          await refresh()
        }
        signal.finish()
        jobs.cancelAll()
      }
    }
  }

  private func listen() async {
    var delay = 1
    var hasSubscribed = false
    let org = api.drafts.scope.organization
    let scopes: [[String: String]] = [
      ["kind": "organization", "organizationId": org],
      ["kind": "team", "organizationId": org, "teamId": api.teamID],
      ["kind": "user", "organizationId": org, "userId": api.userID],
    ]
    let subscription: [String: Any] = ["type": "set_subscriptions", "scopes": scopes]
    guard let frame = try? JSONSerialization.data(withJSONObject: subscription) else { return }
    while !Task.isCancelled, api.isActive {
      do {
        let socket = try api.activitySocket()
        try await withTaskCancellationHandler {
          try Task.checkCancellation()
          socket.resume()
          defer { socket.cancel(with: .goingAway, reason: nil) }
          if let payload = String(bytes: frame, encoding: .utf8) {
            try await socket.send(.string(payload))
          }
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
            try Task.checkCancellation()
            guard let item = ChatValue.decodeJSON(data) else { continue }
            if item["type"].text == "subscribed" {
              delay = 1
              if hasSubscribed {
                api.noteMutation()
                activity?.yield(())
              }
              hasSubscribed = true
            } else if item["type"].text == "event" && events.contains(item["event"].text) {
              api.noteMutation()
              activity?.yield(())
            }
          }
        } onCancel: { socket.cancel(with: .goingAway, reason: nil) }
      } catch { if Task.isCancelled { return } }
      do { try await Task.sleep(for: .milliseconds(Int.random(in: 750...1250) * delay)) } catch { return }
      delay = min(delay * 2, 30)
    }
  }
}
