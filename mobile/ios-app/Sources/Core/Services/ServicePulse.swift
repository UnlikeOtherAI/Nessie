import Foundation

/// Foreground-aware repeating runner matching `mobile/src/core/services/pulse.ts`.
@MainActor
public final class ServicePulse {
  private let interval: TimeInterval
  private let run: (_ wanted: @escaping () -> Bool) async throws -> Void
  private let onLeave: (() async -> Void)?

  private var foreground = true
  private var ended = false
  private var running = false
  private var askedAgain = false
  private var turn = 0
  private var waitTask: Task<Void, Never>?

  public init(
    interval: TimeInterval,
    foreground: Bool = true,
    run: @escaping (_ wanted: @escaping () -> Bool) async throws -> Void,
    onLeave: (() async -> Void)? = nil
  ) {
    self.interval = interval
    self.foreground = foreground
    self.run = run
    self.onLeave = onLeave
  }

  public func start() {
    ended = false
    if foreground { begin() }
  }

  public func setForeground(_ isFront: Bool) {
    guard isFront != foreground, !ended else { return }
    foreground = isFront
    if isFront {
      begin()
    } else {
      waitTask?.cancel()
      waitTask = nil
      if let onLeave { Task { await onLeave() } }
    }
  }

  public func triggerNow() {
    guard !ended, foreground else { return }
    if running { askedAgain = true } else { begin() }
  }

  public func stop() {
    ended = true
    turn += 1
    waitTask?.cancel()
    waitTask = nil
  }

  private func begin() {
    guard !ended, foreground else { return }
    turn += 1
    let mine = turn
    running = true
    askedAgain = false
    waitTask?.cancel()
    Task { [weak self] in
      guard let self else { return }
      do {
        try await self.run { [weak self] in
          guard let self else { return false }
          return !self.ended && self.turn == mine
        }
      } catch {
        // Transient network errors retry on the next pulse interval.
      }
      self.finish(mine: mine)
    }
  }

  private func finish(mine: Int) {
    guard !ended, mine == turn else { return }
    running = false
    guard foreground else { return }
    if askedAgain {
      begin()
    } else {
      scheduleNext()
    }
  }

  private func scheduleNext() {
    waitTask?.cancel()
    let delay = interval
    waitTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(delay))
      guard let self, !Task.isCancelled else { return }
      self.begin()
    }
  }
}

/// Shared WebSocket activity stream (`/api/v1/messaging/activity`) open only while at least one
/// service is listening in the foreground.
@MainActor
public final class ActivityFeed {
  public struct Follower {
    public let id: UUID
    public let onJoined: (() -> Void)?
    public let onLost: (() -> Void)?
    public let onEvent: (_ name: String, _ data: JSONValue) -> Void

    public init(
      onJoined: (() -> Void)? = nil,
      onLost: (() -> Void)? = nil,
      onEvent: @escaping (_ name: String, _ data: JSONValue) -> Void
    ) {
      self.id = UUID()
      self.onJoined = onJoined
      self.onLost = onLost
      self.onEvent = onEvent
    }
  }

  private let config: AppConfig
  private let store: SessionStore
  private var followers: [UUID: Follower] = [:]
  private var session: URLSession?
  private var socket: URLSessionWebSocketTask?
  private var pingTask: Task<Void, Never>?
  private var retryTask: Task<Void, Never>?
  private var listening = false
  private var retryDelay: TimeInterval = 1.0
  private var connectionID = 0

  public init(config: AppConfig, store: SessionStore) {
    self.config = config
    self.store = store
  }

  @discardableResult
  public func follow(_ follower: Follower) -> () -> Void {
    followers[follower.id] = follower
    if socket == nil && retryTask == nil {
      connect()
    } else if listening {
      follower.onJoined?()
    }
    return { [weak self] in
      guard let self else { return }
      self.followers.removeValue(forKey: follower.id)
      if self.followers.isEmpty { self.disconnect() }
    }
  }

  public func disconnect() {
    connectionID += 1
    listening = false
    pingTask?.cancel()
    pingTask = nil
    retryTask?.cancel()
    retryTask = nil
    socket?.cancel(with: .goingAway, reason: nil)
    socket = nil
    session?.invalidateAndCancel()
    session = nil
  }

  private func connect() {
    guard !followers.isEmpty, let open = store.session else { return }
    disconnect()
    let mine = connectionID
    let wsBase = config.apiOrigin.hasPrefix("https")
      ? "wss" + config.apiOrigin.dropFirst(5)
      : "ws" + config.apiOrigin.dropFirst(4)
    let encodedToken = open.token.addingPercentEncoding(withAllowedCharacters: .urlQueryAllowed) ?? open.token
    guard let url = URL(string: "\(wsBase)/api/v1/messaging/activity?token=\(encodedToken)") else { return }
    let urlSession = URLSession(configuration: .default)
    let task = urlSession.webSocketTask(with: url)
    self.session = urlSession
    self.socket = task
    task.resume()

    let orgID = open.me.organizationID
    let subscribe = JSONStringify.object([
      "type": "set_subscriptions",
      "scopes": [
        ["kind": "user", "organizationId": orgID, "userId": open.me.userID],
        ["kind": "organization", "organizationId": orgID],
        ["kind": "executor_inventory", "organizationId": orgID],
      ],
    ])
    task.send(.string(subscribe)) { _ in }
    startPing(task: task, mine: mine)
    readLoop(task: task, mine: mine)
  }

  private func startPing(task: URLSessionWebSocketTask, mine: Int) {
    pingTask?.cancel()
    pingTask = Task { [weak self] in
      while !Task.isCancelled {
        try? await Task.sleep(for: .seconds(30))
        guard let self, !Task.isCancelled, self.connectionID == mine else { break }
        try? await task.send(.string(#"{"type":"ping"}"#))
      }
    }
  }

  private func readLoop(task: URLSessionWebSocketTask, mine: Int) {
    Task { [weak self] in
      while !Task.isCancelled {
        do {
          let message = try await task.receive()
          guard let self, self.connectionID == mine else { return }
          if case .string(let text) = message { self.handleMessage(text) }
        } catch {
          guard let self, self.connectionID == mine else { return }
          self.handleClosed(mine: mine)
          return
        }
      }
    }
  }

  private func handleMessage(_ text: String) {
    let json = JSONValue.decode(text)
    let kind = json["type"].text
    if kind == "subscribed" {
      retryDelay = 1.0
      listening = true
      for follower in followers.values { follower.onJoined?() }
    } else if kind == "event" {
      let name = json["event"].text
      let data = json["data"]
      for follower in followers.values { follower.onEvent(name, data) }
    }
  }

  private func handleClosed(mine: Int) {
    guard connectionID == mine, !followers.isEmpty else { return }
    listening = false
    pingTask?.cancel()
    pingTask = nil
    socket = nil
    session?.invalidateAndCancel()
    session = nil
    for follower in followers.values { follower.onLost?() }
    let delay = retryDelay
    retryDelay = min(30.0, retryDelay * 2.0)
    retryTask = Task { [weak self] in
      try? await Task.sleep(for: .seconds(delay))
      guard let self, !Task.isCancelled, self.connectionID == mine else { return }
      self.retryTask = nil
      self.connect()
    }
  }
}
