import Combine
import Foundation
import SwiftUI

/// One read of the server, kept until it is read again.
@MainActor final class AutoQuery: ObservableObject {
  @Published private(set) var data: ChatValue?
  @Published private(set) var failure: Error?
  @Published private(set) var fetching = false
  private var path = ""
  private var serial = 0

  var pending: Bool { data == nil && failure == nil }

  /// Reads `path`. Another address starts empty; the same one keeps what it shows until the answer is in.
  func load(_ session: AdminSession, _ path: String?, envelope: Bool = false) async {
    guard let path, !path.isEmpty else { return clear() }
    if path != self.path { clear() }
    self.path = path
    serial += 1
    let turn = serial
    fetching = true
    defer { if turn == serial { fetching = false } }
    do {
      let answer = envelope ? try await session.page(path) : try await session.get(path)
      guard turn == serial, !Task.isCancelled else { return }
      data = answer
      failure = nil
    } catch {
      guard turn == serial, !Task.isCancelled, !(error is CancellationError) else { return }
      failure = error
    }
  }

  /// What this address answered. While another one is being read, the old answer is not its.
  func value(_ path: String?) -> ChatValue? { path == self.path ? data : nil }
  func rows(_ path: String?) -> [ChatValue] { value(path)?.items ?? [] }

  func reload(_ session: AdminSession, envelope: Bool = false) async {
    await load(session, path, envelope: envelope)
  }

  func clear() {
    serial += 1
    path = ""
    data = nil
    failure = nil
    fetching = false
  }

  /// A write that answers with the record itself.
  func replace(_ value: ChatValue) {
    serial += 1
    data = value
    failure = nil
    fetching = false
  }

  /// The lines for a read that is not in: a spinner, or what went wrong with a way to try again.
  func state(_ session: AdminSession, _ message: String? = nil, prefix: String = "", envelope: Bool = false)
    -> [AutoItem]? {
    if failure != nil {
      return [
        .notice(prefix + "error", message ?? adminText("common.forms.actionFailed"), .danger),
        .button(prefix + "retry", adminText("common.retry")) { [weak self] in
          Task { await self?.reload(session, envelope: envelope) }
        }
      ]
    }
    return data == nil ? [.loading(prefix + "loading")] : nil
  }
}

/// One page of a list at a time, walked by the server's cursors.
@MainActor final class AutoPages: ObservableObject {
  @Published private(set) var cursor = ""
  @Published private(set) var backward = false
  @Published private(set) var index = 0
  @Published private(set) var limit = 25
  let query = AutoQuery()
  private var link: AnyCancellable?

  init() {
    link = query.objectWillChange.sink { [weak self] _ in self?.objectWillChange.send() }
  }

  var rows: [ChatValue] { query.data?["data"].items ?? [] }
  private var meta: ChatValue { query.data?["meta"] ?? .null }
  var total: Int? {
    if case .number(let count) = meta["total"] { return Int(count) }
    return nil
  }

  func path(_ base: String, _ params: [(String, String)] = []) -> String {
    var pairs = params.filter { !$0.1.isEmpty }
    pairs.append(("direction", backward ? "backward" : "forward"))
    pairs.append(("limit", String(limit)))
    if !cursor.isEmpty { pairs.append(("cursor", cursor)) }
    return base + "?" + pairs.map { $0.0 + "=" + Auto.query($0.1) }.joined(separator: "&")
  }

  func load(_ session: AdminSession, _ path: String?) async {
    await query.load(session, path, envelope: true)
  }

  /// Another filter: its first page. A cursor names a row of the list before it.
  func reset() {
    cursor = ""
    backward = false
    index = 0
  }

  func state(_ session: AdminSession, _ message: String? = nil, prefix: String = "") -> [AutoItem]? {
    query.state(session, message, prefix: prefix, envelope: true)
  }

  func pager(_ id: String = "pager") -> [AutoItem] {
    guard query.data != nil else { return [] }
    let more = meta["hasMore"].yes
    let count = total.map { max(1, ($0 + limit - 1) / limit) } ?? (index + (more ? 2 : 1))
    return [AutoItem(id: id, label: "", kind: .pager(AutoPagerState(
      page: index + 1, pageCount: count, total: total, pageSize: limit,
      onPage: { [weak self] in self?.turn(to: $0 - 1) },
      onPageSize: { [weak self] in
        self?.limit = $0
        self?.reset()
      })))]
  }

  private func turn(to next: Int) {
    if next > index {
      let target = meta["nextCursor"].text
      guard !target.isEmpty else { return }
      cursor = target
      backward = false
      index += 1
    } else {
      let target = meta["prevCursor"].text
      guard !target.isEmpty, next > 0 else { return reset() }
      cursor = target
      backward = true
      index = next
    }
  }
}

/// A write a person started: one at a time, with what it is and how it failed.
@MainActor final class AutoWork: ObservableObject {
  @Published private(set) var running: String?
  @Published var error: String?

  var busy: Bool { running != nil }

  func run(
    _ id: String, _ session: AdminSession, fallback: String? = nil, _ work: @escaping @MainActor () async throws -> Void
  ) {
    guard running == nil else { return }
    running = id
    error = nil
    Task {
      defer { running = nil }
      do {
        try await work()
      } catch is CancellationError {
        return
      } catch {
        self.error = session.errorMessage(error, fallback: fallback)
      }
    }
  }
}

/// Saves a record as it changes: at once for a choice, when typing rests for a text, and what is held on the way out.
/// Every save carries the whole edited part, so a later one replaces an earlier one still waiting.
@MainActor final class AutoSaver: ObservableObject {
  typealias Write = @MainActor () async throws -> Void
  enum State { case idle, saving, saved, failed }

  @Published private(set) var state = State.idle
  @Published private(set) var failure: Error?
  private var held: Write?
  private var last: Write?
  private var timer: Task<Void, Never>?
  private var writing = false

  func save(typed: Bool = false, _ write: @escaping Write) {
    held = write
    timer?.cancel()
    if typed {
      timer = Task { [weak self] in
        try? await Task.sleep(for: .milliseconds(800))
        if !Task.isCancelled { self?.flush() }
      }
    } else {
      flush()
    }
  }

  func flush() {
    timer?.cancel()
    timer = nil
    guard !writing, let write = held else { return }
    held = nil
    last = write
    writing = true
    state = .saving
    // Not the view's own task: a sheet that closes still saves what was typed in it.
    Task {
      do {
        try await write()
        failure = nil
        last = nil
        state = .saved
      } catch {
        failure = error
        state = .failed
      }
      writing = false
      if held != nil { flush() }
    }
  }

  func retry() {
    if held == nil { held = last }
    flush()
  }

  /// Nothing more to say about an earlier failure: the form changed and does not hold yet.
  func forget() {
    timer?.cancel()
    timer = nil
    held = nil
  }

  /// "Saving…", "Saved", or what failed with a way to try again.
  func status(_ session: AdminSession, message: String? = nil) -> [AutoItem] {
    switch state {
    case .idle: return []
    case .saving: return [.notice("autosave", adminText("common.autosave.saving"))]
    case .saved: return [.notice("autosave", adminText("common.autosave.saved"), .success)]
    case .failed:
      let failed = adminText("common.autosave.failed")
      let reason = message ?? failure.map { session.errorMessage($0, fallback: failed) } ?? failed
      return [
        .notice("autosave", reason, .danger),
        .button("autosave-retry", adminText("common.autosave.retry")) { [weak self] in self?.retry() }
      ]
    }
  }
}
