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

  init(
    api: ChatAPI, thread: String, root: String?, remember: Bool, seed: ChatTranscriptPage?, fresh: Bool = false
  ) {
    self.api = api; self.fresh = fresh; self.thread = thread; self.root = root; self.remember = remember
    rows = seed?.messages ?? []; parent = seed?.parent; cursor = seed?.cursor; deltaSyncAt = seed?.syncAt
    phase = seed == nil ? .loading : .ready
  }

  /// A retained page gets a new grant after Back. Preserve rows and scroll, but never apply
  /// an answer from the previous owner.
  func bind(_ next: ChatAPI) {
    guard next !== api, next.drafts === api.drafts else { return }
    stop()
    api = next
    applied = requested
    requestRefresh()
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
      if !fullResync, let syncAt = deltaSyncAt, !rows.isEmpty {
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
        rows = []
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
      rows = Self.merged(rows, page.messages)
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

struct ChatThought: Hashable {
  let id: String
  let kind: String
  let text: String
}

struct ChatCardPreview: Hashable {
  let id: String
  let phase: String
  let title: String
  let detail: String
}

/// A run that is working in this conversation right now.
struct ChatLiveRun: Identifiable, Hashable {
  let id: String
  var agent: String
  var root: String
  var text = ""
  var replyStartedAt = ""
  var thoughts: [ChatThought] = []
  var previews: [ChatCardPreview] = []
  var requester = ""
  var stopping = false

  func supersedes(_ earlier: ChatLiveRun) -> Bool {
    id != earlier.id && !requester.isEmpty && requester == earlier.requester &&
      agent == earlier.agent && root == earlier.root
  }
}

struct ChatLiveDocument: Identifiable, Hashable {
  let id: String
  var title: String
}

/// The live side of a conversation: runs that are working, the cards they are preparing and the
/// documents they are writing. It is rebuilt from the server whenever the stream (re)connects,
/// because the stream never replays `stream.*` events.
@MainActor
final class ChatLiveState: ObservableObject {
  @Published private(set) var runs: [ChatLiveRun] = []
  @Published private(set) var documents: [ChatLiveDocument] = []
  private var finished = Set<String>()
  private var startedAt: [String: Date] = [:]
  private var seenChunks: [String: Set<String>] = [:]

  func reset() {
    runs = []
    documents = []
    finished = []
    startedAt = [:]
    seenChunks = [:]
  }

  func run(_ id: String) -> ChatLiveRun? { runs.first { $0.id == id } }

  func markStopping(_ id: String, _ stopping: Bool) {
    guard let index = runs.firstIndex(where: { $0.id == id }) else { return }
    runs[index].stopping = stopping
  }

  private func thought(_ data: ChatValue, kind: String, text: String) -> ChatThought {
    let chunk = data["chunkId"].text.isEmpty ? data["id"].text : data["chunkId"].text
    return ChatThought(id: chunk.isEmpty ? UUID().uuidString : chunk, kind: kind, text: text)
  }

  private func append(_ thought: ChatThought, to run: String) {
    guard let index = runs.firstIndex(where: { $0.id == run }) else { return }
    if !thought.id.isEmpty {
      if seenChunks[run, default: []].contains(thought.id) {
        if thought.kind == "tool",
          let existingIndex = runs[index].thoughts.firstIndex(where: { $0.id == thought.id })
        {
          runs[index].thoughts[existingIndex] = thought
        }
        return
      }
      seenChunks[run, default: []].insert(thought.id)
    }
    runs[index].thoughts.append(thought)
    if runs[index].thoughts.count > 40 { runs[index].thoughts.removeFirst(runs[index].thoughts.count - 40) }
  }

  private func previews(_ list: [ChatValue]) -> [ChatCardPreview] {
    list.compactMap { event in
      let preview = event["preview"]
      guard UUID(uuidString: event["cardId"].text) != nil, preview["phase"].text != "closed" else { return nil }
      return ChatCardPreview(
        id: event["cardId"].text, phase: preview["phase"].text, title: preview["title"].text,
        detail: preview["detail"].text)
    }
  }

  /// Applies one thread-stream event and reports whether the transcript should be read again.
  func receive(_ name: String, data: ChatValue) -> Bool {
    let id = data["runId"].text
    switch name {
    case "stream.start":
      guard !id.isEmpty else { return false }
      finished.remove(id)
      startedAt[id] = Date()
      if let index = runs.firstIndex(where: { $0.id == id }) {
        runs[index].previews = []
      } else {
        let next = ChatLiveRun(
          id: id, agent: data["agentId"].text, root: data["rootMessageId"].text,
          requester: data["steeringRequesterUserId"].text)
        for old in runs where next.supersedes(old) {
          finished.insert(old.id)
          seenChunks[old.id] = nil
          startedAt[old.id] = nil
        }
        runs = runs.filter { !next.supersedes($0) } + [next]
      }
    case "stream.delta":
      if let index = runs.firstIndex(where: { $0.id == id }) {
        if runs[index].replyStartedAt.isEmpty { runs[index].replyStartedAt = data["replyStartedAt"].text }
        runs[index].text += data["content"].text
      }
    case "stream.reasoning":
      let text = data["content"].text
      if !text.isEmpty { append(thought(data, kind: "reasoning", text: text), to: id) }
    case "stream.thinking.status":
      let text = data["content"].text
      if !text.isEmpty { append(thought(data, kind: "status", text: text), to: id) }
    case "stream.thinking.message":
      append(thought(data, kind: "message", text: ""), to: id)
    case "stream.thinking.tool":
      if data["preview"] != .null {
        guard !finished.contains(id), let index = runs.firstIndex(where: { $0.id == id }),
          UUID(uuidString: data["cardId"].text) != nil
        else { return false }
        let card = data["cardId"].text
        runs[index].previews.removeAll { $0.id == card }
        runs[index].previews.append(contentsOf: previews([data]))
      } else if !data["content"].text.isEmpty {
        append(thought(data, kind: "tool", text: data["content"].text), to: id)
      }
    case "stream.done", "stream.error":
      finished.insert(id)
      startedAt.removeValue(forKey: id)
      seenChunks.removeValue(forKey: id)
      runs.removeAll { $0.id == id }
      return true
    case "message.reaction":
      return true
    case "stream.document.start":
      let session = data["sessionId"].text
      if !session.isEmpty, !documents.contains(where: { $0.id == session }) {
        documents.append(ChatLiveDocument(id: session, title: data["title"].text))
      }
    case "stream.document.meta", "stream.document.target":
      let session = data["sessionId"].text
      if let index = documents.firstIndex(where: { $0.id == session }), !data["title"].text.isEmpty {
        documents[index].title = data["title"].text
      }
    case "stream.document.done", "stream.document.error":
      documents.removeAll { $0.id == data["sessionId"].text }
      return true
    default:
      break
    }
    return false
  }

  /// Replaces what the server says is working with what this client believes, except for runs
  /// that began after the read was sent and runs whose end this client has already seen.
  func bootstrap(_ api: ChatAPI, thread: String) async {
    let encodedThread = thread.addingPercentEncoding(withAllowedCharacters: .urlPathAllowed) ?? thread
    let requestedAt = Date()
    var boot: [ChatValue]?
    do {
      boot = try await api.get("/api/v1/messaging/threads/" + encodedThread + "/thinking")["runs"].items
    } catch where !Task.isCancelled && api.isActive {
      try? await Task.sleep(nanoseconds: 1_000_000_000)
      if !Task.isCancelled && api.isActive {
        boot = try? await api.get("/api/v1/messaging/threads/" + encodedThread + "/thinking")["runs"].items
      }
    } catch {}
    if let boot, api.isActive, !Task.isCancelled {
      reconcile(boot, requestedAt: requestedAt)
    }
    if let sessions = try? await api.get("/api/v1/messaging/threads/" + encodedThread + "/document-streams?active=1")["sessions"].items,
      api.isActive, !Task.isCancelled
    {
      documents = sessions.compactMap { session in
        let id = session["sessionId"].text
        guard !id.isEmpty else { return nil }
        return ChatLiveDocument(id: id, title: session["title"].text)
      }
    }
  }

  private func reconcile(_ boot: [ChatValue], requestedAt: Date) {
    var next: [ChatLiveRun] = []
    var present = Set<String>()
    for item in boot {
      let id = item["runId"].text
      guard !id.isEmpty, !finished.contains(id) else { continue }
      present.insert(id)
      var run = runs.first { $0.id == id }
        ?? ChatLiveRun(id: id, agent: item["agentId"].text, root: item["rootMessageId"].text)
      run.requester = item["steeringRequesterUserId"].text
      for entry in item["entries"].items {
        let kind = entry["kind"].text
        let chunk = entry["id"].text
        if !chunk.isEmpty, seenChunks[id, default: []].contains(chunk) { continue }
        if !chunk.isEmpty { seenChunks[id, default: []].insert(chunk) }
        run.thoughts.append(ChatThought(
          id: chunk.isEmpty ? UUID().uuidString : chunk, kind: kind,
          text: kind == "message" ? "" : entry["content"].text))
      }
      if run.thoughts.count > 40 { run.thoughts.removeFirst(run.thoughts.count - 40) }
      run.previews = previews(item["cardPreviews"].items)
      next.removeAll { run.supersedes($0) }
      next.append(run)
    }
    for run in runs where !present.contains(run.id) && (startedAt[run.id] ?? .distantPast) >= requestedAt {
      next.removeAll { run.supersedes($0) }
      next.append(run)
    }
    if runs != next { runs = next }
  }
}
