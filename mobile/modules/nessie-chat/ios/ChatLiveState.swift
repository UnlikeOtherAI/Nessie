import SwiftUI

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
  /// Which control was pressed ("stop" or "pause"), and which one the server refused.
  var pressed = ""
  var refused = ""

  func supersedes(_ earlier: ChatLiveRun) -> Bool {
    id != earlier.id && !requester.isEmpty && requester == earlier.requester &&
      agent == earlier.agent && root == earlier.root
  }
}

/// One document an agent is writing into this thread. It stays listed after it ends, so what
/// happened to it can still be read and a saved one opened.
struct ChatLiveDocument: Identifiable, Hashable {
  enum State: Hashable { case writing, saved, stopped, failed }

  let id: String
  var title: String
  var run = ""
  var state = State.writing
}

/// The live side of a conversation: runs that are working, the cards they are preparing and the
/// documents they are writing. It is rebuilt from the server whenever the stream (re)connects,
/// because the stream never replays `stream.*` events.
@MainActor
final class ChatLiveState: ObservableObject {
  @Published private(set) var runs: [ChatLiveRun] = []
  @Published private(set) var documents: [ChatLiveDocument] = []
  /// The newest document that started while the conversation was open; it opens by itself once.
  @Published private(set) var announced: String?
  private var revisions: [String: Int] = [:]
  private var finished = Set<String>()
  private var startedAt: [String: Date] = [:]
  private var seenChunks: [String: Set<String>] = [:]

  func reset() {
    runs = []
    documents = []
    announced = nil
    revisions = [:]
    finished = []
    startedAt = [:]
    seenChunks = [:]
  }

  func run(_ id: String) -> ChatLiveRun? { runs.first { $0.id == id } }

  /// Counts the changes of one document, so an open reader knows when to read it again.
  func revision(_ session: String) -> Int { revisions[session, default: 0] }

  private func changeDocument(_ session: String, _ change: (inout ChatLiveDocument) -> Void = { _ in }) {
    revisions[session, default: 0] += 1
    guard let index = documents.firstIndex(where: { $0.id == session }) else { return }
    var next = documents[index]
    change(&next)
    if next != documents[index] { documents[index] = next }
  }

  func removeDocument(_ session: String) {
    documents.removeAll { $0.id == session }
  }

  func markControl(_ id: String, pressed: String, refused: String = "") {
    guard let index = runs.firstIndex(where: { $0.id == id }) else { return }
    runs[index].pressed = pressed
    runs[index].refused = refused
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
      // A restricted frame reaches the whole thread; only the authorised read may list it.
      if !session.isEmpty, !data["restricted"].yes, !documents.contains(where: { $0.id == session }) {
        documents.append(ChatLiveDocument(id: session, title: data["title"].text, run: data["runId"].text))
        announced = session
      }
    case "stream.document.meta", "stream.document.target":
      let title = data["title"].text
      changeDocument(data["sessionId"].text) { if !title.isEmpty { $0.title = title } }
    case "stream.document.delta", "stream.document.edit":
      changeDocument(data["sessionId"].text)
    case "stream.document.done":
      changeDocument(data["sessionId"].text) { $0.state = .saved }
      return true
    case "stream.document.error":
      let cancelled = data["reason"].text == "cancelled"
      changeDocument(data["sessionId"].text) { $0.state = cancelled ? .stopped : .failed }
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
      let writing = sessions.compactMap { session -> ChatLiveDocument? in
        let id = session["sessionId"].text
        guard !id.isEmpty else { return nil }
        return ChatLiveDocument(id: id, title: session["title"].text, run: session["runId"].text)
      }
      documents = documents.filter { held in
        held.state != .writing && !writing.contains { $0.id == held.id }
      } + writing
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
