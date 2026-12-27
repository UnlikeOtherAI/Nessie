import SwiftUI

/// Transcript load phase (`.ready` with empty rows is distinct from `.loading`).
enum ChatTranscriptPhase: Equatable {
  case loading, ready, failed(String)
}

/// Team-scoped transcript store with latest-page + scrolled-view delta merging.
@MainActor
final class ChatTranscriptStore: ObservableObject {
  let thread: String
  let root: String?
  @Published private(set) var phase: ChatTranscriptPhase
  /// True once the rows are from a read made in this session, not only from the last visit.
  @Published private(set) var fresh: Bool
  @Published private(set) var rows: [ChatValue]
  @Published private(set) var parent: ChatValue?
  @Published private(set) var cursor: String?
  @Published private(set) var loadingOlder = false
  @Published private(set) var olderFailed = false
  @Published private(set) var cardTextRecheck = 0
  private var api: ChatAPI
  private let remember: Bool
  private var requested = 0
  private var applied = 0
  private var refreshing: Task<Void, Never>?
  private var refreshToken = UUID()
  private var refreshAgain = false
  private var forceFullResync = false
  private var deltaSyncAt: String?
  private var cardTextRequests: [ChatCardTextRequest: Task<(text: String?, transient: Bool), Never>] = [:]
  private var cardTextRetryAfter: [ChatCardTextRequest: Date] = [:]
  private var cardTextOrder: [ChatCardTextRequest] = []

  private static let maxRowsInMemory = 160
  private static let backgroundRetainedRows = 40
  private var memoryObservers: [NSObjectProtocol] = []

  init(
    api: ChatAPI, thread: String, root: String?, remember: Bool, seed: ChatTranscriptPage?
  ) {
    self.api = api; self.fresh = false; self.thread = thread; self.root = root; self.remember = remember
    rows = seed?.messages ?? []; parent = seed?.parent; cursor = seed?.cursor; deltaSyncAt = seed?.syncAt
    phase = seed == nil ? .loading : .ready
    memoryObservers = [
      NotificationCenter.default.addObserver(
        forName: UIApplication.didReceiveMemoryWarningNotification, object: nil, queue: .main
      ) { [weak self] _ in Task { @MainActor in self?.trimForMemory() } },
      NotificationCenter.default.addObserver(
        forName: UIApplication.didEnterBackgroundNotification, object: nil, queue: .main
      ) { [weak self] _ in Task { @MainActor in self?.trimForMemory() } },
    ]
  }

  deinit {
    for observer in memoryObservers { NotificationCenter.default.removeObserver(observer) }
  }

  /// Drops older off-screen scrollback rows on backgrounding or memory warning, updating the cursor so
  /// scrolling up reloads them seamlessly.
  func trimForMemory(keeping count: Int? = nil) {
    let limit = count ?? Self.backgroundRetainedRows
    for task in cardTextRequests.values { task.cancel() }
    cardTextRequests.removeAll(keepingCapacity: false)
    cardTextRetryAfter.removeAll(keepingCapacity: false)
    cardTextOrder.removeAll(keepingCapacity: false)
    guard rows.count > limit else { return }
    let trimmed = Array(rows.suffix(limit))
    if let oldest = trimmed.first {
      cursor = "\(oldest["createdAt"].text)|\(oldest.id)"
    }
    rows = trimmed
  }

  /// A retained page gets a new grant after Back. Preserve rows and scroll, but never apply
  /// an answer from the previous owner.
  func bind(_ next: ChatAPI) {
    guard next !== api, next.drafts === api.drafts else { return }
    stop()
    api = next
    applied = requested
  }

  static func merged(_ first: [ChatValue], _ second: [ChatValue]) -> [ChatValue] {
    var ids = Set<String>()
    return (first + second).filter { ids.insert($0.id).inserted }.sorted {
      ($0["createdAt"].text, $0.id) < ($1["createdAt"].text, $1.id)
    }
  }

  func cardText(_ request: ChatCardTextRequest) async -> String? {
    guard fresh, request.threadID == thread, request.generation == api.generation, api.isActive else { return nil }
    if let until = cardTextRetryAfter[request], until <= Date() { forgetCardText(request) }
    if let existing = cardTextRequests[request] { return await existing.value.text }
    let task = Task { [api] () -> (text: String?, transient: Bool) in
      let path = "/api/v1/messaging/threads/\(request.threadID)/messages/\(request.messageID)/card-text"
      for attempt in 0...1 {
        do {
          guard api.isActive, !Task.isCancelled else { return (nil, false) }
          let response = try await api.get(path, "POST", ["locale": request.locale])
          let text = response["text"].text.trimmingCharacters(in: .whitespacesAndNewlines)
          guard api.isActive, !Task.isCancelled else { return (nil, false) }
          if response["text"] == .null { return (nil, true) }
          return (!text.isEmpty && text.utf16.count <= 8000 ? text : nil, false)
        } catch {
          let transient = error is URLError || ((error as? ChatFailure)?.status ?? 0) >= 500
          if attempt == 1 || !transient || Task.isCancelled { return (nil, transient) }
          try? await Task.sleep(nanoseconds: 1_000_000_000)
        }
      }
      return (nil, true)
    }
    cardTextRequests[request] = task
    cardTextOrder.append(request)
    if cardTextOrder.count > 128, let oldest = cardTextOrder.first { forgetCardText(oldest) }
    let result = await task.value
    if !task.isCancelled, result.transient { cardTextRetryAfter[request] = Date().addingTimeInterval(30) }
    return result.text
  }

  private func forgetCardText(_ request: ChatCardTextRequest) {
    cardTextRequests.removeValue(forKey: request)?.cancel()
    cardTextRetryAfter.removeValue(forKey: request)
    cardTextOrder.removeAll { $0 == request }
  }

  /// Reads the latest page or incremental delta covering all loaded messages (including scrolled
  /// older pages so edits, deletions, reactions, and reply updates land in place).
  func refresh(fullResync: Bool = false) async throws {
    requested += 1
    let request = requested
    let origin = api
    do {
      if !fullResync, let syncAt = deltaSyncAt, !syncAt.isEmpty {
        let oldest = rows.first?["createdAt"].text
        let delta = try await ChatTranscriptPage.readDelta(
          api, thread: thread, root: root, updatedSince: syncAt, fromCreatedAt: oldest
        )
        try Task.checkCancellation()
        guard origin === api, api.isActive, request > applied else { return }
        if delta.hasMore {
          // More than 200 changes occurred; replace rows with fresh page + cursor so no hole forms.
          let page = try await ChatTranscriptPage.read(api, thread: thread, root: root, forceNetwork: true)
          try Task.checkCancellation()
          guard origin === api, api.isActive, request > applied else { return }
          applied = request
          apply(page, replaceAll: true)
          return
        }
        applied = request
        applyDelta(messages: delta.messages, parent: delta.parent, syncAt: delta.syncAt)
      } else {
        let page = try await ChatTranscriptPage.read(api, thread: thread, root: root, forceNetwork: true)
        try Task.checkCancellation()
        guard origin === api, api.isActive, request > applied else { return }
        applied = request
        apply(page, replaceAll: fullResync)
      }
    } catch {
      if origin !== api || Task.isCancelled || error is CancellationError { throw error }
      let status = (error as? ChatFailure)?.status ?? 0
      if status == 403 || status == 404 || status == 410 {
        ChatSeeds.shared.forgetTranscript(api.generation, thread: thread, root: root)
        rows = []
        fresh = false
        parent = nil
        cursor = nil
        deltaSyncAt = nil
        phase = .failed(error.localizedDescription)
      } else if phase != .ready {
        phase = .failed(error.localizedDescription)
      }
      throw error
    }
  }

  private func applyDelta(messages: [ChatValue], parent nextParent: ChatValue?, syncAt: String?) {
    if let nextParent, parent != nextParent { parent = nextParent }
    if !messages.isEmpty {
      let next = Self.merged(messages, rows)
      if rows != next { rows = next }
    }
    if let syncAt, !syncAt.isEmpty { deltaSyncAt = syncAt }
    if remember {
      let latestSlice = Array(rows.suffix(40))
      let sliceHasMore = rows.count > latestSlice.count || cursor != nil
      let sliceCursor: String?
      if rows.count > latestSlice.count, let oldestInSlice = latestSlice.first {
        sliceCursor = "\(oldestInSlice["createdAt"].text)|\(oldestInSlice.id)"
      } else {
        sliceCursor = cursor
      }
      let snapshot = ChatTranscriptPage(
        thread: thread, root: root, messages: latestSlice,
        parent: parent, cursor: sliceCursor, syncAt: deltaSyncAt
      )
      ChatSeeds.shared.remember(snapshot, generation: api.generation)
      if !messages.isEmpty || deltaSyncAt != nil {
        let basePath = ChatTranscriptPage.messagesPath(thread: thread, root: root)
        let envelope: ChatValue = .object([
          "data": .array(latestSlice),
          "meta": .object([
            "hasMore": .flag(sliceHasMore),
            "nextCursor": sliceCursor.map(ChatValue.string) ?? .null,
            "prevCursor": .null,
          ]),
        ])
        ChatReadCache.shared.store(
          scope: api.cacheScope, generation: api.generation, path: basePath,
          value: envelope, etag: nil, deltaBase: nil, contentHash: nil, syncAt: deltaSyncAt
        )
      }
    }
    if phase != .ready { phase = .ready }
    if !fresh { fresh = true }
    recheckExpiredCardTexts()
  }

  private func apply(_ page: ChatTranscriptPage, replaceAll: Bool = false) {
    if remember { ChatSeeds.shared.remember(page, generation: api.generation) }
    if parent != page.parent { parent = page.parent }
    let fetched = page.messages
    let keep: [ChatValue]
    if replaceAll {
      keep = []
    } else if let first = fetched.first {
      let firstKey = (first["createdAt"].text, first.id)
      keep = rows.filter { ($0["createdAt"].text, $0.id) < firstKey }
    } else {
      keep = []
    }
    let next = Self.merged(fetched, keep)
    if rows != next { rows = next }
    if keep.isEmpty, cursor != page.cursor { cursor = page.cursor }
    if keep.isEmpty || deltaSyncAt == nil, let syncAt = page.syncAt, !syncAt.isEmpty { deltaSyncAt = syncAt }
    if phase != .ready { phase = .ready }
    if !fresh { fresh = true }
    recheckExpiredCardTexts()
  }

  private func recheckExpiredCardTexts() {
    // Reconnecting reads the transcript. Only expired misses can retry as a result of that read.
    let now = Date()
    let expired = cardTextRetryAfter.compactMap { $0.value <= now ? $0.key : nil }
    if !expired.isEmpty {
      for request in expired { forgetCardText(request) }
      cardTextRecheck += 1
    }
  }

  /// Asks for a read and returns at once. Asks that arrive while one runs are folded into one more.
  func requestRefresh() {
    requestRefresh(fullResync: false)
  }

  func requestRefresh(fullResync: Bool) {
    refreshAgain = true
    if fullResync { forceFullResync = true }
    guard refreshing == nil else { return }
    let token = UUID()
    refreshToken = token
    refreshing = Task { [weak self] in
      while let store = self, store.refreshAgain, !Task.isCancelled {
        store.refreshAgain = false
        let full = store.forceFullResync
        store.forceFullResync = false
        try? await store.refresh(fullResync: full)
      }
      if let store = self, store.refreshToken == token { store.refreshing = nil }
    }
  }

  /// Try again after a failed first read.
  func retry() {
    if case .failed = phase { phase = .loading }
    requestRefresh()
  }

  func loadOlder() async {
    guard let before = cursor, !loadingOlder else { return }
    let origin = api
    loadingOlder = true
    olderFailed = false
    defer { loadingOlder = false }
    do {
      let page = try await ChatTranscriptPage.read(api, thread: thread, root: root, before: before)
      try Task.checkCancellation()
      guard origin === api, api.isActive, cursor == before else { return }
      rows = Self.merged(page.messages, rows)
      cursor = page.cursor
    } catch {
      if origin === api && !Task.isCancelled && !(error is CancellationError) { olderFailed = true }
    }
  }

  /// Ends any read that is still waiting. The store belongs to a screen that has gone.
  func stop() {
    refreshing?.cancel()
    refreshing = nil
    refreshAgain = false
    for task in cardTextRequests.values { task.cancel() }
    cardTextRequests.removeAll()
    cardTextRetryAfter.removeAll()
    cardTextOrder.removeAll()
  }
}
