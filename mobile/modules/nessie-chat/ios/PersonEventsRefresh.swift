import SwiftUI

/// What a list listens for on the person's event stream, as the web's facades do.
enum PersonEventNames {
  static let alerts: Set<String> = ["alert.created", "alert.read", "realtime.gap"]
  static let threads: Set<String> = [
    "alert.created", "message.deleted", "message.reply", "message.reply.meta", "thread.read", "realtime.gap",
  ]
  static let unreadMessages: Set<String> = [
    "message.deleted", "message.new", "message.reply", "thread.read", "realtime.gap",
  ]
}

extension View {
  /// Reads a list again when the person's event stream says it changed, and once on every reconnect,
  /// which a replay cannot stand in for. Events that arrive during a read ask for one more.
  func followsPersonEvents(
    _ api: ChatAPI, _ names: Set<String>, refresh: @escaping @MainActor () async -> Void
  ) -> some View {
    followsPersonEvents(api, refresh: refresh) { name, _ in name == "connected" || names.contains(name) }
  }

  /// The same for a page that also has to know what an event is about. Asked with "connected" and no data
  /// each time the stream comes up.
  func followsPersonEvents(
    _ api: ChatAPI, refresh: @escaping @MainActor () async -> Void,
    concerns: @escaping @MainActor (String, ChatValue) -> Bool
  ) -> some View {
    modifier(PersonEventsRefresh(api: api, concerns: concerns, refresh: refresh))
  }
}

@MainActor private final class PersonEventsQueue {
  private var wanted = false
  private var running: Task<Void, Never>?

  func ask(_ refresh: @escaping @MainActor () async -> Void) {
    wanted = true
    guard running == nil else { return }
    running = Task { [weak self] in
      while self?.wanted == true && !Task.isCancelled {
        do { try await Task.sleep(for: .milliseconds(400)) } catch { break }
        self?.wanted = false
        await refresh()
      }
      self?.running = nil
    }
  }

  func stop() {
    wanted = false
    running?.cancel()
    running = nil
  }
}

private struct PersonEventsRefresh: ViewModifier {
  let api: ChatAPI
  let concerns: @MainActor (String, ChatValue) -> Bool
  let refresh: @MainActor () async -> Void
  @Environment(\.scenePhase) private var scenePhase
  @State private var visible = false
  @State private var queue = PersonEventsQueue()

  func body(content: Content) -> some View {
    content
      .onAppear { visible = true }
      .onDisappear {
        visible = false
        queue.stop()
      }
      .task(id: [api.owner, visible && scenePhase == .active ? "on" : "off"]) {
        guard visible, scenePhase == .active else { return }
        await api.followChannels(after: "", connected: {
          if concerns("connected", .null) { queue.ask(refresh) }
        }, receive: { name, _, data in
          if concerns(name, data) { queue.ask(refresh) }
        })
      }
  }
}
