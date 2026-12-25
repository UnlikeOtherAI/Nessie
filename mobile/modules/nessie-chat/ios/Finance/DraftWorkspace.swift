import Foundation

struct DraftBuffer: Equatable {
  var content = DraftContent()
  var revision = 0
  var suggestion = ChatValue.null
  var attempt = ChatValue.null
  var previous = [ChatValue]()

  func encoded(id: String) throws -> Data {
    try ChatValue.object(["id": .string(id), "revision": .number(Double(revision)), "content": content.raw,
                          "suggestion": suggestion, "attempt": attempt, "previous": .array(previous)]).documentData()
  }

  func request(id: String, delete: Bool) -> ChatValue {
    var body: ChatValue = .object([
      "contractVersion": .number(1), "key": .string(UUID().uuidString.lowercased()), "draftId": .string(id),
      "expectedRevision": .number(Double(revision))
    ])
    if !delete { body = body.settingField("content", content.normalized) }
    return body
  }

  mutating func useCurrent(_ record: ChatValue) {
    if previous.last != content.raw { previous.append(content.raw) }
    self = Self(content: DraftContent(raw: record["content"]), revision: record["revision"].count, previous: previous)
  }
}

struct DraftStateError: Error {
  let state: String
  init(_ state: String) { self.state = state }

  static func key(_ error: Error) -> String {
    if let error = error as? Self { return error.state }
    guard let failure = error as? ChatFailure else { return "unavailable" }
    if failure.code == "FINANCE_DRAFT_REVISION_CONFLICT" { return "conflict" }
    if failure.code == "FINANCE_DRAFT_KEY_CONFLICT" { return "keyConflict" }
    if !failure.details["state"].text.isEmpty { return "clientUnavailable" }
    switch failure.status {
    case 401, 403: return "denied"
    case 404: return "notFound"
    case 410: return "gone"
    case 400, 422: return "invalid"
    default: return "unavailable"
    }
  }
}

struct DraftWorkspace {
  let session: FinanceSession
  let books: FinanceBooks
  let id: String
  private var slot: FinanceSlot {
    FinanceDeviceStore.slot(api: session.api, sessionID: session.sessionID,
                            key: (books.entities.id ?? "default") + ":" + id)
  }
  var path: String { books.entities.path("/api/v1/finance/drafts/" + id) }
  var actions: ChatValue { books.drafts["actions"] }

  func read() async throws -> ChatValue {
    let value = try await session.api.get(path)
    guard session.active, valid(value["content"]), value.id == id, value["revision"].count >= 1,
      FinanceTeamRead(session: session).selected(value), value["deletedAt"] == .null,
      value["content"]["billTo"] != .null else { throw DraftStateError("unavailable") }
    return value
  }

  private func valid(_ content: ChatValue) -> Bool {
    content["schemaVersion"] == .number(1) && content["lines"] == .array(content["lines"].items)
      && content["evidence"] == .array(content["evidence"].items)
      && DraftContent.slots.allSatisfy { name in
        let party = content[name]
        return party == .null || (["person", "business"].contains(party["role"].text)
          && validReference(party["reference"]))
      }
  }

  func validReference(_ value: ChatValue) -> Bool {
    FinanceTeamRead(session: session).selected(value)
      && CustomerAddress(reference: value.documentFields.mapValues(\.text)) != nil
  }

  func restore() async throws -> DraftBuffer? {
    guard !session.sessionID.isEmpty else { return nil }
    guard let data = try await FinanceDeviceStore.documents.read(slot) else { return nil }
    let stored = try JSONDecoder().decode(ChatValue.self, from: data)
    let attempt = stored["attempt"]
    let suggestion = stored["suggestion"]
    let revision = stored["revision"].count
    guard stored.id == id, revision >= 0, valid(stored["content"]), stored["previous"].items.allSatisfy(valid),
      suggestion == .null || validReference(suggestion), attempt == .null || (attempt["draftId"].text == id
        && attempt["expectedRevision"] == stored["revision"] && UUID(uuidString: attempt["key"].text) != nil
        && (attempt["content"] == .null ? revision > 0 : valid(attempt["content"])))
    else { throw DraftStateError("storage") }
    return DraftBuffer(content: DraftContent(raw: stored["content"]), revision: revision, suggestion: suggestion,
                       attempt: attempt, previous: stored["previous"].items)
  }

  func persist(_ draft: DraftBuffer?) async throws {
    guard session.active, !session.sessionID.isEmpty else { throw DraftStateError("storage") }
    do {
      let bytes = try draft?.encoded(id: id)
      try await FinanceDeviceStore.documents.persist(slot, bytes: bytes)
      guard try await FinanceDeviceStore.documents.read(slot) == bytes else { throw DraftStateError("storage") }
    } catch { throw DraftStateError("storage") }
  }

  func perform(_ draft: DraftBuffer, checkOnly: Bool, current: () -> Bool) async throws -> ChatValue {
    let body = draft.attempt
    let key = body["key"].text
    let delete = body["content"] == .null
    let right = delete ? "revoke" : draft.revision == 0 ? "create" : "edit"
    let action = delete ? "delete" : draft.revision == 0 ? "create" : "save"
    guard current(), body["draftId"].text == id, UUID(uuidString: key) != nil else { throw CancellationError() }
    let check = books.entities.path("/api/v1/finance/drafts/receipts/" + key)
    let recovered = try await session.api.get(check)
    guard current(), var receipt = recovered.documentFields["receipt"] else { throw DraftStateError("unavailable") }
    if receipt == .null {
      guard !checkOnly else { throw DraftStateError("retry") }
      guard actions[right].yes, let fields = body.documentJSON as? [String: Any] else {
        throw DraftStateError("writeDenied")
      }
      let response = try await session.api.get(path, delete ? "DELETE" : "PUT", fields)
      receipt = response["receipt"]
    }
    guard current(), receipt["key"].text == key, receipt["draftId"].text == id,
      receipt["outcome"].text == "committed", receipt["action"].text == action,
      receipt["revision"].count == draft.revision + 1 else { throw DraftStateError("keyConflict") }
    if delete { return .null }
    return try await read()
  }
}

struct DraftSnapshot {
  let workspace: DraftWorkspace
  var record = ChatValue.null
  var initial = DraftBuffer()
  var state = ""

  static func read(_ session: FinanceSession, id: String) async throws -> Self {
    let books = try await FinanceBooks.read(session)
    let workspace = DraftWorkspace(session: session, books: books, id: id)
    if books.drafts == .null { return Self(workspace: workspace, state: books.failed ? "unavailable" : "denied") }
    let local: DraftBuffer?
    do { local = try await workspace.restore() } catch { return Self(workspace: workspace, state: "storage") }
    do {
      let record = try await workspace.read()
      let saved = DraftBuffer(content: DraftContent(raw: record["content"]), revision: record["revision"].count)
      return Self(workspace: workspace, record: record, initial: local ?? saved)
    } catch {
      let state = DraftStateError.key(error)
      if let local, (state == "notFound" && local.revision == 0 && books.drafts["actions"]["create"].yes)
        || (local.attempt != .null && ["notFound", "gone"].contains(state)) {
        return Self(workspace: workspace, initial: local)
      }
      return Self(workspace: workspace, state: state)
    }
  }
}
