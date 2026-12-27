import Combine
import Foundation
import SwiftUI
import UIKit

/// Rings for calls that arrive while the app is open, from the server's own event stream, and for a call a
/// push tap names. Every ring is read again under the recipient's session before it makes a sound, and it
/// ends by itself when the call is cancelled or answered on another device.
@MainActor
final class CallRingCenter: ObservableObject {
  static let shared = CallRingCenter()

  /// Posted when a call changes, naming its channel when the event does. A conversation's header reads
  /// its room's call again.
  static let roomCallChanged = Notification.Name("NessieRoomCallChanged")

  /// The call on screen, and what to say about it.
  @Published private(set) var call: IncomingCall?
  @Published private(set) var presentation: CallRingPresentation = .ringing
  @Published private(set) var pending = false
  /// The tone could not be played. The screen still shows the call.
  @Published private(set) var toneFailed = false

  private static let terminalInvites: Set<String> = ["accepted", "cancelled", "declined", "missed"]
  private static let terminalCalls: Set<String> = ["cancelled", "declined", "ended", "missed"]

  private var log = CallRingLog()
  private var dismissed: Set<String> = []
  private var deepLinked: IncomingCall?
  private var presented: (call: IncomingCall, presentation: CallRingPresentation)?
  private var verifiedSoundCallID: String?
  private var quietHours: [String: ChatValue] = [:]
  /// A call a push tap named before any session could read it.
  private var waiting: IncomingCall.Signal?
  private var now = Date()
  private var clock: Task<Void, Never>?
  private var followers: [String: Task<Void, Never>] = [:]
  private var tokens: [String: UUID] = [:]
  private let sound = CallRingSound()
  private weak var cover: NativeChatSheetController<AnyView>?

  private init() {}

  /// Cancels SSE streams and clears transient caches while backgrounded; streams reconnect on foreground.
  func pauseForBackground() {
    for task in followers.values { task.cancel() }
    followers.removeAll(keepingCapacity: false)
    tokens.removeAll(keepingCapacity: false)
    quietHours.removeAll(keepingCapacity: false)
    if call == nil { dismissed.removeAll(keepingCapacity: false) }
  }

  /// Restores SSE listeners for active sessions when returning to the foreground.
  func resumeFromBackground() {
    for api in ChatSessions.shared.sessions.values where api.isActive {
      admit(api)
    }
  }

  /// One stream per signed-in person and team, however many pages that session has. A stream that
  /// closes is opened again from the last frame it delivered, more slowly each time it fails at once.
  func admit(_ api: ChatAPI) {
    let scope = Self.scope(api)
    guard api.isActive, followers[scope] == nil else { return }
    let token = UUID()
    tokens[scope] = token
    followers[scope] = Task { [weak self] in
      var cursor = ""
      var pause: Duration = .milliseconds(1500)
      while api.isActive && !Task.isCancelled {
        let began = Date()
        do {
          try await api.channelEvents(after: cursor, connected: {}) { name, id, value in
            if !id.isEmpty { cursor = id }
            let event = name.isEmpty ? value["event"].text : name
            Task { [weak self] in
              await self?.receive(event, id: id, value: value, api: api, scope: scope)
            }
          }
        } catch is CancellationError {
          return
        } catch {
          // The stream ended: it is opened again below, from the last frame it delivered.
        }
        pause = Date().timeIntervalSince(began) > 10 ? .milliseconds(1500) : min(pause * 2, .seconds(15))
        do { try await Task.sleep(for: pause) } catch { return }
      }
      self?.retired(api, token: token)
    }
    if let waiting { present(callID: waiting.callID, channelID: waiting.channelID) }
  }

  /// A push tap or a conversation's `?incomingCall=` address names a call. It is shown only if the
  /// authorized read still finds it ringing for this person. The notification has already sounded, so
  /// this ring is silent.
  func present(callID: String, channelID: String) {
    guard UUID(uuidString: callID) != nil, UUID(uuidString: channelID) != nil else { return }
    let signal = IncomingCall.Signal(callID: callID, channelID: channelID, revision: 0)
    guard let api = selectedSession() else {
      waiting = signal
      return
    }
    waiting = nil
    Task { [weak self] in
      guard let self, let record = await self.read(channelID: channelID, api: api), record.id == signal.callID,
            let call = IncomingCall(record: record, signal: signal, me: api.userID, now: Date(), source: api.owner)
      else { return }
      self.deepLinked = call
      self.refresh()
    }
  }

  // MARK: Answering

  func accept() {
    guard let target = call, !pending else { return }
    if presentation == .ringing { join() }
    guard let api = session(for: target) else {
      show(target, .retry)
      return
    }
    pending = true
    Task { [weak self] in
      guard let self else { return }
      defer { self.pending = false }
      do {
        let answer = try await api.get("/api/v1/messaging/calls/" + target.callID + "/accept", "POST", [:])
        guard api.isActive, !Task.isCancelled else { return }
        self.show(target, .answer(answer["code"].text))
      } catch where !Task.isCancelled && api.isActive {
        self.show(target, .failure((error as? ChatFailure)?.code, declining: false))
      } catch {}
    }
  }

  func decline() {
    guard let target = call, !pending else { return }
    guard let api = session(for: target) else {
      show(target, .retryDecline)
      return
    }
    pending = true
    Task { [weak self] in
      guard let self else { return }
      defer { self.pending = false }
      do {
        _ = try await api.get("/api/v1/messaging/calls/" + target.callID + "/decline", "POST", [:])
        guard api.isActive, !Task.isCancelled else { return }
        if self.call?.callID == target.callID { self.close() }
      } catch where !Task.isCancelled && api.isActive {
        self.show(target, .failure((error as? ChatFailure)?.code, declining: true))
      } catch {}
    }
  }

  /// The meeting opens in its provider's own app or in the browser, never inside Nessie.
  func join() {
    guard let target = call, let url = URL(string: target.meetingAddress), url.scheme == "https" else { return }
    UIApplication.shared.open(url)
  }

  /// Closes the screen. A call still ringing will not ring again in this visit.
  func close() {
    if let call { dismissed.insert(call.callID) }
    deepLinked = nil
    presented = nil
    verifiedSoundCallID = nil
    refresh()
  }

  // MARK: The event stream

  private func receive(_ name: String, id: String, value: ChatValue, api: ChatAPI, scope: String) async {
    guard api.isActive, name.hasPrefix("call."), value.isObject else { return }
    if name == "call.incoming" {
      guard let signal = IncomingCall.Signal(value) else { return }
      await ring(signal, api: api, attempt: 1)
      return
    }
    guard log.admits(eventID: id, scope: scope) else { return }
    if name == "call.invite.updated", value["userId"].text == api.userID,
       Self.terminalInvites.contains(value["state"].text) {
      end(value["callId"].text, revision: value["revision"].count)
    } else if name == "call.updated", Self.terminalCalls.contains(value["status"].text) {
      end(value["callId"].text, revision: value["revision"].count)
    } else { return }
    refresh()
    NotificationCenter.default.post(name: Self.roomCallChanged, object: value["channelId"].text)
  }

  /// Delivery is only a hint. Every ring, a replayed one too, is read again through this recipient's
  /// session. A read that fails is asked twice more before it is given up.
  private func ring(_ signal: IncomingCall.Signal, api: ChatAPI, attempt: Int) async {
    guard api.isActive, log.tombstones[signal.callID].map({ signal.revision > $0 }) ?? true else { return }
    do {
      let record = try await api.get("/api/v1/messaging/channels/" + signal.channelID + "/call")
      guard api.isActive, !Task.isCancelled, record.isObject else { return }
      if let call = IncomingCall(record: record, signal: signal, me: api.userID, now: Date(), source: api.owner) {
        log.arrive(call, now: Date())
        verifiedSoundCallID = call.callID
        readQuietHours(call.source)
        refresh()
      }
    } catch where !Task.isCancelled && api.isActive && attempt < 3 {
      do { try await Task.sleep(nanoseconds: 3_000_000_000) } catch { return }
      await ring(signal, api: api, attempt: attempt + 1)
    } catch {}
  }

  /// The call ended for this person: cancelled, or answered somewhere else.
  private func end(_ callID: String, revision: Int) {
    log.end(callID, revision: revision)
    if presented == nil, deepLinked?.callID == callID { deepLinked = nil }
    if verifiedSoundCallID == callID { verifiedSoundCallID = nil }
  }

  private func show(_ call: IncomingCall, _ answer: CallRingPresentation) {
    presented = (call, answer)
    refresh()
  }

  private func read(channelID: String, api: ChatAPI) async -> ChatValue? {
    do {
      let record = try await api.get("/api/v1/messaging/channels/" + channelID + "/call")
      guard api.isActive, !Task.isCancelled else { return nil }
      return record.isObject ? record : nil
    } catch where !Task.isCancelled && api.isActive {
      // Nothing is known about a call that cannot be read, so nothing is shown for it.
      return nil
    } catch { return nil }
  }

  /// The person's quiet hours, read once per session. A window that cannot be read mutes nothing.
  private func readQuietHours(_ source: String) {
    guard quietHours[source] == nil, let api = ChatSessions.shared.sessions[source], api.isActive else { return }
    quietHours[source] = .null
    Task { [weak self] in
      do {
        let me = try await api.get("/api/auth/me")
        guard let self, api.isActive, !Task.isCancelled else { return }
        self.quietHours[source] = me["user"]["preferences"]["pushQuietHours"]
        self.refresh()
      } catch where !Task.isCancelled && api.isActive {
        // Asked again on the next ring.
        self?.quietHours[source] = nil
      } catch {}
    }
  }

  // MARK: What is on screen

  private func refresh() {
    now = Date()
    if let linked = deepLinked, !log.isLive(linked, at: now) { deepLinked = nil }
    if let response = presented, response.presentation == .retry || response.presentation == .retryDecline,
       !log.isLive(response.call, at: now) { presented = nil }
    let current = log.live(at: now).first { !dismissed.contains($0.callID) }
    let shown = presented?.call ?? deepLinked ?? current
    if call != shown {
      call = shown
      pending = false
    }
    presentation = presented?.presentation ?? .ringing
    updateClock()
    updateSound()
    updateCover()
  }

  private func updateClock() {
    let tracking = !log.live(at: now).isEmpty || deepLinked != nil || presented != nil
    if tracking, clock == nil {
      clock = Task { [weak self] in
        while !Task.isCancelled {
          do { try await Task.sleep(nanoseconds: 1_000_000_000) } catch { return }
          guard let self else { return }
          self.refresh()
        }
      }
    } else if !tracking, let clock {
      clock.cancel()
      self.clock = nil
    }
  }

  private func updateSound() {
    let focused = PhoneStackHost.current?.palette.focused == true
    let hours = call.flatMap { quietHours[$0.source] } ?? .null
    let muted = focused || CallRingTime.withinQuietHours(hours, now: now)
    let ringing = call.map { presentation == .ringing && verifiedSoundCallID == $0.callID } ?? false
    sound.setPlaying(ringing && !muted)
    let failed = sound.problem != nil
    if toneFailed != failed { toneFailed = failed }
  }

  /// The system took the screen away because the screen under it went: the ring ends with it.
  func coverClosed() { close() }

  private func updateCover() {
    if call != nil {
      guard cover == nil, let root = CallRingCover.topController() else { return }
      let host = CallRingCover.make(center: self)
      cover = host
      root.present(host, animated: true)
    } else if let cover {
      self.cover = nil
      cover.onDismiss = nil
      cover.dismiss(animated: true)
    }
  }

  // MARK: Sessions

  /// A session went away. Its rings go with it, and another page of the same person and team takes over.
  private func retired(_ api: ChatAPI, token: UUID) {
    let scope = Self.scope(api)
    // A newer stream for the same person owns the scope now.
    guard tokens[scope] == token else { return }
    tokens[scope] = nil
    followers[scope] = nil
    log.forget(source: api.owner)
    if deepLinked?.source == api.owner { deepLinked = nil }
    if presented?.call.source == api.owner { presented = nil }
    refresh()
    guard !api.isActive,
          let next = ChatSessions.shared.sessions.values.first(where: {
            $0 !== api && $0.isActive && Self.scope($0) == scope
          })
    else { return }
    admit(next)
  }

  private func session(for call: IncomingCall) -> ChatAPI? {
    ChatSessions.shared.sessions[call.source].flatMap { $0.isActive ? $0 : nil }
  }

  /// The session that speaks for the person now: the one behind the Channels home, or any live one.
  private func selectedSession() -> ChatAPI? {
    let live = ChatSessions.shared.sessions.values.filter { $0.isActive }
    return live.first { $0.path == "/channels-home" } ?? live.first
  }

  private static func scope(_ api: ChatAPI) -> String {
    api.generation + "/" + api.userID + "/" + api.teamID
  }
}
